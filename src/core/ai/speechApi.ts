/**
 * OpenAI-Compatible Custom Speech (TTS) API Client & Settings Store (Stage 7C).
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero arbitrary caps).
 * - Replaces legacy mechanical system narration queues with a clean OpenAI-compatible
 *   `/v1/audio/speech` protocol supporting `gpt-4o-mini-tts`, `tts-1`, Fish Audio,
 *   SiliconFlow, local CosyVoice, and any custom endpoint.
 * - Routes over `StreamHttpPort` with `responseEncoding: 'base64'` (`UnboundBridge` native
 *   channel on iOS/Android, `/__dev_proxy` on Windows dev) to bypass CORS and support LAN HTTP.
 * - Credentials stay strictly inside `SecretVaultPort` (Keychain/KeyStore).
 * - Supports per-character voice binding (`castVoiceMap`) and optional system-speech fallback
 *   ONLY when no custom TTS route is configured.
 */

import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { isCleartextApproved, normalizeEndpointUrl } from '@core/net/endpointPolicy.js';
import type { StoragePort, StreamHttpHandle, StreamHttpPort } from '@core/ports/index.js';

export type TtsResponseFormat = 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm';

export const TTS_RESPONSE_FORMATS: readonly {
  value: TtsResponseFormat;
  label: string;
  mime: string;
}[] = [
  { value: 'mp3', label: 'MP3（最通用）', mime: 'audio/mpeg' },
  { value: 'wav', label: 'WAV（无损低延迟）', mime: 'audio/wav' },
  { value: 'opus', label: 'Opus（高压缩）', mime: 'audio/ogg' },
  { value: 'aac', label: 'AAC', mime: 'audio/aac' },
  { value: 'flac', label: 'FLAC', mime: 'audio/flac' },
];

export const BUILTIN_OPENAI_TTS_VOICES: readonly { id: string; label: string }[] = [
  { id: 'alloy', label: 'Alloy · 中性均衡' },
  { id: 'ash', label: 'Ash · 沉稳低音' },
  { id: 'ballad', label: 'Ballad · 抒情叙事' },
  { id: 'coral', label: 'Coral · 温暖明朗' },
  { id: 'echo', label: 'Echo · 清朗男声' },
  { id: 'fable', label: 'Fable · 故事旁白' },
  { id: 'nova', label: 'Nova · 清脆女声' },
  { id: 'onyx', label: 'Onyx · 深沉磁性' },
  { id: 'sage', label: 'Sage · 冷静知性' },
  { id: 'shimmer', label: 'Shimmer · 轻柔空灵' },
  { id: 'verse', label: 'Verse · 戏剧朗诵' },
];

export interface CastVoiceBinding {
  voice: string;
  speed?: number;
  instructions?: string;
}

export interface TtsVoiceSettings {
  routeProfileId: string | null;
  defaultVoice: string;
  speed: number;
  responseFormat: TtsResponseFormat;
  instructions: string;
  /** Used ONLY when no custom TTS route is configured; never silently downgrades a failed API call. */
  fallbackToSystemSpeech: boolean;
  /** Optional per-character voice binding keyed by castId or character name. */
  castVoiceMap: Record<string, CastVoiceBinding>;
}

export const DEFAULT_TTS_SETTINGS: TtsVoiceSettings = {
  routeProfileId: null,
  defaultVoice: 'alloy',
  speed: 1.0,
  responseFormat: 'mp3',
  instructions: '',
  fallbackToSystemSpeech: true,
  castVoiceMap: {},
};

export class SpeechApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly dispatched = false,
  ) {
    super(message);
    this.name = 'SpeechApiError';
  }
}

export function deriveOpenAISpeechUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (/\/audio\/speech$/i.test(clean)) return clean;
  if (/\/chat\/completions$/i.test(clean)) {
    return clean.replace(/\/chat\/completions$/i, '/audio/speech');
  }
  if (/\/v\d+$/i.test(clean)) return `${clean}/audio/speech`;
  return `${clean}/v1/audio/speech`;
}

export function resolveTtsProfile(
  profiles: readonly ModelProfile[],
  routeProfileId: string | null | undefined,
): ModelProfile | null {
  const route = routeProfileId
    ? profiles.find((p) => p.id === routeProfileId && p.purpose === 'tts')
    : profiles.find((p) => p.purpose === 'tts' && p.enabled);
  return route && route.enabled && route.provider === 'openai' && route.model.trim()
    ? route
    : null;
}

