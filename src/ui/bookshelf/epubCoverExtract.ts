/**
 * Multi-strategy EPUB metadata & cover extraction (Slice 5B).
 *
 * Fallback chain:
 *   1. Standard `foliate-js` `getCover()` (validated against real raster image magic bytes)
 *   2. OPF manifest image match (`cover-image`, `<meta name="cover">` by id/href/basename,
 *      or case-insensitive `cover` / `fengmian` / `封面` / `titlepage` filenames)
 *   3. Cover XHTML page inspection (`guide` cover / `cover.xhtml` / `titlepage.xhtml` / first spine doc)
 *      extracting `<img src>` or Calibre `<svg><image xlink:href>`
 */
import {
  detectImageMimeFromBytes,
  extractFirstImageHrefFromXhtml,
  pickCoverManifestCandidates,
  pickCoverXhtmlCandidates,
  resolveRelativeEpubPath,
  type EpubGuideRefLike,
  type EpubManifestItemLike,
} from '@core/books/epubCoverResolver.js';
import { compressImageBytesForGallery } from '@ui/utils/imageCompress.js';

export interface ExtractedEpubCoverAndMeta {
  title?: string;
  author?: string;
  chapterCount?: number;
  coverBytes?: Uint8Array;
  coverMimeType?: string;
}

interface FoliateInternalBook {
  metadata?: {
    title?: unknown;
    author?: unknown;
  };
  sections?: unknown[];
  getCover?: () => Promise<Blob | null>;
  loadBlob?: (href: string) => Promise<Blob | null>;
  loadText?: (href: string) => Promise<string | null>;
  resources?: {
    opf?: Document;
    manifest?: EpubManifestItemLike[];
    spine?: Array<{ idref?: string }>;
    guide?: EpubGuideRefLike[];
  };
  destroy?: () => void;
}

function readOpfMetaCoverContent(opf?: Document): string | null {
  if (!opf) return null;
  try {
    const metas = Array.from(opf.getElementsByTagName('meta'));
    for (const meta of metas) {
      const name = (meta.getAttribute('name') || '').trim().toLowerCase();
      if (name === 'cover') {
        const content = (meta.getAttribute('content') || '').trim();
        if (content) return content;
      }
    }
  } catch {
    // Ignore malformed OPF DOM quirks
  }
  return null;
}

async function blobToValidatedImage(
  blob: Blob | null | undefined,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  if (!blob || blob.size < 8) return null;
  const raw = new Uint8Array(await blob.arrayBuffer());
  const detectedMime = detectImageMimeFromBytes(raw);
  if (!detectedMime) return null;
  const compressed = await compressImageBytesForGallery(raw, detectedMime, 520, 0.84);
  return { bytes: compressed.bytes, mimeType: compressed.mimeType };
}

async function extractCoverFromParsedBook(
  parsed: FoliateInternalBook,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  // Strategy 1: Standard foliate-js `getCover()` (strictly validated for image magic bytes!)
  try {
    const stdBlob = await parsed.getCover?.();
    const validStd = await blobToValidatedImage(stdBlob);
    if (validStd) return validStd;
  } catch {
    // Proceed to fallback strategies
  }

  const manifest = parsed.resources?.manifest ?? [];
  const guideRefs = parsed.resources?.guide ?? [];
  const metaCoverContent = readOpfMetaCoverContent(parsed.resources?.opf);

  // Strategy 2: OPF manifest image candidates (case-insensitive, id/href/basename/Chinese)
  if (parsed.loadBlob && manifest.length > 0) {
    const manifestCandidates = pickCoverManifestCandidates(manifest, {
      metaCoverContent,
      guideRefs,
    });
    for (const candidate of manifestCandidates) {
      if (!candidate.href) continue;
      try {
        const blob = await parsed.loadBlob(candidate.href);
        const valid = await blobToValidatedImage(blob);
        if (valid) return valid;
      } catch {
        // Try next candidate
      }
    }
  }

  // Strategy 3: Cover XHTML page (`cover.xhtml`, `titlepage.xhtml`, spine[0]) -> first `<img>` or `<svg><image>`
  if (parsed.loadText && parsed.loadBlob && manifest.length > 0) {
    const spineIdRefs = (parsed.resources?.spine ?? [])
      .map((s) => s.idref || '')
      .filter(Boolean);
    const xhtmlCandidates = pickCoverXhtmlCandidates(manifest, {
      metaCoverContent,
      guideRefs,
      spineIdRefs,
    });

    for (const xhtmlHref of xhtmlCandidates) {
      try {
        const xhtml = await parsed.loadText(xhtmlHref);
        if (!xhtml) continue;
        const imgHref = extractFirstImageHrefFromXhtml(xhtml);
        if (!imgHref) continue;
        const resolvedPath = resolveRelativeEpubPath(xhtmlHref, imgHref);
        if (!resolvedPath) continue;

        // Match manifest item case-insensitively in case archive casing differs slightly
        const manifestMatch = manifest.find(
          (item) => (item.href || '').toLowerCase() === resolvedPath.toLowerCase(),
        );
        const targetHref = manifestMatch?.href || resolvedPath;
        const blob = await parsed.loadBlob(targetHref);
        const valid = await blobToValidatedImage(blob);
        if (valid) return valid;
      } catch {
        // Try next XHTML candidate
      }
    }
  }

  return null;
}

export async function extractEpubCoverAndMeta(
  fileName: string,
  rawBytes: Uint8Array,
): Promise<ExtractedEpubCoverAndMeta> {
  try {
    const { makeBook } = await import('foliate-js/view.js');
    const epubFile = new File([new Uint8Array(rawBytes)], fileName, {
      type: 'application/epub+zip',
    });
    const parsed = (await makeBook(epubFile)) as unknown as FoliateInternalBook;
    try {
      const rawTitle = parsed.metadata?.title;
      const title =
        typeof rawTitle === 'string'
          ? rawTitle.trim()
          : rawTitle && typeof rawTitle === 'object'
            ? String(Object.values(rawTitle as Record<string, unknown>)[0] ?? '').trim()
            : undefined;
      const rawAuthor = parsed.metadata?.author;
      const author = Array.isArray(rawAuthor)
        ? rawAuthor
            .map((a) => (typeof a === 'string' ? a : (a as { name?: string })?.name ?? ''))
            .filter(Boolean)
            .join(' / ')
        : typeof rawAuthor === 'string'
          ? rawAuthor.trim()
          : undefined;
      const chapterCount = parsed.sections?.length || undefined;

      const cover = await extractCoverFromParsedBook(parsed);
      return {
        title,
        author,
        chapterCount,
        coverBytes: cover?.bytes,
        coverMimeType: cover?.mimeType,
      };
    } finally {
      parsed.destroy?.();
    }
  } catch {
    return {};
  }
}

export async function extractEpubCoverOnly(
  fileName: string,
  rawBytes: Uint8Array,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const res = await extractEpubCoverAndMeta(fileName, rawBytes);
  if (!res.coverBytes || !res.coverMimeType) return null;
  return { bytes: res.coverBytes, mimeType: res.coverMimeType };
}
