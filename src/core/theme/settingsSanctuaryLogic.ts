/**
 * Stage 6E — Settings Sanctuary Pure Logic (Zero React / DOM / Three.js / Capacitor).
 *
 * Covers:
 * 1. Tri-Realm 3D Material Orb Carousel turntable math (swipe step, shortest-arc angular
 *    interpolation, elliptical orbit pose & elevation, demand-driven settle check).
 * 2. Reading Time Hourglass formatting driven by real `ReadingTimeLedgerData` (zero fake data).
 * 3. YueJing-aligned 4-module global Settings taxonomy & Tavern Workshop shortcut descriptors.
 */

import {
  computeReadingTimeSummary,
  formatDayKey,
  type ReadingTimeLedgerData,
} from '@core/books/readingTimeLedger.js';
import type { BuiltinThemeId } from './tokens.js';

export const TRI_REALM_ORDER: readonly BuiltinThemeId[] = ['paper', 'clear', 'ink-night'];

export interface TriRealmOrbMeta {
  id: BuiltinThemeId;
  title: string;
  materialName: string;
  ringLabel: string;
  desc: string;
  auraHex: number;
}

export const TRI_REALM_ORBS: Record<BuiltinThemeId, TriRealmOrbMeta> = {
  paper: {
    id: 'paper',
    title: '柔雾',
    materialName: '羊脂暖玉',
    ringLabel: '细金光环',
    desc: '缃叶冷玉',
    auraHex: 0x3b8f74,
  },
  clear: {
    id: 'clear',
    title: '清朗',
    materialName: '天青琉璃',
    ringLabel: '银白星环',
    desc: '澄明画册',
    auraHex: 0x4b9de0,
  },
  'ink-night': {
    id: 'ink-night',
    title: '墨夜',
    materialName: '黑曜鎏金',
    ringLabel: '鎏金星轨环',
    desc: '深夜观星',
    auraHex: 0xd9a95b,
  },
};

const TWO_PI = Math.PI * 2;
const ORB_STEP_RAD = TWO_PI / TRI_REALM_ORDER.length;

export function getTriRealmIndex(id: BuiltinThemeId): number {
  const idx = TRI_REALM_ORDER.indexOf(id);
  return idx >= 0 ? idx : 0;
}

export function getTriRealmTargetAngle(id: BuiltinThemeId): number {
  return getTriRealmIndex(id) * ORB_STEP_RAD;
}

