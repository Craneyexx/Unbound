/**
 * workbench3dLogic (Stage 6D) — Pure TypeScript Layout, Theme Palettes, Spring-Lift Kinematics,
 * View Mode Persistence, Quick-Import Classification & Stage 7 Extension Slot Contracts
 * for the Tavern Workshop Full-3D Miniature Creation Workbench.
 *
 * Strictly pure TS: ZERO React, DOM, Three.js, or Capacitor imports.
 */

import type { BuiltinThemeId } from '../theme/tokens.js';

export type WorkbenchArtifactId =
  | 'cards'
  | 'lore'
  | 'tuning'
  | 'extensions'
  | 'compass';

export type WorkshopViewMode = 'workbench' | 'list';

export type WorkbenchSealTone = 'cinnabar' | 'jade' | 'gilt' | 'azure' | 'ink';

export interface WorkbenchArtifactSpec {
  id: WorkbenchArtifactId;
  order: number;
  name: string;
  shortLabel: string;
  moduleTitle: string;
  subtitle: string;
  sealTone: WorkbenchSealTone;
  /** Default 3D tabletop coordinates on mobile portrait (compact 2-back / 3-front diorama). */
  portraitPos: { x: number; z: number; rotY: number; scale: number };
  /** Wide desktop tabletop coordinates (panoramic staggered museum desk). */
  desktopPos: { x: number; z: number; rotY: number; scale: number };
  /** Approximate footprint radius in world units for overlap-free layout verification. */
  footprintRadius: number;
  /** Vertical offset from tabletop surface to label anchor in world units. */
  labelHeight: number;
}

export const WORKBENCH_ARTIFACT_ORDER: readonly WorkbenchArtifactId[] = [
  'cards',
  'lore',
  'tuning',
  'extensions',
  'compass',
] as const;

export const WORKBENCH_ARTIFACTS: Record<WorkbenchArtifactId, WorkbenchArtifactSpec> = {
  cards: {
    id: 'cards',
    order: 0,
    name: '扇形立绘角色牌组',
    shortLabel: '角色牌组',
    moduleTitle: '角色画廊',
    subtitle: '角色卡 V1/V2/V3 立绘、设定与开场白',
    sealTone: 'cinnabar',
    portraitPos: { x: -1.36, z: 0.8, rotY: 0.24, scale: 0.96 },
    desktopPos: { x: -2.26, z: 0.44, rotY: 0.26, scale: 1.04 },
    footprintRadius: 0.56,
    labelHeight: 0.98,
  },
  lore: {
    id: 'lore',
    order: 1,
    name: '皮面烫金古籍',
    shortLabel: '古籍典藏',
    moduleTitle: '世界书与资料库',
    subtitle: '世界书词条、原著提炼与参考资料库',
    sealTone: 'jade',
    portraitPos: { x: -1.06, z: -0.76, rotY: 0.22, scale: 0.94 },
    desktopPos: { x: -1.14, z: -0.66, rotY: 0.18, scale: 1.02 },
    footprintRadius: 0.58,
    labelHeight: 0.72,
  },
  tuning: {
    id: 'tuning',
    order: 2,
    name: '黄铜齿轮调律仪',
    shortLabel: '齿轮调律',
    moduleTitle: '调律与规则工坊',
    subtitle: '预设排序、正则、快捷回复、彩排与采样参数',
    sealTone: 'gilt',
    portraitPos: { x: 0.0, z: 0.9, rotY: -0.05, scale: 0.96 },
    desktopPos: { x: 0.02, z: 0.68, rotY: -0.08, scale: 1.04 },
    footprintRadius: 0.56,
    labelHeight: 0.88,
  },
  extensions: {
    id: 'extensions',
    order: 3,
    name: '磨砂琉璃扩展魔方',
    shortLabel: '琉璃扩展',
    moduleTitle: '插件与扩展中心',
    subtitle: '酒馆兼容规则、沙盒隔离与扩展接口位',
    sealTone: 'azure',
    portraitPos: { x: 1.08, z: -0.74, rotY: -0.34, scale: 0.94 },
    desktopPos: { x: 1.18, z: -0.64, rotY: -0.32, scale: 1.02 },
    footprintRadius: 0.5,
    labelHeight: 0.96,
  },
  compass: {
    id: 'compass',
    order: 4,
    name: '星轨水晶罗盘',
    shortLabel: '星轨罗盘',
    moduleTitle: '模型路由与导演连接',
    subtitle: 'API 路由、生图导演默认与本地酒馆连接',
    sealTone: 'ink',
    portraitPos: { x: 1.36, z: 0.8, rotY: -0.22, scale: 0.96 },
    desktopPos: { x: 2.26, z: 0.44, rotY: -0.24, scale: 1.04 },
    footprintRadius: 0.54,
    labelHeight: 0.78,
  },
};

