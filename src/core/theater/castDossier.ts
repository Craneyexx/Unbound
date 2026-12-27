/**
 * Universal-Worldview Cast Dossier, Anti-OOC Appearance/Outfit Lock & Relationship Web.
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero genre bias, zero arbitrary caps).
 * - Adapts seamlessly to any genre (cultivation, western fantasy, urban, sci-fi, romance).
 * - Per-field locks inherit the older all-or-nothing setting until explicitly edited.
 * - Supports Roleplay / Dialogue / Observe interaction modes (aligned with YueJing StoryCast).
 */
import type { TheaterSession } from './sessionStore.js';
import {
  FAVORABILITY_TIER_META,
  formatCastBondPromptLine,
  getCastFavorabilityTier,
  type FavorabilityShiftRecord,
  type FavorabilityTier,
} from './castBondLogic.js';
import type {
  CharacterAbilityEntry,
  CharacterConditionEntry,
  EarnedTraitEntry,
  InventoryItemEntry,
} from './progressionEngine.js';

export type StoryInteractionMode = 'roleplay' | 'dialogue' | 'observe';

export type CastOrigin = 'player' | 'canon' | 'card' | 'worldbook' | 'story';

export type CastLifeStatus = 'unknown' | 'alive' | 'missing' | 'rumoredDead' | 'deceased';

export type CastPresence = 'unknown' | 'present' | 'away' | 'longAbsent';

export const APPEARANCE_LABELS = {
  hair: '发色与发型',
  eyes: '眼眸',
  build: '身形',
  face: '容貌特征',
  outfit: '当前穿搭',
  props: '随身物件',
};

export type CastAppearanceField = keyof typeof APPEARANCE_LABELS;
export const APPEARANCE_FIELDS = Object.keys(APPEARANCE_LABELS) as CastAppearanceField[];

export interface CastAppearance {
  hair: string;
  eyes: string;
  face: string;
  build: string;
  outfit: string;
  props: string;
  /** When true, automatic updates or image directors may NOT alter established traits/outfit. */
  locked: boolean;
  /** Legacy saves only have `locked`. After individual edits, each field has its own lock. */
  fieldLocks?: Partial<Record<CastAppearanceField, boolean>>;
}

export interface CastRelationship {
  id: string;
  targetName: string;
  targetCastId?: string | null;
  label: string;
  trust?: string;
  note: string;
}

export type CastHearingSource = 'witnessed' | 'told' | 'inferred';

export const CAST_HEARING_SOURCE_LABELS: Record<CastHearingSource, string> = {
  witnessed: '亲历',
  told: '听闻',
  inferred: '推测',
};

export interface CastHearingEntry {
  id: string;
  actNumber?: number | null;
  source: CastHearingSource;
  fact: string;
  createdAt: number;
}

export interface CastDossier {
  id: string;
  name: string;
  aliases: string[];
  roleTag: string;
  origin: CastOrigin;
  lifeStatus: CastLifeStatus;
  presence: CastPresence;
  appearance: CastAppearance;
  bio: string;
  personality?: string;
  speakingStyle?: string;
  goal?: string;
  knowledgeBoundary?: string;
  knownFacts: string[];
  /** Per-act hearing & knowledge ledger for strict anti-omniscience tracking. */
  hearingLog?: CastHearingEntry[];
  /** Relative FilePort path in Directory.Data for character portrait (定妆照). */
  portraitFilePath?: string | null;
  relationships: CastRelationship[];
  /** Stage 7B: Dynamic favorability tier & chronological bond history (branch-isolated). */
  favorabilityTier?: FavorabilityTier;
  favorabilityImpression?: string;
  favorabilityReason?: string;
  favorabilityUpdatedAtTurn?: number;
  bondHistory?: FavorabilityShiftRecord[];
  /** Homomorphic companion growth & notable items (optional, backward-compatible). */
  realm?: string;
  realmNote?: string;
  abilities?: CharacterAbilityEntry[];
  traits?: EarnedTraitEntry[];
  conditions?: CharacterConditionEntry[];
  notableItems?: InventoryItemEntry[];
  updatedAt: number;
}

export const INTERACTION_MODE_META: Record<
  StoryInteractionMode,
  { title: string; guidance: string }
