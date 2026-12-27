use crate::vault::NativeVault;
use crate::AppState;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT_ENCODING};
use reqwest::{redirect::Policy, Client, Method};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Notify;
use url::Url;

pub const EVENT_STREAM_OPEN: &str = "unbound://stream-open";
pub const EVENT_STREAM_CHUNK: &str = "unbound://stream-chunk";
pub const EVENT_STREAM_DONE: &str = "unbound://stream-done";
pub const EVENT_STREAM_ERROR: &str = "unbound://stream-error";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStreamRequest {
    pub stream_id: String,
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<String>,
    pub request_encoding: Option<String>,
    pub response_encoding: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamOpenEvent {
    stream_id: String,
    status: u16,
    headers: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamChunkEvent {
    stream_id: String,
    chunk: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamDoneEvent {
    stream_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamErrorEvent {
    stream_id: String,
    message: String,
}

struct ActiveStream {
    cancelled: AtomicBool,
    finished: AtomicBool,
    notify: Notify,
}

impl ActiveStream {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }
}

pub struct NativeHttpStream {
    client: Client,
    vault: Arc<NativeVault>,
    active: Arc<Mutex<HashMap<String, Arc<ActiveStream>>>>,
}

/// Splits out any incomplete trailing UTF-8 sequence (1..=3 bytes) so multi-byte
/// CJK characters split across network packets never decode into replacement chars.
pub fn split_complete_utf8_prefix(bytes: &[u8]) -> (&[u8], &[u8]) {
    let count = bytes.len();
    if count == 0 {
        return (&[], &[]);
    }
    let max_lookback = count.min(3);
    for back in 1..=max_lookback {
        let idx = count - back;
        let b = bytes[idx];
        if (b & 0x80) == 0x00 {
            return (bytes, &[]);
        }
        if (b & 0xC0) == 0xC0 {
            let expected_len = if (b & 0xE0) == 0xC0 {
                2
            } else if (b & 0xF0) == 0xE0 {
                3
            } else if (b & 0xF8) == 0xF0 {
                4
            } else {
                return (bytes, &[]);
            };
            if back < expected_len {
                return (&bytes[..idx], &bytes[idx..]);
            }
            return (bytes, &[]);
        }
    }
    (bytes, &[])
}

fn emit_done_once(app: &AppHandle, stream_id: &str, entry: &ActiveStream) {
    if entry
        .finished
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        let _ = app.emit(
            EVENT_STREAM_DONE,
            StreamDoneEvent {
                stream_id: stream_id.to_string(),
            },
        );
    }
}

fn emit_error_once(app: &AppHandle, stream_id: &str, entry: &ActiveStream, message: String) {
    if entry
        .finished
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        let _ = app.emit(
            EVENT_STREAM_ERROR,
            StreamErrorEvent {
                stream_id: stream_id.to_string(),
                message,
            },
        );
    }
}

impl NativeHttpStream {
    pub fn new(vault: Arc<NativeVault>) -> Result<Self, String> {
        let client = Client::builder()
            .redirect(Policy::none())
            .build()
            .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;
        Ok(Self {
            client,
            vault,
            active: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn abort(&self, app: &AppHandle, stream_id: &str) {
        let removed = self
            .active
            .lock()
            .ok()
            .and_then(|mut map| map.remove(stream_id));
        if let Some(entry) = removed {
            entry.cancelled.store(true, Ordering::SeqCst);
            entry.notify.notify_waiters();
            emit_done_once(app, stream_id, &entry);
        }
    }

    pub fn start(
        &self,
        app: AppHandle,
        req: NativeStreamRequest,
    ) -> Result<String, String> {
        if req.stream_id.is_empty() {
            return Err("Missing streamId".to_string());
        }
        let parsed = Url::parse(&req.url).map_err(|_| "Invalid url".to_string())?;
        let scheme = parsed.scheme().to_ascii_lowercase();
        if (scheme != "http" && scheme != "https")
            || parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err("Invalid url".to_string());
        }
        let method_str = req.method.unwrap_or_else(|| "GET".to_string()).to_uppercase();
        let method = Method::from_bytes(method_str.as_bytes())
            .map_err(|_| format!("Invalid HTTP method: {method_str}"))?;

        let mut header_map = HeaderMap::new();
        let mut has_accept_encoding = false;
        if let Some(headers) = req.headers {
            for (k, v) in headers {
                if k.eq_ignore_ascii_case("accept-encoding") {
                    has_accept_encoding = true;
                }
                let resolved = self.vault.resolve_header_vault_refs(&k, &v, &parsed)?;
                let h_name = HeaderName::from_bytes(k.as_bytes())
                    .map_err(|_| format!("Invalid header name: {k}"))?;
                let h_val = HeaderValue::from_str(&resolved)
                    .map_err(|_| format!("Invalid header value for {k}"))?;
                header_map.insert(h_name, h_val);
            }
        }
        if !has_accept_encoding {
            header_map.insert(ACCEPT_ENCODING, HeaderValue::from_static("identity"));
        }

        let request_base64 = req
            .request_encoding
            .as_deref()
            .is_some_and(|e| e.eq_ignore_ascii_case("base64"));
        let encode_base64 = req
            .response_encoding
            .as_deref()
            .is_some_and(|e| e.eq_ignore_ascii_case("base64"));
        let timeout_ms = req.timeout_ms.unwrap_or(300_000).max(5_000);
        let stream_id = req.stream_id;
        let body_bytes: Option<Vec<u8>> = if let Some(b) = req.body {
            if method != Method::GET && method != Method::HEAD {
                if request_base64 {
                    Some(
                        BASE64
                            .decode(b.trim())
                            .map_err(|_| "Invalid base64 request body".to_string())?,
                    )
                } else {
                    Some(b.into_bytes())
                }
            } else {
                None
            }
        } else {
            None
        };

        let entry = Arc::new(ActiveStream::new());
        {
            let mut guard = self
                .active
                .lock()
                .map_err(|_| "HTTP stream mutex poisoned".to_string())?;
            if guard.contains_key(&stream_id) {
                return Err("Duplicate stream".to_string());
            }
            guard.insert(stream_id.clone(), Arc::clone(&entry));
        }

        let client = self.client.clone();
        let active_map = Arc::clone(&self.active);
        let sid = stream_id.clone();

        tauri::async_runtime::spawn(async move {
            let mut builder = client
                .request(method.clone(), parsed)
                .headers(header_map)
                .timeout(Duration::from_millis(timeout_ms));
            if let Some(bytes) = body_bytes {
                builder = builder.body(bytes);
            }

            let resp_result = tokio::select! {
                _ = entry.notify.notified() => {
                    if let Ok(mut g) = active_map.lock() { g.remove(&sid); }
                    emit_done_once(&app, &sid, &entry);
                    return;
                }
                res = builder.send() => res,
            };

            let response = match resp_result {
                Ok(r) => r,
                Err(e) => {
                    if let Ok(mut g) = active_map.lock() { g.remove(&sid); }
                    if entry.cancelled.load(Ordering::SeqCst) {
                        emit_done_once(&app, &sid, &entry);
                    } else {
                        emit_error_once(
                            &app,
                            &sid,
                            &entry,
                            format!("Transport error: {}", e.without_url()),
                        );
                    }
                    return;
                }
            };

            let status = response.status().as_u16();
            let mut resp_headers = HashMap::new();
            for (k, v) in response.headers().iter() {
                if let Ok(vs) = v.to_str() {
                    resp_headers
                        .entry(k.as_str().to_ascii_lowercase())
                        .and_modify(|existing: &mut String| {
                            existing.push_str(", ");
                            existing.push_str(vs);
                        })
                        .or_insert_with(|| vs.to_string());
                }
            }

            if !entry.cancelled.load(Ordering::SeqCst) && !entry.finished.load(Ordering::SeqCst) {
                let _ = app.emit(
                    EVENT_STREAM_OPEN,
                    StreamOpenEvent {
                        stream_id: sid.clone(),
                        status,
                        headers: resp_headers,
                    },
                );
            }

            let mut byte_stream = response.bytes_stream();
            let mut carry: Vec<u8> = Vec::new();

            loop {
                let next_chunk = tokio::select! {
                    _ = entry.notify.notified() => break,
                    item = byte_stream.next() => item,
                };
                let Some(item) = next_chunk else {
                    break;
                };
                let bytes = match item {
                    Ok(b) => b,
                    Err(e) => {
                        if let Ok(mut g) = active_map.lock() { g.remove(&sid); }
                        if entry.cancelled.load(Ordering::SeqCst) {
                            emit_done_once(&app, &sid, &entry);
                        } else {
                            emit_error_once(
                                &app,
                                &sid,
                                &entry,
                                format!("Transport error: {}", e.without_url()),
                            );
                        }
                        return;
                    }
                };
                if bytes.is_empty() || entry.cancelled.load(Ordering::SeqCst) {
                    continue;
                }
                carry.extend_from_slice(&bytes);
                if encode_base64 {
                    let usable = (carry.len() / 3) * 3;
                    if usable > 0 {
                        let encoded = BASE64.encode(&carry[..usable]);
                        let _ = app.emit(
                            EVENT_STREAM_CHUNK,
                            StreamChunkEvent {
                                stream_id: sid.clone(),
                                chunk: encoded,
                            },
                        );
                        carry.drain(..usable);
                    }
                } else {
                    let (complete, remainder) = split_complete_utf8_prefix(&carry);
                    if !complete.is_empty() {
                        let text = String::from_utf8_lossy(complete).into_owned();
                        let _ = app.emit(
                            EVENT_STREAM_CHUNK,
                            StreamChunkEvent {
                                stream_id: sid.clone(),
                                chunk: text,
                            },
                        );
                    }
                    let rem_vec = remainder.to_vec();
                    carry = rem_vec;
                }
            }

            if !entry.cancelled.load(Ordering::SeqCst)
                && !entry.finished.load(Ordering::SeqCst)
                && !carry.is_empty()
            {
                let tail = if encode_base64 {
                    BASE64.encode(&carry)
                } else {
                    String::from_utf8_lossy(&carry).into_owned()
                };
                let _ = app.emit(
                    EVENT_STREAM_CHUNK,
                    StreamChunkEvent {
                        stream_id: sid.clone(),
                        chunk: tail,
                    },
                );
            }

            if let Ok(mut g) = active_map.lock() {
                g.remove(&sid);
            }
            emit_done_once(&app, &sid, &entry);
        });

        Ok(stream_id)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamStartResult {
    pub stream_id: String,
}

#[tauri::command]
pub fn http_start_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    request: NativeStreamRequest,
) -> Result<StreamStartResult, String> {
    let stream_id = state.http.start(app, request)?;
    Ok(StreamStartResult { stream_id })
}

#[tauri::command]
pub fn http_abort_stream(app: AppHandle, state: State<'_, AppState>, stream_id: String) {
    state.http.abort(&app, &stream_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_incomplete_utf8_cjk_sequences() {
        let word = "未完".as_bytes(); // 6 bytes: [230, 156, 170, 229, 174, 140]
        assert_eq!(word.len(), 6);
        let (c1, r1) = split_complete_utf8_prefix(&word[..4]);
        assert_eq!(std::str::from_utf8(c1).unwrap(), "未");
        assert_eq!(r1, &word[3..4]);

        let (c2, r2) = split_complete_utf8_prefix(&word[..5]);
        assert_eq!(std::str::from_utf8(c2).unwrap(), "未");
        assert_eq!(r2, &word[3..5]);

        let (c3, r3) = split_complete_utf8_prefix(word);
        assert_eq!(std::str::from_utf8(c3).unwrap(), "未完");
        assert!(r3.is_empty());

        let ascii = b"hello";
        let (ca, ra) = split_complete_utf8_prefix(ascii);
        assert_eq!(ca, ascii);
        assert!(ra.is_empty());
    }
}