export interface WorkbenchPlacement {
  id: WorkbenchArtifactId;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
  footprintRadius: number;
  labelAnchorY: number;
}

export interface WorkbenchLayoutResult {
  isWide: boolean;
  tableWidth: number;
  tableDepth: number;
  cameraPosition: [number, number, number];
  cameraTarget: [number, number, number];
  cameraFov: number;
  placements: WorkbenchPlacement[];
}

/**
 * Computes responsive 3D tabletop placements so all 5 artifacts remain clearly legible,
 * sculpturally balanced, and completely non-overlapping on both 390x844 mobile portrait
 * and 1280x800 desktop landscape viewports.
 */
export function computeWorkbenchArtifactLayout(viewportWidth: number): WorkbenchLayoutResult {
  const isWide = viewportWidth >= 680;
  const placements: WorkbenchPlacement[] = WORKBENCH_ARTIFACT_ORDER.map((id) => {
    const spec = WORKBENCH_ARTIFACTS[id];
    const p = isWide ? spec.desktopPos : spec.portraitPos;
    return {
      id,
      x: p.x,
      y: 0,
      z: p.z,
      rotY: p.rotY,
      scale: p.scale,
      footprintRadius: spec.footprintRadius * p.scale,
      labelAnchorY: spec.labelHeight * p.scale,
    };
  });

  if (isWide) {
    return {
      isWide: true,
      tableWidth: 6.4,
      tableDepth: 3.1,
      cameraPosition: [0, 3.65, 4.75],
      cameraTarget: [0, 0.22, 0.08],
      cameraFov: 34,
      placements,
    };
  }

  return {
    isWide: false,
    tableWidth: 4.35,
    tableDepth: 3.25,
    cameraPosition: [0, 3.92, 4.55],
    cameraTarget: [0, 0.16, 0.14],
    cameraFov: 39,
    placements,
  };
}

/**
 * Verifies minimum pairwise center-to-center clearance minus combined radii across all 5 artifacts.
 * Positive values guarantee zero geometric interpenetration on the tabletop.
 */
export function computeMinimumArtifactClearance(placements: readonly WorkbenchPlacement[]): number {
  let minClearance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < placements.length; i += 1) {
    for (let j = i + 1; j < placements.length; j += 1) {
      const a = placements[i];
      const b = placements[j];
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      const clearance = dist - (a.footprintRadius + b.footprintRadius);
      if (clearance < minClearance) {
        minClearance = clearance;
      }
    }
  }
  return Number.isFinite(minClearance) ? minClearance : 0;
}

export interface WorkbenchThemeSpec {
  themeId: BuiltinThemeId;
  tableWoodKey: 'warmWalnut' | 'mapleWood' | 'walnut';
  trimKey: 'brushedBrass';
  blotterHex: string;
  blotterBorderHex: string;
  lampShadeHex: string;
  lampConeHex: string;
  lampIntensity: number;
  ambientHex: string;
  ambientIntensity: number;
  fillHex: string;
  fillIntensity: number;
  rimHex: string;
  rimIntensity: number;
  cubeTintHex: string;
  cubeCoreHex: string;
  compassDialHex: string;
  bgGradientCss: string;
  lampGlowRgba: string;
  deskTitle: string;
}

