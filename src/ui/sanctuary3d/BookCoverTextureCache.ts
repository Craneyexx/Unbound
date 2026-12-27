/**
 * BookCoverTextureCache (Stage 6B) — Crisp Offscreen Canvas Texture Generator & GPU Lifecycle Cache
 * for 3D Hardcover Books on the Walnut Sanctuary Shelf.
 *
 * Features:
 * - Supports all 3 cover sources: EPUB extracted cover, custom user photo cover, and procedural
 *   fine-press clothbound typography (matching BookCoverArtwork's 6 restrained archival cloth palettes).
 * - Generates matching 3D curved spine textures (vertical editorial serif title + gilt deboss bands)
 *   and solid cloth back-board colors so rotating a book during 3D inspection looks genuinely bound.
 * - High-resolution 512x728 covers with `SRGBColorSpace`, mipmap linear filtering & anisotropy=4
 *   for razor-sharp typography without jagged edges on Android 12 WebView 91 & iOS 16.6+.
 * - Strict texture caching & `.dispose()` cleanup on book removal, cover replacement, or unmount.
 */

import {
  CanvasTexture,
  Color,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
} from 'three';
import type { BookFormat } from '@core/books/bookStore.js';
import { hashBookTitleSeed } from '@core/books/bookshelf3dLayout.js';

export interface ClothPalette {
  top: string;
  bottom: string;
  spine: string;
  ink: string;
  rule: string;
  muted: string;
}

const ARCHIVAL_CLOTHS: ClothPalette[] = [
  // 深墨 Deep Ink
  {
    top: '#242A2E',
    bottom: '#161B1E',
    spine: '#1C2226',
    ink: '#EFEAE0',
    rule: '#D4BA86',
    muted: 'rgba(239, 234, 224, 0.62)',
  },
  // 松烟 Pine Soot
  {
    top: '#263933',
    bottom: '#182621',
    spine: '#1D2E28',
    ink: '#EEF2EE',
    rule: '#A9CBB6',
    muted: 'rgba(238, 242, 238, 0.62)',
  },
  // 赭石 Ochre Clay
  {
    top: '#58352C',
    bottom: '#3C231D',
    spine: '#482A22',
    ink: '#F5ECE4',
    rule: '#DEAE8E',
    muted: 'rgba(245, 236, 228, 0.64)',
  },
  // 靛青 Indigo Slate
  {
    top: '#233649',
    bottom: '#162331',
    spine: '#1C2C3C',
    ink: '#EAF1F8',
    rule: '#9DBAD6',
    muted: 'rgba(234, 241, 248, 0.62)',
  },
  // 古缃 Archival Linen
  {
    top: '#5B4E39',
    bottom: '#3E3526',
    spine: '#4A3F2E',
    ink: '#F6EFE2',
    rule: '#DCC492',
    muted: 'rgba(246, 239, 226, 0.64)',
  },
  // 暗褐 Umber Walnut
  {
    top: '#423229',
    bottom: '#291E19',
    spine: '#342720',
    ink: '#F2EAE1',
    rule: '#CAA88E',
    muted: 'rgba(242, 234, 225, 0.62)',
  },
];

export interface BookTextureBundle {
  key: string;
  frontMap: CanvasTexture;
  spineMap: CanvasTexture;
  backColor: Color;
  hasCustomImage: boolean;
}

function cleanDisplayTitle(title: string): string {
  return title.replace(/^[《「『【(\s]+|[》」』】)\s]+$/g, '').trim() || '未命名';
}

function getClothForTitle(title: string): ClothPalette {
  const seed = hashBookTitleSeed(title);
  return ARCHIVAL_CLOTHS[seed % ARCHIVAL_CLOTHS.length];
}

function wrapTitleLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let current = '';

  for (const ch of chars) {
    const candidate = current + ch;
    if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) break;
    } else {
      current = candidate;
    }
  }
  if (lines.length < maxLines && current) {
    lines.push(current);
  } else if (lines.length === maxLines && current) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : `${last}…`;
  }
  return lines;
}

function paintClothWeaveOverlay(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.globalAlpha = 0.085;
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? '#FFFFFF' : '#000000';
    ctx.fillRect(0, y, w, 1);
  }
  for (let x = 0; x < w; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? '#FFFFFF' : '#000000';
    ctx.fillRect(x, 0, 1, h);
  }
  ctx.restore();
}

