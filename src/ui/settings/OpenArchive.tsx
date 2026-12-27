import { useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import type { ParsedOpenImport } from '@core/archive/openArchive.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { reachableCinemaShots } from '@core/theater/cinemaDirector.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { exportFile } from '@ui/components/exportFile.js';
import { version } from '../../../package.json';
import { Ink, SettingsSheet } from './SettingsTools.js';
import type { SettingsViewProps } from './SettingsView.js';

// Keep the ZIP codec off the initial reading and theater paths.
const tools = () => import('@core/archive/openArchive.js');
const syncTools = () => import('@core/sync/index.js');
type Archive = Extract<ParsedOpenImport, {kind: 'unbound-archive'}>;

function validGalleryPath(path: string) {
  return typeof path === 'string' && path.startsWith('cinema/') &&
    !/[\\\x00-\x1f]|%(?:25|2e|2f|5c)/i.test(path) &&
    path.split('/').every(part => !!part && part !== '.' && part !== '..');
}

/** ZIP member names must never become arbitrary private file writes. Validate before saving
 * any session, including archives with only a manifest and no image bytes. */
export function verifyArchive({ archive, attachments }: Archive) {
  const originals = new Set<string>();
  for (const shot of archive.cinemaShots ?? []) {
    if (!validGalleryPath(shot.filePath) || (shot.previewPath && !validGalleryPath(shot.previewPath))) return false;
    originals.add(shot.filePath);
  }
  for (const path of attachments.keys()) if (!originals.has(path)) return false;
  const records = [archive.sessions, archive.characterCards, archive.worldBooks, archive.presets,
    archive.quickReplySets, archive.regexScripts, archive.cinemaShots ?? [], archive.dataBankDocuments ?? []];
  return records.every(items => items.every(item => typeof item?.id === 'string' && item.id)) &&
    archive.sessions.every(s => Array.isArray(s.messages)) &&
    (archive.dataBankDocuments ?? []).every(doc => !doc.unavailable && typeof doc.content === 'string');
}

export function OpenArchive({ runtime, workspace, cinemaStore, dataBankStore, onWorkspaceReload, onProfilesChanged, onBooksReload }: SettingsViewProps) {
  const {presetId, overrides} = useTheme();
  const [notice, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, review] = useState<{ parsed: Archive; count: number }>();
  const picker = useRef<HTMLInputElement>(null);
  const writing = useRef(false);
  const [warning, warn] = useState('');

  async function snapshot(allowCorrupt = false) {
    const safeList = async <T,>(fn: () => Promise<T[]>): Promise<T[]> => {
      if (!allowCorrupt) return fn();
      try {
        return await fn();
      } catch {
        return [];
      }
    };
    const safeVars = async (): Promise<Record<string, string>> => {
      if (!allowCorrupt) return workspace.getGlobalVars();
      try {
        return await workspace.getGlobalVars();
      } catch {
        return {};
      }
    };
    const [sessions, presets, characterCards, worldBooks, regexScripts, quickReplySets, globalVars,
      shots, dataBankDocuments] = await Promise.all([
      safeList(() => workspace.listSessions()),
      safeList(() => workspace.listPresets()),
      safeList(() => workspace.listCharacterCards()),
      safeList(() => workspace.listWorldBooks()),
      safeList(() => workspace.listRegexScripts()),
      safeList(() => workspace.listQuickReplySets()),
      safeVars(),
      safeList(() => cinemaStore.listShots()),
      safeList(() => dataBankStore.listDocuments()),
    ]);
    if (!allowCorrupt) {
      for (const kind of ['card','worldbook','preset','regex','qr'] as const) {
        if (workspace.missingRecords(kind).size) throw Error();
      }
      if (dataBankDocuments.some(doc => doc.unavailable)) throw Error();
    }
    return {
      sessions, presets, characterCards, worldBooks, regexScripts, quickReplySets, globalVars,
      dataBankDocuments, cinemaShots: reachableCinemaShots(sessions,shots),
      theme: {presetId, overrides: {...overrides}}, appVersion:version,
    };
  }

  async function run(task: () => Promise<string | undefined>, problem: string) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    report('');
    warn('');
    try {
      report(await task() ?? '');
    } catch {
      warn(problem);
    } finally {
      setBusy(false);
      writing.current = false;
    }
  }

  function download(portable: boolean) {
    return run(async () => {
      const data = await snapshot();
      const codec = await tools();
      const files: {path: string; bytes: Uint8Array}[] = [];
      if (portable) {
        const originals = new Map(data.cinemaShots.map(shot => [shot.filePath, shot]));
        for (const shot of originals.values()) {
          const bytes = await cinemaStore.readShotBytes(shot);
          if (!bytes) {
            warn('部分原图不在本机，未生成不完整的便携包。可导出 JSON 保留文字与图片记录。');
            return;
          }
          files.push({path: shot.filePath, bytes});
        }
      }
      const file = portable
        ? new Blob([new Uint8Array(codec.exportUnboundArchiveZip(data, files))], {type: 'application/zip'})
        : new Blob([codec.exportUnboundArchiveJson(data)], {type:'application/json;charset=utf-8'});
      const state = await exportFile(file, 'unbound-archive-' + Date.now() + (portable ? '.zip' : '.json'));
      return state + ' 共 ' + data.sessions.length + ' 局会话、' + data.characterCards.length + ' 张角色卡' +
        (portable ? '、' + files.length + ' 张图片。' : '。');
    }, '归档导出未完成。请确认工坊资料、画廊与本机空间可用。');
  }

  async function conflicts(parsed: Archive) {
    const current = await snapshot(true);
    const {archive} = parsed;
    let count = 0;
    for (const field of ['presets','characterCards','worldBooks','regexScripts','quickReplySets','sessions','cinemaShots'] as const) {
      const ids = new Set<string>();
      for (const item of current[field]) if (item !== DEFAULT_UNBOUND_PRESET) ids.add(item.id);
      for (const item of archive[field] ?? []) if (ids.has(item.id)) count++;
    }
    for (const name of Object.keys(archive.globalVars)) {
      if (Object.prototype.hasOwnProperty.call(current.globalVars,name)) count++;
    }
    for (const path of parsed.attachments.keys()) if (await runtime.files.exists(path)) count++;
    return count;
  }

  async function restore({ archive, attachments, strippedCredentialKeys }: Archive) {
    review(undefined);
    try {
      for (const preset of archive.presets) await workspace.savePreset(preset);
      for (const card of archive.characterCards) await workspace.saveCharacterCard(card);
      for (const book of archive.worldBooks) await workspace.saveWorldBook(book);
      if (archive.regexScripts.length) {
        const existing = await workspace.listRegexScripts().catch(() => []);
        const incoming = new Set(archive.regexScripts.map(r => r.id));
        for (const [index, rule] of archive.regexScripts.entries())
          await workspace.saveRegexScript({...rule, workshopOrder:index});
        await workspace.saveRegexOrder([...existing.filter(rule => !incoming.has(rule.id)).map(rule => rule.id), ...incoming]);
      }
      for (const set of archive.quickReplySets) await workspace.saveQuickReplySet(set);
      for (const session of archive.sessions) await workspace.saveSession(session);
      const docs = await dataBankStore.restoreDocuments(archive.dataBankDocuments ?? [],
        new Set(archive.sessions.map(s => s.id)));
      if (Object.keys(archive.globalVars).length) {
        const prevVars = await workspace.getGlobalVars().catch(() => ({}));
        await workspace.saveGlobalVars({ ...prevVars, ...archive.globalVars });
      }
      for (const [path, bytes] of attachments) await runtime.files.writeBytes(path, bytes);
      for (const shot of archive.cinemaShots ?? []) {
        await runtime.storage.put('cinema_shots', shot.id, { ...shot });
      }
      return '已导入 unbound.archive.v1，共 ' + archive.sessions.length + ' 局会话、' +
        archive.characterCards.length + ' 张角色卡、' + archive.worldBooks.length + ' 本世界书、' +
        attachments.size + ' 张图片，新增 ' + docs + ' 份参考资料。' +
        (strippedCredentialKeys.length ? '已剥离 ' + strippedCredentialKeys.length + ' 项凭据。' : '');
    } finally {
      await onWorkspaceReload();
    }
  }
  const failure = '未能完成写入或刷新，部分数据可能已保存。请先检查本机空间和工坊记录，再决定是否重试。';
  function exportBundle(includeLargeAssets: boolean) {
    return run(async () => {
      if (!runtime.syncTracker) {
        warn('当前运行环境未启用同步追踪内核，请重启应用后重试。');
        return;
      }
      const sync = await syncTools();
      const engine = new sync.SyncEngine(runtime.syncTracker, runtime.files);
      const { bytes, report } = await sync.exportUnboundBundle(engine, { includeLargeAssets });
      const file = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
      const state = await exportFile(file, `unbound-backup-${Date.now()}.unbound`);
      return (
        `${state} 已打包 ${report.pushedRecords} 条记录、${report.blobsUploaded} 个去重资源` +
        (report.strippedCredentialCount ? `（已剥离 ${report.strippedCredentialCount} 项敏感字段）。` : '（零 API Key）。')
      );
    }, '全量 .unbound 备份包导出未完成。请确认本机存储与空间可用。');
  }

  function load(file: File) {
    return run(async () => {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      const sync = await syncTools();
      if (file.name.toLowerCase().endsWith('.unbound') || sync.isUnboundBundleBytes(rawBytes)) {
        if (!runtime.syncTracker) {
          warn('当前运行环境未启用同步追踪内核，无法合并 .unbound 备份包。');
          return;
        }
        const engine = new sync.SyncEngine(runtime.syncTracker, runtime.files);
        let report;
        try {
          report = await sync.importUnboundBundle(engine, rawBytes);
        } catch (err) {
          warn(err instanceof Error ? `导入 .unbound 备份包失败：${err.message}` : '未能校验并合并 .unbound 备份包，本机资料未改动。');
          return;
        }
        await Promise.all([
          onWorkspaceReload(),
          onProfilesChanged(),
          onBooksReload ? onBooksReload() : Promise.resolve(),
        ]);
        const forkNote = report.forkedConflicts.length
          ? `检测到 ${report.forkedConflicts.length} 处剧场并发分叉，已自动存为独立分支保留双方正文。`
          : '';
        return (
          `已合并 .unbound 同步包：拉取 ${report.pulledRecords} 条记录、删除 ${report.deletedRecords} 条、` +
          `补齐 ${report.blobsDownloaded} 个资源。${forkNote}`
        );
      }

      const codec = await tools();
      let parsed: ParsedOpenImport;
      try {
        parsed = codec.parseOpenArchiveBytes(rawBytes);
        if (parsed.kind === 'unbound-archive' && !verifyArchive(parsed)) throw Error();
      } catch {
        warn('未能读取安全、完整的开放包。请核对 JSON 格式、ZIP 清单与图片路径。本机资料未改动。');
        return;
      }
      if (parsed.kind === 'yuejing-package') {
        const {pkg} = parsed;
        if (!pkg.generatedPreset) {
          warn('已识别 ' + pkg.format + '，没有可转换的世界提示词。未改变预设或导演设置。');
          return;
        }
        await workspace.savePreset(pkg.generatedPreset);
        await onWorkspaceReload();
        return '已导入阅境开放包（' + pkg.format + '），已转为预设「' + pkg.generatedPreset.name + '」。' +
          (pkg.cinemaPreset ? '电影风格随预设保留，未覆盖导演设置。' : '');
      }
      const count = await conflicts(parsed);
      if (count) {
        review({parsed,count});
        return;
      }
      return restore(parsed);
    },failure);
  }

  return <div data-testid="open-archive-section" className="pref-groups">
    <div className="pref-note pref-private"><Ink name="lock" size={21}/><span>
      归档包含全部故事、角色卡、工坊资料与参考文档。分享前请检查隐私。模型路线、密钥、原书和阅读进度不打包。
    </span></div>
    <section className="pref-card pref-stack" data-testid="unbound-bundle-section">
      <h3>全量离线同步包（.unbound）</h3>
      <p className="ub-muted">覆盖全部书库、阅读进度、书签、自定义字体、剧场存档、酒馆工坊、插件、画廊、定妆照与非敏感模型路线。采用 SHA-256 内容寻址去重，导入时遇剧场并发冲突自动分叉保留双方正文，绝不含 API Key。</p>
      <div className="pref-exports">
        <button className="ub-btn ub-btn-primary" data-testid="btn-export-unbound-bundle" disabled={busy}
          onClick={() => exportBundle(true)}>导出全量 .unbound</button>
        <button className="ub-btn" data-testid="btn-export-unbound-lite" disabled={busy}
          onClick={() => exportBundle(false)}>仅元数据与封面</button>
      </div>
    </section>
    <div className="pref-exports">
      <section className="pref-stack">
        <h3>开放归档</h3>
        <p className="ub-muted">JSON 文字与图片记录，可直接复制，不含原图。</p>
        <button className="ub-btn" data-testid="btn-export-archive-json" disabled={busy}
          onClick={() => download(false)}>导出 JSON</button>
        <CopyButton testId="btn-copy-archive-json" label="复制归档 JSON" disabled={busy}
          value={async () => (await tools()).exportUnboundArchiveJson(await snapshot())}/>
      </section>
      <section className="pref-stack">
        <h3>便携包</h3>
        <p className="ub-muted">ZIP 附带画廊原图与定妆照，适合迁移到另一台设备。</p>
        <button className="ub-btn ub-btn-primary" data-testid="btn-export-archive-zip" disabled={busy}
          onClick={() => download(true)}>导出 ZIP</button>
      </section>
    </div>
    <section className="pref-card pref-stack">
      <h3>从文件导入</h3>
      <p className="ub-muted">支持 .unbound 同步包、未完 JSON、ZIP 和阅境开放包。旧版归档遇同编号会先确认，.unbound 包会自动合并并在剧场分叉时保留双方正文。</p>
      <button className="ub-btn" data-testid="choose-archive" disabled={busy} onClick={() => picker.current?.click()}>
        <Ink name="import"/>导入归档 / 阅境包
      </button>
      <input type="file" hidden ref={picker} accept=".unbound,.json,.zip" disabled={busy}
        data-testid="input-import-archive" onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void load(file);
        }}/>
      {busy && <p role="status">正在处理本机文件…</p>}
      {(notice || warning) && <p className={warning ? 'pref-error' : 'pref-note'} role="status"
        data-testid="archive-import-result">{warning || notice}</p>}
      <details>
        <summary>阅境兼容范围</summary>
        <p className="ub-muted">从 yuejing.production.v1 与 yuejing.world.v1 提取世界观、世界书衔接和人物守则并存为预设。请前往工坊查看。</p>
      </details>
    </section>
    {pending && <SettingsSheet title="发现同编号的本机资料" compact dismiss={() => review(undefined)}
      actions={<>
        <button className="ub-btn" onClick={() => review(undefined)}>取消</button>
        <button className="ub-btn pref-danger" data-testid="btn-import-confirm"
          onClick={() => run(() => restore(pending.parsed), failure)}>确认覆盖并导入</button>
      </>}>
      <p>继续会覆盖 {pending.count} 项已有记录、同名变量或图片，可能包含本机草稿和分支。建议先取消并导出备份。</p>
    </SettingsSheet>}
  </div>;
}