export function resolveVoiceForSpeaker(
  settings: TtsVoiceSettings,
  speakerCastId?: string | null,
  speakerName?: string | null,
): { voice: string; speed: number; instructions: string } {
  const byId = speakerCastId ? settings.castVoiceMap[speakerCastId] : undefined;
  const byName =
    !byId && speakerName ? settings.castVoiceMap[speakerName.trim()] : undefined;
  const binding = byId ?? byName;
  const voice = binding?.voice?.trim() || settings.defaultVoice.trim() || 'alloy';
  const rawSpeed = binding?.speed ?? settings.speed;
  const speed = Number.isFinite(rawSpeed) ? Math.max(0.25, Math.min(4.0, rawSpeed)) : 1.0;
  const instructions =
    binding?.instructions !== undefined
      ? binding.instructions.trim()
      : settings.instructions.trim();
  return { voice, speed, instructions };
}

export function buildOpenAISpeechRequestBody(params: {
  model: string;
  input: string;
  voice: string;
  speed?: number;
  responseFormat?: TtsResponseFormat;
  instructions?: string;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: params.model.trim(),
    input: params.input,
    voice: params.voice.trim() || 'alloy',
    response_format: params.responseFormat ?? 'mp3',
  };
  if (params.speed !== undefined && Number.isFinite(params.speed)) {
    body.speed = Number(Math.max(0.25, Math.min(4.0, params.speed)).toFixed(2));
  }
  const inst = params.instructions?.trim();
  if (inst) {
    body.instructions = inst;
  }
  return body;
}

// Pure-TS Base64 decoder (no Buffer / atob dependency).
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_ALPHABET.length; i += 1) {
  B64_TABLE[B64_ALPHABET.charCodeAt(i)] = i;
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  const stripped = clean.replace(/=+$/, '');
  if (stripped.length % 4 === 1) {
    throw new SpeechApiError('音频数据编码不完整，请检查语音服务响应。');
  }
  const out = new Uint8Array(Math.floor((stripped.length * 3) / 4));
  let bits = 0;
  let carry = 0;
  let pos = 0;
  for (let i = 0; i < stripped.length; i += 1) {
    const code = stripped.charCodeAt(i);
    const val = code < 128 ? B64_TABLE[code] : -1;
    if (val < 0) {
      throw new SpeechApiError('语音服务返回了非预期音频字节，请检查模型与格式。');
    }
    carry = (carry << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[pos++] = (carry >>> bits) & 0xff;
    }
  }
  return out;
}

export function detectAudioMimeType(
  bytes: Uint8Array,
  fallbackFormat: TtsResponseFormat = 'mp3',
  headerContentType?: string,
): string {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return 'audio/wav';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return 'audio/ogg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x66 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x61 &&
    bytes[3] === 0x43
  ) {
    return 'audio/flac';
  }
  if (
    (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return 'audio/mpeg';
  }
  const cleanHeader = headerContentType?.split(';')[0]?.trim().toLowerCase();
  if (cleanHeader && cleanHeader.startsWith('audio/')) {
    return cleanHeader;
  }
  const matched = TTS_RESPONSE_FORMATS.find((f) => f.value === fallbackFormat);
  return matched?.mime ?? 'audio/mpeg';
}

export async function synthesizeSpeechBytes(options: {
  http: StreamHttpPort;
  profile: ModelProfile;
  apiKey: string | null;
  input: string;
  voice: string;
  speed?: number;
  responseFormat?: TtsResponseFormat;
  instructions?: string;
  onHandle?: (handle: StreamHttpHandle) => void;
  current?: () => boolean;
}): Promise<{ bytes: Uint8Array; mimeType: string; status: number }> {
  const { http, profile, apiKey, input, voice, speed, responseFormat = 'mp3', instructions } =
    options;
  const cleanText = input.trim();
  if (!cleanText) {
    throw new SpeechApiError('本幕没有可朗读的可见正文。');
  }
  const norm = normalizeEndpointUrl(profile.baseUrl);
  if (!norm.ok) throw new SpeechApiError(norm.message);
  if (!profile.enabled || profile.provider !== 'openai' || !profile.model.trim()) {
    throw new SpeechApiError('请选择已启用的 OpenAI 兼容语音（TTS）路线。');
  }
  if (!isCleartextApproved(norm.endpoint, profile.approvedCleartextBaseUrl)) {
    throw new SpeechApiError('请在模型路由中核对并确认这条明文 HTTP 语音地址。');
  }

  const url = deriveOpenAISpeechUrl(norm.endpoint.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'audio/*, application/octet-stream',
  };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  const payload = buildOpenAISpeechRequestBody({
    model: profile.model,
    input: cleanText,
    voice,
    speed,
    responseFormat,
    instructions,
  });

  let status = 0;
  let contentType = '';
  let b64Chunks = '';
  let transportError: Error | null = null;

  if (options.current && !options.current()) {
    throw new SpeechApiError('语音合成已取消。');
  }

  const handle = await http.startStream(
    {
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      responseEncoding: 'base64',
      timeoutMs: 90_000,
    },
    {
      onOpen: (ev) => {
        status = ev.status;
        contentType = ev.headers['content-type'] ?? '';
      },
      onChunk: (chunk) => {
        if (!options.current || options.current()) {
          b64Chunks += chunk;
        }
      },
      onError: (err) => {
        transportError = err;
      },
    },
  );
  options.onHandle?.(handle);

  if (options.current && !options.current()) {
    await handle.abort().catch(() => undefined);
    throw new SpeechApiError('语音合成已取消。', status, true);
  }

  await handle.completed;
  if (options.current && !options.current()) {
    throw new SpeechApiError('语音合成已取消。', status, true);
  }
  if (transportError) {
    throw new SpeechApiError('语音合成连接中断，请检查网络或服务地址。', status, true);
  }
  if (status === 401 || status === 403) {
    throw new SpeechApiError(`语音服务认证失败（HTTP ${status}），请检查独立密钥。`, status, true);
  }
  if (status < 200 || status >= 300) {
    throw new SpeechApiError(
      `语音合成失败（HTTP ${status}），请检查模型名、音色 ID 与音频格式。`,
      status,
      true,
    );
  }

  const bytes = decodeBase64Bytes(b64Chunks);
  if (bytes.byteLength === 0) {
    throw new SpeechApiError('语音服务返回了空音频，请检查端点与音色参数。', status, true);
  }

  // Reject JSON error payloads mistakenly returned with HTTP 200
  if (
    contentType.toLowerCase().includes('application/json') ||
    (bytes[0] === 0x7b && bytes[bytes.length - 1] === 0x7d)
  ) {
    throw new SpeechApiError('语音接口返回了 JSON 而非音频流，请核对 /audio/speech 端点。', status, true);
  }

  return {
    bytes,
    mimeType: detectAudioMimeType(bytes, responseFormat, contentType),
    status,
  };
}

