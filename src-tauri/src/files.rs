use crate::AppState;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntryMetaDto {
    pub path: String,
    pub size: u64,
    pub updated_at: i64,
    pub mime_type: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub saved: bool,
}

pub struct NativeFiles {
    root: PathBuf,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn system_time_millis(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_else(|_| now_millis())
}

pub fn normalize_relative_path(raw: &str) -> Result<String, String> {
    let replaced = raw.replace('\\', "/");
    let trimmed = replaced.trim_start_matches('/');
    if trimmed.is_empty() {
        return Err(format!("Invalid relative file path: {raw}"));
    }
    if trimmed.contains('\0') {
        return Err(format!("Invalid relative file path: {raw}"));
    }
    // Reject Windows drive letters like "C:/foo" or "C:foo"
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!("Invalid relative file path: {raw}"));
    }
    let mut parts: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(format!("Invalid relative file path: {raw}"));
        }
        parts.push(seg);
    }
    Ok(parts.join("/"))
}

pub fn normalize_prefix(raw: &str) -> Result<String, String> {
    let replaced = raw.replace('\\', "/");
    let trimmed = replaced.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.contains('\0') {
        return Err(format!("Invalid relative prefix: {raw}"));
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!("Invalid relative prefix: {raw}"));
    }
    let mut parts: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(format!("Invalid relative prefix: {raw}"));
        }
        parts.push(seg);
    }
    Ok(parts.join("/"))
}

