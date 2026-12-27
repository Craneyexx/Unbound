use crate::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageRecordDto {
    pub id: String,
    pub collection: String,
    pub payload_json: String,
    pub updated_at: i64,
}

pub struct SqliteStorage {
    conn: Mutex<Connection>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl SqliteStorage {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create SQLite parent directory: {e}"))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Failed to open SQLite database: {e}"))?;
        Self::init_conn(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory SQLite database: {e}"))?;
        Self::init_conn(conn)
    }

    fn init_conn(conn: Connection) -> Result<Self, String> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS ub_records (
               collection TEXT NOT NULL,
               id TEXT NOT NULL,
               payload TEXT NOT NULL,
               updated_at INTEGER NOT NULL,
               PRIMARY KEY (collection, id)
             );
             CREATE INDEX IF NOT EXISTS idx_ub_records_collection
               ON ub_records(collection, updated_at DESC);",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn put(
        &self,
        collection: &str,
        id: &str,
        payload_json: &str,
    ) -> Result<StorageRecordDto, String> {
        let updated_at = now_millis();
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite mutex poisoned".to_string())?;
        conn.execute(
            "INSERT INTO ub_records (collection, id, payload, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(collection, id) DO UPDATE SET
               payload = excluded.payload,
               updated_at = excluded.updated_at",
            params![collection, id, payload_json, updated_at],
        )
        .map_err(|e| format!("SQLite put failed: {e}"))?;
        Ok(StorageRecordDto {
            id: id.to_string(),
            collection: collection.to_string(),
            payload_json: payload_json.to_string(),
            updated_at,
        })
    }

    pub fn get(&self, collection: &str, id: &str) -> Result<Option<StorageRecordDto>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite mutex poisoned".to_string())?;
        conn.query_row(
            "SELECT id, collection, payload, updated_at
             FROM ub_records
             WHERE collection = ?1 AND id = ?2",
            params![collection, id],
            |row| {
                Ok(StorageRecordDto {
                    id: row.get(0)?,
                    collection: row.get(1)?,
                    payload_json: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("SQLite get failed: {e}"))
    }

    pub fn list(&self, collection: &str) -> Result<Vec<StorageRecordDto>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite mutex poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, collection, payload, updated_at
                 FROM ub_records
                 WHERE collection = ?1
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("SQLite prepare failed: {e}"))?;
        let rows = stmt
            .query_map(params![collection], |row| {
                Ok(StorageRecordDto {
                    id: row.get(0)?,
                    collection: row.get(1)?,
                    payload_json: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|e| format!("SQLite query failed: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("SQLite row decode failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn remove(&self, collection: &str, id: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite mutex poisoned".to_string())?;
        conn.execute(
            "DELETE FROM ub_records WHERE collection = ?1 AND id = ?2",
            params![collection, id],
        )
        .map_err(|e| format!("SQLite remove failed: {e}"))?;
        Ok(())
    }

    pub fn count(&self, collection: &str) -> Result<u64, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite mutex poisoned".to_string())?;
        let cnt: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ub_records WHERE collection = ?1",
                params![collection],
                |row| row.get(0),
            )
            .map_err(|e| format!("SQLite count failed: {e}"))?;
        Ok(cnt.max(0) as u64)
    }
}

#[tauri::command]
pub fn storage_put(
    state: State<'_, AppState>,
    collection: String,
    id: String,
    payload_json: String,
) -> Result<StorageRecordDto, String> {
    state.storage.put(&collection, &id, &payload_json)
}

#[tauri::command]
pub fn storage_get(
    state: State<'_, AppState>,
    collection: String,
    id: String,
) -> Result<Option<StorageRecordDto>, String> {
    state.storage.get(&collection, &id)
}

#[tauri::command]
pub fn storage_list(
    state: State<'_, AppState>,
    collection: String,
) -> Result<Vec<StorageRecordDto>, String> {
    state.storage.list(&collection)
}

#[tauri::command]
pub fn storage_remove(
    state: State<'_, AppState>,
    collection: String,
    id: String,
) -> Result<(), String> {
    state.storage.remove(&collection, &id)
}

#[tauri::command]
pub fn storage_count(state: State<'_, AppState>, collection: String) -> Result<u64, String> {
    state.storage.count(&collection)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_large_payload() {
        let store = SqliteStorage::open_in_memory().unwrap();
        let big = format!(r#"{{"text":"{}"}}"#, "中".repeat(100_000));
        let put = store.put("theater_sessions", "s1", &big).unwrap();
        assert_eq!(put.id, "s1");
        assert_eq!(store.count("theater_sessions").unwrap(), 1);
        let got = store.get("theater_sessions", "s1").unwrap().unwrap();
        assert_eq!(got.payload_json, big);
        store.put("theater_sessions", "s2", r#"{"ok":true}"#).unwrap();
        let list = store.list("theater_sessions").unwrap();
        assert_eq!(list.len(), 2);
        store.remove("theater_sessions", "s1").unwrap();
        assert!(store.get("theater_sessions", "s1").unwrap().is_none());
        assert_eq!(store.count("theater_sessions").unwrap(), 1);
    }

    #[test]
    fn disk_persistence_across_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("unbound_story.db");
        {
            let store = SqliteStorage::open(&db_path).unwrap();
            store.put("books", "b1", r#"{"title":"未完"}"#).unwrap();
        }
        {
            let store = SqliteStorage::open(&db_path).unwrap();
            let got = store.get("books", "b1").unwrap().unwrap();
            assert_eq!(got.payload_json, r#"{"title":"未完"}"#);
        }
    }
}