export function getWorkbenchThemeSpec(themeId: BuiltinThemeId): WorkbenchThemeSpec {
  switch (themeId) {
    case 'clear':
      return {
        themeId: 'clear',
        tableWoodKey: 'mapleWood',
        trimKey: 'brushedBrass',
        blotterHex: '#314459',
        blotterBorderHex: '#B69A6B',
        lampShadeHex: '#1E5A88',
        lampConeHex: '#FFF6E2',
        lampIntensity: 2.55,
        ambientHex: '#F3F7FB',
        ambientIntensity: 0.72,
        fillHex: '#DCEBF8',
        fillIntensity: 0.78,
        rimHex: '#FFF3D8',
        rimIntensity: 0.98,
        cubeTintHex: '#8CC4EC',
        cubeCoreHex: '#2C7CC0',
        compassDialHex: '#183049',
        bgGradientCss: 'linear-gradient(180deg, #E8EEF5 0%, #F4F7FA 55%, #E3EBF3 100%)',
        lampGlowRgba: 'rgba(255, 240, 200, 0.42)',
        deskTitle: '冷玉枫木星台',
      };
    case 'ink-night':
      return {
        themeId: 'ink-night',
        tableWoodKey: 'walnut',
        trimKey: 'brushedBrass',
        blotterHex: '#151B22',
        blotterBorderHex: '#C99E54',
        lampShadeHex: '#1A5243',
        lampConeHex: '#FFDCA0',
        lampIntensity: 3.15,
        ambientHex: '#2A3342',
        ambientIntensity: 0.56,
        fillHex: '#5A7B8C',
        fillIntensity: 0.58,
        rimHex: '#F0C070',
        rimIntensity: 1.35,
        cubeTintHex: '#5CA89A',
        cubeCoreHex: '#E0B462',
        compassDialHex: '#0F1620',
        bgGradientCss: 'linear-gradient(180deg, #0D1116 0%, #151B22 52%, #10141A 100%)',
        lampGlowRgba: 'rgba(232, 184, 98, 0.30)',
        deskTitle: '深漆胡桃鎏金暗房台',
      };
    case 'paper':
    default:
      return {
        themeId: 'paper',
        tableWoodKey: 'warmWalnut',
        trimKey: 'brushedBrass',
        blotterHex: '#354841',
        blotterBorderHex: '#C29A52',
        lampShadeHex: '#1E5B4A',
        lampConeHex: '#FFE8BA',
        lampIntensity: 2.85,
        ambientHex: '#FFF6E6',
        ambientIntensity: 0.68,
        fillHex: '#D8EBE1',
        fillIntensity: 0.68,
        rimHex: '#FFE2AC',
        rimIntensity: 1.12,
        cubeTintHex: '#7BC2AE',
        cubeCoreHex: '#247862',
        compassDialHex: '#1A2D28',
        bgGradientCss: 'linear-gradient(180deg, #EFE7D8 0%, #F6F0E4 55%, #E8DDCA 100%)',
        lampGlowRgba: 'rgba(246, 208, 134, 0.44)',
        deskTitle: '温润胡桃暖灯台',
      };
  }
}

export interface ArtifactMotionState {
  lift: number;
  glow: number;
  accentSpin: number;
}

export interface WorkbenchMotionStepResult {
  next: Record<WorkbenchArtifactId, ArtifactMotionState>;
  entranceProgress: number;
  settled: boolean;
}

export function createInitialArtifactMotion(): Record<WorkbenchArtifactId, ArtifactMotionState> {
  return {
    cards: { lift: 0, glow: 0, accentSpin: 0 },
    lore: { lift: 0, glow: 0, accentSpin: 0 },
    tuning: { lift: 0, glow: 0, accentSpin: 0 },
    extensions: { lift: 0, glow: 0, accentSpin: 0 },
    compass: { lift: 0, glow: 0, accentSpin: 0 },
  };
}

