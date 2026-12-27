use crate::AppState;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use rand::RngCore;
use serde::Serialize;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

pub const DEFAULT_LAN_SYNC_PORT: u16 = 47832;
pub const EVENT_LAN_SYNC_UPDATED: &str = "unbound://lan-sync-updated";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanSyncStatusDto {
    pub running: bool,
    pub port: Option<u16>,
    pub lan_ip: String,
    pub url: Option<String>,
    pub loopback_url: Option<String>,
    pub token: Option<String>,
    pub pairing_code: Option<String>,
    pub repo_dir: String,
}

struct RunningHost {
    port: u16,
    token: String,
    shutdown_tx: oneshot::Sender<()>,
}

pub struct LanSyncManager {
    repo_dir: PathBuf,
    state: Mutex<Option<RunningHost>>,
}

fn generate_hex_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn detect_lan_ipv4() -> String {
    for target in ["192.168.1.1:80", "10.0.0.1:80", "8.8.8.8:80"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    if let IpAddr::V4(v4) = addr.ip() {
                        if !v4.is_loopback() && !v4.is_unspecified() {
                            return v4.to_string();
                        }
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn percent_encode_param(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn format_pairing_code(url: &str, token: &str) -> String {
    format!(
        "unbound-lan://pair?url={}&token={}",
        percent_encode_param(url),
        percent_encode_param(token)
    )
}

fn is_safe_batch_id(id: &str) -> bool {
    !id.is_empty()
        && id != "."
        && id != ".."
        && !id.contains("..")
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn is_sha256_hex(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn atomic_write(target: &Path, data: &[u8]) -> Result<(), std::io::Error> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("sync");
    let tmp = target.with_file_name(format!(
        ".{name}.{}.{}.tmp",
        std::process::id(),
        rand::rngs::OsRng.next_u32()
    ));
    std::fs::write(&tmp, data)?;
    if let Err(err) = std::fs::rename(&tmp, target) {
        if target.exists() {
            let _ = std::fs::remove_file(target);
            std::fs::rename(&tmp, target).inspect_err(|_| {
                let _ = std::fs::remove_file(&tmp);
            })?;
        } else {
            let _ = std::fs::remove_file(&tmp);
            return Err(err);
        }
    }
    Ok(())
}

fn text_response(status: StatusCode, content_type: &str, body: impl Into<Bytes>) -> Response<Full<Bytes>> {
    Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Cache-Control", "no-store")
        .body(Full::new(body.into()))
        .unwrap()
}

fn empty_response(status: StatusCode) -> Response<Full<Bytes>> {
    Response::builder()
        .status(status)
        .header("Cache-Control", "no-store")
        .body(Full::new(Bytes::new()))
        .unwrap()
}

fn check_bearer_auth(req: &Request<Incoming>, expected_token: &str) -> bool {
    let Some(header) = req.headers().get("authorization") else {
        return false;
    };
    let Ok(raw) = header.to_str() else {
        return false;
    };
    let Some(provided) = raw.strip_prefix("Bearer ").or_else(|| raw.strip_prefix("bearer ")) else {
        return false;
    };
    constant_time_eq(provided.trim().as_bytes(), expected_token.as_bytes())
}

async fn handle_request(
    req: Request<Incoming>,
    repo_dir: PathBuf,
    expected_token: String,
    app_handle: Option<AppHandle>,
) -> Result<Response<Full<Bytes>>, std::convert::Infallible> {
    if !check_bearer_auth(&req, &expected_token) {
        return Ok(text_response(
            StatusCode::UNAUTHORIZED,
            "application/json; charset=utf-8",
            r#"{"ok":false,"error":"unauthorized"}"#,
        ));
    }

    let method = req.method().clone();
    let path = req.uri().path().to_string();

    if method == Method::GET && path == "/health" {
        return Ok(text_response(
            StatusCode::OK,
            "application/json; charset=utf-8",
            r#"{"ok":true,"app":"unbound-sync","version":2,"mode":"lan"}"#,
        ));
    }

    if path == "/manifest.json" {
        let target = repo_dir.join("manifest.json");
        return match method {
            Method::GET => match tokio::fs::read(&target).await {
                Ok(bytes) => Ok(text_response(
                    StatusCode::OK,
                    "application/json; charset=utf-8",
                    bytes,
                )),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    Ok(empty_response(StatusCode::NOT_FOUND))
                }
                Err(_) => Ok(empty_response(StatusCode::INTERNAL_SERVER_ERROR)),
            },
            Method::PUT => {
                let collected = match req.into_body().collect().await {
                    Ok(c) => c.to_bytes(),
                    Err(_) => return Ok(empty_response(StatusCode::BAD_REQUEST)),
                };
                if atomic_write(&target, &collected).is_err() {
                    return Ok(empty_response(StatusCode::INTERNAL_SERVER_ERROR));
                }
                if let Some(app) = app_handle {
                    let _ = app.emit(EVENT_LAN_SYNC_UPDATED, serde_json::json!({ "at": chrono_like_now_ms() }));
                }
                Ok(empty_response(StatusCode::CREATED))
            }
            _ => Ok(empty_response(StatusCode::METHOD_NOT_ALLOWED)),
        };
    }

    if let Some(rest) = path.strip_prefix("/batches/") {
        let Some(batch_id) = rest.strip_suffix(".json") else {
            return Ok(empty_response(StatusCode::BAD_REQUEST));
        };
        if !is_safe_batch_id(batch_id) {
            return Ok(empty_response(StatusCode::BAD_REQUEST));
        }
        let target = repo_dir.join("batches").join(format!("{batch_id}.json"));
        return match method {
            Method::GET => match tokio::fs::read(&target).await {
                Ok(bytes) => Ok(text_response(
                    StatusCode::OK,
                    "application/json; charset=utf-8",
                    bytes,
                )),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    Ok(empty_response(StatusCode::NOT_FOUND))
                }
                Err(_) => Ok(empty_response(StatusCode::INTERNAL_SERVER_ERROR)),
            },
            Method::PUT => {
                let collected = match req.into_body().collect().await {
                    Ok(c) => c.to_bytes(),
                    Err(_) => return Ok(empty_response(StatusCode::BAD_REQUEST)),
                };
                if atomic_write(&target, &collected).is_err() {
                    return Ok(empty_response(StatusCode::INTERNAL_SERVER_ERROR));
                }
                Ok(empty_response(StatusCode::CREATED))
            }
            _ => Ok(empty_response(StatusCode::METHOD_NOT_ALLOWED)),
        };
    }

    if let Some(hash) = path.strip_prefix("/blobs/") {
        if !is_sha256_hex(hash) {
            return Ok(empty_response(StatusCode::BAD_REQUEST));
        }
        let target = repo_dir.join("blobs").join(hash);
        return match method {
            Method::HEAD => {
                if target.is_file() {
                    Ok(empty_response(StatusCode::OK))
                } else {
                    Ok(empty_response(StatusCode::NOT_FOUND))
                }
            }
            Method::GET => match tokio::fs::read(&target).await {
                Ok(bytes) => Ok(text_response(
                    StatusCode::OK,
                    "application/octet-stream",
                    bytes,
                )),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    Ok(empty_response(StatusCode::NOT_FOUND))
                }
                Err(_) => Ok(empty_response(StatusCode::INTERNAL_SERVER_ERROR)),
            },
            Method::PUT => {
                let collected = match req.into_body().collect().await {
                    Ok(c) => c.to_bytes(),
                    Err(_) => return Ok(empty_response(StatusCode::BAD_REQUEST)),
                };
                if atomic_write(&target, &collected).is_err() {
                    return Ok(empty_response(StatusCode::INTERNAL_SERVER_ERROR));
                }
                Ok(empty_response(StatusCode::CREATED))
            }
            _ => Ok(empty_response(StatusCode::METHOD_NOT_ALLOWED)),
        };
    }

    Ok(empty_response(StatusCode::NOT_FOUND))
}

fn chrono_like_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl LanSyncManager {
    pub fn new(repo_dir: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(repo_dir.join("batches"))
            .map_err(|e| format!("Failed to create LAN sync batches dir: {e}"))?;
        std::fs::create_dir_all(repo_dir.join("blobs"))
            .map_err(|e| format!("Failed to create LAN sync blobs dir: {e}"))?;
        Ok(Self {
            repo_dir,
            state: Mutex::new(None),
        })
    }

    fn build_status(&self, host: Option<&RunningHost>) -> LanSyncStatusDto {
        let lan_ip = detect_lan_ipv4();
        let repo_dir = self.repo_dir.to_string_lossy().into_owned();
        if let Some(h) = host {
            let url = format!("http://{lan_ip}:{}", h.port);
            let loopback_url = format!("http://127.0.0.1:{}", h.port);
            let pairing_code = format_pairing_code(&url, &h.token);
            LanSyncStatusDto {
                running: true,
                port: Some(h.port),
                lan_ip,
                url: Some(url),
                loopback_url: Some(loopback_url),
                token: Some(h.token.clone()),
                pairing_code: Some(pairing_code),
                repo_dir,
            }
        } else {
            LanSyncStatusDto {
                running: false,
                port: None,
                lan_ip,
                url: None,
                loopback_url: None,
                token: None,
                pairing_code: None,
                repo_dir,
            }
        }
    }

    pub fn status(&self) -> LanSyncStatusDto {
        let guard = self.state.lock().ok();
        self.build_status(guard.as_deref().and_then(|o| o.as_ref()))
    }

    pub async fn start(
        &self,
        preferred_port: Option<u16>,
        app_handle: Option<AppHandle>,
    ) -> Result<LanSyncStatusDto, String> {
        {
            let guard = self.state.lock().map_err(|_| "LAN sync mutex poisoned".to_string())?;
            if let Some(existing) = guard.as_ref() {
                return Ok(self.build_status(Some(existing)));
            }
        }

        let target_port = preferred_port.unwrap_or(DEFAULT_LAN_SYNC_PORT);
        let bind_addr = SocketAddr::from(([0, 0, 0, 0], target_port));
        let listener = match TcpListener::bind(bind_addr).await {
            Ok(l) => l,
            Err(_) => TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], 0)))
                .await
                .map_err(|e| format!("Failed to bind LAN sync server: {e}"))?,
        };
        let actual_port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect LAN sync port: {e}"))?
            .port();
        let token = self.load_or_create_token()?;
        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

        let repo_dir = self.repo_dir.clone();
        let token_for_task = token.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        break;
                    }
                    accepted = listener.accept() => {
                        let Ok((stream, _peer)) = accepted else {
                            continue;
                        };
                        let io = TokioIo::new(stream);
                        let repo = repo_dir.clone();
                        let tok = token_for_task.clone();
                        let handle = app_handle.clone();
                        tokio::spawn(async move {
                            let svc = service_fn(move |req| {
                                handle_request(req, repo.clone(), tok.clone(), handle.clone())
                            });
                            let _ = http1::Builder::new().serve_connection(io, svc).await;
                        });
                    }
                }
            }
        });

        let mut guard = self.state.lock().map_err(|_| "LAN sync mutex poisoned".to_string())?;
        let host = RunningHost {
            port: actual_port,
            token,
            shutdown_tx,
        };
        let dto = self.build_status(Some(&host));
        *guard = Some(host);
        Ok(dto)
    }

    pub fn stop(&self) -> LanSyncStatusDto {
        let mut guard = self.state.lock().ok();
        if let Some(ref mut slot) = guard {
            if let Some(host) = slot.take() {
                let _ = host.shutdown_tx.send(());
            }
        }
        self.build_status(None)
    }

    pub async fn rotate_token(&self, app_handle: Option<AppHandle>) -> Result<LanSyncStatusDto, String> {
        let new_token = generate_hex_token();
        atomic_write(&self.token_path(), new_token.as_bytes())
            .map_err(|e| format!("Failed to persist rotated LAN sync token: {e}"))?;
        let port = {
            let mut guard = self.state.lock().map_err(|_| "LAN sync mutex poisoned".to_string())?;
            if let Some(existing) = guard.take() {
                let p = existing.port;
                let _ = existing.shutdown_tx.send(());
                Some(p)
            } else {
                None
            }
        };
        if let Some(p) = port {
            self.start(Some(p), app_handle).await
        } else {
            Ok(self.status())
        }
    }

    fn token_path(&self) -> PathBuf {
        self.repo_dir.join(".lan_token")
    }

    fn load_or_create_token(&self) -> Result<String, String> {
        let path = self.token_path();
        if let Ok(raw) = std::fs::read_to_string(&path) {
            let trimmed = raw.trim();
            if is_sha256_hex(trimmed) {
                return Ok(trimmed.to_string());
            }
        }
        let token = generate_hex_token();
        atomic_write(&path, token.as_bytes())
            .map_err(|e| format!("Failed to save LAN sync token: {e}"))?;
        Ok(token)
    }
}

