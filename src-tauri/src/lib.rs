pub mod files;
pub mod http_stream;
pub mod lan_sync;
pub mod storage;
pub mod vault;

use std::sync::Arc;
use tauri::Manager;

pub struct AppState {
    pub storage: Arc<storage::SqliteStorage>,
    pub files: Arc<files::NativeFiles>,
    pub vault: Arc<vault::NativeVault>,
    pub http: Arc<http_stream::NativeHttpStream>,
    pub lan_sync: Arc<lan_sync::LanSyncManager>,
    pub data_dir: String,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| format!("Failed to resolve app_local_data_dir: {e}"))?;
            std::fs::create_dir_all(&data_dir)
                .map_err(|e| format!("Failed to create app data dir: {e}"))?;

            let db_path = data_dir.join("unbound_story.db");
            let files_root = data_dir.join("files");
            let vault_path = data_dir.join("vault.enc");
            let lan_sync_repo = data_dir.join("lan_sync_repo");

            let storage = Arc::new(storage::SqliteStorage::open(&db_path)?);
            let files = Arc::new(files::NativeFiles::new(files_root)?);
            let vault = Arc::new(vault::NativeVault::new_windows(vault_path));
            let http = Arc::new(http_stream::NativeHttpStream::new(Arc::clone(&vault))?);
            let lan_sync = Arc::new(lan_sync::LanSyncManager::new(lan_sync_repo)?);

            app.manage(AppState {
                storage,
                files,
                vault,
                http,
                lan_sync,
                data_dir: data_dir.to_string_lossy().into_owned(),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            storage::storage_put,
            storage::storage_get,
            storage::storage_list,
            storage::storage_remove,
            storage::storage_count,
            files::file_write_bytes,
            files::file_read_bytes,
            files::file_write_text,
            files::file_read_text,
            files::file_exists,
            files::file_remove,
            files::file_list,
            files::file_export_dialog,
            files::app_data_dir,
            vault::vault_info,
            vault::vault_set,
            vault::vault_copy,
            vault::vault_get,
            vault::vault_delete,
            vault::vault_list_keys,
            http_stream::http_start_stream,
            http_stream::http_abort_stream,
            lan_sync::lan_sync_start,
            lan_sync::lan_sync_stop,
            lan_sync::lan_sync_status,
            lan_sync::lan_sync_rotate_token,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Unbound desktop application");
}
