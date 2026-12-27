import { describe, expect, it } from 'vitest';
import { formatDayKey, type ReadingTimeLedgerData } from '@core/books/readingTimeLedger.js';
import {
  computeOrbCarouselPose,
  computeShortestAngleDelta,
  formatReadingHourglass,
  getCenteredRealmOrder,
  getTriRealmTargetAngle,
  SETTINGS_PRIMARY_SECTIONS,
  stepCarouselAngle,
  stepTriRealmBySwipe,
  TRI_REALM_ORDER,
} from '@core/theme/settingsSanctuaryLogic.js';

describe('Stage 6E — Settings Sanctuary Pure Logic', () => {
  it('exposes exactly 4 YueJing-aligned global primary settings modules', () => {
    expect(SETTINGS_PRIMARY_SECTIONS.map((s) => s.id)).toEqual([
      'appearance',
      'reading-craft',
      'vault-archive',
      'diagnostics',
    ]);
    expect(SETTINGS_PRIMARY_SECTIONS.map((s) => s.testId)).toEqual([
      'settings-appearance',
      'settings-reading-craft',
      'settings-vault-archive',
      'settings-diagnostics',
    ]);
  });

  it('resolves horizontal swipe gestures cyclically across Tri-Realm orbs with deadzone threshold', () => {
    // Below threshold stays put
    expect(stepTriRealmBySwipe('paper', -12)).toBe('paper');
    expect(stepTriRealmBySwipe('paper', 20)).toBe('paper');

    // Swiping left advances forward (paper -> clear -> ink-night -> paper)
    expect(stepTriRealmBySwipe('paper', -48)).toBe('clear');
    expect(stepTriRealmBySwipe('clear', -48)).toBe('ink-night');
    expect(stepTriRealmBySwipe('ink-night', -48)).toBe('paper');

    // Swiping right reverses backward (paper -> ink-night -> clear -> paper)
    expect(stepTriRealmBySwipe('paper', 52)).toBe('ink-night');
    expect(stepTriRealmBySwipe('ink-night', 52)).toBe('clear');
    expect(stepTriRealmBySwipe('clear', 52)).toBe('paper');
  });

  it('places the focused orb front-and-center with highest elevation, scale, and aura while flanking others symmetrically', () => {
    for (let activeIdx = 0; activeIdx < TRI_REALM_ORDER.length; activeIdx += 1) {
      const targetAngle = getTriRealmTargetAngle(TRI_REALM_ORDER[activeIdx]);
      const poses = TRI_REALM_ORDER.map((_, idx) => computeOrbCarouselPose(idx, targetAngle));

      const focused = poses[activeIdx];
      const others = poses.filter((_, idx) => idx !== activeIdx);

      expect(Math.abs(focused.x)).toBeLessThan(1e-6);
      expect(focused.frontness).toBeCloseTo(1, 5);
      expect(focused.auraIntensity).toBeCloseTo(1, 5);

      for (const side of others) {
        expect(focused.z).toBeGreaterThan(side.z);
        expect(focused.y).toBeGreaterThan(side.y);
        expect(focused.scale).toBeGreaterThan(side.scale);
        expect(focused.auraIntensity).toBeGreaterThan(side.auraIntensity);
      }

      // Flanking orbs sit symmetrically on opposite sides
      expect(others[0].x + others[1].x).toBeCloseTo(0, 5);
      expect(Math.abs(others[0].x)).toBeGreaterThan(1.2);
    }
  });

  it('converges carousel angle deterministically via shortest circular arc so WebGL sleeps at 0% GPU', () => {
    // Wrap from ink-night (4pi/3) to paper (0) must take the short +2pi/3 arc rather than -4pi/3
    const start = getTriRealmTargetAngle('ink-night');
    const target = getTriRealmTargetAngle('paper');
    const delta = computeShortestAngleDelta(start, target);
    expect(delta).toBeGreaterThan(0);
    expect(Math.abs(delta)).toBeCloseTo((Math.PI * 2) / 3, 5);

    let angle = start;
    let settled = false;
    for (let frame = 0; frame < 90; frame += 1) {
      const step = stepCarouselAngle(angle, target, 1 / 60);
      angle = step.angle;
      if (step.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(Math.abs(computeShortestAngleDelta(angle, target))).toBeLessThanOrEqual(0.0012);
  });

  it('centers the active realm in the 2.5D fallback carousel order', () => {
    expect(getCenteredRealmOrder('paper')).toEqual(['ink-night', 'paper', 'clear']);
    expect(getCenteredRealmOrder('clear')).toEqual(['paper', 'clear', 'ink-night']);
    expect(getCenteredRealmOrder('ink-night')).toEqual(['clear', 'ink-night', 'paper']);
  });

  it('formats real reading time ledger honestly across empty, sub-minute, minute, and multi-hour states', () => {
    const now = new Date(2026, 11, 24, 14, 0, 0).getTime();
    const todayKey = formatDayKey(now);
    const yesterdayKey = formatDayKey(new Date(2026, 11, 23, 14, 0, 0).getTime());

    const empty: ReadingTimeLedgerData = {
      totalSeconds: 0,
      byDay: {},
      byBook: {},
      updatedAt: now,
    };
    const emptyRes = formatReadingHourglass(empty, now);
    expect(emptyRes.hasTodayActivity).toBe(false);
    expect(emptyRes.headline).toBe('今日尚未展卷');
    expect(emptyRes.subline).toContain('自动离线记录');

    const subMin: ReadingTimeLedgerData = {
      totalSeconds: 42,
      byDay: { [todayKey]: 42 },
      byBook: { b1: 42 },
      updatedAt: now,
    };
    const subMinRes = formatReadingHourglass(subMin, now);
    expect(subMinRes.hasTodayActivity).toBe(true);
    expect(subMinRes.headline).toBe('今日已展卷 42 秒');

    const minsAndStreak: ReadingTimeLedgerData = {
      totalSeconds: 24 * 60 + 18 * 60,
      byDay: { [yesterdayKey]: 18 * 60, [todayKey]: 24 * 60 },
      byBook: { b1: 42 * 60 },
      updatedAt: now,
    };
    const minsRes = formatReadingHourglass(minsAndStreak, now);
    expect(minsRes.headline).toBe('今日已展卷 24 分钟');
    expect(minsRes.subline).toBe('累计展卷 42 分钟 · 连续 2 天');

    const hours: ReadingTimeLedgerData = {
      totalSeconds: 85 * 60,
      byDay: { [todayKey]: 85 * 60 },
      byBook: { b1: 85 * 60 },
      updatedAt: now,
    };
    const hoursRes = formatReadingHourglass(hours, now);
    expect(hoursRes.headline).toBe('今日已展卷 1 小时 25 分钟');
  });
});