/**
 * Steps bounded spring-damped entrance + hover/selected lift & subtle kinetic accents
 * (brass gears turning gently, crystal compass needle aligning, frosted cube tilting).
 * Returns `settled: true` once all values converge within epsilon so SanctuaryEngine sleeps at 0% GPU.
 */
export function stepWorkbenchArtifactMotion(args: {
  state: Record<WorkbenchArtifactId, ArtifactMotionState>;
  entranceProgress: number;
  highlightedId: WorkbenchArtifactId | null;
  dtSeconds: number;
}): WorkbenchMotionStepResult {
  const dt = Math.max(0.001, Math.min(0.08, args.dtSeconds));
  const lerpFactor = 1 - Math.exp(-11.5 * dt);

  let nextEntrance = args.entranceProgress;
  let settled = true;

  if (nextEntrance < 1) {
    nextEntrance = Math.min(1, nextEntrance + dt / 0.68);
    if (nextEntrance < 1) settled = false;
  }

  const next = {} as Record<WorkbenchArtifactId, ArtifactMotionState>;
  for (const id of WORKBENCH_ARTIFACT_ORDER) {
    const prev = args.state[id];
    const active = args.highlightedId === id;
    const targetLift = active ? 1 : 0;
    const targetGlow = active ? 1 : 0;
    const targetSpin = active ? 1 : 0;

    let lift = prev.lift + (targetLift - prev.lift) * lerpFactor;
    let glow = prev.glow + (targetGlow - prev.glow) * lerpFactor;
    let accentSpin = prev.accentSpin + (targetSpin - prev.accentSpin) * (1 - Math.exp(-7.5 * dt));

    if (Math.abs(targetLift - lift) < 0.0025) lift = targetLift;
    else settled = false;

    if (Math.abs(targetGlow - glow) < 0.0025) glow = targetGlow;
    else settled = false;

    if (Math.abs(targetSpin - accentSpin) < 0.0025) accentSpin = targetSpin;
    else settled = false;

    next[id] = { lift, glow, accentSpin };
  }

  return {
    next,
    entranceProgress: nextEntrance,
    settled,
  };
}

export const WORKSHOP_VIEW_PREF_KEY = 'unbound_workshop_view_v1';

export function parseWorkshopViewMode(raw: string | null | undefined): WorkshopViewMode {
  return raw === 'list' ? 'list' : 'workbench';
}

export type QuickImportTarget = 'card' | 'preset' | 'worldbook' | 'regex' | 'qr' | 'bank' | 'plugin';

/**
 * Classifies an arbitrary local file dropped into the Workbench Quick-Import slot so
 * users can import PNG/JSON cards, worldbooks, presets, regexes, quick replies,
 * TavernHelper/Twintails plugins, or markdown notes directly from the workbench.
 */
export function detectWorkshopImportKind(
  fileName: string,
  textSample?: string,
): QuickImportTarget {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.png')) return 'card';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'plugin';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'bank';

  if (textSample) {
    try {
      const parsed = JSON.parse(textSample.replace(/^\uFEFF/, '')) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        if (
          typeof parsed.spec === 'string' &&
          parsed.spec.toLowerCase().includes('chara_card')
        ) {
          return 'card';
        }
        if (typeof parsed.first_mes === 'string' || (parsed.data && typeof (parsed.data as Record<string, unknown>).first_mes === 'string')) {
          return 'card';
        }
        if (Array.isArray(parsed.qrList) || Array.isArray(parsed.quickReplies)) {
          return 'qr';
        }
        if (
          typeof parsed.findRegex === 'string' ||
          (Array.isArray(parsed) &&
            parsed.length > 0 &&
            typeof (parsed[0] as Record<string, unknown>)?.findRegex === 'string')
        ) {
          return 'regex';
        }
        if (
          (typeof parsed.type === 'string' && parsed.type.toLowerCase() === 'script') ||
          (typeof parsed.content === 'string' &&
            ('button' in parsed || 'export_with' in parsed || 'info' in parsed)) ||
          (Array.isArray(parsed.scripts) && parsed.scripts.length > 0) ||
          (Array.isArray(parsed) &&
            parsed.length > 0 &&
            typeof (parsed[0] as Record<string, unknown>)?.content === 'string' &&
            (parsed[0] as Record<string, unknown>)?.type === 'script') ||
          (typeof parsed.js === 'string' && (typeof parsed.display_name === 'string' || typeof parsed.name === 'string'))
        ) {
          return 'plugin';
        }
        if (
          parsed.entries &&
          typeof parsed.entries === 'object' &&
          !Array.isArray(parsed.prompts)
        ) {
          return 'worldbook';
        }
        if (
          Array.isArray(parsed.prompts) ||
          Array.isArray(parsed.prompt_order) ||
          typeof parsed.temperature === 'number'
        ) {
          return 'preset';
        }
        if (typeof parsed.name === 'string' && typeof parsed.description === 'string') {
          return 'card';
        }
      }
    } catch {
      return 'bank';
    }
  }

  return 'card';
}

