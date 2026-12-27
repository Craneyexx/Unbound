/**
 * Stage 7A — AI Book World Deconstruction Engine (Pure TS).
 *
 * Ported cleanly from YueJing's `StoryWorldDeconstruction.swift`:
 * - Three-layer book sampling (chapter titles + opening prose + setting snippets)
 * - Spoiler-safe system/user prompt construction
 * - Tolerant JSON extraction & normalization (strips `<think>`, markdown fences, preserves extra fields)
 * - Genre-aware offline fallback intel card
 * - One-click conversion to `TavernWorldBook`
 * - Per-book local cache via `StoragePort`
 */

import type { StoragePort } from '@core/ports/index.js';
import type { TavernWorldBook, WorldBookEntry } from '@core/tavern/worldBook.js';
import type {
  CharacterKeepsake,
  CharacterRealmOption,
  CharacterTrait,
  KeepsakeTier,
  TraitTier,
} from './characterBuild.js';
import { BUILTIN_KEEPSAKE_CATALOG } from './keepsakeCatalog.js';
import { splitInlineThinkTags } from './frontendCardDetector.js';

export type WorldGenre =
  | 'xianxia'
  | 'wuxiaHistorical'
  | 'urbanModern'
  | 'westernFantasy'
  | 'scifiCyber'
  | 'mysterySuspense'
  | 'general';

export const WORLD_GENRE_LABELS: Record<WorldGenre, string> = {
  xianxia: '仙侠玄幻',
  wuxiaHistorical: '武侠古风',
  urbanModern: '当代都市',
  westernFantasy: '西方奇幻',
  scifiCyber: '科幻赛博',
  mysterySuspense: '诡秘悬疑',
  general: '多元世界',
};

export interface WorldDeconstructionContext {
  bookTitle: string;
  chapterTitles: string[];
  openingProse: string;
  worldSnippets: string[];
  worldGenre: WorldGenre;
}

export interface WorldBookDraft {
  id: string;
  name: string;
  keywords: string[];
  content: string;
  spoilerGuard: boolean;
}

export interface WorldDeconstructionResult {
  worldGenre: WorldGenre;
  worldSummary: string;
  powerSystem: string;
  ageSuggestions: string[];
  races: string[];
  origins: string[];
  canonRoles: string[];
  realmOptions: CharacterRealmOption[];
  keepsakes: CharacterKeepsake[];
  exclusiveTraits: CharacterTrait[];
  worldBookDrafts: WorldBookDraft[];
  source?: 'model' | 'offline' | 'cache';
  updatedAt?: number;
}

export const DECONSTRUCTION_KEYWORDS: readonly string[] = [
  '种族',
  '血脉',
  '灵根',
  '境界',
  '职业',
  '途径',
  '序列',
  '宗门',
  '学院',
  '势力',
  '出身',
  '等级',
  '异能',
  '魔法',
  '宗主',
  '长老',
  '世家',
  '传闻',
  '秘境',
  '强者',
];

export function parseWorldGenre(raw: string): WorldGenre {
  const s = raw.trim().toLowerCase();
  if (s === 'xianxia' || /仙侠|修仙|玄幻|修真/.test(s)) return 'xianxia';
  if (s === 'wuxiahistorical' || /武侠|古风|历史|江湖|朝堂/.test(s)) return 'wuxiaHistorical';
  if (s === 'urbanmodern' || /都市|现代|校园|职场/.test(s)) return 'urbanModern';
  if (s === 'westernfantasy' || /西幻|奇幻|魔法|魔幻|剑与魔法/.test(s)) return 'westernFantasy';
  if (s === 'scificyber' || /科幻|赛博|星际|机甲|末世|废土/.test(s)) return 'scifiCyber';
  if (s === 'mysterysuspense' || /悬疑|诡异|灵异|推理|克苏鲁|恐怖|怪谈/.test(s)) return 'mysterySuspense';
  return 'general';
}

