use crate::AppState;
use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;
use url::Url;

pub const VAULT_REF_PREFIX: &str = "__UB_VAULT_REF__";
pub const VAULT_REF_SUFFIX: &str = "__";
const KEYRING_SERVICE: &str = "app.unbound.story.vault";
const KEYRING_ACCOUNT: &str = "master_key";
const NONCE_LEN: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VaultRecord {
    v: u32,
    s: String,
    #[serde(default)]
    o: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfoDto {
    pub backend: String,
    pub hardware_backed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultGetDto {
    pub value: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultCopyDto {
    pub copied: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultListDto {
    pub keys: Vec<String>,
}

pub trait MasterKeyProvider: Send + Sync {
    fn load_or_create(&self) -> Result<[u8; 32], String>;
}

struct WindowsKeyringProvider {
    service: String,
    account: String,
}

impl MasterKeyProvider for WindowsKeyringProvider {
    fn load_or_create(&self) -> Result<[u8; 32], String> {
        let entry = keyring::Entry::new(&self.service, &self.account)
            .map_err(|e| format!("Windows Credential Manager init failed: {e}"))?;
        match entry.get_password() {
            Ok(encoded) => {
                let raw = BASE64
                    .decode(encoded.trim())
                    .map_err(|e| format!("Vault master key corrupt: {e}"))?;
                let key: [u8; 32] = raw
                    .try_into()
                    .map_err(|_| "Vault master key length invalid".to_string())?;
                Ok(key)
            }
            Err(keyring::Error::NoEntry) => {
                let mut key = [0u8; 32];
                rand::rngs::OsRng.fill_bytes(&mut key);
                let encoded = BASE64.encode(key);
                entry
                    .set_password(&encoded)
                    .map_err(|e| format!("Windows Credential Manager write failed: {e}"))?;
                Ok(key)
            }
            Err(e) => Err(format!("Windows Credential Manager read failed: {e}")),
        }
    }
}

pub fn normalize_origin_str(url_or_origin: Option<&str>) -> Option<String> {
    let raw = url_or_origin?.trim();
    if raw.is_empty() {
        return None;
    }
    let parsed = Url::parse(raw).ok()?;
    normalize_origin_url(&parsed)
}

pub fn normalize_origin_url(url: &Url) -> Option<String> {
    let scheme = url.scheme().to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    let port = url.port();
    let is_default = match port {
        None => true,
        Some(80) if scheme == "http" => true,
        Some(443) if scheme == "https" => true,
        _ => false,
    };
    if is_default {
        Some(format!("{scheme}://{host}"))
    } else {
        Some(format!("{scheme}://{host}:{}", port.unwrap()))
    }
}

fn is_auth_header_name(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "authorization" | "x-goog-api-key" | "x-api-key"
    )
}

fn is_slot_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-')
}

pub struct NativeVault {
    vault_path: PathBuf,
    provider: Arc<dyn MasterKeyProvider>,
    lock: Mutex<()>,
}

impl NativeVault {
    pub fn new_windows(vault_path: PathBuf) -> Self {
        Self {
            vault_path,
            provider: Arc::new(WindowsKeyringProvider {
                service: KEYRING_SERVICE.to_string(),
                account: KEYRING_ACCOUNT.to_string(),
            }),
            lock: Mutex::new(()),
        }
    }

    pub fn with_provider(vault_path: PathBuf, provider: Arc<dyn MasterKeyProvider>) -> Self {
        Self {
            vault_path,
            provider,
            lock: Mutex::new(()),
        }
    }

    fn read_map_locked(&self, master: &[u8; 32]) -> Result<HashMap<String, VaultRecord>, String> {
        if !self.vault_path.exists() {
            return Ok(HashMap::new());
        }
        let buf = std::fs::read(&self.vault_path)
            .map_err(|e| format!("Failed to read vault file: {e}"))?;
        if buf.len() <= NONCE_LEN {
            return Err("Vault ciphertext corrupted".to_string());
        }
        let (nonce_bytes, ciphertext) = buf.split_at(NONCE_LEN);
        let cipher = Aes256Gcm::new_from_slice(master)
            .map_err(|_| "Failed to initialize AES-256-GCM cipher".to_string())?;
        let plain = cipher
            .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
            .map_err(|_| "Vault decryption failed (key mismatch or tampered file)".to_string())?;
        let text = String::from_utf8(plain)
            .map_err(|_| "Vault payload is not valid UTF-8".to_string())?;
        let raw_map: HashMap<String, VaultRecord> = serde_json::from_str(&text)
            .map_err(|e| format!("Vault JSON structure invalid: {e}"))?;
        Ok(raw_map)
    }

    fn write_map_locked(
        &self,
        master: &[u8; 32],
        map: &HashMap<String, VaultRecord>,
    ) -> Result<(), String> {
        if let Some(parent) = self.vault_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create vault directory: {e}"))?;
        }
        let plain = serde_json::to_vec(map)
            .map_err(|e| format!("Failed to serialize vault map: {e}"))?;
        let cipher = Aes256Gcm::new_from_slice(master)
            .map_err(|_| "Failed to initialize AES-256-GCM cipher".to_string())?;
        let mut nonce_bytes = [0u8; NONCE_LEN];
        rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plain.as_ref())
            .map_err(|_| "Vault encryption failed".to_string())?;
        let mut combined = Vec::with_capacity(NONCE_LEN + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);
        atomic_write_file(&self.vault_path, &combined)
    }

    pub fn info(&self) -> VaultInfoDto {
        VaultInfoDto {
            backend: "windows-credential-manager".to_string(),
            hardware_backed: true,
        }
    }

    pub fn set_secret(
        &self,
        key: &str,
        value: &str,
        allowed_origin: Option<&str>,
    ) -> Result<(), String> {
        if key.is_empty() {
            return Err("Missing key".to_string());
        }
        let _guard = self.lock.lock().map_err(|_| "Vault mutex poisoned".to_string())?;
        let master = self.provider.load_or_create()?;
        let mut map = self.read_map_locked(&master)?;
        map.insert(
            key.to_string(),
            VaultRecord {
                v: 1,
                s: value.to_string(),
                o: normalize_origin_str(allowed_origin),
            },
        );
        self.write_map_locked(&master, &map)
    }

    pub fn copy_secret(
        &self,
        from_key: &str,
        to_key: &str,
        allowed_origin: Option<&str>,
    ) -> Result<bool, String> {
        if from_key.is_empty() || to_key.is_empty() {
            return Err("Missing fromKey or toKey".to_string());
        }
        let _guard = self.lock.lock().map_err(|_| "Vault mutex poisoned".to_string())?;
        let master = self.provider.load_or_create()?;
        let mut map = self.read_map_locked(&master)?;
        let Some(existing) = map.get(from_key).cloned() else {
            return Ok(false);
        };
        let req_origin = normalize_origin_str(allowed_origin);
        let existing_origin = existing.o.as_deref().and_then(|s| normalize_origin_str(Some(s)));
        let effective_origin = if let Some(orig) = existing_origin {
            if let Some(req) = req_origin.as_deref() {
                if req != orig {
                    return Err("Blocked: cannot rebind credential origin".to_string());
                }
            }
            Some(orig)
        } else {
            req_origin
        };
        map.insert(
            to_key.to_string(),
            VaultRecord {
                v: 1,
                s: existing.s,
                o: effective_origin,
            },
        );
        self.write_map_locked(&master, &map)?;
        Ok(true)
    }

    /// NEVER returns plaintext secret to JS — only opaque reference token.
    pub fn get_secret_ref(&self, key: &str) -> Result<Option<String>, String> {
        if key.is_empty() {
            return Err("Missing key".to_string());
        }
        let _guard = self.lock.lock().map_err(|_| "Vault mutex poisoned".to_string())?;
        let master = self.provider.load_or_create()?;
        let map = self.read_map_locked(&master)?;
        if map.contains_key(key) {
            Ok(Some(format!("{VAULT_REF_PREFIX}{key}{VAULT_REF_SUFFIX}")))
        } else {
            Ok(None)
        }
    }

    pub fn delete_secret(&self, key: &str) -> Result<(), String> {
        if key.is_empty() {
            return Err("Missing key".to_string());
        }
        let _guard = self.lock.lock().map_err(|_| "Vault mutex poisoned".to_string())?;
        let master = self.provider.load_or_create()?;
        let mut map = self.read_map_locked(&master)?;
        if map.remove(key).is_some() {
            self.write_map_locked(&master, &map)?;
        }
        Ok(())
    }

    pub fn list_keys(&self) -> Result<Vec<String>, String> {
        let _guard = self.lock.lock().map_err(|_| "Vault mutex poisoned".to_string())?;
        if !self.vault_path.exists() {
            return Ok(Vec::new());
        }
        let master = self.provider.load_or_create()?;
        let map = self.read_map_locked(&master)?;
        let mut keys: Vec<String> = map.into_keys().collect();
        keys.sort();
        Ok(keys)
    }

    pub fn resolve_header_vault_refs(
        &self,
        header_name: &str,
        header_value: &str,
        target_url: &Url,
    ) -> Result<String, String> {
        if !is_auth_header_name(header_name) || !header_value.contains(VAULT_REF_PREFIX) {
            return Ok(header_value.to_string());
        }
        let target_origin = normalize_origin_url(target_url);
        let _guard = self.lock.lock().map_err(|_| "Vault mutex poisoned".to_string())?;
        let master = self.provider.load_or_create()?;
        let map = self.read_map_locked(&master)?;

        let mut out = String::with_capacity(header_value.len());
        let mut rest = header_value;
        while let Some(start) = rest.find(VAULT_REF_PREFIX) {
            out.push_str(&rest[..start]);
            let after_prefix = &rest[start + VAULT_REF_PREFIX.len()..];
            let run_len = after_prefix
                .bytes()
                .take_while(|b| is_slot_char(*b))
                .count();
            let run = &after_prefix[..run_len];
            // Mirror regex `/__UB_VAULT_REF__([A-Za-z0-9_.:-]+)__/g`: backtrack past
            // trailing `__` inside the greedy slot-char run.
            if let Some(end_pos) = run.rfind(VAULT_REF_SUFFIX).filter(|&pos| pos > 0) {
                let slot = &run[..end_pos];
                let Some(record) = map.get(slot) else {
                    return Err("Blocked: unknown credential reference".to_string());
                };
                if let Some(allowed) = record.o.as_deref().and_then(|s| normalize_origin_str(Some(s)))
                {
                    if target_origin.as_deref() != Some(allowed.as_str()) {
                        return Err("Blocked: credential origin mismatch".to_string());
                    }
                }
                out.push_str(&record.s);
                rest = &after_prefix[end_pos + VAULT_REF_SUFFIX.len()..];
            } else {
                out.push_str(VAULT_REF_PREFIX);
                rest = after_prefix;
            }
        }
        out.push_str(rest);
        Ok(out)
    }
}

