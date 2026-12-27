import { describe, expect, it } from 'vitest';
import {
  applyInspectDragDelta,
  clampInspectAngles,
  computeBookPhysicalDims,
  computeBookshelf3DLayout,
  createInitialInspectState,
  getShelfThemeWoodSpec,
  INSPECT_PITCH_LIMIT,
  INSPECT_YAW_LIMIT,
  resolveShelfGridSpec,
  stepBookInspectKinematics,
  type Bookshelf3DBookInput,
} from '../../src/core/books/bookshelf3dLayout.js';

function makeBook(idx: number, overrides: Partial<Bookshelf3DBookInput> = {}): Bookshelf3DBookInput {
  return {
    id: `book_${idx}`,
    title: `藏书卷${idx}`,
    author: `作者${idx}`,
    format: idx % 2 === 0 ? 'epub' : 'txt',
    chapterCount: 12 + idx * 5,
    fileSize: 120_000 + idx * 80_000,
    hasCoverImage: idx === 0,
    progressFraction: idx === 0 ? 0.35 : 0,
    isLeadReading: idx === 0,
    ...overrides,
  };
}

describe('Stage 6B — Pure-TS 3D Wooden Bookshelf Layout & Inspect Kinematics', () => {
  it('maps each built-in theme to its dedicated architectural wood material', () => {
    expect(getShelfThemeWoodSpec('paper').woodMaterial).toBe('warmWalnut');
    expect(getShelfThemeWoodSpec('clear').woodMaterial).toBe('mapleWood');
    expect(getShelfThemeWoodSpec('ink-night').woodMaterial).toBe('walnut');
  });

  it('never leaves sparse libraries (0, 1, or 2 books) barren: composes brass bookends and add-book slots across 2 tiers', () => {
    const emptyLayout = computeBookshelf3DLayout({ books: [], viewportWidth: 390 });
    expect(emptyLayout.rows).toBe(2);
    expect(emptyLayout.columns).toBe(3);
    expect(emptyLayout.books).toHaveLength(0);
    expect(emptyLayout.addSlots.length).toBeGreaterThanOrEqual(2);
    expect(emptyLayout.bookends.length).toBeGreaterThanOrEqual(4);

    const singleBookLayout = computeBookshelf3DLayout({
      books: [makeBook(0, { title: '神秘复苏' })],
      viewportWidth: 390,
    });
    expect(singleBookLayout.books).toHaveLength(1);
    expect(singleBookLayout.books[0].hasRibbon).toBe(true);
    // Row 0 has 1 book -> flanked by a brass bookend & an add slot; Row 1 has add slot + flanking bookends
    expect(singleBookLayout.bookends.some((b) => b.row === 0)).toBe(true);
    expect(singleBookLayout.addSlots.some((s) => s.row === 0)).toBe(true);
    expect(singleBookLayout.addSlots.some((s) => s.row === 1)).toBe(true);
  });

  it('paginates 100+ books cleanly without capping book count or overflowing page bounds', () => {
    const manyBooks = Array.from({ length: 120 }, (_, i) => makeBook(i));
    const mobileFirst = computeBookshelf3DLayout({
      books: manyBooks,
      viewportWidth: 390,
      pageIndex: 0,
    });
    expect(mobileFirst.pageSize).toBe(6);
    expect(mobileFirst.totalPages).toBe(20);
    expect(mobileFirst.books).toHaveLength(6);

    const desktopOverflow = computeBookshelf3DLayout({
      books: manyBooks,
      viewportWidth: 1280,
      pageIndex: 999,
    });
    expect(resolveShelfGridSpec(1280).columns).toBe(5);
    expect(desktopOverflow.pageSize).toBe(10);
    expect(desktopOverflow.totalPages).toBe(12);
    expect(desktopOverflow.pageIndex).toBe(11);
    expect(desktopOverflow.books).toHaveLength(10);
  });

  it('derives realistic varying fine-press hardcover thicknesses from book size & chapters', () => {
    const slim = computeBookPhysicalDims(
      makeBook(1, { chapterCount: 2, fileSize: 4_000, title: '薄册' }),
    );
    const thick = computeBookPhysicalDims(
      makeBook(2, { chapterCount: 240, fileSize: 3_500_000, title: '长篇巨著' }),
    );
    expect(thick.thickness).toBeGreaterThan(slim.thickness);
    expect(slim.width / slim.height).toBeCloseTo(0.715, 2);
    expect(thick.clothToneIndex).toBeGreaterThanOrEqual(0);
    expect(thick.clothToneIndex).toBeLessThan(6);
  });

  it('clamps interactive drag-inspect yaw/pitch angles and settles to idle sleep', () => {
    let state = createInitialInspectState();
    state = applyInspectDragDelta(state, 5000, -5000);
    expect(state.targetYaw).toBe(INSPECT_YAW_LIMIT);
    expect(state.targetPitch).toBe(-INSPECT_PITCH_LIMIT);

    const safeAngles = clampInspectAngles(Number.NaN, Number.POSITIVE_INFINITY);
    expect(safeAngles).toEqual({ yaw: 0, pitch: 0 });

    // Simulate draw-out settling to idle (0%-GPU sleep)
    let settled = false;
    for (let i = 0; i < 160; i += 1) {
      const step = stepBookInspectKinematics({
        state,
        isInspecting: true,
        isUnfolding: false,
        dtSeconds: 0.016,
      });
      state = step.next;
      if (step.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(state.pullProgress).toBe(1);
    expect(state.currentYaw).toBe(state.targetYaw);
  });

  it('completes 3D cover unfold within ~260ms and returns to shelf cleanly when dismissed', () => {
    let state = createInitialInspectState();
    state.pullProgress = 1;
    let completed = false;
    let elapsed = 0;

    while (!completed && elapsed < 0.5) {
      const step = stepBookInspectKinematics({
        state,
        isInspecting: true,
        isUnfolding: true,
        dtSeconds: 0.02,
        unfoldDurationSeconds: 0.26,
      });
      state = step.next;
      elapsed += 0.02;
      if (step.unfoldCompleted) completed = true;
    }

    expect(completed).toBe(true);
    expect(elapsed).toBeLessThanOrEqual(0.32);
    expect(state.unfoldProgress).toBe(1);

    // Dismiss back onto wooden shelf -> settles cleanly back to pullProgress = 0
    let returned = false;
    for (let i = 0; i < 160; i += 1) {
      const step = stepBookInspectKinematics({
        state,
        isInspecting: false,
        isUnfolding: false,
        dtSeconds: 0.016,
      });
      state = step.next;
      if (step.settled) {
        returned = true;
        break;
      }
    }
    expect(returned).toBe(true);
    expect(state.pullProgress).toBe(0);
    expect(state.unfoldProgress).toBe(0);
  });
});
