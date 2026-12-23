import type { FilePort, StoragePort, StorageRecord } from '../ports/index.js';

// A large card, preset or lorebook can exceed a native SQLite cursor row. This is
// a placement threshold, never an import or content limit. Old inline rows still work.
const inlineBytes = 1024 * 1024;

function pathFor(row: StorageRecord | null): string | undefined {
  const path = row?.payload.workshopFile;
  if (
    typeof path === 'string' &&
    /^workshop\/[a-z_]+\/[a-z0-9_]+\.json$/.test(path) &&
    path.startsWith('workshop/' + row?.collection + '/')
  )
    return path;
}

export class WorkshopRecords {
  private pending = new Map<string, Promise<unknown>>();
  private unreadable = new Map<string, Map<string, string>>();
  constructor(
    private storage: StoragePort,
    private files?: FilePort,
  ) {}

  missing(collection: string): ReadonlyMap<string, string> {
    return this.unreadable.get(collection) ?? new Map();
  }

  // Hold a reader's file references until its snapshot is fully materialized.
  private async locked<T>(collection: string, run: () => Promise<T>) {
    const task = (this.pending.get(collection) ?? Promise.resolve()).catch(() => {}).then(run);
    this.pending.set(collection, task);
    try {
      return await task;
    } finally {
      if (this.pending.get(collection) === task) this.pending.delete(collection);
    }
  }

  list<T>(collection: string): Promise<T[]> {
    return this.locked(collection, async () => {
      const rows = await this.storage.list(collection);
      const available: T[] = [];
      const failures = new Map<string, string>();
      // Serialize large file reads on phones. A single unreadable record must
      // not prevent the other cards, shelves, or saved sessions from opening.
      for (const row of rows) {
        const path = pathFor(row);
        if (!path) {
          available.push(row.payload as T);
          continue;
        }
        try {
          const text = await this.files?.readText(path);
          const data = text && JSON.parse(text);
          if (!data || data.id !== row.id) throw new Error('工坊文件与索引不符');
          available.push(data);
        } catch {
          failures.set(
            row.id,
            typeof row.payload.name === 'string' ? row.payload.name : '未命名资料',
          );
        }
      }
      this.unreadable.set(collection, failures);
      return available;
    });
  }

  save<T extends { id: string }>(collection: string, value: T): Promise<T> {
    return this.locked(collection, async () => {
      if (this.missing(collection).has(value.id)) throw new Error('原文件未能读取，不能覆盖。');
      const payload = { ...value } as Record<string, unknown>;
      // Only paths minted here can be dereferenced or removed. Archive data and
      // extensions never get to choose the local storage location.
      delete payload.workshopFile;
      const files = this.files;
      const prior = files ? pathFor(await this.storage.get(collection, value.id)) : undefined;
      const json = files ? JSON.stringify(payload) : '';
      const external =
        files &&
        (payload.avatarDataUrl ||
          (json.length > inlineBytes / 3 && new TextEncoder().encode(json).length > inlineBytes));
      if (files && external) {
        const path =
          'workshop/' +
          collection +
          '/' +
          Date.now() +
          '_' +
          Math.random().toString(36).slice(2) +
          '.json';
        try {
          await files.writeText(path, json, 'application/json');
          await this.storage.put(collection, value.id, {
            id: value.id,
            name: payload.name ?? payload.scriptName,
            workshopFile: path,
          });
        } catch (error) {
          // A native acknowledgement may be lost after SQLite has committed.
          // Never unlink a referenced file, or one whose status is unknown.
          const current = await this.storage.get(collection, value.id).catch(() => undefined);
          if (current === undefined) throw error;
          if (pathFor(current) !== path) {
            await files.remove(path).catch(() => {});
            throw error;
          }
        }
      } else {
        await this.storage.put(collection, value.id, payload);
      }
      if (prior) await files?.remove(prior).catch(() => {});
      return value;
    });
  }

  remove(collection: string, id: string): Promise<void> {
    return this.locked(collection, async () => {
      const path = this.files ? pathFor(await this.storage.get(collection, id)) : undefined;
      await this.storage.remove(collection, id);
      if (path) await this.files?.remove(path).catch(() => {});
    });
  }
}
