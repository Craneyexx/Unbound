/**
 * Track 2 On-Demand Progression & Inventory Settlement Analyzer (Pure TS).
 *
 * Runs strictly on the user's configured `summary` model ONLY when Track 1 chronicle flags
 * `hasProgressionEvent === true` OR the user triggered an explicit Seclusion / Breakthrough action.
 * - Zero overhead on pure daily / romance turns.
 * - Fault-isolated section parsing; enforces narrative-fact-only & verbatim evidence quotes.
 * - Zero React, DOM, Three.js, or Capacitor imports.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import { cleanRecapProse } from './actNumbering.js';
import {
  ABILITY_PROFICIENCY_ORDER,
  applyProgressionDelta,
  getProgressionSkin,
  normalizeProgressionState,
  type AbilityProficiency,
  type ApplyProgressionSummary,
  type InventoryCompartment,
  type ProgressionDelta,
} from './progressionEngine.js';
import type { TheaterSession } from './sessionStore.js';

function asStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function asNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function asCompartment(v: unknown): InventoryCompartment | undefined {
  if (v === 'equipped' || v === 'stackable' || v === 'stash') return v;
  return undefined;
}

function asProficiency(v: unknown): AbilityProficiency {
  if (typeof v === 'string' && (ABILITY_PROFICIENCY_ORDER as readonly string[]).includes(v)) {
    return v as AbilityProficiency;
  }
  const s = asStr(v);
  if (s.includes('圆满')) return 'perfected';
  if (s.includes('大成')) return 'master';
  if (s.includes('小成')) return 'adept';
  if (s.includes('熟练')) return 'familiar';
  return 'novice';
}

export function buildProgressionSettlementMessages(
  session: TheaterSession,
  primaryTurnId: string,
): PromptChatMessage[] {
  const prog = normalizeProgressionState(session.progression);
  const skin = getProgressionSkin(prog.genreSkin);
  const turn =
    session.messages.find((m) => m.id === primaryTurnId) ??
    [...session.messages].reverse().find((m) => m.role === 'assistant');
  const prose = turn ? cleanRecapProse(turn.content) : '';
  const presentCast = (session.castDossiers ?? []).filter((c) => c.presence === 'present');

  const system = [
    '你是交互式小说的【后台成长与行囊结算器】（仅运行在独立摘要模型上，绝不续写剧情）。',
    '严格铁律：',
    '1. 只认叙述正文里**已经实际发生**的修炼、突破、获得/消耗物品、技能进境、伤势/隐患增减、特质觉醒、以及人物间真实的物品交接；严禁把引号内吹牛、打算、假设或传闻当既成事实。',
    '2. 每项实质变动请附简洁正文原句 evidence；若本幕实际无任何成长或物品变动，输出空对象 {}。',
    '3. 若正文含预设状态栏（如境界/灵石/物品数字），以正文最新实际演出的结果为准对齐。',
    '4. 物品严格分三仓：equipped（随身常备/法宝/核心信物）、stackable（可堆叠灵石/丹药/符箓/货币）、stash（储物袋暂存材料/杂物）。人物间赠予/缴获请填入 itemTransfers（原子扣减与入账，勿在 inventoryChanges 里重复记一遍）。',
    '5. 只输出单个严格合法 JSON 对象，字段均可省略：',
    '{"realmChange":"","stageProgressDelta":0,"stageProgressSet":null,"addRealmPerks":[],"bottleneck":null,"upsertAbilities":[{"name":"","category":"","proficiency":"novice|familiar|adept|master|perfected","effect":"","costOrLimit":""}],"removeAbilityNames":[],"upsertTraits":[{"name":"","polarity":"positive|negative|mixed","effect":"","source":""}],"upsertConditions":[{"name":"","severity":"minor|moderate|severe","effect":"","resolutionHint":""}],"resolveConditionNames":[],"inventoryChanges":[{"name":"","compartment":"equipped|stackable|stash","quantityDelta":0,"unit":"","description":"","effect":""}],"itemTransfers":[{"from":"protagonist或人物名","to":"protagonist或人物名","itemName":"","quantity":1,"unit":"","description":""}],"companionUpdates":[{"castId":"","name":"","realm":"","realmNote":"","upsertAbilities":[],"upsertConditions":[],"resolveConditionNames":[],"upsertItems":[]}],"evidence":"","summaryNote":""}',
  ].join('\n');

  const payload = {
    genreSkin: skin.sectionTitle,
    protagonistName: session.protagonistProfile?.name?.trim() || session.userName.trim() || '主角',
    currentProgression: {
      currentRealm: prog.currentRealm,
      stageProgress: prog.stageProgress,
      bottleneck: prog.bottleneck,
      realmPerks: prog.realmPerks,
      abilities: prog.abilities.map((a) => ({
        name: a.name,
        proficiency: a.proficiency,
        locked: Boolean(a.locked),
      })),
      conditions: prog.conditions.map((c) => ({
        name: c.name,
        severity: c.severity,
        locked: Boolean(c.locked),
      })),
      inventory: prog.inventory.map((i) => ({
        name: i.name,
        compartment: i.compartment,
        quantity: i.quantity,
        locked: Boolean(i.locked),
      })),
    },
    presentCompanions: presentCast.map((c) => ({
      castId: c.id,
      name: c.name,
      realm: c.realm ?? '',
      abilities: (c.abilities ?? []).map((a) => a.name),
      conditions: (c.conditions ?? []).map((x) => x.name),
      notableItems: (c.notableItems ?? []).map((i) => ({ name: i.name, quantity: i.quantity })),
    })),
    latestProse: prose,
  };

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

function extractTopLevelJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1));
    return obj && typeof obj === 'object' && !Array.isArray(obj)
      ? (obj as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseProgressionSettlementJson(raw: string): ProgressionDelta {
  const root = extractTopLevelJson(raw);
  if (!root) return {};

  const delta: ProgressionDelta = {};
  const realm = asStr(root.realmChange);
  if (realm) delta.realmChange = realm;

  const setP = asNum(root.stageProgressSet);
  if (setP !== undefined) delta.stageProgressSet = setP;
  else {
    const dP = asNum(root.stageProgressDelta);
    if (dP !== undefined && dP !== 0) delta.stageProgressDelta = dP;
  }

  if (Array.isArray(root.addRealmPerks)) {
    const perks = root.addRealmPerks.map(asStr).filter(Boolean);
    if (perks.length > 0) delta.addRealmPerks = perks;
  }

  if (typeof root.bottleneck === 'string') {
    delta.bottleneck = root.bottleneck.trim();
  } else if (root.bottleneck === null) {
    delta.bottleneck = null;
  }

  if (Array.isArray(root.upsertAbilities)) {
    delta.upsertAbilities = root.upsertAbilities
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((row) => ({
        name: asStr(row.name),
        category: asStr(row.category) || '技艺',
        proficiency: asProficiency(row.proficiency),
        effect: asStr(row.effect),
        costOrLimit: asStr(row.costOrLimit) || undefined,
      }))
      .filter((x) => Boolean(x.name));
  }
  if (Array.isArray(root.removeAbilityNames)) {
    delta.removeAbilityNames = root.removeAbilityNames.map(asStr).filter(Boolean);
  }

  if (Array.isArray(root.upsertTraits)) {
    delta.upsertTraits = root.upsertTraits
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((row) => {
        const pol = asStr(row.polarity);
        return {
          name: asStr(row.name),
          polarity: (pol === 'negative' || pol === 'mixed' ? pol : 'positive') as
            | 'positive'
            | 'negative'
            | 'mixed',
          effect: asStr(row.effect),
          source: asStr(row.source) || undefined,
        };
      })
      .filter((x) => Boolean(x.name));
  }

  if (Array.isArray(root.upsertConditions)) {
    delta.upsertConditions = root.upsertConditions
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((row) => {
        const sev = asStr(row.severity);
        return {
          name: asStr(row.name),
          severity: (sev === 'moderate' || sev === 'severe' ? sev : 'minor') as
            | 'minor'
            | 'moderate'
            | 'severe',
          effect: asStr(row.effect),
          resolutionHint: asStr(row.resolutionHint) || undefined,
        };
      })
      .filter((x) => Boolean(x.name));
  }
  if (Array.isArray(root.resolveConditionNames)) {
    delta.resolveConditionNames = root.resolveConditionNames.map(asStr).filter(Boolean);
  }

  if (Array.isArray(root.inventoryChanges)) {
    delta.inventoryChanges = root.inventoryChanges
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((row) => ({
        name: asStr(row.name),
        compartment: asCompartment(row.compartment),
        quantityDelta: asNum(row.quantityDelta),
        quantity: asNum(row.quantity),
        unit: asStr(row.unit) || undefined,
        description: asStr(row.description) || undefined,
        effect: asStr(row.effect) || undefined,
      }))
      .filter((x) => Boolean(x.name));
  }

  if (Array.isArray(root.itemTransfers)) {
    delta.itemTransfers = root.itemTransfers
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((row) => ({
        from: asStr(row.from),
        to: asStr(row.to),
        itemName: asStr(row.itemName),
        quantity: Math.max(1, Math.round(asNum(row.quantity) ?? 1)),
        unit: asStr(row.unit) || undefined,
        description: asStr(row.description) || undefined,
        evidence: asStr(row.evidence) || undefined,
      }))
      .filter((x) => Boolean(x.from && x.to && x.itemName));
  }

  if (Array.isArray(root.companionUpdates)) {
    delta.companionUpdates = root.companionUpdates
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((row) => ({
        castId: asStr(row.castId) || undefined,
        name: asStr(row.name),
        realm: asStr(row.realm) || undefined,
        realmNote: asStr(row.realmNote) || undefined,
        upsertAbilities: Array.isArray(row.upsertAbilities)
          ? row.upsertAbilities
              .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
              .map((a) => ({
                name: asStr(a.name),
                category: asStr(a.category) || '技艺',
                proficiency: asProficiency(a.proficiency),
                effect: asStr(a.effect),
                costOrLimit: asStr(a.costOrLimit) || undefined,
              }))
              .filter((a) => Boolean(a.name))
          : undefined,
        upsertConditions: Array.isArray(row.upsertConditions)
          ? row.upsertConditions
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
              .map((c) => {
                const sev = asStr(c.severity);
                return {
                  name: asStr(c.name),
                  severity: (sev === 'moderate' || sev === 'severe' ? sev : 'minor') as
                    | 'minor'
                    | 'moderate'
                    | 'severe',
                  effect: asStr(c.effect),
                  resolutionHint: asStr(c.resolutionHint) || undefined,
                };
              })
              .filter((c) => Boolean(c.name))
          : undefined,
        resolveConditionNames: Array.isArray(row.resolveConditionNames)
          ? row.resolveConditionNames.map(asStr).filter(Boolean)
          : undefined,
        upsertItems: Array.isArray(row.upsertItems)
          ? row.upsertItems
              .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
              .map((i) => ({
                name: asStr(i.name),
                compartment: asCompartment(i.compartment),
                quantityDelta: asNum(i.quantityDelta),
                quantity: asNum(i.quantity),
                unit: asStr(i.unit) || undefined,
                description: asStr(i.description) || undefined,
                effect: asStr(i.effect) || undefined,
              }))
              .filter((i) => Boolean(i.name))
          : undefined,
      }))
      .filter((x) => Boolean(x.name));
  }

  delta.evidence = asStr(root.evidence) || undefined;
  delta.summaryNote = asStr(root.summaryNote) || undefined;
  return delta;
}

export function applyProgressionSettlement(
  session: TheaterSession,
  delta: ProgressionDelta,
  turnIndex: number,
): { nextSession: TheaterSession; summary: ApplyProgressionSummary } {
  return applyProgressionDelta(session, delta, turnIndex);
}

export function formatProgressionSettlementSummary(summary: ApplyProgressionSummary): string {
  return `成长结算 · ${summary.compactReceipt}`;
}
