/**
 * Pure-TS layout, physical proportions, bookend/add-slot placement, and damped inspect/unfold
 * physics for Stage 6B (全 3D 暖灯胡桃木书架与 3D 实体抽书展卷).
 *
 * Strictly zero Three.js / React / DOM / Capacitor imports (enforced by AGENTS.md).
 */

import type { BookFormat } from './bookStore.js';
import type { BuiltinThemeId } from '../theme/tokens.js';

export interface Bookshelf3DBookInput {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  chapterCount: number;
  fileSize: number;
  hasCoverImage: boolean;
  progressFraction: number;
  isLeadReading?: boolean;
}

export interface BookPhysicalDims {
  width: number;
  height: number;
  thickness: number;
  clothToneIndex: number;
}

export interface ShelfBookSlot {
  bookId: string;
  row: number;
  col: number;
  /** Center X in 3D world units */
  x: number;
  /** Center Y in 3D world units (resting directly on top of shelf plank) */
  y: number;
  /** Center Z in 3D world units */
  z: number;
  /** Gentle organic tilt in radians for living library character */
  restingYaw: number;
  dims: BookPhysicalDims;
  hasRibbon: boolean;
}

export interface ShelfBrassBookendSlot {
  row: number;
  x: number;
  y: number;
  z: number;
  side: 'left' | 'right';
}

export interface ShelfAddBookSlot {
  id: string;
  row: number;
  col: number;
  x: number;
  y: number;
  z: number;
  label: string;
}

export interface ShelfPlankLayout {
  row: number;
  /** Top surface Y where books rest */
  surfaceY: number;
  /** Center Y of the plank mesh */
  plankY: number;
  plankThickness: number;
  /** Lamp bar Y mounted under the upper bay roof / shelf above */
  lampY: number;
  width: number;
  depth: number;
}

export interface Bookshelf3DLayoutResult {
  columns: number;
  rows: number;
  pageSize: number;
  pageIndex: number;
  totalPages: number;
  cabinetWidth: number;
  cabinetHeight: number;
  cabinetDepth: number;
  planks: ShelfPlankLayout[];
  books: ShelfBookSlot[];
  bookends: ShelfBrassBookendSlot[];
  addSlots: ShelfAddBookSlot[];
}

export interface ShelfThemeWoodSpec {
  themeId: BuiltinThemeId;
  woodMaterial: 'warmWalnut' | 'mapleWood' | 'walnut';
  woodLabel: string;
  backboardColor: number;
  lampColor: number;
  lampIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  keyLightColor: number;
  keyLightIntensity: number;
  rimLightColor: number;
  rimLightIntensity: number;
  addGlowColor: number;
}

export const SHELF_THEME_WOOD_SPECS: Record<BuiltinThemeId, ShelfThemeWoodSpec> = {
  paper: {
    themeId: 'paper',
    woodMaterial: 'warmWalnut',
    woodLabel: '浅胡桃温润木阁',
    backboardColor: 0x5c4433,
    lampColor: 0xffe4b2,
    lampIntensity: 1.55,
    ambientColor: 0xf7eedc,
    ambientIntensity: 0.42,
    keyLightColor: 0xfff3d8,
    keyLightIntensity: 1.38,
    rimLightColor: 0xd8eadf,
    rimLightIntensity: 0.54,
    addGlowColor: 0xd9a95b,
  },
  clear: {
    themeId: 'clear',
    woodMaterial: 'mapleWood',
    woodLabel: '素雅枫木画阁',
    backboardColor: 0x8f7d69,
    lampColor: 0xfff4df,
    lampIntensity: 1.45,
    ambientColor: 0xf5f9ff,
    ambientIntensity: 0.48,
    keyLightColor: 0xfcfdff,
    keyLightIntensity: 1.35,
    rimLightColor: 0xb4d8f6,
    rimLightIntensity: 0.62,
    addGlowColor: 0x4b8ec4,
  },
  'ink-night': {
    themeId: 'ink-night',
    woodMaterial: 'walnut',
    woodLabel: '深胡桃暗房书柜',
    backboardColor: 0x221813,
    lampColor: 0xffce82,
    lampIntensity: 1.95,
    ambientColor: 0x2a3342,
    ambientIntensity: 0.34,
    keyLightColor: 0xffe2ad,
    keyLightIntensity: 1.32,
    rimLightColor: 0x76b8a2,
    rimLightIntensity: 0.56,
    addGlowColor: 0xd9a95b,
  },
};