function paintHardcoverSpineGroove(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Subtle physical hinge groove along left edge of front board
  const grooveW = Math.round(w * 0.075);
  const g = ctx.createLinearGradient(0, 0, grooveW, 0);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.34)');
  g.addColorStop(0.38, 'rgba(0, 0, 0, 0.14)');
  g.addColorStop(0.52, 'rgba(255, 255, 255, 0.22)');
  g.addColorStop(0.64, 'rgba(0, 0, 0, 0.22)');
  g.addColorStop(0.76, 'rgba(255, 255, 255, 0.10)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, grooveW, h);

  // Subtle top paper sheen rim
  const topRim = ctx.createLinearGradient(0, 0, 0, 18);
  topRim.addColorStop(0, 'rgba(255, 253, 248, 0.18)');
  topRim.addColorStop(1, 'rgba(255, 253, 248, 0)');
  ctx.fillStyle = topRim;
  ctx.fillRect(0, 0, w, 18);
}

function drawProceduralFrontCanvas(
  title: string,
  author: string,
  format: BookFormat,
  cloth: ClothPalette,
): HTMLCanvasElement {
  const w = 384;
  const h = 546;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Cloth gradient base
  const bg = ctx.createLinearGradient(0, 0, w * 0.72, h);
  bg.addColorStop(0, cloth.top);
  bg.addColorStop(1, cloth.bottom);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  paintClothWeaveOverlay(ctx, w, h);

  // Debossed fine-press gilt double border frame
  ctx.save();
  ctx.strokeStyle = cloth.rule;
  ctx.globalAlpha = 0.56;
  ctx.lineWidth = 2;
  ctx.strokeRect(42, 27, w - 66, h - 54);
  ctx.globalAlpha = 0.26;
  ctx.lineWidth = 1;
  ctx.strokeRect(50, 35, w - 82, h - 70);
  ctx.restore();

  // Top gilt rule accent
  ctx.save();
  ctx.fillStyle = cloth.rule;
  ctx.globalAlpha = 0.82;
  ctx.fillRect(68, 72, 44, 2.8);
  ctx.restore();

  // Editorial serif title
  const cleanTitle = cleanDisplayTitle(title);
  const titleFontSize = cleanTitle.length <= 4 ? 44 : cleanTitle.length <= 8 ? 38 : 32;
  ctx.save();
  ctx.fillStyle = cloth.ink;
  ctx.font = `700 ${titleFontSize}px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", "STSong", Georgia, serif`;
  ctx.textBaseline = 'top';
  const lines = wrapTitleLines(ctx, cleanTitle, w - 134, 3);
  const lineH = Math.round(titleFontSize * 1.32);
  lines.forEach((line, idx) => {
    ctx.fillText(line, 68, 95 + idx * lineH);
  });
  ctx.restore();

  // Author line
  const cleanAuthor = author && author.trim() && author.trim() !== '未知作者' ? author.trim() : '';
  if (cleanAuthor) {
    ctx.save();
    ctx.fillStyle = cloth.muted;
    ctx.font = '500 18px -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
    ctx.textBaseline = 'top';
    const authorY = 95 + lines.length * lineH + 16;
    ctx.fillText(cleanAuthor.slice(0, 16), 68, authorY);
    ctx.restore();
  }

  // Bottom publisher chop (vermilion seal) + quiet format micro label
  ctx.save();
  ctx.fillStyle = '#BD4738';
  ctx.fillRect(68, h - 76, 17, 17);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(70.5, h - 73.5, 12, 12);

  ctx.fillStyle = cloth.muted;
  ctx.font = '600 15px ui-monospace, "SF Mono", Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(format.toUpperCase(), w - 52, h - 68);
  ctx.restore();

  paintHardcoverSpineGroove(ctx, w, h);
  return canvas;
}

function drawImageCoverCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const w = 384;
  const h = 546;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // object-fit: cover centered crop so aspect ratio never distorts
  const iw = Math.max(1, img.naturalWidth || img.width || w);
  const ih = Math.max(1, img.naturalHeight || img.height || h);
  const targetRatio = w / h;
  const srcRatio = iw / ih;
  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;
  if (srcRatio > targetRatio) {
    sw = ih * targetRatio;
    sx = (iw - sw) / 2;
  } else {
    sh = iw / targetRatio;
    sy = (ih - sh) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

  // Subtle physical hardcover hinge groove & soft edge vignette
  paintHardcoverSpineGroove(ctx, w, h);
  ctx.strokeStyle = 'rgba(255, 253, 248, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);
  return canvas;
}

