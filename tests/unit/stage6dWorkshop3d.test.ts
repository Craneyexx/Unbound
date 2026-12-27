import { describe, expect, it } from 'vitest';
import {
  WORKBENCH_ARTIFACTS,
  WORKBENCH_ARTIFACT_ORDER,
  WORKSHOP_EXTENSION_SLOTS,
  computeMinimumArtifactClearance,
  computeWorkbenchArtifactLayout,
  createInitialArtifactMotion,
  detectWorkshopImportKind,
  getWorkbenchThemeSpec,
  parseWorkshopViewMode,
  stepWorkbenchArtifactMotion,
} from '@core/tavern/workbench3dLogic.js';

describe('Stage 6D — Tavern Workshop 3D Workbench Pure Logic', () => {
  it('defines all 5 museum artifacts with zero overlap on both mobile 390px and desktop 1280px', () => {
    expect(WORKBENCH_ARTIFACT_ORDER).toEqual([
      'cards',
      'lore',
      'tuning',
      'extensions',
      'compass',
    ]);

    const mobileLayout = computeWorkbenchArtifactLayout(390);
    const desktopLayout = computeWorkbenchArtifactLayout(1280);

    expect(mobileLayout.isWide).toBe(false);
    expect(desktopLayout.isWide).toBe(true);
    expect(mobileLayout.placements).toHaveLength(5);
    expect(desktopLayout.placements).toHaveLength(5);

    const mobileClearance = computeMinimumArtifactClearance(mobileLayout.placements);
    const desktopClearance = computeMinimumArtifactClearance(desktopLayout.placements);

    expect(mobileClearance).toBeGreaterThan(0.15);
    expect(desktopClearance).toBeGreaterThan(0.25);

    for (const id of WORKBENCH_ARTIFACT_ORDER) {
      expect(WORKBENCH_ARTIFACTS[id].moduleTitle.length).toBeGreaterThan(0);
      expect(WORKBENCH_ARTIFACTS[id].shortLabel.length).toBeGreaterThan(0);
    }
  });

  it('maps paper, clear, and ink-night themes to distinct wood & lighting workbench palettes', () => {
    const paper = getWorkbenchThemeSpec('paper');
    const clear = getWorkbenchThemeSpec('clear');
    const ink = getWorkbenchThemeSpec('ink-night');

    expect(paper.tableWoodKey).toBe('warmWalnut');
    expect(clear.tableWoodKey).toBe('mapleWood');
    expect(ink.tableWoodKey).toBe('walnut');
    expect(new Set([paper.deskTitle, clear.deskTitle, ink.deskTitle]).size).toBe(3);
    expect(ink.lampIntensity).toBeGreaterThan(paper.lampIntensity);
  });

  it('converges entrance and hover-lift spring motion deterministically to settled 0-GPU idle', () => {
    let state = createInitialArtifactMotion();
    let entrance = 0;
    let settled = false;

    // Highlight compass artifact while entering
    for (let i = 0; i < 120; i += 1) {
      const step = stepWorkbenchArtifactMotion({
        state,
        entranceProgress: entrance,
        highlightedId: 'compass',
        dtSeconds: 0.016,
      });
      state = step.next;
      entrance = step.entranceProgress;
      settled = step.settled;
    }

    expect(entrance).toBe(1);
    expect(settled).toBe(true);
    expect(state.compass.lift).toBe(1);
    expect(state.compass.glow).toBe(1);
    expect(state.cards.lift).toBe(0);

    // Release highlight and verify it settles back cleanly to 0
    settled = false;
    for (let i = 0; i < 120; i += 1) {
      const step = stepWorkbenchArtifactMotion({
        state,
        entranceProgress: entrance,
        highlightedId: null,
        dtSeconds: 0.016,
      });
      state = step.next;
      settled = step.settled;
    }

    expect(settled).toBe(true);
    expect(state.compass.lift).toBe(0);
    expect(state.compass.glow).toBe(0);
  });

  it('persists workshop view mode with workbench as default and safe fallback', () => {
    expect(parseWorkshopViewMode(null)).toBe('workbench');
    expect(parseWorkshopViewMode(undefined)).toBe('workbench');
    expect(parseWorkshopViewMode('workbench')).toBe('workbench');
    expect(parseWorkshopViewMode('list')).toBe('list');
    expect(parseWorkshopViewMode('corrupted-value')).toBe('workbench');
  });

  it('classifies quick-import files cleanly across cards, worldbooks, presets, regexes, QR sets, and notes', () => {
    expect(detectWorkshopImportKind('沈青崖.png')).toBe('card');
    expect(detectWorkshopImportKind('南汀航路.md')).toBe('bank');
    expect(detectWorkshopImportKind('笔记.txt')).toBe('bank');
    expect(
      detectWorkshopImportKind(
        'card.json',
        JSON.stringify({ spec: 'chara_card_v2', data: { name: '林汐', first_mes: '你好' } }),
      ),
    ).toBe('card');
    expect(
      detectWorkshopImportKind(
        'lore.json',
        JSON.stringify({ entries: { '0': { key: ['南汀'], content: '渡口' } } }),
      ),
    ).toBe('worldbook');
    expect(
      detectWorkshopImportKind(
        'preset.json',
        JSON.stringify({ temperature: 0.85, prompts: [{ identifier: 'main' }] }),
      ),
    ).toBe('preset');
    expect(
      detectWorkshopImportKind(
        'regex.json',
        JSON.stringify([{ scriptName: '整理引语', findRegex: '/"/' }]),
      ),
    ).toBe('regex');
    expect(
      detectWorkshopImportKind(
        'qr.json',
        JSON.stringify({ name: '渡口小事', qrList: [{ label: '问船', message: '船何时开' }] }),
      ),
    ).toBe('qr');
  });

  it('exposes clean Stage 7 extension runtime slot contracts', () => {
    expect(WORKSHOP_EXTENSION_SLOTS.length).toBeGreaterThanOrEqual(4);
    expect(WORKSHOP_EXTENSION_SLOTS.some((s) => s.stageStatus === 'stage7-reserved')).toBe(true);
    expect(WORKSHOP_EXTENSION_SLOTS.some((s) => s.id === 'stage-widget')).toBe(true);
  });
});