export function getShelfThemeWoodSpec(themeId: BuiltinThemeId): ShelfThemeWoodSpec {
  return SHELF_THEME_WOOD_SPECS[themeId] ?? SHELF_THEME_WOOD_SPECS.paper;
}

export function hashBookTitleSeed(title: string): number {
  const clean = title.replace(/^[《「『【(\s]+|[》」』】)\s]+$/g, '').trim() || '未命名';
  let seed = 0;
  for (let i = 0; i < clean.length; i += 1) {
    seed = (seed * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return seed;
}

/**
 * Computes realistic hardcover physical proportions from book metadata (chapter count & file size)
 * so books on the wooden shelf exhibit natural fine-press thickness and subtle height variation.
 */
export function computeBookPhysicalDims(book: Bookshelf3DBookInput): BookPhysicalDims {
  const seed = hashBookTitleSeed(book.title);
  // Subtle organic height variation (1.28 ~ 1.38 units) & proportional width (~1 : 1.41 fine-press ratio)
  const height = 1.28 + ((seed % 11) / 10) * 0.1;
  const width = Number((height * 0.715).toFixed(4));

  // Derive realistic hardcover thickness from chapter count & file size (bounded for clean shelf spacing)
  const sizeKb = Math.max(0, book.fileSize / 1024);
  const sizeFactor = Math.min(1, Math.log10(1 + sizeKb) / 3.4);
  const chapterFactor = Math.min(1, Math.max(0, book.chapterCount) / 120);
  const weight = Math.max(sizeFactor, chapterFactor);
  const thickness = Number((0.15 + weight * 0.13).toFixed(4));

  return {
    width,
    height: Number(height.toFixed(4)),
    thickness,
    clothToneIndex: seed % 6,
  };
}

/**
 * Determines shelf columns and visible rows based on viewport width so 390x844 mobile portrait
 * frames 2 richly-lit tiers (3 books per tier = 6 per cabinet page) while desktop expands cleanly.
 */
export function resolveShelfGridSpec(viewportWidth: number): {
  columns: number;
  rows: number;
  slotSpacingX: number;
  cabinetWidth: number;
} {
  if (viewportWidth >= 760) {
    return { columns: 5, rows: 2, slotSpacingX: 1.42, cabinetWidth: 7.85 };
  }
  return { columns: 3, rows: 2, slotSpacingX: 1.28, cabinetWidth: 4.35 };
}

/**
 * Computes the complete 3D wooden bookshelf cabinet geometry layout, book placement,
 * brushed-brass bookends, and luminous add-book slots (ensuring 0, 1, or 2 books never look barren).
 */
export function computeBookshelf3DLayout(args: {
  books: Bookshelf3DBookInput[];
  viewportWidth: number;
  pageIndex?: number;
}): Bookshelf3DLayoutResult {
  const { columns, rows, slotSpacingX, cabinetWidth } = resolveShelfGridSpec(args.viewportWidth);
  const pageSize = columns * rows;
  const totalPages = Math.max(1, Math.ceil(args.books.length / pageSize));
  const safePageIndex = Math.max(0, Math.min(totalPages - 1, Math.floor(args.pageIndex ?? 0)));
  const visibleBooks = args.books.slice(safePageIndex * pageSize, (safePageIndex + 1) * pageSize);

  const plankThickness = 0.13;
  const cabinetDepth = 1.18;
  const bayHeight = 1.78;
  const cabinetHeight = rows * bayHeight + plankThickness + 0.36;

  // Center the 2-tier cabinet vertically around y = 0
  const topBaySurfaceY = 0.14;
  const planks: ShelfPlankLayout[] = [];
  for (let r = 0; r < rows; r += 1) {
    const surfaceY = Number((topBaySurfaceY - r * bayHeight).toFixed(4));
    planks.push({
      row: r,
      surfaceY,
      plankY: Number((surfaceY - plankThickness / 2).toFixed(4)),
      plankThickness,
      lampY: Number((surfaceY + bayHeight - plankThickness - 0.04).toFixed(4)),
      width: cabinetWidth,
      depth: cabinetDepth,
    });
  }

  const slotXForCol = (col: number): number => {
    const centerOffset = (columns - 1) / 2;
    return Number(((col - centerOffset) * slotSpacingX).toFixed(4));
  };

  const placedBooks: ShelfBookSlot[] = [];
  const bookends: ShelfBrassBookendSlot[] = [];
  const addSlots: ShelfAddBookSlot[] = [];

  for (let r = 0; r < rows; r += 1) {
    const plank = planks[r];
    const rowBooks = visibleBooks.slice(r * columns, (r + 1) * columns);
    const count = rowBooks.length;

    if (count > 0) {
      // Place books gracefully on the tier; when a tier is partial (e.g. 1 book),
      // anchor gently left-of-center so a brass bookend & luminous add-book slot balance the tier.
      const startCol = 0;
      let rightmostBookEdge = -Infinity;
      let leftmostBookEdge = Infinity;

      rowBooks.forEach((book, idx) => {
        const col = startCol + idx;
        const dims = computeBookPhysicalDims(book);
        const x = slotXForCol(col);
        const y = Number((plank.surfaceY + dims.height / 2 + 0.004).toFixed(4));
        const z = Number((0.06 + (idx % 2 === 0 ? 0.02 : -0.015)).toFixed(4));
        const seed = hashBookTitleSeed(book.title);
        // Very subtle human placement yaw (-0.075 to +0.075 rad) so covers catch warm overhead light
        const restingYaw = Number((((seed % 7) - 3) * 0.022).toFixed(4));

        placedBooks.push({
          bookId: book.id,
          row: r,
          col,
          x,
          y,
          z,
          restingYaw,
          dims,
          hasRibbon: book.progressFraction > 0 || Boolean(book.isLeadReading),
        });

        rightmostBookEdge = Math.max(rightmostBookEdge, x + dims.width / 2);
        leftmostBookEdge = Math.min(leftmostBookEdge, x - dims.width / 2);
      });

      // Add a sculpted brushed-brass bookend flanking the books when the tier has spare room
      if (count < columns) {
        const bookendX = Number((rightmostBookEdge + 0.14).toFixed(4));
        bookends.push({
          row: r,
          x: bookendX,
          y: plank.surfaceY,
          z: 0.04,
          side: 'right',
        });

        // Put one calm luminous add-book slot on the rightmost open bay of this partial row
        const addCol = columns - 1;
        if (addCol >= count) {
          addSlots.push({
            id: `add-slot-r${r}-c${addCol}`,
            row: r,
            col: addCol,
            x: slotXForCol(addCol),
            y: Number((plank.surfaceY + 0.62).toFixed(4)),
            z: 0.02,
            label: '收入新书',
          });
        }
      } else if (r === 0 && args.books.length <= columns) {
        // Full top row with empty bottom row: decorative pair of subtle bookends on bottom row handled below
        void leftmostBookEdge;
      }
    } else {
      // Empty tier (e.g. only 1-2 books total, or 0 books):
      // Compose a balanced museum bay with brass bookends & a centerpiece luminous add-book slot
      // so the lower tier feels curated and warm rather than barren.
      const centerCol = Math.floor(columns / 2);
      const centerX = slotXForCol(centerCol);
      addSlots.push({
        id: `add-slot-r${r}-c${centerCol}`,
        row: r,
        col: centerCol,
        x: centerX,
        y: Number((plank.surfaceY + 0.62).toFixed(4)),
        z: 0.02,
        label: args.books.length === 0 ? '收入第一卷书' : '轻触导入藏书',
      });
      bookends.push({
        row: r,
        x: Number((centerX - 0.66).toFixed(4)),
        y: plank.surfaceY,
        z: 0.02,
        side: 'left',
      });
      bookends.push({
        row: r,
        x: Number((centerX + 0.66).toFixed(4)),
        y: plank.surfaceY,
        z: 0.02,
        side: 'right',
      });
    }
  }

  return {
    columns,
    rows,
    pageSize,
    pageIndex: safePageIndex,
    totalPages,
    cabinetWidth,
    cabinetHeight,
    cabinetDepth,
    planks,
    books: placedBooks,
    bookends,
    addSlots,
  };
}

export interface BookInspectState {
  currentYaw: number;
  targetYaw: number;
  currentPitch: number;
  targetPitch: number;
  /** 0 = resting on shelf, 1 = fully drawn out facing user */
  pullProgress: number;
  /** 0 = closed cover, 1 = front cover opened & camera pushed toward pages */
  unfoldProgress: number;
}

export const INSPECT_YAW_LIMIT = 1.48; // ~85 deg each way to inspect spine & stacked page edges
export const INSPECT_PITCH_LIMIT = 0.28;

export function createInitialInspectState(): BookInspectState {
  return {
    currentYaw: 0,
    targetYaw: -0.22, // Slight editorial 3/4 turn on draw-out so cover matte sheen & spine depth read immediately
    currentPitch: 0,
    targetPitch: 0.04,
    pullProgress: 0,
    unfoldProgress: 0,
  };
}

export function clampInspectAngles(
  yaw: number,
  pitch: number,
): { yaw: number; pitch: number } {
  const safeYaw = Number.isFinite(yaw) ? yaw : 0;
  const safePitch = Number.isFinite(pitch) ? pitch : 0;
  return {
    yaw: Math.max(-INSPECT_YAW_LIMIT, Math.min(INSPECT_YAW_LIMIT, safeYaw)),
    pitch: Math.max(-INSPECT_PITCH_LIMIT, Math.min(INSPECT_PITCH_LIMIT, safePitch)),
  };
}

export function applyInspectDragDelta(
  state: BookInspectState,
  deltaX: number,
  deltaY: number,
  sensitivity = 0.0085,
): BookInspectState {
  const clamped = clampInspectAngles(
    state.targetYaw + deltaX * sensitivity,
    state.targetPitch + deltaY * (sensitivity * 0.45),
  );
  return {
    ...state,
    targetYaw: clamped.yaw,
    targetPitch: clamped.pitch,
  };
}

/**
 * Steps damped draw-out, drag-rotation, and 260ms cover-unfold kinematics.
 * Reports `settled: true` once all deltas are below epsilon so SanctuaryEngine enters 0%-GPU idle sleep.
 */
export function stepBookInspectKinematics(args: {
  state: BookInspectState;
  isInspecting: boolean;
  isUnfolding: boolean;
  dtSeconds: number;
  unfoldDurationSeconds?: number;
}): { next: BookInspectState; settled: boolean; unfoldCompleted: boolean } {
  const dt = Math.max(0.001, Math.min(0.08, Number.isFinite(args.dtSeconds) ? args.dtSeconds : 0.016));
  const unfoldDur = Math.max(0.08, args.unfoldDurationSeconds ?? 0.26);
  const { state, isInspecting, isUnfolding } = args;

  const targetPull = isInspecting ? 1 : 0;
  const pullEase = 1 - Math.exp(-10.5 * dt);
  const rotEase = 1 - Math.exp(-12.0 * dt);

  let pullProgress = state.pullProgress + (targetPull - state.pullProgress) * pullEase;
  if (Math.abs(targetPull - pullProgress) <= 0.0015) {
    pullProgress = targetPull;
  }

  const targetYaw = isInspecting ? (isUnfolding ? 0 : state.targetYaw) : 0;
  const targetPitch = isInspecting ? (isUnfolding ? 0 : state.targetPitch) : 0;

  let currentYaw = state.currentYaw + (targetYaw - state.currentYaw) * rotEase;
  let currentPitch = state.currentPitch + (targetPitch - state.currentPitch) * rotEase;

  if (Math.abs(targetYaw - currentYaw) <= 0.0015) currentYaw = targetYaw;
  if (Math.abs(targetPitch - currentPitch) <= 0.0015) currentPitch = targetPitch;

  let unfoldProgress = state.unfoldProgress;
  let unfoldCompleted = false;
  if (isUnfolding) {
    unfoldProgress = Math.min(1, unfoldProgress + dt / unfoldDur);
    if (unfoldProgress >= 1) {
      unfoldCompleted = true;
    }
  } else if (unfoldProgress > 0) {
    unfoldProgress = Math.max(0, unfoldProgress - dt / 0.18);
  }

  const settled =
    pullProgress === targetPull &&
    currentYaw === targetYaw &&
    currentPitch === targetPitch &&
    (!isUnfolding ? unfoldProgress === 0 : unfoldProgress >= 1);

  return {
    next: {
      currentYaw,
      targetYaw: state.targetYaw,
      currentPitch,
      targetPitch: state.targetPitch,
      pullProgress,
      unfoldProgress,
    },
    settled,
    unfoldCompleted,
  };
}