export function inferWorldGenre(
  bookTitle: string,
  excerpt = '',
  chapterTitles: readonly string[] = [],
): WorldGenre {
  const sample = `${bookTitle}\n${chapterTitles.slice(0, 12).join(' ')}\n${excerpt.slice(0, 1800)}`;
  if (/诡异|灵异|鬼|厉鬼|旧日|克苏鲁|复苏|雾港|悬疑|凶案|调查员|敲门/.test(sample)) {
    return 'mysterySuspense';
  }
  if (/星舰|机甲|赛博|义体|量子|太空|轨道|星际|光年|废土|联邦舰队/.test(sample)) {
    return 'scifiCyber';
  }
  if (/修仙|擒仙|灵气|灵根|炼气|凝神|筑基|金丹|元婴|化神|渡劫|仙宗|仙峰|剑修|体修|修真|飞升|道友|法宝|丹药|灵石|宗门|武境|道境|神通|符箓/.test(sample)) {
    return 'xianxia';
  }
  if (/魔法|魔导|魔药|序列|精灵|公爵|圣殿|骑士|巨龙|巫师|教会/.test(sample)) {
    return 'westernFantasy';
  }
  if (/江湖|武林|客栈|镖局|内功|掌门|朝堂|皇宫|尚书|王爷|剑客/.test(sample)) {
    return 'wuxiaHistorical';
  }
  if (/地铁|手机|写字楼|公司|医院|警察局|外卖|都市|公寓|高校/.test(sample)) {
    return 'urbanModern';
  }
  return 'general';
}

/**
 * Preserves the first `frontKeep` titles intact and evenly samples the rest up to `maxCount`
 * so multi-volume novels expose mid/late arcs and characters during deconstruction.
 */
export function sampleChapterTitles(
  titles: readonly string[],
  maxCount = 28,
  frontKeep = 12,
): string[] {
  const cleaned = titles.map((t) => t.trim()).filter(Boolean);
  if (cleaned.length <= maxCount || maxCount <= 0) return cleaned;
  const headCount = Math.min(Math.max(1, frontKeep), maxCount);
  const tailBudget = maxCount - headCount;
  const result = cleaned.slice(0, headCount);
  if (tailBudget <= 0) return result;
  const rest = cleaned.slice(headCount);
  if (rest.length <= tailBudget) return [...result, ...rest];
  const seen = new Set<number>();
  for (let step = 0; step < tailBudget; step++) {
    const idx =
      tailBudget === 1
        ? rest.length - 1
        : Math.round((step * (rest.length - 1)) / (tailBudget - 1));
    if (!seen.has(idx)) {
      seen.add(idx);
      result.push(rest[idx]);
    }
  }
  return result;
}

/**
 * Scans local book text for paragraphs mentioning world-setting keywords (races, sects, realms, etc.).
 */
export function extractWorldSnippetsFromText(text: string, maxSnippets = 18): string[] {
  if (!text.trim()) return [];
  const paragraphs = text
    .split(/\r?\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 16);
  const hits: string[] = [];
  const seen = new Set<string>();
  for (const para of paragraphs) {
    if (hits.length >= maxSnippets) break;
    if (DECONSTRUCTION_KEYWORDS.some((kw) => para.includes(kw))) {
      const clipped = para.length > 260 ? `${para.slice(0, 260)}…` : para;
      if (!seen.has(clipped)) {
        seen.add(clipped);
        hits.push(clipped);
      }
    }
  }
  return hits;
}

function startingRealmsForGenre(genre: WorldGenre): CharacterRealmOption[] {
  let names: string[];
  switch (genre) {
    case 'xianxia':
      names = ['尚未引气', '练气入门', '筑基修士', '金丹修士'];
      break;
    case 'wuxiaHistorical':
      names = ['初入江湖', '习武学徒', '门中好手', '一派名家'];
      break;
    case 'westernFantasy':
      names = ['未授职', '见习施法者', '持徽术士', '高阶导师'];
      break;
    case 'scifiCyber':
      names = ['平民身份', '见习技师', '持证工程师', '首席专家'];
      break;
    default:
      return [];
  }
  const levels: Array<[number, string, string]> = [
    [0, '从普通人起步', '不得凭空掌握专业能力。'],
    [3, '初步训练', '熟悉入门技法，复杂挑战仍需援手。'],
    [8, '能独当一面', '可以处理本阶常见挑战，但不可跳过准备与代价。'],
    [15, '久经历练', '在本领域有成熟本领，不等于无敌或天然获得他人服从。'],
  ];
  return names.map((name, idx) => ({
    id: `realm_${genre}_${idx}`,
    name,
    cost: levels[idx][0],
    summary: levels[idx][1],
    promptRule: levels[idx][2],
  }));
}

