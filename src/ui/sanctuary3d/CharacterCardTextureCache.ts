/**
 * CharacterCardTextureCache (Stage 6D) — Crisp Offscreen Canvas Texture Cache
 * for the Fanned 3D Character Card Deck on the Tavern Creation Workbench.
 *
 * - Dynamically renders local character cards' real `avatarDataUrl` portraits inside a
 *   fine-press gilt double-hairline tarot frame with editorial serif nameplate.
 * - Renders archival Ex-Libris bookplate art when a card has no raster portrait or the
 *   gallery is empty (zero remote requests; strictly local data URLs only).
 * - Automatically `.dispose()`s stale GPU textures on card updates, removal, or scene unmount.
 */

import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
} from 'three';

export interface WorkbenchCardPreviewInput {
  id: string;
  name: string;
  specVersion: 'v1' | 'v2' | 'v3';
  avatarDataUrl?: string;
}

interface CardTextureEntry {
  key: string;
  texture: CanvasTexture;
}

const BOOKPLATE_PALETTES = [
  { bg: '#263933', border: '#D4B06A', ink: '#F3EEE4', sub: 'rgba(243,238,228,0.68)', seal: '#BD4738' },
  { bg: '#223346', border: '#C9B182', ink: '#EEF4FA', sub: 'rgba(238,244,250,0.66)', seal: '#BD4738' },
  { bg: '#4E3129', border: '#DFBA78', ink: '#F6EEE6', sub: 'rgba(246,238,230,0.66)', seal: '#1F6B57' },
  { bg: '#23282D', border: '#D9A95B', ink: '#EFEAE0', sub: 'rgba(239,234,224,0.66)', seal: '#BD4738' },
];

function paintCardFrameChrome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  specVersion: string,
  borderColor: string,
): void {
  // Outer gilt double hairline frame
  ctx.save();
  ctx.strokeStyle = borderColor;
  ctx.globalAlpha = 0.86;
  ctx.lineWidth = 3;
  ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(19, 19, w - 38, h - 38);
  ctx.restore();

  // Bottom translucent ink nameplate banner
  const bannerH = 66;
  const grad = ctx.createLinearGradient(0, h - bannerH - 22, 0, h - 12);
  grad.addColorStop(0, 'rgba(15, 19, 23, 0)');
  grad.addColorStop(0.36, 'rgba(15, 19, 23, 0.78)');
  grad.addColorStop(1, 'rgba(15, 19, 23, 0.94)');
  ctx.fillStyle = grad;
  ctx.fillRect(14, h - bannerH - 22, w - 28, bannerH + 10);

  // Subtle horizontal gilt rule above name
  ctx.save();
  ctx.fillStyle = borderColor;
  ctx.globalAlpha = 0.65;
  ctx.fillRect(w * 0.28, h - 64, w * 0.44, 1.5);
  ctx.restore();

  // Editorial serif character name
  const display = title.trim().slice(0, 8) || '未名角色';
  ctx.save();
  ctx.fillStyle = '#F7F1E4';
  ctx.font = '700 24px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(display, w / 2, h - 41);

  ctx.fillStyle = borderColor;
  ctx.globalAlpha = 0.85;
  ctx.font = '600 11px ui-monospace, "SF Mono", Consolas, monospace';
  ctx.fillText(specVersion.toUpperCase(), w / 2, h - 20);
  ctx.restore();
}

function drawExLibrisCardCanvas(
  name: string,
  specVersion: 'v1' | 'v2' | 'v3',
  paletteIdx: number,
): HTMLCanvasElement {
  const w = 256;
  const h = 368;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const pal = BOOKPLATE_PALETTES[Math.abs(paletteIdx) % BOOKPLATE_PALETTES.length];
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, pal.bg);
  bg.addColorStop(1, '#14191D');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle diagonal paper grain sheen
  ctx.save();
  ctx.globalAlpha = 0.08;
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? '#FFFFFF' : '#000000';
    ctx.fillRect(0, y, w, 1);
  }
  ctx.restore();

  // Quiet top archival header
  ctx.save();
  ctx.fillStyle = pal.border;
  ctx.globalAlpha = 0.72;
  ctx.font = '600 11px -apple-system, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('EX LIBRIS · 人物卷', w / 2, 46);

  // Refined central serif initial inside subtle medallion ring
  ctx.strokeStyle = pal.border;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(w / 2, 166, 62, 0, Math.PI * 2);
  ctx.stroke();

  const initial = Array.from(name.trim())[0] || '卷';
  ctx.fillStyle = pal.ink;
  ctx.globalAlpha = 0.96;
  ctx.font = '700 84px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initial, w / 2, 170);

  // Small vermilion publisher seal
  ctx.fillStyle = pal.seal;
  ctx.fillRect(w - 60, 214, 24, 24);
  ctx.fillStyle = '#FCF9F2';
  ctx.font = '600 13px "Noto Serif SC", serif';
  ctx.fillText(specVersion === 'v3' ? '叁' : specVersion === 'v2' ? '贰' : '卷', w - 48, 227);
  ctx.restore();

  paintCardFrameChrome(ctx, w, h, name || '角色画廊', specVersion, pal.border);
  return canvas;
}

