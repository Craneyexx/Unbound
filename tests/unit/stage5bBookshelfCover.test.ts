import { describe, expect, it } from 'vitest';
import {
  detectImageMimeFromBytes,
  extractFirstImageHrefFromXhtml,
  pickCoverManifestCandidates,
  pickCoverXhtmlCandidates,
  resolveRelativeEpubPath,
} from '@core/books/epubCoverResolver.js';
import { BookStore } from '@core/books/bookStore.js';
import type { FileEntryMeta, FilePort, StoragePort, StorageRecord } from '@core/ports/index.js';

function createMemoryPorts(): { storage: StoragePort; files: FilePort; fileMap: Map<string, Uint8Array> } {
  const db = new Map<string, Map<string, StorageRecord>>();
  const fileMap = new Map<string, Uint8Array>();

  const storage: StoragePort = {
    backendKind: 'memory',
    async init() {},
    async get(collection, id) {
      return db.get(collection)?.get(id) ?? null;
    },
    async list(collection) {
      return Array.from(db.get(collection)?.values() ?? []);
    },
    async put(collection, id, payload) {
      let col = db.get(collection);
      if (!col) {
        col = new Map();
        db.set(collection, col);
      }
      const rec: StorageRecord = { id, collection, payload, updatedAt: Date.now() };
      col.set(id, rec);
      return rec;
    },
    async remove(collection, id) {
      db.get(collection)?.delete(id);
    },
    async count(collection) {
      return db.get(collection)?.size ?? 0;
    },
  };

  const files: FilePort = {
    backendKind: 'memory',
    async init() {},
    async writeBytes(path, bytes, mimeType): Promise<FileEntryMeta> {
      fileMap.set(path, new Uint8Array(bytes));
      return { path, size: bytes.byteLength, updatedAt: Date.now(), mimeType };
    },
    async readBytes(path) {
      const b = fileMap.get(path);
      return b ? new Uint8Array(b) : null;
    },
    async writeText(path, text, mimeType): Promise<FileEntryMeta> {
      const b = new TextEncoder().encode(text);
      fileMap.set(path, b);
      return { path, size: b.byteLength, updatedAt: Date.now(), mimeType };
    },
    async readText(path) {
      const b = fileMap.get(path);
      return b ? new TextDecoder().decode(b) : null;
    },
    async exists(path) {
      return fileMap.has(path);
    },
    async remove(path) {
      fileMap.delete(path);
    },
    async list(prefix = '') {
      return Array.from(fileMap.entries())
        .filter(([p]) => p.startsWith(prefix))
        .map(([path, b]) => ({ path, size: b.byteLength, updatedAt: Date.now() }));
    },
  };

  return { storage, files, fileMap };
}