export function buildOfflineDeconstruction(
  context: WorldDeconstructionContext,
): WorldDeconstructionResult {
  const genre = context.worldGenre;
  const ageSuggestions = [
    '少年（十五至十八）',
    '青年（二十出头）',
    '壮年（三十上下）',
    '谜团重重（外貌难辨）',
  ];
  let worldSummary: string;
  let powerSystem: string;
  let races: string[];
  let origins: string[];

  switch (genre) {
    case 'xianxia':
      worldSummary = '灵气与宗门规矩并存的修行天地，凡俗与修士界壁垒分明。';
      powerSystem = '练气、筑基、金丹、元婴等境界递进，灵根资质与宗门功法决定起点。';
      races = ['人族', '半妖血脉', '灵族遗孤', '古族旁支'];
      origins = ['边城散修', '小宗门外门弟子', '落魄世家子弟', '药铺学徒'];
      break;
    case 'wuxiaHistorical':
      worldSummary = '门派林立、朝堂与江湖暗流交错的旧日山河。';
      powerSystem = '内功心法、外家拳脚与兵刃轻功，讲求火候、门第与实战经验。';
      races = ['中原汉人', '塞外游牧部族', '南疆苗裔'];
      origins = ['镖局少镖头', '小门派记名弟子', '流落市井的旧勋之后', '茶寮说书人'];
      break;
    case 'urbanModern':
      worldSummary = '秩序井然却暗藏人情利益纠葛的当代都市。';
      powerSystem = '行业资历、人脉关系网、专业技能与现实资源。';
      races = ['普通现代人'];
      origins = ['刚入行的新人', '自由职业者', '老城区小店继承人', '深夜值班从业者'];
      break;
    case 'westernFantasy':
      worldSummary = '剑与魔法、王国与古老契约交织的奇幻大陆。';
      powerSystem = '魔力亲和、斗气骑士阶位与学院派法术体系。';
      races = ['人类', '半精灵', '矮人', '魔裔'];
      origins = ['落魄贵族旁支', '魔法学院旁听生', '边境巡林客', '商队护卫'];
      break;
    case 'scifiCyber':
      worldSummary = '高墙企业、义体改造与轨道城邦割据的近未来世界。';
      powerSystem = '神经接口算力、义体改装等级、黑客权限与武装执照。';
      races = ['自然人', '轻度义体改造者', '合成人', '星港混血后裔'];
      origins = ['下城区维修技师', '离职安保顾问', '地下情报掮客', '走私飞船副手'];
      break;
    case 'mysterySuspense':
      worldSummary = '表面平静、内里遍布隐秘证词、诡异规矩与未知异变的舞台。';
      powerSystem = '现场观察力、物证常识、心理博弈与直面未知的定力。';
      races = ['普通人', '微弱灵觉者'];
      origins = ['目击证人', '档案室管理员', '私家调查员', '被卷入异变的街坊'];
      break;
    case 'general':
    default:
      worldSummary = '围绕开篇风物展开的未知舞台，人物立场与因果正待揭晓。';
      powerSystem = '各凭手艺、胆识与人脉周旋立身。';
      races = ['普通人', '外来异客'];
      origins = ['初来此地的旅人', '本地普通居民', '受托办事的使者'];
      break;
  }

  const titlePrefix = context.bookTitle.trim();
  const worldBookDrafts: WorldBookDraft[] = [
    {
      id: 'wb_world_overview',
      name: titlePrefix ? `${titlePrefix} · 世界概览` : '开篇世界概览',
      keywords: titlePrefix ? [titlePrefix, '世界观'] : ['世界', '开篇'],
      content: worldSummary,
      spoilerGuard: true,
    },
    {
      id: 'wb_power_system',
      name: '力量与能力体系',
      keywords: ['境界', '体系', '实力', '能力'],
      content: powerSystem,
      spoilerGuard: true,
    },
  ];

  return {
    worldGenre: genre,
    worldSummary,
    powerSystem,
    ageSuggestions,
    races,
    origins,
    canonRoles: [],
    realmOptions: startingRealmsForGenre(genre),
    keepsakes: BUILTIN_KEEPSAKE_CATALOG.slice(0, 6),
    exclusiveTraits: [],
    worldBookDrafts,
    source: 'offline',
    updatedAt: Date.now(),
  };
}

