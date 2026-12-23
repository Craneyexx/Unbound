import type { FilePort, StoragePort } from '@core/ports/index.js';
import { parseTxtBook } from './txtParser.js';

export type BookFormat = 'txt' | 'epub';

/** A position in the displayed chapter, independent of the scroll container's height. */
export type BookReadAnchor = {
  chapterIndex: number;
  offset: number;
  textLength: number;
} & (
  | { format: 'txt'; paragraphIndex: number }
  | { format: 'epub'; path: number[] }
);

export interface BookReadingProgress {
  chapterIndex: number;
  chapterTitle: string;
  scrollRatio: number;
  cfi?: string;
  readAnchor?: BookReadAnchor | null;
  fraction: number;
  updatedAt: number;
}

export interface BookRecord {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  fileName: string;
  filePath: string;
  fileSize: number;
  encoding?: string;
  chapterCount: number;
  coverPath?: string;
  coverMimeType?: string;
  coverSource?: 'epub' | 'custom';
  coverBackfillAttempted?: boolean;
  progress: BookReadingProgress;
  createdAt: number;
}

export interface CanonHandoff {
  bookId: string;
  bookTitle: string;
  author: string;
  chapterTitle: string;
  chapterIndex: number;
  fraction: number;
  excerpt: string;
  /** Fixed when entering the theater. Future reading must not move this session's limit. */
  readAnchor?: BookReadAnchor | null;
  /** A visible first screen can seed an opening, never a completed-reading marker. */
  openingAnchor?: BookReadAnchor | null;
  encoding?: string;
}

const COLLECTION = 'books';

function stripExt(fileName: string): string {
  return fileName.replace(/\.(txt|epub)$/i, '').trim() || '未命名作品';
}

export class BookStore {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: StoragePort,
    private readonly files: FilePort,
  ) {}

  async listBooks(): Promise<BookRecord[]> {
    const records = await this.storage.list(COLLECTION);
    return records.map((r) => r.payload as unknown as BookRecord);
  }

  async getBook(id: string): Promise<BookRecord | null> {
    const rec = await this.storage.get(COLLECTION, id);
    return rec ? (rec.payload as unknown as BookRecord) : null;
  }

  async importBookFile(
    fileName: string,
    bytes: Uint8Array,
    metadataOverride?: { title?: string; author?: string; chapterCount?: number },
  ): Promise<BookRecord> {
    const lower = fileName.toLowerCase();
    const format: BookFormat = lower.endsWith('.epub') ? 'epub' : 'txt';
    const id = `book_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const filePath = `books/${id}.${format}`;

    await this.files.writeBytes(
      filePath,
      bytes,
      format === 'epub' ? 'application/epub+zip' : 'text/plain; charset=utf-8',
    );

    let encoding: string | undefined;
    let chapterCount = metadataOverride?.chapterCount ?? 1;
    let firstChapterTitle = '开始阅读';

    if (format === 'txt') {
      const parsed = parseTxtBook(bytes);
      encoding = parsed.encoding;
      chapterCount = parsed.chapters.length;
      firstChapterTitle = parsed.chapters[0]?.title ?? '正文';
    }

    const record: BookRecord = {
      id,
      title: metadataOverride?.title?.trim() || stripExt(fileName),
      author: metadataOverride?.author?.trim() || '未知作者',
      format,
      fileName,
      filePath,
      fileSize: bytes.byteLength,
      encoding,
      chapterCount,
      progress: {
        chapterIndex: 0,
        chapterTitle: firstChapterTitle,
        scrollRatio: 0,
        fraction: 0,
        updatedAt: Date.now(),
      },
      createdAt: Date.now(),
    };

    await this.storage.put(COLLECTION, id, record as unknown as Record<string, unknown>);
    return record;
  }

  async readBookBytes(book: BookRecord): Promise<Uint8Array | null> {
    return this.files.readBytes(book.filePath);
  }

  async updateProgress(id: string, patch: Partial<BookReadingProgress>): Promise<BookRecord | null> {
    const task = this.writeQueue.then(async () => {
      const existing = await this.getBook(id);
      if (!existing) return null;
      const updated: BookRecord = {
        ...existing,
        progress: {
          ...existing.progress,
          ...patch,
          // Moving by TOC or page without a reliable text anchor invalidates the old one.
          readAnchor: patch.readAnchor ?? null,
          updatedAt: Date.now(),
        },
      };
      await this.storage.put(COLLECTION, id, updated as unknown as Record<string, unknown>);
      return updated;
    });
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async updateMetadata(
    id: string,
    patch: Partial<
      Pick<
        BookRecord,
        | 'title'
        | 'author'
        | 'chapterCount'
        | 'encoding'
        | 'coverPath'
        | 'coverMimeType'
        | 'coverSource'
        | 'coverBackfillAttempted'
      >
    >,
  ): Promise<BookRecord | null> {
    const task = this.writeQueue.then(async () => {
      const existing = await this.getBook(id);
      if (!existing) return null;
      const updated: BookRecord = {
        ...existing,
        ...patch,
        ...(patch.encoding && patch.encoding !== existing.encoding
          ? { progress: { ...existing.progress, readAnchor: null } }
          : {}),
      };
      await this.storage.put(COLLECTION, id, updated as unknown as Record<string, unknown>);
      return updated;
    });
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async saveBookCover(
    bookId: string,
    bytes: Uint8Array,
    mimeType = 'image/jpeg',
    source: 'epub' | 'custom' = 'epub',
  ): Promise<BookRecord | null> {
    const existing = await this.getBook(bookId);
    if (!existing) return null;
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const coverPath = `covers/${bookId}_${Date.now()}.${ext}`;
    await this.files.writeBytes(coverPath, bytes, mimeType);
    const updated = await this.updateMetadata(bookId, {
      coverPath,
      coverMimeType: mimeType,
      coverSource: source,
      coverBackfillAttempted: true,
    });
    if (existing.coverPath && existing.coverPath !== coverPath) {
      await this.files.remove(existing.coverPath).catch(() => undefined);
    }
    return updated;
  }

  async removeBookCover(bookId: string): Promise<BookRecord | null> {
    const existing = await this.getBook(bookId);
    if (!existing) return null;
    const oldCoverPath = existing.coverPath;
    const updated = await this.updateMetadata(bookId, {
      coverPath: undefined,
      coverMimeType: undefined,
      coverSource: undefined,
      coverBackfillAttempted: true,
    });
    if (oldCoverPath) {
      await this.files.remove(oldCoverPath).catch(() => undefined);
    }
    return updated;
  }

  async readBookCoverBytes(book: Pick<BookRecord, 'coverPath'>): Promise<Uint8Array | null> {
    if (!book.coverPath) return null;
    return this.files.readBytes(book.coverPath);
  }

  async deleteBook(id: string): Promise<void> {
    const existing = await this.getBook(id);
    if (existing) {
      await this.files.remove(existing.filePath);
      if (existing.coverPath) {
        await this.files.remove(existing.coverPath);
      }
    }
    await this.storage.remove(COLLECTION, id);
    // Cascade cleanup of book-scoped bookmarks and per-book font preferences
    try {
      const bmRows = await this.storage.list('book_bookmarks');
      for (const row of bmRows) {
        if ((row.payload as { bookId?: string })?.bookId === id) {
          await this.storage.remove('book_bookmarks', row.id);
        }
      }
    } catch {
      // Non-fatal cleanup
    }
    await this.storage.remove('book_font_prefs', id).catch(() => undefined);
  }
}