export function normalizeTtsSettings(raw: unknown): TtsVoiceSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TTS_SETTINGS, castVoiceMap: {} };
  const obj = raw as Record<string, unknown>;
  const validFormat = TTS_RESPONSE_FORMATS.some((f) => f.value === obj.responseFormat)
    ? (obj.responseFormat as TtsResponseFormat)
    : DEFAULT_TTS_SETTINGS.responseFormat;
  const speed =
    typeof obj.speed === 'number' && Number.isFinite(obj.speed)
      ? Math.max(0.25, Math.min(4.0, obj.speed))
      : DEFAULT_TTS_SETTINGS.speed;
  const castVoiceMap: Record<string, CastVoiceBinding> = {};
  if (obj.castVoiceMap && typeof obj.castVoiceMap === 'object' && !Array.isArray(obj.castVoiceMap)) {
    for (const [k, v] of Object.entries(obj.castVoiceMap as Record<string, unknown>)) {
      if (!k.trim() || !v || typeof v !== 'object') continue;
      const item = v as Record<string, unknown>;
      if (typeof item.voice !== 'string' || !item.voice.trim()) continue;
      castVoiceMap[k] = {
        voice: item.voice.trim(),
        ...(typeof item.speed === 'number' && Number.isFinite(item.speed)
          ? { speed: Math.max(0.25, Math.min(4.0, item.speed)) }
          : {}),
        ...(typeof item.instructions === 'string' && item.instructions.trim()
          ? { instructions: item.instructions.trim() }
          : {}),
      };
    }
  }
  return {
    routeProfileId:
      typeof obj.routeProfileId === 'string' && obj.routeProfileId.trim()
        ? obj.routeProfileId.trim()
        : null,
    defaultVoice:
      typeof obj.defaultVoice === 'string' && obj.defaultVoice.trim()
        ? obj.defaultVoice.trim()
        : DEFAULT_TTS_SETTINGS.defaultVoice,
    speed,
    responseFormat: validFormat,
    instructions: typeof obj.instructions === 'string' ? obj.instructions : '',
    fallbackToSystemSpeech:
      typeof obj.fallbackToSystemSpeech === 'boolean'
        ? obj.fallbackToSystemSpeech
        : DEFAULT_TTS_SETTINGS.fallbackToSystemSpeech,
    castVoiceMap,
  };
}

const SETTINGS_COL = 'settings';
const TTS_SETTINGS_ID = 'tts_settings_v1';

export class TtsSettingsStore {
  constructor(private readonly storage: StoragePort) {}

  async load(): Promise<TtsVoiceSettings> {
    const rec = await this.storage.get(SETTINGS_COL, TTS_SETTINGS_ID);
    return normalizeTtsSettings(rec?.payload);
  }

  async save(settings: TtsVoiceSettings): Promise<TtsVoiceSettings> {
    const normalized = normalizeTtsSettings(settings);
    await this.storage.put(
      SETTINGS_COL,
      TTS_SETTINGS_ID,
      normalized as unknown as Record<string, unknown>,
    );
    return normalized;
  }
}