function drawCardBackCanvas(paletteIdx: number): HTMLCanvasElement {
  const w = 256;
  const h = 368;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const pal = BOOKPLATE_PALETTES[Math.abs(paletteIdx) % BOOKPLATE_PALETTES.length];
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, pal.bg);
  bg.addColorStop(1, '#12171B');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = pal.border;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 1;
  ctx.strokeRect(24, 24, w - 48, h - 48);

  // Delicate geometric astrolabe diamond motif
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.strokeStyle = pal.border;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -82);
  ctx.lineTo(54, 0);
  ctx.lineTo(0, 82);
  ctx.lineTo(-54, 0);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  return canvas;
}

function createConfiguredTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export class CharacterCardTextureCache {
  private readonly cache = new Map<string, CardTextureEntry>();
  private readonly backCache = new Map<number, CanvasTexture>();
  private disposed = false;

  getCardBack(variantIndex: number): CanvasTexture {
    const existing = this.backCache.get(variantIndex);
    if (existing) return existing;
    const tex = createConfiguredTexture(drawCardBackCanvas(variantIndex));
    this.backCache.set(variantIndex, tex);
    return tex;
  }

  /**
   * Returns a GPU CanvasTexture for a character card. If `card.avatarDataUrl` is a valid local
   * raster image, draws the Ex-Libris card immediately and asynchronously upgrades the same
   * CanvasTexture in place once the local dataURL decodes, invoking `onTextureReady()`.
   */
  getOrCreate(
    card: WorkbenchCardPreviewInput | null,
    slotIndex: number,
    onTextureReady?: () => void,
  ): CanvasTexture {
    const safeUrl =
      card?.avatarDataUrl && /^data:image\/(?:png|jpeg|webp);base64,/i.test(card.avatarDataUrl)
        ? card.avatarDataUrl
        : '';
    const key = card
      ? `${card.id}|${card.name}|${card.specVersion}|${safeUrl.length}:${safeUrl.slice(-24)}`
      : `placeholder|${slotIndex}`;

    const existing = this.cache.get(key);
    if (existing) return existing.texture;

    const canvas = drawExLibrisCardCanvas(
      card?.name || (slotIndex === 0 ? '角色画廊' : slotIndex === 1 ? '人物设定' : '开场白'),
      card?.specVersion || 'v2',
      slotIndex,
    );
    const texture = createConfiguredTexture(canvas);
    this.cache.set(key, { key, texture });

    if (safeUrl && typeof Image !== 'undefined') {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (this.disposed) return;
        const entry = this.cache.get(key);
        if (!entry || entry.texture !== texture) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Cover-crop portrait centered slightly high (portraits favor upper third)
        const cw = canvas.width;
        const ch = canvas.height;
        const iw = img.naturalWidth || cw;
        const ih = img.naturalHeight || ch;
        const scale = Math.max(cw / iw, ch / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        const dx = (cw - dw) / 2;
        const dy = Math.min(0, (ch - dh) * 0.24);

        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(img, dx, dy, dw, dh);
        paintCardFrameChrome(ctx, cw, ch, card?.name || '角色', card?.specVersion || 'v2', '#DFBA74');
        texture.needsUpdate = true;
        onTextureReady?.();
      };
      img.src = safeUrl;
    }

    return texture;
  }

  /**
   * Prunes cached card textures no longer displayed on the workbench to keep GPU memory tight.
   */
  retainOnly(activeKeys: Set<string>): void {
    for (const [key, entry] of this.cache.entries()) {
      if (!activeKeys.has(key)) {
        entry.texture.dispose();
        this.cache.delete(key);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.cache.values()) {
      entry.texture.dispose();
    }
    this.cache.clear();
    for (const tex of this.backCache.values()) {
      tex.dispose();
    }
    this.backCache.clear();
  }
}