> = {
  roleplay: {
    title: '扮演',
    guidance:
      '玩家扮演自己的角色。描写场景、其他人物与行动结果，玩家的决定与发言由本人作出，不代玩家越权决策。',
  },
  dialogue: {
    title: '对话',
    guidance: '以当前在场人物的口吻直接回应，保持人物性格与认知边界，给玩家留出接话空间。',
  },
  observe: {
    title: '旁观',
    guidance:
      '玩家在场外旁观并给出导演提示。不要把导演提示当作人物台词，也不要将玩家强行写入场景。',
  },
};

export const LIFE_STATUS_LABELS: Record<CastLifeStatus, string> = {
  unknown: '生死未明',
  alive: '健在',
  missing: '失踪',
  rumoredDead: '传闻身死',
  deceased: '确认离世',
};

export const PRESENCE_LABELS: Record<CastPresence, string> = {
  unknown: '未知',
  present: '在场',
  away: '离场',
  longAbsent: '长期未见',
};

export function isAppearanceLocked(app: CastAppearance, field: CastAppearanceField): boolean {
  return app.fieldLocks?.[field] ?? app.locked;
}

export function describeAppearanceLock(app: CastAppearance): string {
  const locked = APPEARANCE_FIELDS.filter((key) => isAppearanceLocked(app, key));
  if (!locked.length) return '';
  const names =
    locked.length === APPEARANCE_FIELDS.length
      ? ''
      : locked.map((key) => APPEARANCE_LABELS[key]).join('、');
  return '已锁定' + names + '，严禁擅改';
}

/** Keep `locked` meaningful for readers of older archives while preserving every separate lock. */
function withAppearanceLocks(
  previous: CastAppearance,
  patch: Pick<Partial<CastAppearance>, 'locked' | 'fieldLocks'>,
): CastAppearance {
  if (!patch.fieldLocks && patch.locked === undefined) return previous;
  const fieldLocks: CastAppearance['fieldLocks'] = { ...previous.fieldLocks };
  for (const field of APPEARANCE_FIELDS) {
    fieldLocks[field] =
      patch.fieldLocks?.[field] ?? patch.locked ?? isAppearanceLocked(previous, field);
  }
  return { ...previous, fieldLocks, locked: APPEARANCE_FIELDS.every((key) => fieldLocks[key]) };
}

export function createCastDossier(input: {
  name: string;
  roleTag?: string;
  origin?: CastOrigin;
  presence?: CastPresence;
  appearance?: Partial<CastAppearance>;
  bio?: string;
  aliases?: string[];
  personality?: string;
  speakingStyle?: string;
  goal?: string;
  knowledgeBoundary?: string;
  knownFacts?: string[];
}): CastDossier {
  const now = Date.now();
  const appearance: CastAppearance = {
    hair: input.appearance?.hair?.trim() ?? '',
    eyes: input.appearance?.eyes?.trim() ?? '',
    face: input.appearance?.face?.trim() ?? '',
    build: input.appearance?.build?.trim() ?? '',
    outfit: input.appearance?.outfit?.trim() ?? '',
    props: input.appearance?.props?.trim() ?? '',
    locked: input.appearance?.locked ?? true,
  };
  return {
    id: `cast_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim() || '未命名角色',
    aliases: (input.aliases ?? []).map((a) => a.trim()).filter(Boolean),
    roleTag: input.roleTag?.trim() ?? '',
    origin: input.origin ?? 'player',
    lifeStatus: 'alive',
    presence: input.presence ?? 'present',
    appearance: withAppearanceLocks(appearance, { fieldLocks: input.appearance?.fieldLocks }),
    bio: input.bio?.trim() ?? '',
    personality: input.personality ?? '',
    speakingStyle: input.speakingStyle ?? '',
    goal: input.goal ?? '',
    knowledgeBoundary: input.knowledgeBoundary ?? '',
    knownFacts: [...(input.knownFacts ?? [])],
    portraitFilePath: null,
    relationships: [],
    updatedAt: now,
  };
}

/**
 * Automatic updates cannot change locks or fill an intentionally locked blank.
 * An explicit player edit can alter both values and locks.
 */
export function updateCastAppearance(
  dossier: CastDossier,
  patch: Partial<CastAppearance>,
  forcePlayerEdit = false,
): CastDossier {
  const prev = dossier.appearance;
  const appearance = { ...(forcePlayerEdit ? withAppearanceLocks(prev, patch) : prev) };
  for (const key of APPEARANCE_FIELDS) {
    const incoming = patch[key];
    if (incoming !== undefined && (forcePlayerEdit || !isAppearanceLocked(prev, key))) {
      appearance[key] = incoming.trim();
    }
  }
  return { ...dossier, appearance, updatedAt: Date.now() };
}

export function addCastRelationship(
  dossier: CastDossier,
  rel: Omit<CastRelationship, 'id'>,
  editingId?: string,
): CastDossier {
  const cleanTarget = rel.targetName.trim();
  const cleanLabel = rel.label.trim();
  if (!cleanTarget || !cleanLabel || rel.targetCastId === dossier.id) return dossier;
  const current = editingId ? dossier.relationships.find((r) => r.id === editingId) : undefined;
  if (editingId && !current) return dossier;
  const nextRel: CastRelationship = {
    ...current,
    id: current?.id ?? `rel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    targetName: cleanTarget,
    targetCastId: rel.targetCastId ?? null,
    label: cleanLabel,
    trust: rel.trust?.trim() || undefined,
    note: rel.note.trim(),
  };
  return {
    ...dossier,
    relationships: current
      ? dossier.relationships.map((r) => (r.id === current.id ? nextRel : r))
      : [...dossier.relationships, nextRel],
    updatedAt: Date.now(),
  };
}

