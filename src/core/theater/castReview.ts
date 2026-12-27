/**
 * Stage 7B — AI Cast Review & Dynamic Bond Sync Engine (Pure TS).
 *
 * Clean TypeScript port of YueJing's `StoryCastReview.swift` & `StoryCharacterVisualSheet.mergeDetailed`:
 * - Uses structured AI reasoning (NOT brittle regex heuristics) to identify truly present
 *   interactive characters, filter out locations/body descriptions/pronouns/transient background extras,
 *   merge & upgrade true-name reveals against `knownCast`, update presence/departure, preserve
 *   player-locked appearance fields, and sync dynamic 6-tier favorability & bond shifts.
 * - Zero React/DOM/Capacitor/Three.js imports and zero arbitrary business caps.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import {
  applyCastBondShift,
  getCastFavorabilityTier,
  isFavorabilityTier,
  type FavorabilityTier,
} from './castBondLogic.js';
import {
  APPEARANCE_FIELDS,
  canSpeak,
  createCastDossier,
  updateCastAppearance,
  type CastAppearance,
  type CastDossier,
  type CastLifeStatus,
  type CastPresence,
} from './castDossier.js';
import { assistanceText } from './assistanceText.js';
import type { TheaterSession } from './sessionStore.js';

export type CastReviewImportance = 'major' | 'minor';

export interface CastReviewCandidate {
  id?: string;
  name: string;
  aliases: string[];
  importance: CastReviewImportance;
  present: boolean;
  lifeStatus?: CastLifeStatus;
  roleTag?: string;
  personality?: string;
  speakingStyle?: string;
  goal?: string;
  bio?: string;
  appearance: Partial<Pick<CastAppearance, 'hair' | 'eyes' | 'face' | 'build' | 'outfit' | 'props'>>;
  favorabilityTier?: FavorabilityTier;
  favorabilityImpression?: string;
  favorabilityReason?: string;
  evidence?: string;
}

export interface CastReviewResult {
  cast: CastReviewCandidate[];
}

export interface CastReviewBondChange {
  name: string;
  previousTier: FavorabilityTier;
  currentTier: FavorabilityTier;
  reason: string;
}

export interface ApplyCastReviewSummary {
  added: string[];
  updated: string[];
  departed: string[];
  bondShifts: CastReviewBondChange[];
}

const normalizeKey = (value: string) => value.trim().normalize('NFKC').toLowerCase();

const INVALID_NAME_PATTERNS = [
  /^(?:我|你|您|他|她|它|大家|我们|咱们|他们|她们|你们|众人|人群|旁人|周围|有人|一人|来人|男人|女人|对方|此人|那人|自己|玩家|主角|叙事者|旁白|谁|无人|所有人|无名氏|路人|路人甲|路人乙)$/i,
  /^(?:前门|后门|门口|门外|窗边|窗外|走廊|教室|客厅|房间|楼道|街道|远处|眼前|身后|旁边|一旁|四周|周围)$/,
  /[，。！？、；：“”‘’"'\n\r]/,
];

function isPlausibleCharacterName(name: string, protagonistNames: ReadonlySet<string>): boolean {
  const clean = name.trim();
  if (!clean) return false;
  if (protagonistNames.has(normalizeKey(clean))) return false;
  for (const re of INVALID_NAME_PATTERNS) {
    if (re.test(clean)) return false;
  }
  return true;
}

function normalizeLifeStatus(value: unknown): CastLifeStatus | undefined {
  if (
    value === 'alive' ||
    value === 'missing' ||
    value === 'rumoredDead' ||
    value === 'deceased' ||
    value === 'unknown'
  ) {
    return value;
  }
  return undefined;
}

function normalizeFavorabilityTier(value: unknown): FavorabilityTier | undefined {
  if (isFavorabilityTier(value)) return value;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toLowerCase();
  if (isFavorabilityTier(trimmed)) return trimmed;
  switch (trimmed) {
    case '敌对':
      return 'hostile';
    case '戒备':
      return 'wary';
    case '陌生':
      return 'stranger';
    case '友善':
      return 'friendly';
    case '信任':
      return 'trusted';
    case '亲密':
      return 'intimate';
    default:
      return undefined;
  }
}

export function buildCastReviewMessages(
  session: TheaterSession,
  options?: { maxRecentTurns?: number },
): PromptChatMessage[] {
  const recentLimit = Math.max(1, options?.maxRecentTurns ?? 4);
  const recentTurns = session.messages.slice(-recentLimit).map((turn, idx, arr) => ({
    turnSequence: session.messages.length - arr.length + idx + 1,
    role: turn.role,
    speaker: turn.name,
    text: assistanceText(turn.content),
  }));

  const knownCast = (session.castDossiers ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    aliases: c.aliases,
    roleTag: c.roleTag,
    presence: c.presence,
    lifeStatus: c.lifeStatus,
    favorabilityTier: getCastFavorabilityTier(c),
    favorabilityImpression: c.favorabilityImpression ?? '',
    appearanceCue: [c.appearance.hair, c.appearance.eyes, c.appearance.face, c.appearance.outfit]
      .filter(Boolean)
      .join('；'),
  }));

  const protagonistName = session.protagonistProfile?.name?.trim() || session.userName.trim() || '主角';

  const system = [
    '你是交互式小说的【AI 人物建档与动态羁绊审阅器】，负责对照最新剧情精准识别真正到场的人物、更新档案与评估对主角的好感羁绊变化。',
    '严格遵守以下铁律：',
    '1. 严禁误报：绝不把地点方位（如“前门”“走廊”）、身体部位或神态描写（如“一张略显圆润”“几双眼睛”）、代词/动作半句（如“你说话时目光平静”“周围众人”）、或仅顺口提及却未实际到场的人建为新人物。',
    '2. 区分重要度 importance：',
    '   - "major"：有名有姓的角色、与主角直接互动/对话/冲突/同行的角色、带有剧情伏笔或可能再次登场的角色（必须准确提取）。',
    '   - "minor"：仅一句带过、无姓名、无实质剧情推进的一次性背景工具人（如普通门卫、围观同学甲乙）。',
    '3. 不重复建档：核对输入中的 knownCast。若剧情中人物与已有角色是同一人，必须填入其 id；若是无名代称揭示了真名，name 填新真名并把旧称呼放进 aliases。绝对不要把主角本人放进 cast 数组。',
    '4. 在场与离场：本幕在场填 present: true；若 knownCast 中原本在场的角色明确离场、被支开或主角转场未随行，返回该角色并设 present: false。',
    '5. 忠于原文的精炼建档：只填写正文里已有明确依据或自然语境可确认的字段（roleTag/personality/speakingStyle/goal/bio 以及 appearance.hair/eyes/face/build/outfit/props），严禁编造原文未提的设定；没有依据的字段留空或省略。',
    '6. 动态好感羁绊评估：仅当本幕交互让某角色对主角态度产生变化或形成明确印象时，填写 favorabilityTier（只能是 hostile/wary/stranger/friendly/trusted/intimate 之一）、favorabilityImpression（简短当前印象）与 favorabilityReason（本幕变动依据）。态度未变则省略 favorabilityReason。',
    '7. 仅输出一个严格合法的 JSON 对象，不要输出任何解释或 Markdown 围栏外文字：',
    '{"cast":[{"id":"已有角色id或留空","name":"规范人名","aliases":[],"importance":"major","present":true,"lifeStatus":"alive","roleTag":"身份标签","personality":"","speakingStyle":"","goal":"","bio":"","appearance":{"hair":"","eyes":"","face":"","build":"","outfit":"","props":""},"favorabilityTier":"stranger","favorabilityImpression":"","favorabilityReason":"","evidence":"正文原句依据"}]}',
    '若本幕没有任何可建档或需更新的配角，返回 {"cast":[]}。',
  ].join('\n');

  const payload = {
    protagonist: {
      name: protagonistName,
      identity: session.protagonistProfile?.identity || session.persona || '',
    },
    knownCast,
    recentTurns,
  };

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

function extractJsonSlice(raw: string): string {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const objStart = cleaned.indexOf('{');
  const arrStart = cleaned.indexOf('[');
  if (objStart >= 0 && (arrStart < 0 || objStart < arrStart)) {
    const end = cleaned.lastIndexOf('}');
    if (end > objStart) return cleaned.slice(objStart, end + 1);
  }
  if (arrStart >= 0) {
    const end = cleaned.lastIndexOf(']');
    if (end > arrStart) return cleaned.slice(arrStart, end + 1);
  }
  return cleaned;
}

export function parseCastReviewJson(
  rawResponse: string,
  options?: { protagonistNames?: readonly string[] },
): CastReviewResult {
  const slice = extractJsonSlice(rawResponse);
  if (!slice) return { cast: [] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(slice);
  } catch {
    return { cast: [] };
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).cast)
      ? ((parsed as Record<string, unknown>).cast as unknown[])
      : [];

  const protagonistSet = new Set(
    (options?.protagonistNames ?? []).map((n) => normalizeKey(n)).filter(Boolean),
  );

  const cast: CastReviewCandidate[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!isPlausibleCharacterName(rawName, protagonistSet)) continue;

    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : undefined;
    const importance: CastReviewImportance =
      obj.importance === 'minor' ? 'minor' : 'major';
    const present = obj.present !== false;
    const aliases = Array.isArray(obj.aliases)
      ? obj.aliases
          .filter((a): a is string => typeof a === 'string')
          .map((a) => a.trim())
          .filter((a) => a && normalizeKey(a) !== normalizeKey(rawName))
      : [];

    const appRaw =
      obj.appearance && typeof obj.appearance === 'object'
        ? (obj.appearance as Record<string, unknown>)
        : {};
    const appearance: CastReviewCandidate['appearance'] = {};
    for (const field of APPEARANCE_FIELDS) {
      const val = appRaw[field] ?? obj[field];
      if (typeof val === 'string' && val.trim()) {
        appearance[field] = val.trim();
      }
    }

    const pickStr = (k: string) =>
      typeof obj[k] === 'string' && (obj[k] as string).trim()
        ? (obj[k] as string).trim()
        : undefined;

    cast.push({
      id: rawId,
      name: rawName,
      aliases,
      importance,
      present,
      lifeStatus: normalizeLifeStatus(obj.lifeStatus),
      roleTag: pickStr('roleTag'),
      personality: pickStr('personality'),
      speakingStyle: pickStr('speakingStyle'),
      goal: pickStr('goal'),
      bio: pickStr('bio'),
      appearance,
      favorabilityTier: normalizeFavorabilityTier(obj.favorabilityTier ?? obj.favorability_tier),
      favorabilityImpression: pickStr('favorabilityImpression') ?? pickStr('favorability_impression'),
      favorabilityReason: pickStr('favorabilityReason') ?? pickStr('favorability_reason'),
      evidence: pickStr('evidence'),
    });
  }

  return { cast };
}

function findMatchingCastIndex(
  roster: readonly CastDossier[],
  candidate: CastReviewCandidate,
): number {
  if (candidate.id) {
    const byId = roster.findIndex((p) => p.id === candidate.id);
    if (byId >= 0) return byId;
  }
  const targetKey = normalizeKey(candidate.name);
  const byName = roster.findIndex(
    (p) =>
      normalizeKey(p.name) === targetKey ||
      p.aliases.some((alias) => normalizeKey(alias) === targetKey),
  );
  if (byName >= 0) return byName;

  if (candidate.aliases.length > 0) {
    const aliasKeys = new Set(candidate.aliases.map(normalizeKey));
    const matches = roster
      .map((p, idx) => ({ p, idx }))
      .filter(
        ({ p }) =>
          aliasKeys.has(normalizeKey(p.name)) ||
          p.aliases.some((alias) => aliasKeys.has(normalizeKey(alias))),
      );
    if (matches.length === 1) return matches[0].idx;
  }

  return -1;
}

export function applyCastReviewResult(
  session: TheaterSession,
  result: CastReviewResult,
  options?: { turnIndex?: number; includeMinor?: boolean; now?: number },
): { nextSession: TheaterSession; summary: ApplyCastReviewSummary } {
  const includeMinor = options?.includeMinor === true;
  const turnIndex = options?.turnIndex ?? session.messages.length;
  const now = options?.now ?? Date.now();
  const roster = [...(session.castDossiers ?? [])];

  const summary: ApplyCastReviewSummary = {
    added: [],
    updated: [],
    departed: [],
    bondShifts: [],
  };

  for (const candidate of result.cast) {
    const matchIdx = findMatchingCastIndex(roster, candidate);

    // For brand-new characters, skip transient minor extras & already-absent names
    if (matchIdx < 0) {
      if (!includeMinor && candidate.importance === 'minor') continue;
      if (!candidate.present) continue;

      let created = createCastDossier({
        name: candidate.name,
        aliases: candidate.aliases,
        roleTag: candidate.roleTag,
        origin: 'story',
        presence: 'present',
        appearance: {
          ...candidate.appearance,
          locked: false,
        },
        bio: candidate.bio,
        personality: candidate.personality,
        speakingStyle: candidate.speakingStyle,
        goal: candidate.goal,
      });
      if (candidate.lifeStatus) {
        created = { ...created, lifeStatus: candidate.lifeStatus };
      }
      if (
        candidate.favorabilityTier ||
        candidate.favorabilityImpression ||
        candidate.favorabilityReason
      ) {
        const nextTier = candidate.favorabilityTier ?? 'stranger';
        created = applyCastBondShift(created, {
          nextTier,
          impression: candidate.favorabilityImpression,
          reason: candidate.favorabilityReason,
          turnIndex,
          now,
        });
        if (nextTier !== 'stranger' || candidate.favorabilityReason) {
          summary.bondShifts.push({
            name: created.name,
            previousTier: 'stranger',
            currentTier: nextTier,
            reason: candidate.favorabilityReason || candidate.favorabilityImpression || '初见建档',
          });
        }
      }
      roster.push(created);
      summary.added.push(created.name);
      continue;
    }

    // Update existing character in-place while strictly honoring appearance locks
    const existing = roster[matchIdx];
    let updated: CastDossier = existing;
    let changed = false;

    // Name reveal upgrade: preserve old name as alias
    if (normalizeKey(candidate.name) !== normalizeKey(existing.name)) {
      const mergedAliases = Array.from(
        new Set([existing.name, ...existing.aliases, ...candidate.aliases]),
      ).filter((a) => normalizeKey(a) !== normalizeKey(candidate.name));
      updated = { ...updated, name: candidate.name, aliases: mergedAliases };
      changed = true;
    } else if (candidate.aliases.length > 0) {
      const existingKeys = new Set([normalizeKey(existing.name), ...existing.aliases.map(normalizeKey)]);
      const newAliases = candidate.aliases.filter((a) => !existingKeys.has(normalizeKey(a)));
      if (newAliases.length > 0) {
        updated = { ...updated, aliases: [...updated.aliases, ...newAliases] };
        changed = true;
      }
    }

    const nextPresence: CastPresence = candidate.present ? 'present' : 'away';
    if (updated.presence !== nextPresence) {
      updated = { ...updated, presence: nextPresence };
      changed = true;
      if (nextPresence === 'away') {
        summary.departed.push(updated.name);
      }
    }

    if (candidate.lifeStatus && candidate.lifeStatus !== updated.lifeStatus) {
      updated = { ...updated, lifeStatus: candidate.lifeStatus };
      changed = true;
    }

    const fillIfPresent = (
      field: 'roleTag' | 'personality' | 'speakingStyle' | 'goal' | 'bio',
      incoming: string | undefined,
    ) => {
      if (!incoming) return;
      const currentVal = (updated[field] ?? '').trim();
      if (currentVal !== incoming) {
        updated = { ...updated, [field]: incoming };
        changed = true;
      }
    };
    fillIfPresent('roleTag', candidate.roleTag);
    fillIfPresent('personality', candidate.personality);
    fillIfPresent('speakingStyle', candidate.speakingStyle);
    fillIfPresent('goal', candidate.goal);
    fillIfPresent('bio', candidate.bio);

    if (Object.keys(candidate.appearance).length > 0) {
      const afterAppearance = updateCastAppearance(updated, candidate.appearance, false);
      if (JSON.stringify(afterAppearance.appearance) !== JSON.stringify(updated.appearance)) {
        updated = afterAppearance;
        changed = true;
      }
    }

    // Dynamic favorability & bond shift
    if (
      candidate.favorabilityTier ||
      candidate.favorabilityImpression ||
      candidate.favorabilityReason
    ) {
      const prevTier = getCastFavorabilityTier(updated);
      const nextTier = candidate.favorabilityTier ?? prevTier;
      const afterBond = applyCastBondShift(updated, {
        nextTier,
        impression: candidate.favorabilityImpression,
        reason: candidate.favorabilityReason,
        turnIndex,
        now,
      });
      if (afterBond !== updated) {
        updated = afterBond;
        changed = true;
        if (prevTier !== nextTier || candidate.favorabilityReason) {
          summary.bondShifts.push({
            name: updated.name,
            previousTier: prevTier,
            currentTier: nextTier,
            reason: candidate.favorabilityReason || candidate.favorabilityImpression || '关系更新',
          });
        }
      }
    }

    if (changed) {
      updated = { ...updated, updatedAt: now };
      roster[matchIdx] = updated;
      summary.updated.push(updated.name);
    }
  }

  const activeSpeaker = roster.find((p) => p.id === session.activeSpeakerCastId);
  const activeSpeakerCastId = activeSpeaker && canSpeak(activeSpeaker) ? activeSpeaker.id : null;

  return {
    nextSession: {
      ...session,
      castDossiers: roster,
      activeSpeakerCastId,
    },
    summary,
  };
}

export function formatCastReviewSummaryMessage(summary: ApplyCastReviewSummary): string {
  const parts: string[] = [];
  if (summary.added.length > 0) parts.push(`新建 ${summary.added.join('、')}`);
  if (summary.updated.length > 0) parts.push(`更新 ${summary.updated.join('、')}`);
  if (summary.bondShifts.length > 0) parts.push(`羁绊变动 ${summary.bondShifts.length} 人`);
  if (parts.length === 0) return 'AI 审阅完成，本幕暂无新增人物或羁绊变化。';
  return `AI 人物审阅完成：${parts.join(' · ')}。`;
}