export function buildDeconstructionPromptMessages(
  context: WorldDeconstructionContext,
): Array<{ role: 'system' | 'user'; content: string }> {
  const instruction = [
    '你负责为交互式小说做开局三层立体拆书，帮玩家搭建开局前的人设选项。',
    '规则：',
    '1. 严格禁止剧透后续主线反转、幕后黑手或结局。',
    '2. 若前文与设定碎片未交代全，可结合自身对已知公开作品设定的知识库，在不剧透主线的前提下补全常见种族、出身、力量体系与开篇期即可登场的原著角色。',
    '3. 若外部记忆与本次提供的本地书正文或设定碎片冲突，严格以本地书原文为准！',
    '4. 输出严格 JSON 对象（不要 Markdown 额外废话），包含字段：',
    '   - worldGenre: 选自 [xianxia, wuxiaHistorical, urbanModern, westernFantasy, scifiCyber, mysterySuspense, general]',
    '   - worldSummary: 2~3 句开篇世界观氛围概括',
    '   - powerSystem: 1~2 句力量或社会能力体系概括',
    '   - ageSuggestions: 3~5 个贴合该作品的年龄段选项',
    '   - races: 2~6 个可选种族/血脉（现代都市写 ["普通现代人"] 即可）',
    '   - origins: 4~6 个贴合开篇的出身背景',
    '   - canonRoles: 0~16 个作品中前中后期会登场或可偶遇的原著重要角色真名（含原著主角、核心配角与反派；没有可为空数组）',
    '   - realmOptions: 按作品实际力量或社会体系列出 0~5 个初始境界，每项含 id、name、cost、summary、promptRule。先给 0 点起步，再按 3、8、15 点拉开差距；没有明确位阶可返回 []，不把位阶等同于无敌。',
    '   - keepsakes: 4~6 个贴合本书体系的开局随身物，每项含 id, name, tier (common|treasured|relic), cost (凡物1~2、秘宝3~4、异宝5~7), description, promptRule。',
    '   - exclusiveTraits: 3~5 个专为本书量身定制、带点抽象有趣或贴合本书风味梗的专属特质（含 1 个有趣短板 + 2~4 个正向特质），每项含 id, name, tier (flaw|common|fine|rare|legendary), cost (短板-3~-2、凡品1~2、良品3~4、珍品5~6、绝品8~9), category (填 "本书专属"), summary, promptRule。',
    '   - worldBookDrafts: 4~8 条防剧透世界书条目（覆盖开篇可见的势力、地理、核心规则、力量常识、独特术语），严禁剧透后续反转与幕后真相！每项含 id, name, keywords (触发关键词数组), content (简洁实用的设定正文), spoilerGuard (填 true)。',
  ].join('\n');

  const payload = {
    bookTitle: context.bookTitle,
    localGenre: context.worldGenre,
    chapterTitles: context.chapterTitles.slice(0, 28),
    openingProse: context.openingProse,
    worldSnippets: context.worldSnippets,
  };

  return [
    { role: 'system', content: instruction },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

function extractBalancedJsonObject(raw: string): string | null {
  const withoutThink = splitInlineThinkTags(raw).content;
  const fenced = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : withoutThink;
  const start = candidate.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return candidate.slice(start, i + 1);
      }
    }
  }
  return null;
}

function asStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,，、;；\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeTraitTier(raw: unknown): TraitTier {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'flaw' || s.includes('短板') || s.includes('负')) return 'flaw';
  if (s === 'legendary' || s.includes('绝品')) return 'legendary';
  if (s === 'rare' || s.includes('珍品')) return 'rare';
  if (s === 'fine' || s.includes('良品')) return 'fine';
  return 'common';
}

function normalizeTraitCost(tier: TraitTier, rawCost: unknown): number {
  const n = typeof rawCost === 'number' && Number.isFinite(rawCost) ? Math.round(rawCost) : null;
  switch (tier) {
    case 'flaw': {
      const v = n ?? -2;
      const neg = v > 0 ? -v : v;
      return Math.max(-3, Math.min(-2, neg));
    }
    case 'common':
      return Math.max(1, Math.min(2, n ?? 2));
    case 'fine':
      return Math.max(3, Math.min(4, n ?? 3));
    case 'rare':
      return Math.max(5, Math.min(6, n ?? 5));
    case 'legendary':
      return Math.max(8, Math.min(9, n ?? 8));
  }
}

function normalizeKeepsakeTier(raw: unknown): KeepsakeTier {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'relic' || s.includes('异宝')) return 'relic';
  if (s === 'treasured' || s.includes('秘宝')) return 'treasured';
  return 'common';
}