export function removeCastRelationship(dossier: CastDossier, id: string): CastDossier {
  const relationships = dossier.relationships.filter((rel) => rel.id !== id);
  return relationships.length === dossier.relationships.length
    ? dossier
    : { ...dossier, relationships, updatedAt: Date.now() };
}

/** Name-only historical relations stay literal. ID-backed edges follow a rename even off stage. */
export function relationshipName(rel: CastRelationship, cast: CastDossier[]): string {
  return cast.find((c) => c.id === rel.targetCastId)?.name ?? rel.targetName;
}

export function canSpeak(person: CastDossier): boolean {
  return person.presence === 'present' && person.lifeStatus !== 'deceased';
}

export function commitCastDossier(session: TheaterSession, draft: CastDossier): TheaterSession {
  const name = draft.name.trim();
  if (!name) throw new Error('请先填写角色名。');
  const cast = session.castDossiers ?? [];
  const now = Date.now();
  const person = {
    ...draft,
    name,
    roleTag: draft.roleTag.trim(),
    aliases: draft.aliases.map((a) => a.trim()).filter(Boolean),
    knownFacts: draft.knownFacts.map((fact) => fact.trim()).filter(Boolean),
    updatedAt: now,
  };
  const roster = cast.some((c) => c.id === person.id)
    ? cast.map((c) => (c.id === person.id ? person : c))
    : [...cast, person];
  const names = new Map(roster.map((c) => [c.id, c.name]));
  const castDossiers = roster.map((c) => {
    let renamed = false;
    const relationships = c.relationships.map((rel) => {
      const targetName = rel.targetCastId && names.get(rel.targetCastId);
      if (!targetName || targetName === rel.targetName) return rel;
      renamed = true;
      return { ...rel, targetName };
    });
    return renamed ? { ...c, relationships, updatedAt: now } : c;
  });
  const speaker = castDossiers.find((c) => c.id === session.activeSpeakerCastId);
  const activeSpeakerCastId = speaker && canSpeak(speaker) ? speaker.id : null;
  return { ...session, castDossiers, activeSpeakerCastId };
}

export function deleteCastDossier(session: TheaterSession, castId: string): TheaterSession {
  const cast = session.castDossiers ?? [];
  if (!cast.some((c) => c.id === castId)) return session;
  const now = Date.now();
  const castDossiers = cast
    .filter((c) => c.id !== castId)
    .map((c) => {
      const hasRef = c.relationships.some((r) => r.targetCastId === castId);
      if (!hasRef) return c;
      return {
        ...c,
        relationships: c.relationships.map((r) =>
          r.targetCastId === castId ? { ...r, targetCastId: null } : r,
        ),
        updatedAt: now,
      };
    });
  const activeSpeakerCastId =
    session.activeSpeakerCastId === castId ? null : session.activeSpeakerCastId;
  return { ...session, castDossiers, activeSpeakerCastId };
}