export function normalizeSignedAngle(rad: number): number {
  let a = ((rad + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
  if (a <= -Math.PI) a += TWO_PI;
  return a === 0 ? 0 : a;
}

export function computeShortestAngleDelta(currentRad: number, targetRad: number): number {
  return normalizeSignedAngle(targetRad - currentRad);
}

/**
 * Exponentially damps carousel angle toward target along the shortest circular arc.
 * Guarantees deterministic convergence (`settled: true`) so the 3D engine sleeps at 0% GPU.
 */
export function stepCarouselAngle(
  currentRad: number,
  targetRad: number,
  dtSeconds: number,
  stiffness = 9.2,
  epsilon = 0.0012,
): { angle: number; settled: boolean } {
  const delta = computeShortestAngleDelta(currentRad, targetRad);
  if (Math.abs(delta) <= epsilon) {
    return { angle: targetRad, settled: true };
  }
  const dt = Math.max(0.001, Math.min(0.08, dtSeconds));
  const ease = 1 - Math.exp(-stiffness * dt);
  const next = currentRad + delta * ease;
  const remaining = Math.abs(computeShortestAngleDelta(next, targetRad));
  if (remaining <= epsilon) {
    return { angle: targetRad, settled: true };
  }
  return { angle: next, settled: false };
}

/**
 * Resolves horizontal swipe gesture on the Tri-Realm showcase into the next/previous realm.
 * Swiping left (`deltaX <= -thresholdPx`) rotates the carousel clockwise to the next realm;
 * swiping right (`deltaX >= thresholdPx`) rotates counter-clockwise to the previous realm.
 */
export function stepTriRealmBySwipe(
  current: BuiltinThemeId,
  deltaX: number,
  thresholdPx = 28,
): BuiltinThemeId {
  const idx = getTriRealmIndex(current);
  const count = TRI_REALM_ORDER.length;
  if (deltaX <= -thresholdPx) {
    return TRI_REALM_ORDER[(idx + 1) % count];
  }
  if (deltaX >= thresholdPx) {
    return TRI_REALM_ORDER[(idx + count - 1) % count];
  }
  return current;
}

export interface OrbCarouselPose {
  x: number;
  y: number;
  z: number;
  scale: number;
  frontness: number;
  auraIntensity: number;
}

/**
 * Computes 3D turntable coordinates for orb `orbIndex` given the current carousel focus angle.
 * When `orbIndex * (2π/3) === focusAngleRad`, the orb sits front-and-center, micro-lifted,
 * scaled up, and bathed in its theme aura; the other two flank symmetrically left and right.
 */
export function computeOrbCarouselPose(
  orbIndex: number,
  focusAngleRad: number,
  radiusX = 1.88,
  radiusZ = 0.66,
): OrbCarouselPose {
  const rel = normalizeSignedAngle(orbIndex * ORB_STEP_RAD - focusAngleRad);
  const sinR = Math.sin(rel);
  const cosR = Math.cos(rel);
  const frontness = Math.max(0, Math.min(1, (cosR + 1) * 0.5));
  return {
    x: sinR * radiusX,
    y: -0.05 + frontness * 0.27,
    z: cosR * radiusZ,
    scale: 0.84 + frontness * 0.32,
    frontness,
    auraIntensity: frontness * frontness * frontness,
  };
}

/**
 * Returns the left-to-right visual ordering of the 3 realms for the 2.5D fallback carousel,
 * placing the selected realm cleanly in the center slot.
 */
export function getCenteredRealmOrder(active: BuiltinThemeId): [BuiltinThemeId, BuiltinThemeId, BuiltinThemeId] {
  const idx = getTriRealmIndex(active);
  const count = TRI_REALM_ORDER.length;
  return [
    TRI_REALM_ORDER[(idx + count - 1) % count],
    TRI_REALM_ORDER[idx],
    TRI_REALM_ORDER[(idx + 1) % count],
  ];
}

export interface ReadingHourglassDisplay {
  headline: string;
  subline: string;
  hasTodayActivity: boolean;
  todaySeconds: number;
  todayMinutes: number;
  totalMinutes: number;
  streakDays: number;
}

/**
 * Formats real `ReadingTimeLedgerData` into honest Chinese copy for the YueJing-style
 * "今日展卷记录" hourglass medallion card. Never fabricates durations or streak numbers.
 */
export function formatReadingHourglass(
  data: ReadingTimeLedgerData,
  nowMs = Date.now(),
): ReadingHourglassDisplay {
  const summary = computeReadingTimeSummary(data, nowMs);
  const todayKey = formatDayKey(nowMs);
  const todaySeconds = Math.max(0, Math.floor(data.byDay[todayKey] ?? 0));

  let headline: string;
  if (todaySeconds <= 0) {
    headline = '今日尚未展卷';
  } else if (todaySeconds < 60) {
    headline = `今日已展卷 ${todaySeconds} 秒`;
  } else if (summary.todayMinutes < 60) {
    headline = `今日已展卷 ${summary.todayMinutes} 分钟`;
  } else {
    const hours = Math.floor(summary.todayMinutes / 60);
    const remMins = summary.todayMinutes % 60;
    headline = remMins > 0 ? `今日已展卷 ${hours} 小时 ${remMins} 分钟` : `今日已展卷 ${hours} 小时`;
  }

  let subline: string;
  if (summary.totalMinutes > 0 && summary.streakDays > 0) {
    subline = `累计展卷 ${summary.totalMinutes} 分钟 · 连续 ${summary.streakDays} 天`;
  } else if (summary.totalMinutes > 0) {
    subline = `累计展卷 ${summary.totalMinutes} 分钟`;
  } else if (todaySeconds > 0) {
    subline = '离线自动计时已开启';
  } else {
    subline = '翻开藏书阁任意书册后自动离线记录';
  }

  return {
    headline,
    subline,
    hasTodayActivity: todaySeconds > 0,
    todaySeconds,
    todayMinutes: summary.todayMinutes,
    totalMinutes: summary.totalMinutes,
    streakDays: summary.streakDays,
  };
}

export type SettingsPrimarySectionId =
  | 'appearance'
  | 'reading-craft'
  | 'vault-archive'
  | 'diagnostics';

export interface SettingsPrimarySectionSpec {
  id: SettingsPrimarySectionId;
  title: string;
  tone: 'jade' | 'azure' | 'gilt' | 'ink';
  testId: string;
}

/**
 * YueJing-aligned 4 global app control sections for Settings (Stage 6E).
 * Creative/AI sub-systems (Model Routes, Sampling Params, Cinema Director, Tavern Rules)
 * reside in Tavern Workshop's 3D Creation Workbench and are 1-tap reachable via the
 * dedicated Workshop Shortcut Card on the Settings main screen.
 */
export const SETTINGS_PRIMARY_SECTIONS: readonly SettingsPrimarySectionSpec[] = [
  {
    id: 'appearance',
    title: '书斋外观与光影',
    tone: 'jade',
    testId: 'settings-appearance',
  },
  {
    id: 'reading-craft',
    title: '阅读与空间手感',
    tone: 'azure',
    testId: 'settings-reading-craft',
  },
  {
    id: 'vault-archive',
    title: '密钥保险箱与开放归档',
    tone: 'gilt',
    testId: 'settings-vault-archive',
  },
  {
    id: 'diagnostics',
    title: '本机诊断与关于',
    tone: 'ink',
    testId: 'settings-diagnostics',
  },
];
