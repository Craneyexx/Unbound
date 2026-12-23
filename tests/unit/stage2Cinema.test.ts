import { describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { exportUnboundArchiveZip, parseOpenArchiveBytes } from '@core/archive/openArchive.js';
import type {
  FilePort,
  StoragePort,
  StorageRecord,
  StreamHttpPort,
  StreamHttpRequest,
} from '@core/ports/index.js';
import { createCastDossier } from '@core/theater/castDossier.js';
import { forkSessionAtTurn } from '@core/theater/branchGraph.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { changeTurn } from '@core/theater/stageActions.js';
import {
  CinemaGalleryStore,
  DEFAULT_CINEMA_CONFIG,
  buildCinemaImageBody,
  buildCinemaRetakeComposition,
  buildCinemaRetakePrompt,
  buildZeroOocDirectorBrief,
  cinemaImageMime,
  cinemaSourceOptions,
  cinemaTurnVersion,
  deriveOpenAIImagesUrl,
  generateDirectorImageBytes,
  matchesCinemaShotForTurn,
  portraitCameraSettings,
  reachableCinemaShots,
  resolveCinemaImageProfile,
  selectCinemaSourceExcerpt,
  withCinemaLocation,
  withoutCinemaLocation,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';

const profile: ModelProfile = {
  id: 'camera',
  provider: 'openai',
  model: 'mock-image',
  baseUrl: 'https://example.test/v1',
  approvedCleartextBaseUrl: null,
  enabled: true,
  label: '摄影棚',
  priority: 2,
  updatedAt: 1,
};

function mockStream(body: string, status = 200) {
  const requests: StreamHttpRequest[] = [];
  const abort = vi.fn(async () => {});
  const http: StreamHttpPort = {
    backendKind: 'mock',
    async startStream(req, cb) {
      requests.push(req);
      cb.onOpen?.({ status, headers: {} });
      cb.onChunk(body.slice(0, 13));
      cb.onChunk(body.slice(13));
      cb.onDone?.();
      return { completed: Promise.resolve(), streamId: 'image', abort };
    },
  };
  return { http, requests, abort };
}

function galleryPorts() {
  const raw = new Map<string, Uint8Array>();
  const store = new Map<string, StorageRecord>();
  const storage: StoragePort = {
    backendKind: 'memory',
    async init() {},
    async put(collection, id, payload) {
      const row = { collection, id, payload, updatedAt: Date.now() };
      store.set(id, row);
      return row;
    },
    async get(_, id) {
      return store.get(id) ?? null;
    },
    async list() {
      return [...store.values()];
    },
    async count() {
      return store.size;
    },
    async remove(_, id) {
      store.delete(id);
    },
  };
  const files: FilePort = {
    backendKind: 'memory',
    async init() {},
    async readBytes(path) {
      return raw.get(path) ?? null;
    },
    async writeBytes(path, bytes) {
      raw.set(path, new Uint8Array(bytes));
      return { path, size: bytes.byteLength, updatedAt: Date.now() };
    },
    async readText() {
      throw new Error('not a text file');
    },
    async writeText() {
      throw new Error('not a text file');
    },
    async exists(path) {
      return raw.has(path);
    },
    async list() {
      return [];
    },
    async remove(path) {
      raw.delete(path);
    },
  };
  return { raw, storage, files, gallery: new CinemaGalleryStore(storage, files) };
}

const shotInput: Parameters<CinemaGalleryStore['saveShot']>[0] = {
  sessionId: 'branch-A',
  turnId: 'msg1',
  turnSequence: 1,
  origin: 'scene-shot',
  scope: 'fragment',
  targetCastIds: [],
  targetCastNames: [],
  prompt: '雨落在相机上。',
  mimeType: 'image/png',
  bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
};

function twoSwipes(): TheaterSession {
  const swipes = ['雨落在相机上。\n列车进站。', '雨落在相机上。\n船靠岸了。'];
  return {
    id: shotInput.sessionId,
    title: '初秋',
    userName: '旅人',
    characterName: '叙事者',
    characterCardId: null,
    persona: '',
    presetId: 'default',
    enabledWorldBookIds: [],
    canon: null,
    messages: [
      {
        id: 'msg1',
        role: 'assistant',
        name: '叙事者',
        createdAt: 1,
        content: swipes[0],
        swipes,
        swipeIndex: 0,
      },
    ],
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('Stage 2C · director source, identity and locations', () => {
  it('takes verbatim visible moments without hidden reasoning, code, frontend or invented material', () => {
    const prose = [
      '天还未亮。',
      '<think>舞台背后的推理。</think>',
      '```html\n<div>前端按钮</div>\n```',
      '<html><body>脚本卡片</body></html>',
      '---',
      '灯影微动。她忽然转身！<script>secret()</script>',
      '四周安静了。',
    ].join('\n');
    expect(selectCinemaSourceExcerpt(prose, 'fragment')).toBe('四周安静了。');
    expect(selectCinemaSourceExcerpt(prose, 'fragment', 0)).toBe('天还未亮。');
    expect(selectCinemaSourceExcerpt(prose, 'highlight')).toBe('她忽然转身！');
    expect(selectCinemaSourceExcerpt(prose, 'highlight', 1)).toBe('灯影微动。');
    expect(selectCinemaSourceExcerpt(prose, 'scene')).toBe(
      '灯影微动。她忽然转身！\n\n四周安静了。',
    );
    const full = selectCinemaSourceExcerpt(prose, 'throughMoment');
    expect(full).toContain('天还未亮。');
    expect(full).not.toMatch(/推理|按钮|脚本卡片|secret/);
    expect(
      cinemaSourceOptions('<html><body>不发给生图模型</body></html>', 'highlight').excerpts,
    ).toEqual([]);
    expect(selectCinemaSourceExcerpt(prose, 'highlight', 999)).toBe('');
    expect(selectCinemaSourceExcerpt('仅此一句。\n```html\n<div>半张卡片', 'throughMoment')).toBe(
      '仅此一句。',
    );
    expect(selectCinemaSourceExcerpt('仅此一句。<!--隐藏说明', 'throughMoment')).toBe('仅此一句。');
    for (const marker of ['UB_MEMORY_V1', 'UB_RECALL_V1', 'YJ_MEMORY_V1', 'YJ_RECALL_V1']) {
      expect(
        selectCinemaSourceExcerpt('仅此一句。\n<' + marker + '>\n私有场记', 'throughMoment'),
      ).toBe('仅此一句。');
    }
  });

  it('never cuts long source turns, setting text or notes at arbitrary character counts', () => {
    const long = '山间有松，窗前有灯。\n'.repeat(8000) + '晚风吹进来。';
    expect(selectCinemaSourceExcerpt(long, 'throughMoment')).toBe(long);
    const next = withCinemaLocation(DEFAULT_CINEMA_CONFIG, long);
    expect(next.locations?.[0].text).toBe(long);
    const brief = buildZeroOocDirectorBrief({
      prose: long,
      scope: 'throughMoment',
      cast: [],
      stylePreference: long,
    });
    expect(brief.prompt).toContain(long);
  });

  it('merges location selection immutably and never clears a different anchor when deleting', () => {
    const a = withCinemaLocation(DEFAULT_CINEMA_CONFIG, '  站台西侧的雨棚  ');
    const b = withCinemaLocation(a, '北门的指路牌');
    const selected = withCinemaLocation(b, '站台西侧的雨棚');
    expect(DEFAULT_CINEMA_CONFIG.locations).toEqual([]);
    expect(a.locations).toHaveLength(1);
    expect(selected.locations).toHaveLength(2);
    expect(selected.selectedLocationId).toBe(a.selectedLocationId);
    const one = withoutCinemaLocation(selected, b.selectedLocationId!);
    expect(one.selectedLocationId).toBe(a.selectedLocationId);
    const none = withoutCinemaLocation(one, a.selectedLocationId!);
    expect(none.locations).toEqual([]);
    expect(none.selectedLocationId).toBeNull();
    expect(selected.locations).toHaveLength(2);
  });

  it('uses distinct framing and appearance locks, does not insert the location or another person into portraits', () => {
    const cast = [
      createCastDossier({
        name: '小陈',
        appearance: { hair: '墨发', outfit: '青色衣衫', locked: false, fieldLocks: { hair: true } },
      }),
      createCastDossier({ name: '小白', appearance: { outfit: '白色短衫' } }),
    ];
    const before = JSON.stringify(cast);
    const shared = {
      prose: '小陈推开门。',
      scope: 'highlight' as const,
      cast,
      location: '站台西侧',
      framing: 'close' as const,
    };
    const scene = buildZeroOocDirectorBrief(shared);
    expect(scene.prompt).toContain('近景');
    expect(scene.prompt).toContain('站台西侧');
    expect(scene.prompt).toContain('青色衣衫');
    expect(scene.prompt).toContain('已锁定发');
    const portrait = buildZeroOocDirectorBrief({ ...shared, portraitForCastId: cast[0].id });
    expect(portrait.prompt).toContain('墨发');
    expect(portrait.prompt).toContain('【景别】近景。以头肩为主');
    expect(scene.prompt).not.toContain('头肩');
    expect(portrait.prompt).not.toMatch(/站台西侧|小白|短衫/);
    expect(buildZeroOocDirectorBrief({ ...shared, portraitForCastId: 'missing' }).prompt).toBe('');
    expect(JSON.stringify(cast)).toBe(before);
  });

  it('keeps a portrait camera per person and session regardless of scene settings or imported photos', async () => {
    const { gallery } = galleryPorts();
    const composition = {
      imageSize: '1792x1024' as const,
      framing: 'wide' as const,
      location: '旧站台',
      sourceExcerpt: '列车进站。',
      stylePreference: '油画',
    };
    const scene = await gallery.saveShot({ ...shotInput, targetCastIds: ['c'], composition });
    const { sessionId } = scene;
    const initial = portraitCameraSettings(sessionId, 'c', [scene]);
    expect(initial).toEqual({ imageSize: '1024x1792', framing: 'close' });
    const shared = {
      ...shotInput,
      origin: 'cast-portrait' as const,
      turnId: null,
      turnSequence: null,
      targetCastIds: ['c'],
      composition: { ...composition, ...initial, location: '', sourceExcerpt: '' },
    };
    const earlier = await gallery.saveShot(shared);
    const choice = { imageSize: '1024x1024' as const, framing: 'medium' as const };
    const latest = await gallery.saveShot({
      ...shared,
      composition: { ...shared.composition, ...choice },
      pixelSize: { width: 1024, height: 1536 },
    });
    const rows = [
      { ...earlier, createdAt: 1 },
      { ...earlier, createdAt: 5, imported: true },
      { ...earlier, createdAt: 4, sessionId: 'other' },
      { ...latest, createdAt: 2 },
      { ...earlier, createdAt: 3, targetCastIds: ['d'] },
      { ...scene, createdAt: 6 },
    ];
    expect(portraitCameraSettings(sessionId, 'c', rows)).toEqual(choice);
    expect(portraitCameraSettings(sessionId, 'd', rows)).toEqual(initial);
    expect(portraitCameraSettings(sessionId, 'e', rows)).toEqual(initial);
    expect(buildCinemaImageBody('image', 'portrait', choice.imageSize).size).toBe('1024x1024');
    expect(
      (await gallery.listShots(sessionId)).find((shot) => shot.id === latest.id)?.pixelSize,
    ).toEqual({ width: 1024, height: 1536 });
    expect(scene.composition).toEqual(composition);
  });
});

describe('Stage 2C · explicit single image requests', () => {
  it('never reroutes a missing or disabled binding and rejects unapproved HTTP before dispatch', async () => {
    expect(resolveCinemaImageProfile([profile], 'missing')).toBeNull();
    expect(
      resolveCinemaImageProfile(
        [profile, { ...profile, id: 'stopped', enabled: false }],
        'stopped',
      ),
    ).toBeNull();
    expect(
      resolveCinemaImageProfile([{ ...profile, provider: 'gemini' }, profile], null),
    ).toBeNull();
    expect(resolveCinemaImageProfile([profile], null)).toEqual(profile);
    const { http, requests } = mockStream('{}');
    await expect(
      generateDirectorImageBytes({
        http,
        profile: { ...profile, baseUrl: 'http://192.168.1.5:5001/v1' },
        apiKey: 'fake',
        prompt: 'only once',
      }),
    ).rejects.toThrow('明文');
    expect(requests).toHaveLength(0);
  });

  it('sends exactly the previewed body to the image URL with a header-only key and parses split bytes', async () => {
    const result = 'data:image/png;base64,iVBORw0KGgo=';
    const { http, requests } = mockStream(JSON.stringify({ data: [{ url: result }] }));
    const image = await generateDirectorImageBytes({
      http,
      profile,
      apiKey: 'fake-secret',
      prompt: '暮色。',
      size: '1792x1024',
    });
    expect(requests).toHaveLength(1);
    expect(deriveOpenAIImagesUrl(profile.baseUrl + '/chat/completions')).toBe(requests[0].url);
    expect(requests[0].headers?.Authorization).toBe('Bearer fake-secret');
    expect(requests[0].body).not.toContain('fake-secret');
    expect(JSON.parse(requests[0].body!)).toEqual(
      buildCinemaImageBody(profile.model, '暮色。', '1792x1024'),
    );
    expect(image.mimeType).toBe('image/png');
    expect(image.bytes).toEqual(shotInput.bytes);
  });

  it('does not reflect an error body, request another model or follow remote URLs', async () => {
    const body = JSON.stringify({ data: [{ url: 'https://private.example.test/secret' }] });
    for (const status of [401, 200]) {
      const { http, requests } = mockStream(body, status);
      const reply = generateDirectorImageBytes({ http, profile, apiKey: null, prompt: '重拍' });
      await expect(reply).rejects.toThrow(status === 401 ? 'HTTP 401' : '不会自动访问外链');
      await expect(reply).rejects.not.toThrow('secret');
      expect(requests).toHaveLength(1);
    }
  });

  it('aborts even if cancellation arrives before the bridge hands back its stream handle', async () => {
    const { http, requests, abort } = mockStream('{"data":[]}');
    let active = true;
    const pending = generateDirectorImageBytes({
      http,
      profile,
      apiKey: null,
      prompt: '片段',
      current: () => active,
    });
    active = false;
    await expect(pending).rejects.toThrow('取消');
    expect(abort).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
  });
});

describe('Stage 2C · original, variants, preview fallback and rollback', () => {
  it('binds even identical excerpts to their swipe and carries that revision through retakes and edits', async () => {
    const { gallery } = galleryPorts();
    const a = twoSwipes();
    const turn = a.messages[0];
    const original = await gallery.saveShot({
      ...shotInput,
      composition: {
        sourceExcerpt: '雨落在相机上。',
        sourceVersion: cinemaTurnVersion(turn),
        imageSize: '1792x1024',
        framing: 'wide',
        location: '旧车站',
        stylePreference: '银灰',
      },
    });
    const b = changeTurn(a, turn.id, { swipe: 1 });
    const back = changeTurn(b, turn.id, { swipe: 0 });
    const edited = changeTurn(back, turn.id, { edit: '雨落在相机上。\n车站关闭。' });
    const restored = changeTurn(edited, turn.id, { edit: turn.content });
    const retake = await gallery.saveShot({
      ...shotInput,
      prompt: buildCinemaRetakePrompt(original, '倒影'),
      composition: buildCinemaRetakeComposition(original, ' 倒影 ', '1024x1792'),
    });
    expect(retake.composition).toEqual({
      ...original.composition,
      retakeOf: original.id,
      retakeNote: '倒影',
    });
    expect(original.composition?.retakeOf).toBeUndefined();
    expect(JSON.stringify(retake)).not.toContain('列车进站');
    const saved = await gallery.listShots(a.id);
    expect(saved).toHaveLength(2);
    for (const shot of saved) {
      expect(matchesCinemaShotForTurn(shot, turn)).toBe(true);
      expect(matchesCinemaShotForTurn(shot, b.messages[0])).toBe(false);
      expect(matchesCinemaShotForTurn(shot, { ...turn, swipeIndex: 1 })).toBe(false);
      expect(matchesCinemaShotForTurn(shot, { ...turn, id: 'msg2' })).toBe(false);
      expect(matchesCinemaShotForTurn(shot, edited.messages[0])).toBe(false);
      expect(matchesCinemaShotForTurn(shot, restored.messages[0])).toBe(true);
      expect(matchesCinemaShotForTurn(shot, JSON.parse(JSON.stringify(back.messages[0])))).toBe(
        true,
      );
    }
  });

  it('matches old prompt-only shots by unique evidence and leaves ambiguous shots in the gallery', async () => {
    const { gallery } = galleryPorts();
    const a = twoSwipes();
    const turn = a.messages[0];
    const b = changeTurn(a, turn.id, { swipe: 1 }).messages[0];
    const prompt = (excerptIndex: number) =>
      buildZeroOocDirectorBrief({
        prose: turn.content,
        scope: 'fragment',
        cast: [],
        excerptIndex,
      }).prompt;
    const old = await gallery.saveShot({ ...shotInput, prompt: prompt(1) });
    const ambiguous = await gallery.saveShot({ ...shotInput, prompt: prompt(0) });
    const retake = {
      ...old,
      prompt: buildCinemaRetakePrompt(old, '重绘'),
      composition: buildCinemaRetakeComposition(old, '重绘', '1024x1024'),
    };
    expect(matchesCinemaShotForTurn(old, turn)).toBe(true);
    expect(matchesCinemaShotForTurn(old, b)).toBe(false);
    expect(matchesCinemaShotForTurn(retake, turn)).toBe(true);
    expect(matchesCinemaShotForTurn(retake, b)).toBe(false);
    expect(matchesCinemaShotForTurn(ambiguous, turn)).toBe(false);
    expect(matchesCinemaShotForTurn(ambiguous, b)).toBe(false);
    expect(await gallery.listShots(a.id)).toHaveLength(2);
  });

  it('inherits only an adopted portrait, excludes deleted sessions and releases shared bytes last', async () => {
    const { gallery, raw } = galleryPorts();
    const person = createCastDossier({ name: '青' });
    const input = {
      ...shotInput,
      origin: 'cast-portrait' as const,
      turnId: null,
      turnSequence: null,
      prompt: '仅限父局的提示',
      pixelSize: { width: 1024, height: 1536 },
      targetCastIds: [person.id],
      targetCastNames: [person.name],
      preview: { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' },
    };
    const adopted = await gallery.saveShot(input);
    const unused = await gallery.saveShot({ ...input, imported: true });
    const scene = await gallery.saveShot(shotInput);
    const parent = {
      ...twoSwipes(),
      castDossiers: [{ ...person, portraitFilePath: adopted.filePath }],
    };
    const fork = forkSessionAtTurn(parent, 0);
    const filesBefore = [...raw.keys()];
    const legacy = reachableCinemaShots([fork], await gallery.listShots());
    expect(legacy).toHaveLength(1);
    expect(legacy[0]).toMatchObject({ sessionId: fork.id, filePath: adopted.filePath });
    expect(legacy[0].prompt).not.toContain('仅限父局');
    const child = await gallery.inheritAdoptedPortraits(parent, fork);
    await gallery.inheritAdoptedPortraits(parent, child);
    expect([...raw.keys()]).toEqual(filesBefore);
    const childShots = await gallery.listShots(child.id);
    expect(childShots).toEqual(legacy);
    const ref = childShots[0];
    expect(ref.pixelSize).toEqual(input.pixelSize);
    expect(ref.id).not.toBe(adopted.id);
    expect(ref.filePath).toBe(child.castDossiers?.[0].portraitFilePath);
    const next = await gallery.saveShot({ ...input, sessionId: child.id, prompt: '子局的新造型' });
    child.castDossiers![0].portraitFilePath = next.filePath;
    const archived = reachableCinemaShots([child], await gallery.listShots());
    expect(archived).toHaveLength(2);
    expect(archived).toEqual(expect.arrayContaining([ref, next]));
    expect(archived.map((s) => s.filePath)).not.toContain(unused.filePath);
    expect(archived.map((s) => s.filePath)).not.toContain(scene.filePath);
    expect(parent.castDossiers[0].portraitFilePath).toBe(adopted.filePath);
    expect(reachableCinemaShots([], await gallery.listShots())).toEqual([]);
    const zip = exportUnboundArchiveZip(
      {
        sessions: [child],
        cinemaShots: archived,
        presets: [],
        characterCards: [],
        worldBooks: [],
        regexScripts: [],
        quickReplySets: [],
        globalVars: {},
      },
      archived.map((shot) => ({ path: shot.filePath, bytes: raw.get(shot.filePath)! })),
    );
    const restored = parseOpenArchiveBytes(zip);
    if (restored.kind !== 'unbound-archive') throw new Error('missing archive');
    expect(restored.attachments.size).toBe(2);
    expect(restored.attachments.get(ref.filePath)).toEqual(input.bytes);
    expect(restored.attachments.has(unused.filePath)).toBe(false);
    expect(restored.attachments.has(scene.filePath)).toBe(false);
    expect(restored.archive.sessions[0].castDossiers?.[0].portraitFilePath).toBe(next.filePath);
    expect(restored.archive.cinemaShots?.map((shot) => shot.id)).toContain(ref.id);
    expect(restored.archive.cinemaShots?.find((shot) => shot.id === ref.id)?.pixelSize).toEqual(
      input.pixelSize,
    );
    expect(JSON.stringify(restored.archive)).not.toContain('仅限父局的提示');
    await gallery.deleteShot(adopted);
    expect(await gallery.readShotBytes(ref)).toEqual(input.bytes);
    expect((await gallery.readPreview(ref))?.bytes).toEqual(input.preview.bytes);
    await gallery.deleteShot(ref);
    expect(raw.has(adopted.filePath)).toBe(false);
    expect(raw.has(adopted.previewPath!)).toBe(false);
    expect(await gallery.readShotBytes(next)).toEqual(input.bytes);
  });

  it('rolls back a partial fork without deleting parent photos or accepting an unrelated branch', async () => {
    const { gallery, storage, raw } = galleryPorts();
    const parent = twoSwipes();
    parent.castDossiers = [];
    for (const name of ['甲', '乙']) {
      const person = createCastDossier({ name });
      const photo = await gallery.saveShot({
        ...shotInput,
        origin: 'cast-portrait',
        turnId: null,
        turnSequence: null,
        targetCastIds: [person.id],
        targetCastNames: [person.name],
      });
      parent.castDossiers.push({ ...person, portraitFilePath: photo.filePath });
    }
    const child = forkSessionAtTurn(parent, 0);
    await expect(
      gallery.inheritAdoptedPortraits(parent, { ...child, parentSessionId: 'other' }),
    ).rejects.toThrow('分支来源');
    const put = storage.put;
    let writes = 0;
    storage.put = async (...args) => {
      if (++writes === 2) throw new Error('disk full');
      return put(...args);
    };
    await expect(gallery.inheritAdoptedPortraits(parent, child)).rejects.toThrow('disk full');
    expect(await gallery.listShots(child.id)).toEqual([]);
    expect(await gallery.listShots(parent.id)).toHaveLength(2);
    expect(raw.size).toBe(2);
  });

  it('identifies gallery images by the original signature and refuses non-image export payloads', () => {
    expect(cinemaImageMime(shotInput.bytes)).toBe('image/png');
    expect(cinemaImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xef]))).toBe('image/jpeg');
    expect(() => cinemaImageMime(new Uint8Array([60, 104, 116, 109, 108, 62]))).toThrow('格式');
  });

  it('retains the original prompt and file, reopens per-branch variants and tolerates a ZIP without previews', async () => {
    const { gallery, files, storage } = galleryPorts();
    const original = await gallery.saveShot({
      ...shotInput,
      preview: { bytes: new Uint8Array([3]), mimeType: 'image/jpeg' },
    });
    const note = '降低亮度。';
    const retake = buildCinemaRetakePrompt(original, note);
    expect(retake).toContain(original.prompt);
    expect(retake).toContain(note);
    expect(original.prompt).toBe(shotInput.prompt);
    expect(buildCinemaRetakePrompt(original, '')).toBe(original.prompt);
    const next = await gallery.saveShot({
      ...shotInput,
      prompt: retake,
      bytes: new Uint8Array([4]),
    });
    expect(next.filePath).not.toBe(original.filePath);
    const reopened = new CinemaGalleryStore(storage, files);
    expect(await reopened.listShots('branch-A')).toHaveLength(2);
    expect(await reopened.listShots('branch-B')).toEqual([]);
    expect(await reopened.readShotBytes(original)).toEqual(shotInput.bytes);
    expect((await reopened.readPreview(original))?.mimeType).toBe('image/jpeg');
    await files.remove(original.previewPath!);
    expect((await reopened.readPreview(original))?.bytes).toEqual(shotInput.bytes);
    expect(await reopened.readShotBytes({ filePath: 'cinema/../secrets' })).toBeNull();
  });

  it('rolls back only the new files when indexing fails or cancellation races the commit', async () => {
    const { gallery, storage, raw } = galleryPorts();
    const original: CinemaShotRecord = await gallery.saveShot(shotInput);
    const write = storage.put;
    storage.put = async () => {
      throw new Error('disk full');
    };
    await expect(
      gallery.saveShot({
        ...shotInput,
        preview: { mimeType: 'image/jpeg', bytes: new Uint8Array([0]) },
      }),
    ).rejects.toThrow('disk full');
    expect([...raw.keys()]).toEqual([original.filePath]);
    let active = true;
    storage.put = async (...args) => {
      const row = await write(...args);
      active = false;
      return row;
    };
    await expect(gallery.saveShot({ ...shotInput, current: () => active })).rejects.toThrow('取消');
    expect(await gallery.listShots('branch-A')).toEqual([original]);
    expect([...raw.keys()]).toEqual([original.filePath]);
  });
});