export function cloneCastListForFork(cast: CastDossier[] | undefined): CastDossier[] {
  if (!cast || cast.length === 0) return [];
  return cast.map((c) => ({
    ...c,
    aliases: [...c.aliases],
    appearance: {
      ...c.appearance,
      ...(c.appearance.fieldLocks && { fieldLocks: { ...c.appearance.fieldLocks } }),
    },
    knownFacts: [...c.knownFacts],
    ...(c.hearingLog ? { hearingLog: c.hearingLog.map((h) => ({ ...h })) } : {}),
    relationships: c.relationships.map((r) => ({ ...r })),
    ...(c.bondHistory ? { bondHistory: c.bondHistory.map((item) => ({ ...item })) } : {}),
    ...(c.abilities ? { abilities: c.abilities.map((a) => ({ ...a })) } : {}),
    ...(c.traits ? { traits: c.traits.map((t) => ({ ...t })) } : {}),
    ...(c.conditions ? { conditions: c.conditions.map((x) => ({ ...x })) } : {}),
    ...(c.notableItems ? { notableItems: c.notableItems.map((i) => ({ ...i })) } : {}),
  }));
}

export function describeAppearanceCompact(app: CastAppearance): string {
  const parts: string[] = [];
  if (app.hair) parts.push(`发色/发型：${app.hair}`);
  if (app.eyes) parts.push(`瞳色：${app.eyes}`);
  if (app.face) parts.push(`容貌特征：${app.face}`);
  if (app.build) parts.push(`体型气度：${app.build}`);
  if (app.outfit) parts.push(`当前穿搭：${app.outfit}`);
  if (app.props) parts.push(`随身物件：${app.props}`);
  return parts.join('；');
}

export interface CastPromptProjectionOptions {
  queryText?: string;
  activeSpeakerCastId?: string | null;
  maxHotHearings?: number;
}

const QUERY_BIGRAM_STOP = new Set([
  '我们', '你们', '他们', '她们', '咱们', '自己', '这个', '那个', '什么', '怎么',
  '现在', '刚才', '之前', '之后', '然后', '因为', '所以', '但是', '不过', '还是',
  '已经', '没有', '不是', '可以', '可能', '一下', '一些', '一点', '一起', '看看',
  '聊聊', '说说', '问问', '准备', '开始', '继续', '出来', '进去', '过去', '过来',
]);

function extractQueryTerms(queryText?: string): string[] {
  const raw = (queryText ?? '').trim().toLowerCase();
  if (!raw) return [];
  const terms = new Set<string>();
  const latin = raw.match(/[a-z0-9]{2,}/g) ?? [];
  for (const w of latin) terms.add(w);
  const cjkRuns = raw.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length <= 4 && !QUERY_BIGRAM_STOP.has(run)) {
      terms.add(run);
    }
    for (let i = 0; i <= run.length - 2; i += 1) {
      const bg = run.slice(i, i + 2);
      if (!QUERY_BIGRAM_STOP.has(bg)) terms.add(bg);
    }
  }
  return Array.from(terms);
}

function isCastMentionedInQuery(c: CastDossier, queryLower: string): boolean {
  if (!queryLower) return false;
  const name = c.name.trim().toLowerCase();
  if (name.length >= 2 && queryLower.includes(name)) return true;
  for (const alias of c.aliases ?? []) {
    const clean = alias.trim().toLowerCase();
    if (clean.length >= 2 && queryLower.includes(clean)) return true;
  }
  return false;
}

/**
 * Deterministic display sort for character codex, deck, and bond lists:
 * active speaker -> present -> away/unknown -> longAbsent -> deceased,
 * breaking ties by favorability tier level desc, then updatedAt desc.
 */
