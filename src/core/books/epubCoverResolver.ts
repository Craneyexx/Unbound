/**
 * Pure TypeScript multi-strategy EPUB cover resolver & image magic validator.
 * Zero DOM / React / Capacitor dependencies — safe for `src/core/`.
 *
 * Handles non-standard Calibre & Chinese webnovel EPUBs where:
 * - `meta[name="cover"]` points to an href instead of an id, or points to an XHTML wrapper
 * - cover filenames use uppercase (`Cover.JPG`) or Chinese (`封面.jpg`)
 * - `<guide><reference type="cover">` points to `titlepage.xhtml` / `cover.xhtml` with `<img>` or `<svg><image>`
 */

export interface EpubManifestItemLike {
  id?: string;
  href?: string;
  mediaType?: string;
  properties?: string[] | string;
}

export interface EpubGuideRefLike {
  type?: string[] | string;
  href?: string;
  label?: string;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp)$/i;
const XHTML_EXT_RE = /\.(x?html?|xml)$/i;
const COVER_NAME_HINT_RE = /(^|[/_.-])(cover|frontcover|titlepage|fengmian|fm)([/_.-]|$)|封面/i;

function normalizeProperties(props?: string[] | string): string[] {
  if (!props) return [];
  if (Array.isArray(props)) return props.map((p) => p.trim().toLowerCase()).filter(Boolean);
  return props
    .split(/\s+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
}

function isImageManifestItem(item: EpubManifestItemLike): boolean {
  const mt = (item.mediaType || '').toLowerCase();
  if (mt.startsWith('image/') && !mt.includes('svg')) return true;
  if (mt === 'image/svg+xml') return false;
  return Boolean(item.href && IMAGE_EXT_RE.test(item.href.split(/[?#]/)[0]));
}

function isXhtmlManifestItem(item: EpubManifestItemLike): boolean {
  const mt = (item.mediaType || '').toLowerCase();
  if (mt.includes('xhtml') || mt.includes('html')) return true;
  return Boolean(item.href && XHTML_EXT_RE.test(item.href.split(/[?#]/)[0]));
}

function baseNameLower(path: string): string {
  const clean = path.split(/[?#]/)[0].replace(/\\/g, '/');
  const idx = clean.lastIndexOf('/');
  return (idx >= 0 ? clean.slice(idx + 1) : clean).toLowerCase();
}

function safeDecodePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Validates actual raster image magic bytes so XHTML/XML/text responses are NEVER stored as covers.
 */
export function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (!bytes || bytes.byteLength < 8) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  return null;
}

/**
 * Resolves a relative href (e.g. `../Images/cover.jpg`) against an EPUB document path (`OEBPS/Text/cover.xhtml`).
 */
export function resolveRelativeEpubPath(baseDocPath: string, relativeHref: string): string {
  const cleanRel = safeDecodePath(relativeHref.trim().split(/[?#]/)[0]).replace(/\\/g, '/');
  if (!cleanRel) return '';
  if (cleanRel.startsWith('/')) {
    return cleanRel.replace(/^\/+/, '');
  }
  const cleanBase = baseDocPath.replace(/\\/g, '/');
  const slashIdx = cleanBase.lastIndexOf('/');
  const dirParts = slashIdx >= 0 ? cleanBase.slice(0, slashIdx).split('/').filter(Boolean) : [];
  const relParts = cleanRel.split('/');
  const out = [...dirParts];
  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > 0) out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

/**
 * Extracts the first non-external image href from an EPUB cover XHTML/HTML page.
 * Supports both `<img src="...">` and Calibre's `<svg><image xlink:href="..."/>` / `href="..."`.
 */
export function extractFirstImageHrefFromXhtml(xhtml: string): string | null {
  if (!xhtml) return null;

  const patterns = [
    /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi,
    /<image\b[^>]*\b(?:xlink:href|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi,
  ];

  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(xhtml)) !== null) {
      const candidate = (match[1] ?? match[2] ?? '').trim();
      if (!candidate) continue;
      if (/^(https?:|data:|javascript:|mailto:)/i.test(candidate)) continue;
      return candidate;
    }
  }
  return null;
}

/**
 * Strategy 2: Pick ordered image cover candidates from OPF manifest (case-insensitive, id/href/Chinese aware).
 */
export function pickCoverManifestCandidates(
  manifest: EpubManifestItemLike[],
  options?: {
    metaCoverContent?: string | null;
    guideRefs?: EpubGuideRefLike[];
  },
): EpubManifestItemLike[] {
  if (!manifest || manifest.length === 0) return [];
  const imageItems = manifest.filter((item) => item.href && isImageManifestItem(item));
  if (imageItems.length === 0) return [];

  const seen = new Set<string>();
  const ordered: EpubManifestItemLike[] = [];
  const push = (item?: EpubManifestItemLike) => {
    if (!item?.href) return;
    const key = item.href.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(item);
  };

  // 1. EPUB3 standard property `cover-image`
  for (const item of imageItems) {
    if (normalizeProperties(item.properties).includes('cover-image')) {
      push(item);
    }
  }

  // 2. EPUB2 `<meta name="cover" content="...">` matching id, href, or basename
  const metaVal = options?.metaCoverContent?.trim();
  if (metaVal) {
    const metaLower = safeDecodePath(metaVal).toLowerCase();
    const metaBase = baseNameLower(metaLower);
    for (const item of imageItems) {
      if ((item.id || '').toLowerCase() === metaLower) push(item);
    }
    for (const item of imageItems) {
      const hrefLower = safeDecodePath(item.href || '').toLowerCase();
      if (hrefLower === metaLower || baseNameLower(hrefLower) === metaBase) {
        push(item);
      }
    }
  }

  // 3. Guide reference pointing directly to an image
  for (const ref of options?.guideRefs ?? []) {
    const types = normalizeProperties(ref.type);
    if (!types.some((t) => t.includes('cover'))) continue;
    if (!ref.href) continue;
    const refLower = safeDecodePath(ref.href.split('#')[0]).toLowerCase();
    const found = imageItems.find(
      (item) => safeDecodePath(item.href || '').toLowerCase() === refLower,
    );
    if (found) push(found);
  }

  // 4. Heuristic id / href / filename matching cover, fengmian, 封面, titlepage
  for (const item of imageItems) {
    const idText = (item.id || '').trim();
    const hrefText = safeDecodePath(item.href || '');
    if (COVER_NAME_HINT_RE.test(idText) || COVER_NAME_HINT_RE.test(hrefText)) {
      push(item);
    }
  }

  return ordered;
}

/**
 * Strategy 3: Pick ordered cover XHTML page candidates to inspect for embedded `<img>` / `<svg><image>`.
 */
export function pickCoverXhtmlCandidates(
  manifest: EpubManifestItemLike[],
  options?: {
    metaCoverContent?: string | null;
    guideRefs?: EpubGuideRefLike[];
    spineIdRefs?: string[];
  },
): string[] {
  if (!manifest || manifest.length === 0) return [];
  const xhtmlItems = manifest.filter((item) => item.href && isXhtmlManifestItem(item));
  if (xhtmlItems.length === 0) return [];

  const seen = new Set<string>();
  const ordered: string[] = [];
  const pushHref = (href?: string) => {
    if (!href) return;
    const clean = href.split('#')[0];
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    ordered.push(clean);
  };

  // 1. Guide `cover` or `title-page`
  for (const ref of options?.guideRefs ?? []) {
    const types = normalizeProperties(ref.type);
    if (types.some((t) => t.includes('cover') || t.includes('title'))) {
      if (ref.href) {
        const refClean = safeDecodePath(ref.href.split('#')[0]).toLowerCase();
        const match = xhtmlItems.find(
          (item) => safeDecodePath(item.href || '').toLowerCase() === refClean,
        );
        if (match?.href) pushHref(match.href);
      }
    }
  }

  // 2. `<meta name="cover">` pointing to an XHTML wrapper
  const metaVal = options?.metaCoverContent?.trim();
  if (metaVal) {
    const metaLower = safeDecodePath(metaVal).toLowerCase();
    const match = xhtmlItems.find(
      (item) =>
        (item.id || '').toLowerCase() === metaLower ||
        safeDecodePath(item.href || '').toLowerCase() === metaLower ||
        baseNameLower(safeDecodePath(item.href || '')) === baseNameLower(metaLower),
    );
    if (match?.href) pushHref(match.href);
  }

  // 3. Manifest XHTML items named cover / titlepage / 封面
  for (const item of xhtmlItems) {
    if (
      COVER_NAME_HINT_RE.test(item.id || '') ||
      COVER_NAME_HINT_RE.test(safeDecodePath(item.href || ''))
    ) {
      pushHref(item.href);
    }
  }

  // 4. First spine section (commonly cover page in Chinese webnovel EPUBs)
  const firstSpineId = options?.spineIdRefs?.[0];
  if (firstSpineId) {
    const firstItem = xhtmlItems.find((item) => item.id === firstSpineId);
    if (firstItem?.href) pushHref(firstItem.href);
  }

  return ordered;
}