function drawSpineCanvas(title: string, cloth: ClothPalette): HTMLCanvasElement {
  const w = 96;
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, cloth.bottom);
  grad.addColorStop(0.5, cloth.top);
  grad.addColorStop(1, cloth.bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  paintClothWeaveOverlay(ctx, w, h);

  // Classic fine-press raised spine gilt bands (top & bottom)
  ctx.fillStyle = cloth.rule;
  ctx.globalAlpha = 0.65;
  ctx.fillRect(8, 34, w - 16, 3);
  ctx.fillRect(8, 42, w - 16, 1.5);
  ctx.fillRect(8, h - 46, w - 16, 1.5);
  ctx.fillRect(8, h - 38, w - 16, 3);
  ctx.globalAlpha = 1;

  // Vertical Chinese/editorial serif spine title
  const clean = cleanDisplayTitle(title);
  const chars = Array.from(clean).slice(0, 10);
  const charSize = chars.length <= 5 ? 23 : chars.length <= 8 ? 19 : 16;
  const step = Math.min(26, (h - 128) / Math.max(1, chars.length));
  const startY = 64 + Math.max(0, (h - 128 - chars.length * step) * 0.35);

  ctx.fillStyle = cloth.ink;
  ctx.font = `700 ${charSize}px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", "STSong", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  chars.forEach((ch, i) => {
    ctx.fillText(ch, w / 2, startY + i * step + charSize * 0.45);
  });

  // Small vermilion tail seal on spine
  ctx.fillStyle = '#BD4738';
  ctx.fillRect(w / 2 - 5, h - 70, 10, 10);

  return canvas;
}

function makeCrispTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export class BookCoverTextureCache {
  private readonly cache = new Map<string, BookTextureBundle>();
  private readonly pendingUrls = new Set<string>();
  private disposed = false;

  getOrCreate(args: {
    bookId: string;
    title: string;
    author: string;
    format: BookFormat;
    coverUrl?: string;
    onImageReady?: () => void;
  }): BookTextureBundle {
    const coverSig = args.coverUrl ? `img:${args.coverUrl.length}:${args.coverUrl.slice(-24)}` : 'cloth';
    const key = `${args.bookId}|${args.title}|${args.author}|${args.format}|${coverSig}`;

    const existing = this.cache.get(key);
    if (existing) return existing;

    // Dispose any stale entry for the same bookId (e.g. cover replaced or restored)
    for (const [oldKey, bundle] of Array.from(this.cache.entries())) {
      if (oldKey.startsWith(`${args.bookId}|`)) {
        bundle.frontMap.dispose();
        bundle.spineMap.dispose();
        this.cache.delete(oldKey);
      }
    }

    const cloth = getClothForTitle(args.title);
    const frontCanvas = drawProceduralFrontCanvas(args.title, args.author, args.format, cloth);
    const spineCanvas = drawSpineCanvas(args.title, cloth);
    const bundle: BookTextureBundle = {
      key,
      frontMap: makeCrispTexture(frontCanvas),
      spineMap: makeCrispTexture(spineCanvas),
      backColor: new Color(cloth.spine),
      hasCustomImage: false,
    };
    this.cache.set(key, bundle);

    // If book has a real EPUB/custom cover image, decode asynchronously and upgrade front texture
    if (args.coverUrl && !this.pendingUrls.has(key)) {
      this.pendingUrls.add(key);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.pendingUrls.delete(key);
        if (this.disposed) return;
        const current = this.cache.get(key);
        if (!current) return;
        const imgCanvas = drawImageCoverCanvas(img);
        const nextTex = makeCrispTexture(imgCanvas);
        const prevTex = current.frontMap;
        current.frontMap = nextTex;
        current.hasCustomImage = true;
        prevTex.dispose();
        args.onImageReady?.();
      };
      img.onerror = () => {
        this.pendingUrls.delete(key);
      };
      img.src = args.coverUrl;
    }

    return bundle;
  }

  /** Prunes cached textures for books no longer present in the library. */
  pruneExcept(activeBookIds: Set<string>): void {
    for (const [key, bundle] of Array.from(this.cache.entries())) {
      const id = key.split('|')[0];
      if (!activeBookIds.has(id)) {
        bundle.frontMap.dispose();
        bundle.spineMap.dispose();
        this.cache.delete(key);
      }
    }
  }

  getSize(): number {
    return this.cache.size;
  }

  dispose(): void {
    this.disposed = true;
    for (const bundle of this.cache.values()) {
      bundle.frontMap.dispose();
      bundle.spineMap.dispose();
    }
    this.cache.clear();
    this.pendingUrls.clear();
  }
}