export function sortCastForDisplay(
  cast: readonly CastDossier[],
  activeSpeakerCastId?: string | null,
): CastDossier[] {
  const bucket = (c: CastDossier): number => {
    if (c.lifeStatus === 'deceased') return 4;
    if (activeSpeakerCastId && c.id === activeSpeakerCastId && canSpeak(c)) return 0;
    if (c.presence === 'present') return 1;
    if (c.presence === 'away' || c.presence === 'unknown') return 2;
    return 3;
  };
  return [...cast].sort((a, b) => {
    const ba = bucket(a);
    const bb = bucket(b);
    if (ba !== bb) return ba - bb;
    const fa = FAVORABILITY_TIER_META[getCastFavorabilityTier(a)].level;
    const fb = FAVORABILITY_TIER_META[getCastFavorabilityTier(b)].level;
    if (fa !== fb) return fb - fa;
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });
}

/**
 * Formats branch cast dossiers + interaction mode into an anti-OOC prompt block
 * using Hot / Warm / Cold tiered projection so long sessions stay lean without losing any character:
 * - Hot (present, active speaker, or mentioned in queryText): full dossier with budgeted hearingLog.
 * - Warm (away / unknown, unmentioned): crisp 1-line summary card.
 * - Cold (longAbsent / deceased, unmentioned): grouped compact index / anti-resurrection redline.
 */