describe('Stage 5B — Multi-Strategy EPUB Cover Resolver & BookStore Cover Lifecycle', () => {
  it('validates real raster image magic bytes and rejects XHTML/XML payloads', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const xhtmlBytes = new TextEncoder().encode('<?xml version="1.0"?><html><body>Cover</body></html>');

    expect(detectImageMimeFromBytes(pngBytes)).toBe('image/png');
    expect(detectImageMimeFromBytes(jpgBytes)).toBe('image/jpeg');
    expect(detectImageMimeFromBytes(webpBytes)).toBe('image/webp');
    expect(detectImageMimeFromBytes(xhtmlBytes)).toBeNull();
    expect(detectImageMimeFromBytes(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('resolves relative EPUB paths including parent dirs and URL-encoded Chinese names', () => {
    expect(resolveRelativeEpubPath('OEBPS/Text/titlepage.xhtml', '../Images/Cover.JPG#top')).toBe(
      'OEBPS/Images/Cover.JPG',
    );
    expect(
      resolveRelativeEpubPath('OPS/cover.xhtml', 'images/%E5%B0%81%E9%9D%A2.png?v=1'),
    ).toBe('OPS/images/封面.png');
    expect(resolveRelativeEpubPath('titlepage.xhtml', 'cover.jpeg')).toBe('cover.jpeg');
  });

  it('extracts first image href from both <img> and Calibre <svg><image xlink:href>', () => {
    const calibreTitlepage = `
      <html xmlns="http://www.w3.org/1999/xhtml">
        <body>
          <svg xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 600 800">
            <image width="600" height="800" xlink:href="../Images/cover_hd.jpeg"/>
          </svg>
        </body>
      </html>
    `;
    expect(extractFirstImageHrefFromXhtml(calibreTitlepage)).toBe('../Images/cover_hd.jpeg');

    const webnovelCover = `
      <html><body>
        <img src="https://evil.example/track.png" />
        <img alt="cover" src="Images/封面.png" />
      </body></html>
    `;
    expect(extractFirstImageHrefFromXhtml(webnovelCover)).toBe('Images/封面.png');
  });

  it('picks manifest cover candidates across non-standard meta href, uppercase & Chinese filenames', () => {
    const manifest = [
      { id: 'css', href: 'Styles/main.css', mediaType: 'text/css' },
      { id: 'img_01', href: 'Images/00001.jpg', mediaType: 'image/jpeg' },
      { id: 'img_cn', href: 'Images/封面图.png', mediaType: 'image/png' },
      { id: 'img_up', href: 'Images/COVER_ALT.JPG', mediaType: 'image/jpeg' },
    ];

    const byMetaHref = pickCoverManifestCandidates(manifest, {
      metaCoverContent: '00001.jpg',
    });
    expect(byMetaHref[0]?.href).toBe('Images/00001.jpg');

    const byHeuristic = pickCoverManifestCandidates([
      { id: 'img_cn', href: 'Images/封面图.png', mediaType: 'image/png' },
      { id: 'img_up', href: 'Images/COVER_ALT.JPG', mediaType: 'image/jpeg' },
    ]);
    expect(byHeuristic.map((i) => i.href)).toEqual(['Images/封面图.png', 'Images/COVER_ALT.JPG']);
  });

  it('picks cover XHTML candidates prioritizing guide cover, meta XHTML & first spine item', () => {
    const manifest = [
      { id: 'p0', href: 'Text/titlepage.xhtml', mediaType: 'application/xhtml+xml' },
      { id: 'p1', href: 'Text/chapter1.xhtml', mediaType: 'application/xhtml+xml' },
    ];
    const pages = pickCoverXhtmlCandidates(manifest, {
      guideRefs: [{ type: ['cover'], href: 'Text/titlepage.xhtml' }],
      spineIdRefs: ['p0', 'p1'],
    });
    expect(pages).toEqual(['Text/titlepage.xhtml']);
  });

  it('saves, replaces, and removes book covers cleanly without touching reading progress or book file', async () => {
    const { storage, files, fileMap } = createMemoryPorts();
    const store = new BookStore(storage, files);

    const bookBytes = new TextEncoder().encode('第一章 旧街\n\n夜雨打湿青石阶。');
    const book = await store.importBookFile('雾街旧志.txt', bookBytes);
    await store.updateProgress(book.id, {
      chapterIndex: 0,
      chapterTitle: '第一章 旧街',
      scrollRatio: 0.42,
      fraction: 0.42,
    });

    const png1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const saved1 = await store.saveBookCover(book.id, png1, 'image/png', 'custom');
    expect(saved1?.coverSource).toBe('custom');
    expect(saved1?.coverBackfillAttempted).toBe(true);
    expect(saved1?.coverPath).toBeTruthy();
    expect(saved1?.progress.scrollRatio).toBeCloseTo(0.42, 4);
    const firstCoverPath = saved1!.coverPath!;
    expect(fileMap.has(firstCoverPath)).toBe(true);

    // Replace with a second cover -> old cover file is cleaned up
    await new Promise((r) => setTimeout(r, 4));
    const jpg2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const saved2 = await store.saveBookCover(book.id, jpg2, 'image/jpeg', 'custom');
    expect(saved2?.coverPath).not.toBe(firstCoverPath);
    expect(fileMap.has(firstCoverPath)).toBe(false);
    expect(fileMap.has(saved2!.coverPath!)).toBe(true);

    // Remove cover -> restores hardcover default without harming progress or book bytes
    const cleared = await store.removeBookCover(book.id);
    expect(cleared?.coverPath).toBeUndefined();
    expect(cleared?.coverSource).toBeUndefined();
    expect(cleared?.progress.scrollRatio).toBeCloseTo(0.42, 4);
    expect(fileMap.has(saved2!.coverPath!)).toBe(false);
    expect(await store.readBookBytes(cleared!)).toEqual(bookBytes);
  });
});
