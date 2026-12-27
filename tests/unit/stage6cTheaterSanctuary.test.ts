import { describe, expect, it } from 'vitest';
import {
  extractCanonScrollExcerpt,
  resolveTheaterPortalAtmosphere,
  shouldShowTheaterPortalStage,
  stepPortalEntrance,
} from '@core/theater/theaterPortal3dLogic.js';
import {
  clampOrbCenter,
  clampOrbVerticalFraction,
  computeOrbMenuPlacement,
  DEFAULT_FLOATING_ORB_STATE,
  parseFloatingOrbState,
  projectOrbSnapResult,
  resolveOrbDockCenter,
  serializeFloatingOrbState,
} from '@core/theater/floatingOrbLogic.js';
import { resolveDiceMaterialPalette } from '@core/theater/fateDiceVisual.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function makeSession(overrides: Partial<TheaterSession> = {}): TheaterSession {
  return {
    id: 's_test',
    title: '测试剧场',
    userName: '你',
    characterName: '叙事者',
    persona: '',
    presetId: 'default',
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: null,
    messages: [],
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('Stage 6C — Theater 3D Portal, Floating Magnetic Orb & Glaze Dice Core Logic', () => {
  it('resolves genre-driven 3D doorway atmospheres across mystery/xianxia/scifi/historical and themes without color-mix()', () => {
    const mysteryDark = resolveTheaterPortalAtmosphere({
      themeId: 'ink-night',
      title: '神秘复苏',
      excerpt: '大昌市阴霾笼罩，鬼域蔓延在雾港街头。',
    });
    expect(mysteryDark.motif).toBe('mystery');
    expect(mysteryDark.woodVariant).toBe('walnut');
    expect(mysteryDark.particleCount).toBeGreaterThanOrEqual(20);
    expect(JSON.stringify(mysteryDark)).not.toContain('color-mix');

    const xianxiaLight = resolveTheaterPortalAtmosphere({
      themeId: 'paper',
      title: '问剑青云',
      excerpt: '灵气涌动，筑基剑修立于仙宗云海之上。',
    });
    expect(xianxiaLight.motif).toBe('cloud');
    expect(xianxiaLight.woodVariant).toBe('warmWalnut');

    const scifiClear = resolveTheaterPortalAtmosphere({
      themeId: 'clear',
      title: '深空轨道站',
      excerpt: '星舰穿过量子折跃通道，舷窗外是冷蓝星光。',
    });
    expect(scifiClear.motif).toBe('orbit');
    expect(scifiClear.woodVariant).toBe('mapleWood');

    const clearPlain = resolveTheaterPortalAtmosphere({
      themeId: 'clear',
      title: '未完剧场',
    });
    expect(clearPlain.motif).toBe('plain');
    expect(clearPlain.beaconHex).toBe('#185B94');
  });

  it('mounts 3D doorway only on fresh blank or single-turn canon opening and unmounts during long reading/streaming', () => {
    expect(shouldShowTheaterPortalStage(null, false)).toBe(true);
    expect(shouldShowTheaterPortalStage(makeSession(), false)).toBe(true);
    expect(shouldShowTheaterPortalStage(makeSession(), true)).toBe(false);

    const canonSession = makeSession({
      canon: {
        bookId: 'b1',
        bookTitle: '神秘复苏',
        author: '佛前献花',
        chapterTitle: '第一章 敲门声',
        chapterIndex: 0,
        fraction: 0.08,
        excerpt: '走廊尽头的感应灯闪了三下，彻底暗了下去。',
      },
      messages: [
        {
          id: 'msg_1_opening',
          role: 'assistant',
          name: '《神秘复苏》',
          content: '【原著切入】...',
          swipes: ['【原著切入】...'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
    });
    expect(shouldShowTheaterPortalStage(canonSession, false)).toBe(true);

    // Once user speaks or a second turn arrives, 3D doorway unmounts to guarantee 0% GPU in reading
    const activeReadingSession = makeSession({
      ...canonSession,
      messages: [
        ...canonSession.messages,
        {
          id: 'msg_2_user',
          role: 'user',
          name: '你',
          content: '我握紧手机退后一步。',
          swipes: ['我握紧手机退后一步。'],
          swipeIndex: 0,
          createdAt: 2,
        },
      ],
    });
    expect(shouldShowTheaterPortalStage(activeReadingSession, false)).toBe(false);

    const scroll = extractCanonScrollExcerpt(canonSession);
    expect(scroll?.bookTitle).toBe('神秘复苏');
    expect(scroll?.chapterTitle).toBe('第一章 敲门声');
    expect(scroll?.excerpt).toContain('感应灯闪了三下');
  });

  it('converges portal entrance animation cleanly so demand-driven 3D engine enters 0%-GPU idle sleep', () => {
    let state = { doorProgress: 0, driftPhase: 0 };
    let settled = false;
    let steps = 0;
    while (!settled && steps < 180) {
      const res = stepPortalEntrance(state, 1 / 60);
      state = res.next;
      settled = res.settled;
      steps += 1;
    }
    expect(settled).toBe(true);
    expect(state.doorProgress).toBe(1);
    expect(state.driftPhase).toBe(1);
    expect(steps).toBeLessThan(120);
  });

  it('snaps magnetic floating bookmark orb cleanly to left/right edges, persists safely, and keeps menu inside viewport', () => {
    expect(clampOrbVerticalFraction(-1)).toBe(0.16);
    expect(clampOrbVerticalFraction(2)).toBe(0.82);
    expect(parseFloatingOrbState('invalid-json')).toEqual(DEFAULT_FLOATING_ORB_STATE);

    const bounds = { width: 390, height: 740, topSafe: 56, bottomSafe: 86 };
    const snapLeft = projectOrbSnapResult({
      finalX: 110,
      finalY: 320,
      velocityX: -240,
      bounds,
    });
    expect(snapLeft.dockSide).toBe('left');
    expect(snapLeft.verticalFraction).toBeGreaterThanOrEqual(0.16);
    expect(snapLeft.verticalFraction).toBeLessThanOrEqual(0.82);

    const snapRight = projectOrbSnapResult({
      finalX: 250,
      finalY: 480,
      velocityX: 180,
      bounds,
    });
    expect(snapRight.dockSide).toBe('right');

    const roundTrip = parseFloatingOrbState(serializeFloatingOrbState(snapLeft));
    expect(roundTrip).toEqual(snapLeft);

    const tuckedRight = resolveOrbDockCenter({ dockSide: 'right', verticalFraction: 0.56 }, bounds, false);
    expect(tuckedRight.x).toBeGreaterThan(360);

    const clamped = clampOrbCenter(-40, 900, bounds, 23);
    expect(clamped.x).toBe(23);
    expect(clamped.y).toBeLessThanOrEqual(bounds.height - 86);

    const menuRight = computeOrbMenuPlacement({
      dockSide: 'right',
      orbCenterY: 700,
      menuWidth: 214,
      menuHeight: 280,
      bounds,
    });
    expect(menuRight.left).toBeGreaterThanOrEqual(12);
    expect(menuRight.left + 214).toBeLessThanOrEqual(bounds.width);
    expect(menuRight.top).toBeGreaterThanOrEqual(60);
    expect(menuRight.top + 280).toBeLessThanOrEqual(bounds.height - 80);

    const menuLeft = computeOrbMenuPlacement({
      dockSide: 'left',
      orbCenterY: 80,
      menuWidth: 214,
      menuHeight: 280,
      bounds,
    });
    expect(menuLeft.left).toBe(66);
    expect(menuLeft.top).toBe(60);
  });

  it('aligns 3D Fate Dice glaze palettes with Stage 6A jade, sky-glaze, and obsidian PBR finishes', () => {
    const paper = resolveDiceMaterialPalette('paper');
    const clear = resolveDiceMaterialPalette('clear');
    const ink = resolveDiceMaterialPalette('ink-night');
    expect(paper.materialLabel).toBe('羊脂暖玉');
    expect(clear.materialLabel).toBe('天青琉璃');
    expect(ink.materialLabel).toBe('黑曜鎏金');
    expect(paper.clearcoat).toBeGreaterThan(0.6);
    expect(clear.clearcoat).toBeGreaterThan(0.8);
    expect(ink.clearcoat).toBeGreaterThan(0.7);
  });
});