export interface WorkshopExtensionSlotSpec {
  id: 'prompt-hook' | 'slash-command' | 'stage-widget' | 'theme-skin' | 'node-backend';
  name: string;
  apiSurface: string;
  description: string;
  sandboxPolicy: string;
  stageStatus: 'active-compat' | 'stage7-reserved';
  statusLabel: string;
}

export const WORKSHOP_EXTENSION_SLOTS: readonly WorkshopExtensionSlotSpec[] = [
  {
    id: 'prompt-hook',
    name: '提示词、SPreset 与宏管线',
    apiSurface: 'SPreset / MacroNest / ChatSquash',
    description: '跟随当前全局预设自动联动内嵌正则、SPreset 压扁与后处理、嵌套宏与变量路径读写，未知字段原样透传。',
    sandboxPolicy: '纯数据管线 · 零宿主密钥暴露',
    stageStatus: 'active-compat',
    statusLabel: '兼容层就绪',
  },
  {
    id: 'stage-widget',
    name: '前端状态卡片沙盒桥',
    apiSurface: 'TavernHelper / jQuery / CDN Assets',
    description: '默认放开外链图片/字体/样式与 CDN 资源，内置 jQuery 与 TavernHelper 实时通信，主题切换热推不丢状态。',
    sandboxPolicy: 'allow-scripts 隔离 · 零密钥暴露',
    stageStatus: 'active-compat',
    statusLabel: '沙盒已启用',
  },
  {
    id: 'slash-command',
    name: '浏览器扩展宿主与脚本运行时',
    apiSurface: 'TavernHelper / STscript / Extensions',
    description: '支持挂载完整扩展原生设置界面、独立脚本包与预设内嵌脚本/定时任务，默认开启免打扰，代理 generateRaw 且分支严格隔离。',
    sandboxPolicy: '默认开启 · 宿主代发模型',
    stageStatus: 'active-compat',
    statusLabel: '运行时就绪',
  },
  {
    id: 'theme-skin',
    name: '视觉主题与样式包扩展',
    apiSurface: 'UnboundThemePack.v1.cssTokens',
    description: '基于 --ub-* 令牌与自定义 CSS 挂载点导入社区主题包，适配浅/深三境材质体系。',
    sandboxPolicy: '纯 CSS 令牌 · 无脚本注入',
    stageStatus: 'active-compat',
    statusLabel: '令牌已开放',
  },
  {
    id: 'node-backend',
    name: '桌面服务端 Node 插件诊断',
    apiSurface: 'Express /api/plugins/* · fs',
    description: '极少数依赖桌面端 Node.js 本地文件系统或原生 ST 服务端路由的冷门扩展，将在诊断详情中诚实标注不可用原因。',
    sandboxPolicy: '移动端无 Node 后端 · 透明诊断',
    stageStatus: 'stage7-reserved',
    statusLabel: '仅桌面端诊断',
  },
] as const;