impl NativeFiles {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&root)
            .map_err(|e| format!("Failed to create native files root: {e}"))?;
        let canonical = std::fs::canonicalize(&root).unwrap_or(root);
        Ok(Self { root: canonical })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn resolve_path(&self, raw: &str) -> Result<(String, PathBuf), String> {
        let norm = normalize_relative_path(raw)?;
        let mut full = self.root.clone();
        for seg in norm.split('/') {
            full.push(seg);
        }
        if !full.starts_with(&self.root) {
            return Err(format!("Path escapes storage root: {raw}"));
        }
        Ok((norm, full))
    }

    fn atomic_write(&self, target: &Path, bytes: &[u8]) -> Result<(), String> {
        let parent = target
            .parent()
            .ok_or_else(|| "Target path has no parent directory".to_string())?;
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent directory: {e}"))?;
        let file_name = target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file");
        let tmp_name = format!(
            ".{file_name}.{}.{}.tmp",
            std::process::id(),
            now_millis()
        );
        let tmp_path = parent.join(tmp_name);
        std::fs::write(&tmp_path, bytes)
            .map_err(|e| format!("Failed to write temp file: {e}"))?;
        if let Err(err) = std::fs::rename(&tmp_path, target) {
            // On Windows rename can fail if target exists in some races; remove & retry once.
            if target.exists() {
                let _ = std::fs::remove_file(target);
                std::fs::rename(&tmp_path, target).map_err(|e2| {
                    let _ = std::fs::remove_file(&tmp_path);
                    format!("Failed to replace target file: {e2}")
                })?;
            } else {
                let _ = std::fs::remove_file(&tmp_path);
                return Err(format!("Failed to commit target file: {err}"));
            }
        }
        Ok(())
    }

    pub fn write_bytes(
        &self,
        raw_path: &str,
        bytes: &[u8],
        mime_type: Option<String>,
    ) -> Result<FileEntryMetaDto, String> {
        let (norm, full) = self.resolve_path(raw_path)?;
        self.atomic_write(&full, bytes)?;
        Ok(FileEntryMetaDto {
            path: norm,
            size: bytes.len() as u64,
            updated_at: now_millis(),
            mime_type,
        })
    }

    pub fn read_bytes(&self, raw_path: &str) -> Result<Option<Vec<u8>>, String> {
        let (_, full) = self.resolve_path(raw_path)?;
        match std::fs::read(&full) {
            Ok(data) => Ok(Some(data)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("Failed to read file: {e}")),
        }
    }

    pub fn write_text(
        &self,
        raw_path: &str,
        text: &str,
        mime_type: Option<String>,
    ) -> Result<FileEntryMetaDto, String> {
        self.write_bytes(
            raw_path,
            text.as_bytes(),
            Some(mime_type.unwrap_or_else(|| "text/plain; charset=utf-8".to_string())),
        )
    }

    pub fn read_text(&self, raw_path: &str) -> Result<Option<String>, String> {
        match self.read_bytes(raw_path)? {
            Some(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|e| format!("File is not valid UTF-8: {e}")),
            None => Ok(None),
        }
    }

    pub fn exists(&self, raw_path: &str) -> Result<bool, String> {
        let (_, full) = self.resolve_path(raw_path)?;
        Ok(full.is_file())
    }

    pub fn remove(&self, raw_path: &str) -> Result<(), String> {
        let (_, full) = self.resolve_path(raw_path)?;
        match std::fs::remove_file(&full) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("Failed to remove file: {e}")),
        }
    }

    pub fn list(&self, raw_prefix: &str) -> Result<Vec<FileEntryMetaDto>, String> {
        let norm_prefix = normalize_prefix(raw_prefix)?;
        let mut results = Vec::new();
        self.collect_files(&self.root, &norm_prefix, &mut results)?;
        results.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(results)
    }

    fn collect_files(
        &self,
        dir: &Path,
        norm_prefix: &str,
        out: &mut Vec<FileEntryMetaDto>,
    ) -> Result<(), String> {
        let entries = match std::fs::read_dir(dir) {
            Ok(rd) => rd,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(format!("Failed to read directory: {e}")),
        };
        for entry in entries {
            let entry = entry.map_err(|e| format!("Directory entry error: {e}"))?;
            let path = entry.path();
            let file_type = entry
                .file_type()
                .map_err(|e| format!("Failed to inspect file type: {e}"))?;
            if file_type.is_dir() {
                self.collect_files(&path, norm_prefix, out)?;
            } else if file_type.is_file() {
                let rel = match path.strip_prefix(&self.root) {
                    Ok(r) => r.to_string_lossy().replace('\\', "/"),
                    Err(_) => continue,
                };
                if !norm_prefix.is_empty() && !rel.starts_with(norm_prefix) {
                    continue;
                }
                let meta = entry
                    .metadata()
                    .map_err(|e| format!("Failed to read file metadata: {e}"))?;
                let updated_at = meta
                    .modified()
                    .map(system_time_millis)
                    .unwrap_or_else(|_| now_millis());
                out.push(FileEntryMetaDto {
                    path: rel,
                    size: meta.len(),
                    updated_at,
                    mime_type: None,
                });
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub fn file_write_bytes(
    state: State<'_, AppState>,
    path: String,
    data_base64: String,
    mime_type: Option<String>,
) -> Result<FileEntryMetaDto, String> {
    let bytes = BASE64
        .decode(data_base64)
        .map_err(|e| format!("Invalid base64 payload: {e}"))?;
    state.files.write_bytes(&path, &bytes, mime_type)
}

#[tauri::command]
pub fn file_read_bytes(state: State<'_, AppState>, path: String) -> Result<Option<String>, String> {
    Ok(state.files.read_bytes(&path)?.map(|b| BASE64.encode(b)))
}

#[tauri::command]
pub fn file_write_text(
    state: State<'_, AppState>,
    path: String,
    text: String,
    mime_type: Option<String>,
) -> Result<FileEntryMetaDto, String> {
    state.files.write_text(&path, &text, mime_type)
}

#[tauri::command]
pub fn file_read_text(state: State<'_, AppState>, path: String) -> Result<Option<String>, String> {
    state.files.read_text(&path)
}

#[tauri::command]
pub fn file_exists(state: State<'_, AppState>, path: String) -> Result<bool, String> {
    state.files.exists(&path)
}

#[tauri::command]
pub fn file_remove(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.files.remove(&path)
}

#[tauri::command]
pub fn file_list(
    state: State<'_, AppState>,
    prefix: Option<String>,
) -> Result<Vec<FileEntryMetaDto>, String> {
    state.files.list(prefix.as_deref().unwrap_or(""))
}

fn sanitize_export_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'..='\x1f' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        "unbound-export".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub async fn file_export_dialog(
    name: String,
    data_base64: String,
    mime: Option<String>,
) -> Result<ExportResult, String> {
    let bytes = BASE64
        .decode(data_base64)
        .map_err(|e| format!("Invalid base64 export data: {e}"))?;
    let safe_name = sanitize_export_filename(&name);
    let mut dialog = rfd::AsyncFileDialog::new().set_file_name(&safe_name);
    if let Some(ext) = Path::new(&safe_name).extension().and_then(|e| e.to_str()) {
        if !ext.is_empty() {
            let label = mime.unwrap_or_else(|| ext.to_uppercase());
            dialog = dialog.add_filter(label, &[ext]);
        }
    }
    let Some(handle) = dialog.save_file().await else {
        return Ok(ExportResult { saved: false });
    };
    handle
        .write(&bytes)
        .await
        .map_err(|e| format!("Failed to write export file: {e}"))?;
    Ok(ExportResult { saved: true })
}

#[tauri::command]
pub fn app_data_dir(state: State<'_, AppState>) -> String {
    state.data_dir.clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_drive_paths() {
        assert!(normalize_relative_path("../secret.txt").is_err());
        assert!(normalize_relative_path("books/../../evil").is_err());
        assert!(normalize_relative_path("books/./a.txt").is_err());
        assert!(normalize_relative_path("C:/Windows/System32").is_err());
        assert!(normalize_relative_path("C:evil").is_err());
        assert!(normalize_relative_path("").is_err());
        assert!(normalize_relative_path("a//b.txt").is_err());
        assert_eq!(
            normalize_relative_path("/books\\id\\book.epub").unwrap(),
            "books/id/book.epub"
        );
    }

    #[test]
    fn read_write_list_remove_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let files = NativeFiles::new(dir.path().to_path_buf()).unwrap();
        let meta = files
            .write_text("books/b1.txt", "未完待续", Some("text/plain".into()))
            .unwrap();
        assert_eq!(meta.path, "books/b1.txt");
        assert!(files.exists("books/b1.txt").unwrap());
        assert_eq!(
            files.read_text("books/b1.txt").unwrap().as_deref(),
            Some("未完待续")
        );
        files.write_bytes("cinema/s1/shot.png", &[1, 2, 3, 4], None).unwrap();
        let listed = files.list("cinema/").unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].path, "cinema/s1/shot.png");
        let all = files.list("").unwrap();
        assert_eq!(all.len(), 2);
        files.remove("books/b1.txt").unwrap();
        assert!(!files.exists("books/b1.txt").unwrap());
        assert!(files.read_bytes("books/b1.txt").unwrap().is_none());
        // Removing missing file is a no-op
        files.remove("books/nonexistent.txt").unwrap();
    }
}