function normalizeKeepsakeCost(tier: KeepsakeTier, rawCost: unknown): number {
  const n = typeof rawCost === 'number' && Number.isFinite(rawCost) ? Math.round(rawCost) : null;
  switch (tier) {
    case 'common':
      return Math.max(1, Math.min(2, n ?? 1));
    case 'treasured':
      return Math.max(3, Math.min(4, n ?? 3));
    case 'relic':
      return Math.max(5, Math.min(7, n ?? 5));
  }
}

/**
 * Tolerantly parses model output into a valid `WorldDeconstructionResult`.
 * Unknown fields are safely ignored; missing fields fall back to `fallback`.
 */
export function parseDeconstructionResponse(
  rawText: string,
  fallback: WorldDeconstructionResult,
): WorldDeconstructionResult {
  const jsonStr = extractBalancedJsonObject(rawText);
  if (!jsonStr) {
    throw new Error('拆书返回内容不含有效 JSON 对象');
  }
  const obj = JSON.parse(jsonStr) as Record<string, unknown>;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('拆书返回结构异常');
  }

  const worldGenre =
    typeof obj.worldGenre === 'string' && obj.worldGenre.trim()
      ? parseWorldGenre(obj.worldGenre)
      : fallback.worldGenre;
  const worldSummary =
    typeof obj.worldSummary === 'string' && obj.worldSummary.trim()
      ? obj.worldSummary.trim()
      : fallback.worldSummary;
  const powerSystem =
    typeof obj.powerSystem === 'string' && obj.powerSystem.trim()
      ? obj.powerSystem.trim()
      : fallback.powerSystem;

  const ageSuggestions = asStringList(obj.ageSuggestions);
  const races = asStringList(obj.races);
  const origins = asStringList(obj.origins);
  const canonRoles = asStringList(obj.canonRoles);

  // Realms
  const realmSeen = new Set<string>();
  const realmOptions: CharacterRealmOption[] = [];
  if (Array.isArray(obj.realmOptions)) {
    for (let i = 0; i < obj.realmOptions.length; i++) {
      const item = obj.realmOptions[i] as Record<string, unknown>;
      if (!item || typeof item !== 'object') continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const rawCost = typeof item.cost === 'number' ? Math.round(item.cost) : -1;
      if (!name || ![0, 3, 8, 15].includes(rawCost)) continue;
      const id =
        typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `decon_realm_${i}`;
      if (realmSeen.has(id)) continue;
      realmSeen.add(id);
      realmOptions.push({
        id,
        name,
        cost: rawCost,
        summary: typeof item.summary === 'string' ? item.summary.trim() : '',
        promptRule: typeof item.promptRule === 'string' ? item.promptRule.trim() : '',
      });
    }
  }

  // Keepsakes
  const ksSeen = new Set<string>();
  const keepsakes: CharacterKeepsake[] = [];
  if (Array.isArray(obj.keepsakes)) {
    for (let i = 0; i < obj.keepsakes.length; i++) {
      const item = obj.keepsakes[i] as Record<string, unknown>;
      if (!item || typeof item !== 'object') continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name) continue;
      const id =
        typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `decon_ks_${i}`;
      if (ksSeen.has(id)) continue;
      ksSeen.add(id);
      const tier = normalizeKeepsakeTier(item.tier);
      const description = typeof item.description === 'string' ? item.description.trim() : '';
      const promptRule = typeof item.promptRule === 'string' ? item.promptRule.trim() : '';
      keepsakes.push({
        id,
        name,
        tier,
        cost: normalizeKeepsakeCost(tier, item.cost),
        description,
        promptRule: promptRule || description,
      });
    }
  }

  // Exclusive traits
  const trSeen = new Set<string>();
  const exclusiveTraits: CharacterTrait[] = [];
  if (Array.isArray(obj.exclusiveTraits)) {
    for (let i = 0; i < obj.exclusiveTraits.length; i++) {
      const item = obj.exclusiveTraits[i] as Record<string, unknown>;
      if (!item || typeof item !== 'object') continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const summary = typeof item.summary === 'string' ? item.summary.trim() : '';
      if (!name || !summary) continue;
      const id =
        typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `decon_tr_${i}`;
      if (trSeen.has(id)) continue;
      trSeen.add(id);
      const tier = normalizeTraitTier(item.tier);
      const promptRule = typeof item.promptRule === 'string' ? item.promptRule.trim() : '';
      exclusiveTraits.push({
        id,
        name,
        tier,
        cost: normalizeTraitCost(tier, item.cost),
        category: '本书专属',
        summary,
        promptRule: promptRule || summary,
      });
    }
  }

  // World book drafts
  const wbSeen = new Set<string>();
  const worldBookDrafts: WorldBookDraft[] = [];
  if (Array.isArray(obj.worldBookDrafts)) {
    for (let i = 0; i < obj.worldBookDrafts.length; i++) {
      const item = obj.worldBookDrafts[i] as Record<string, unknown>;
      if (!item || typeof item !== 'object') continue;
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (!content) continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const dedupKey = name || content;
      if (wbSeen.has(dedupKey)) continue;
      wbSeen.add(dedupKey);
      const id =
        typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `decon_wb_${i}`;
      worldBookDrafts.push({
        id,
        name,
        keywords: asStringList(item.keywords),
        content,
        spoilerGuard: typeof item.spoilerGuard === 'boolean' ? item.spoilerGuard : true,
      });
    }
  }

  return {
    worldGenre,
    worldSummary,
    powerSystem,
    ageSuggestions: ageSuggestions.length > 0 ? ageSuggestions : fallback.ageSuggestions,
    races: races.length > 0 ? races : fallback.races,
    origins: origins.length > 0 ? origins : fallback.origins,
    canonRoles,
    realmOptions,
    keepsakes: keepsakes.length > 0 ? keepsakes : fallback.keepsakes,
    exclusiveTraits,
    worldBookDrafts: worldBookDrafts.length > 0 ? worldBookDrafts : fallback.worldBookDrafts,
    source: 'model',
    updatedAt: Date.now(),
  };
}