fn atomic_write_file(target: &Path, data: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Invalid vault target path".to_string())?;
    let tmp = parent.join(format!("vault.enc.{}.tmp", std::process::id()));
    std::fs::write(&tmp, data).map_err(|e| format!("Failed to write vault temp file: {e}"))?;
    if let Err(err) = std::fs::rename(&tmp, target) {
        if target.exists() {
            let _ = std::fs::remove_file(target);
            std::fs::rename(&tmp, target).map_err(|e2| {
                let _ = std::fs::remove_file(&tmp);
                format!("Failed to replace vault file: {e2}")
            })?;
        } else {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("Failed to commit vault file: {err}"));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn vault_info(state: State<'_, AppState>) -> VaultInfoDto {
    state.vault.info()
}

#[tauri::command]
pub fn vault_set(
    state: State<'_, AppState>,
    key: String,
    value: String,
    allowed_origin: Option<String>,
) -> Result<(), String> {
    state
        .vault
        .set_secret(&key, &value, allowed_origin.as_deref())
}

#[tauri::command]
pub fn vault_copy(
    state: State<'_, AppState>,
    from_key: String,
    to_key: String,
    allowed_origin: Option<String>,
) -> Result<VaultCopyDto, String> {
    let copied = state
        .vault
        .copy_secret(&from_key, &to_key, allowed_origin.as_deref())?;
    Ok(VaultCopyDto { copied })
}

#[tauri::command]
pub fn vault_get(state: State<'_, AppState>, key: String) -> Result<VaultGetDto, String> {
    let value = state.vault.get_secret_ref(&key)?;
    Ok(VaultGetDto { value })
}

#[tauri::command]
pub fn vault_delete(state: State<'_, AppState>, key: String) -> Result<(), String> {
    state.vault.delete_secret(&key)
}

#[tauri::command]
pub fn vault_list_keys(state: State<'_, AppState>) -> Result<VaultListDto, String> {
    let keys = state.vault.list_keys()?;
    Ok(VaultListDto { keys })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FixedKey([u8; 32]);
    impl MasterKeyProvider for FixedKey {
        fn load_or_create(&self) -> Result<[u8; 32], String> {
            Ok(self.0)
        }
    }

    #[test]
    fn vault_returns_opaque_ref_and_enforces_origin() {
        let dir = tempfile::tempdir().unwrap();
        let vault = NativeVault::with_provider(
            dir.path().join("vault.enc"),
            Arc::new(FixedKey([42u8; 32])),
        );
        vault
            .set_secret("slot_1", "sk-super-secret", Some("https://api.example.com:443/v1"))
            .unwrap();

        // Plaintext must NEVER be returned by vault_get
        let token = vault.get_secret_ref("slot_1").unwrap().unwrap();
        assert_eq!(token, "__UB_VAULT_REF__slot_1__");
        assert!(!token.contains("sk-super-secret"));

        // Matching origin resolves correctly
        let ok_url = Url::parse("https://API.EXAMPLE.COM/v1/chat/completions").unwrap();
        let resolved = vault
            .resolve_header_vault_refs("Authorization", &format!("Bearer {token}"), &ok_url)
            .unwrap();
        assert_eq!(resolved, "Bearer sk-super-secret");

        // Mismatched origin is blocked
        let bad_url = Url::parse("https://evil.example.net/v1/chat/completions").unwrap();
        let err = vault
            .resolve_header_vault_refs("Authorization", &format!("Bearer {token}"), &bad_url)
            .unwrap_err();
        assert_eq!(err, "Blocked: credential origin mismatch");

        // Non-auth header never substitutes vault refs
        let untouched = vault
            .resolve_header_vault_refs("X-Custom", &format!("Bearer {token}"), &ok_url)
            .unwrap();
        assert_eq!(untouched, format!("Bearer {token}"));

        // Copying to a different origin must be rejected
        let rebind_err = vault
            .copy_secret("slot_1", "slot_2", Some("https://evil.example.net"))
            .unwrap_err();
        assert_eq!(rebind_err, "Blocked: cannot rebind credential origin");

        // Copying with same origin succeeds
        assert!(vault
            .copy_secret("slot_1", "slot_2", Some("https://api.example.com"))
            .unwrap());
        assert_eq!(vault.list_keys().unwrap(), vec!["slot_1", "slot_2"]);

        // Unknown slot fails closed
        let unknown = vault
            .resolve_header_vault_refs("x-api-key", "__UB_VAULT_REF__missing__", &ok_url)
            .unwrap_err();
        assert_eq!(unknown, "Blocked: unknown credential reference");

        // Delete removes key cleanly
        vault.delete_secret("slot_1").unwrap();
        assert!(vault.get_secret_ref("slot_1").unwrap().is_none());
    }
}