export function formatCastDossierPromptBlock(
  cast: CastDossier[] | undefined,
  interactionMode: StoryInteractionMode = 'roleplay',
  options?: CastPromptProjectionOptions,
): string {
  const sections: string[] = [];
  const modeInfo = INTERACTION_MODE_META[interactionMode];
  sections.push(`【互动模式 · ${modeInfo.title}】\n${modeInfo.guidance}`);

  if (cast && cast.length > 0) {
    const queryLower = (options?.queryText ?? '').trim().toLowerCase();
    const queryTerms = extractQueryTerms(options?.queryText);
    const maxHotHearings = Math.max(1, options?.maxHotHearings ?? 6);
    const ordered = sortCastForDisplay(cast, options?.activeSpeakerCastId);

    const hotLines: string[] = [];
    const warmLines: string[] = [];
    const longAbsentNames: string[] = [];
    const deceasedNames: string[] = [];

    for (const c of ordered) {
      const aliasStr = c.aliases.length > 0 ? `（别名：${c.aliases.join('、')}）` : '';
      const mentioned = isCastMentionedInQuery(c, queryLower);
      const isSpeaker = Boolean(options?.activeSpeakerCastId && c.id === options.activeSpeakerCastId);
      const isDeceased = c.lifeStatus === 'deceased';
      const isHot = (!isDeceased && c.presence === 'present') || isSpeaker || mentioned;

      if (!isHot) {
        if (isDeceased) {
          deceasedNames.push(c.name);
        } else if (c.presence === 'longAbsent') {
          longAbsentNames.push(c.name);
        } else {
          const favorTitle = FAVORABILITY_TIER_META[getCastFavorabilityTier(c)].displayTitle;
          const realmSeg = c.realm?.trim() ? ` · ${c.realm.trim()}` : '';
          const impSeg = c.favorabilityImpression?.trim()
            ? ` 印象：${c.favorabilityImpression.trim()}`
            : '';
          warmLines.push(
            `- ${c.name}${aliasStr} [${c.roleTag || '角色'} · ${PRESENCE_LABELS[c.presence]} · 好感:${favorTitle}${realmSeg}]${impSeg}（暂未在场，切勿凭空现身）`,
          );
        }
        continue;
      }

      const header = `- ${c.name}${aliasStr} [${c.roleTag || '角色'} · ${PRESENCE_LABELS[c.presence]} · ${LIFE_STATUS_LABELS[c.lifeStatus]}]`;
      const details: string[] = [];
      const appText = describeAppearanceCompact(c.appearance);
      const lock = describeAppearanceLock(c.appearance);
      if (appText || lock) {
        details.push(
          `  外貌穿搭${lock ? '（' + lock + '）' : ''}：${appText || '仅依照原文，不补写未知细节'}`,
        );
      }
      if (c.bio) details.push(`  背景：${c.bio}`);
      if (c.personality) details.push(`  性格：${c.personality}`);
      if (c.speakingStyle) details.push(`  说话口吻：${c.speakingStyle}`);
      if (c.goal) details.push(`  立场与目标：${c.goal}`);
      if (c.knownFacts.length) details.push(`  仅该人物已知：${c.knownFacts.join('；')}`);
      if (c.hearingLog && c.hearingLog.length > 0) {
        const validHearings = c.hearingLog.filter((h) => h.fact.trim());
        if (validHearings.length > 0) {
          let chosen = validHearings;
          let archivedCount = 0;
          if (validHearings.length > maxHotHearings) {
            const recentStart = validHearings.length - maxHotHearings;
            const kept: CastHearingEntry[] = [];
            for (let i = 0; i < validHearings.length; i += 1) {
              const entry = validHearings[i];
              const isRecent = i >= recentStart;
              const factLower = entry.fact.toLowerCase();
              const matched =
                !isRecent &&
                queryTerms.some((term) => factLower.includes(term));
              if (isRecent || matched) kept.push(entry);
              else archivedCount += 1;
            }
            chosen = kept;
          }
          const heard = chosen.map((h) => {
            const prefix =
              typeof h.actNumber === 'number' && h.actNumber > 0 ? `第${h.actNumber}幕·` : '';
            return `${prefix}${CAST_HEARING_SOURCE_LABELS[h.source]}：${h.fact.trim()}`;
          });
          if (heard.length > 0) {
            const suffix = archivedCount > 0 ? `（另归档 ${archivedCount} 条更早所闻）` : '';
            details.push(`  所闻与获知渠道：${heard.join('；')}${suffix}`);
          }
        }
      }
      if (c.knowledgeBoundary) details.push(`  知情边界：${c.knowledgeBoundary}`);
      if (c.relationships.length > 0) {
        const rels = c.relationships
          .map(
            (r) =>
              `对${relationshipName(r, cast)}：${r.label}${r.trust ? `（信任：${r.trust}）` : ''}${r.note ? `—${r.note}` : ''}`,
          )
          .join('；');
        details.push(`  人物关系：${rels}`);
      }
      const bondLine = formatCastBondPromptLine(c);
      if (bondLine) {
        details.push(`  对主角好感羁绊：${bondLine}`);
      }
      // Inject homomorphic growth & notable items ONLY for present (or actively spoken) characters
      if (!isDeceased && c.presence === 'present') {
        if (c.realm?.trim()) {
          details.push(`  当前位阶/境界：${c.realm.trim()}${c.realmNote ? `（${c.realmNote.trim()}）` : ''}`);
        }
        if (c.abilities && c.abilities.length > 0) {
          details.push(
            `  掌握能力/手段：${c.abilities
              .map((a) => `${a.name}${a.effect ? `（${a.effect}）` : ''}`)
              .join('；')}`,
          );
        }
        if (c.traits && c.traits.length > 0) {
          details.push(`  特质/印记：${c.traits.map((t) => t.name).join('、')}`);
        }
        if (c.conditions && c.conditions.length > 0) {
          details.push(
            `  当前状态/隐患：${c.conditions
              .map((x) => `${x.name}${x.effect ? `（${x.effect}）` : ''}`)
              .join('；')}`,
          );
        }
        if (c.notableItems && c.notableItems.length > 0) {
          details.push(
            `  随身要物：${c.notableItems
              .map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`)
              .join('、')}`,
          );
        }
      }
      hotLines.push([header, ...details].join('\n'));
    }

    const blockLines: string[] = [
      '【本分支角色档案与外貌锁定（严守人物知情范围与零 OOC）】',
      '人物只知道自己经历或获知的事。关系按方向记录，不反推对方态度。离场或去向未知者不得凭空在场。',
      ...hotLines,
    ];
    if (warmLines.length > 0) {
      blockLines.push('暂未在场人物（简档，提及时按需唤醒）：', ...warmLines);
    }
    if (longAbsentNames.length > 0) {
      blockLines.push(
        `长期未见人物（暂不在场，重逢或提及时唤醒完整档案）：${longAbsentNames.join('、')}`,
      );
    }
    if (deceasedNames.length > 0) {
      blockLines.push(
        `已确认离世角色（严禁复活或再度现身）：${deceasedNames.join('、')}`,
      );
    }
    sections.push(blockLines.join('\n'));
  }

  return sections.join('\n\n').trim();
}