/**
 * Converts a deconstruction result's spoiler-safe drafts into a standard `TavernWorldBook`
 * that immediately integrates with Unbound's Tavern Workshop & prompt pipeline.
 */
export function toTavernWorldBook(
  result: WorldDeconstructionResult,
  bookTitle: string,
  bookId: string,
): TavernWorldBook {
  const rawTitle = bookTitle.trim() || '未命名原著';
  const cleanTitle = rawTitle.replace(/^《([^《》]+)》$/, '$1').trim() || rawTitle;
  const now = Date.now();
  const entries: WorldBookEntry[] = result.worldBookDrafts
    .filter((draft) => draft.content.trim().length > 0)
    .map((draft, idx) => {
      const body = draft.name ? `【${draft.name}】${draft.content}` : draft.content;
      return {
        uid: `decon_${bookId}_${idx + 1}`,
        comment: draft.name || `世界情报 ${idx + 1}`,
        content: body,
        keys: draft.keywords,
        secondaryKeys: [],
        selective: false,
        selectiveLogic: 'AND_ANY',
        constant: draft.keywords.length === 0,
        enabled: true,
        order: Math.max(1, 50 - idx),
        position: 'before_char',
        depth: 4,
        role: 'system',
        caseSensitive: false,
        matchWholeWords: false,
        scanDepth: 4,
        raw: {
          spoilerGuard: draft.spoilerGuard,
          draftId: draft.id,
        },
      };
    });

  return {
    id: `wb_decon_${bookId}`,
    name: `《${cleanTitle}》· 拆书世界书`,
    enabled: true,
    scanDepth: 4,
    entries,
    updatedAt: now,
    raw: {
      source: 'unbound-world-deconstruction',
      bookId,
      bookTitle: cleanTitle,
      worldGenre: result.worldGenre,
      updatedAt: now,
    },
  };
}

const CACHE_COLLECTION = 'world_deconstruction_cache';

export class WorldDeconstructionCacheStore {
  constructor(private readonly storage: StoragePort) {}

  async get(bookId: string): Promise<WorldDeconstructionResult | null> {
    const rec = await this.storage.get(CACHE_COLLECTION, bookId);
    if (!rec?.payload) return null;
    const raw = rec.payload as unknown as WorldDeconstructionResult;
    if (!raw || typeof raw.worldSummary !== 'string') return null;
    return { ...raw, source: 'cache' };
  }

  async save(bookId: string, result: WorldDeconstructionResult): Promise<void> {
    await this.storage.put(CACHE_COLLECTION, bookId, {
      ...result,
      updatedAt: Date.now(),
    } as unknown as Record<string, unknown>);
  }

  async clear(bookId: string): Promise<void> {
    await this.storage.remove(CACHE_COLLECTION, bookId);
  }
}
