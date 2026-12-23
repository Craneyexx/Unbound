import { describe, expect, it } from 'vitest';
import {
  addCastRelationship,
  commitCastDossier,
  createCastDossier,
  deleteCastDossier,
} from '../../src/core/theater/castDossier.js';
import { addPresetPrompt, createTavernPreset, deletePresetPrompt } from '../../src/core/tavern/preset.js';
import { buildUnboundArchivePayload } from '../../src/core/archive/openArchive.js';
import { cosineSimilarity } from '../../src/core/theater/dataBankAndRecap.js';
import type { TheaterSession } from '../../src/core/theater/sessionStore.js';
import { DEFAULT_UNBOUND_PRESET } from '../../src/core/tavern/preset.js';

describe('Batch C P2 polish & cleanup', () => {
  it('C1: deleteCastDossier removes character, clears active speaker, and detaches incoming targetCastId', () => {
    const a = createCastDossier({ name: '沈青崖', origin: 'story' });
    const b = addCastRelationship(createCastDossier({ name: '阿宁', origin: 'story' }), {
      targetCastId: a.id,
      targetName: a.name,
      label: '同行',
      note: '旧识',
    });
    let session: TheaterSession = {
      id: 'sess_c1',
      title: '测试',
      userName: '你',
      characterName: '叙事者',
      persona: '',
      presetId: DEFAULT_UNBOUND_PRESET.id,
      characterCardId: null,
      enabledWorldBookIds: [],
      canon: null,
      messages: [],
      localVars: {},
      createdAt: 1,
      updatedAt: 1,
    };
    session = commitCastDossier(session, a);
    session = commitCastDossier(session, b);
    session = { ...session, activeSpeakerCastId: a.id };

    const after = deleteCastDossier(session, a.id);
    expect(after.castDossiers).toHaveLength(1);
    expect(after.castDossiers![0].id).toBe(b.id);
    expect(after.castDossiers![0].relationships[0].targetCastId).toBeNull();
    expect(after.castDossiers![0].relationships[0].targetName).toBe('沈青崖');
    expect(after.activeSpeakerCastId).toBeNull();
  });

  it('C1: deletePresetPrompt removes custom prompt from prompts and order', () => {
    const base = createTavernPreset('测试预设');
    const added = addPresetPrompt(base, {
      name: '自定义风格',
      role: 'system',
      content: '保持古雅行文。',
    });
    const custom = added.prompts.find((p) => p.name === '自定义风格')!;
    expect(custom).toBeTruthy();

    const removed = deletePresetPrompt(added, custom.identifier);
    expect(removed.prompts.some((p) => p.identifier === custom.identifier)).toBe(false);
    expect(removed.order.some((o) => o.identifier === custom.identifier)).toBe(false);
  });

  it('C2 & C3: shared cosineSimilarity works on arrays & Float64Array, openArchive defaults to 0.4.0', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity(new Float64Array([0, 1]), new Float64Array([1, 0]))).toBeCloseTo(0, 5);

    const payload = buildUnboundArchivePayload({
      sessions: [],
      presets: [],
      characterCards: [],
      worldBooks: [],
      regexScripts: [],
      quickReplySets: [],
      globalVars: {},
    });
    expect(payload.appVersion).toBe('0.4.0');
  });
});