#[tauri::command]
pub async fn lan_sync_start(
    app: AppHandle,
    state: State<'_, AppState>,
    port: Option<u16>,
) -> Result<LanSyncStatusDto, String> {
    state.lan_sync.start(port, Some(app)).await
}

#[tauri::command]
pub fn lan_sync_stop(state: State<'_, AppState>) -> LanSyncStatusDto {
    state.lan_sync.stop()
}

#[tauri::command]
pub fn lan_sync_status(state: State<'_, AppState>) -> LanSyncStatusDto {
    state.lan_sync.status()
}

#[tauri::command]
pub async fn lan_sync_rotate_token(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LanSyncStatusDto, String> {
    state.lan_sync.rotate_token(Some(app)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::sync::Arc;

    #[tokio::test]
    async fn lan_sync_server_auth_validation_and_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let manager = Arc::new(LanSyncManager::new(dir.path().to_path_buf()).unwrap());
        let status = manager.start(Some(0), None).await.unwrap();
        assert!(status.running);
        let base = status.loopback_url.unwrap();
        let token = status.token.unwrap();
        let client = reqwest::Client::new();

        // Missing auth -> 401
        let unauth = client.get(format!("{base}/health")).send().await.unwrap();
        assert_eq!(unauth.status().as_u16(), 401);

        // Wrong auth -> 401
        let wrong = client
            .get(format!("{base}/health"))
            .bearer_auth("wrong-token")
            .send()
            .await
            .unwrap();
        assert_eq!(wrong.status().as_u16(), 401);

        // Health -> 200
        let ok = client
            .get(format!("{base}/health"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status().as_u16(), 200);
        assert!(ok.text().await.unwrap().contains("unbound-sync"));

        // Invalid traversal/hash paths rejected with 400
        let bad_blob = client
            .put(format!("{base}/blobs/not-a-hash"))
            .bearer_auth(&token)
            .body(vec![1, 2, 3])
            .send()
            .await
            .unwrap();
        assert_eq!(bad_blob.status().as_u16(), 400);

        // Manifest PUT/GET
        let manifest_json = r#"{"format":"unbound.sync.manifest.v2","syncId":"s1","updatedAt":1,"deviceId":"d1","index":{},"batches":[]}"#;
        let put_m = client
            .put(format!("{base}/manifest.json"))
            .bearer_auth(&token)
            .body(manifest_json)
            .send()
            .await
            .unwrap();
        assert_eq!(put_m.status().as_u16(), 201);
        let get_m = client
            .get(format!("{base}/manifest.json"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(get_m.text().await.unwrap(), manifest_json);

        // Batch PUT/GET
        let put_b = client
            .put(format!("{base}/batches/batch_1.json"))
            .bearer_auth(&token)
            .body(r#"{"records":[]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(put_b.status().as_u16(), 201);

        // Binary blob PUT/HEAD/GET
        let raw_bytes = vec![0x55u8, 0x42, 0x45, 0x32, 1, 2, 3, 250, 255];
        let hash = hex::encode(Sha256::digest(&raw_bytes));
        let head_missing = client
            .head(format!("{base}/blobs/{hash}"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(head_missing.status().as_u16(), 404);

        let put_blob = client
            .put(format!("{base}/blobs/{hash}"))
            .bearer_auth(&token)
            .body(raw_bytes.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(put_blob.status().as_u16(), 201);

        let head_ok = client
            .head(format!("{base}/blobs/{hash}"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(head_ok.status().as_u16(), 200);

        let get_blob = client
            .get(format!("{base}/blobs/{hash}"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(get_blob.bytes().await.unwrap().as_ref(), raw_bytes.as_slice());

        let stopped = manager.stop();
        assert!(!stopped.running);
    }
}
