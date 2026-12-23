import { describe, expect, it } from 'vitest';
import {
  buildBeveledD12Mesh,
  cross3,
  dot3,
  getD12Faces,
  getTargetQuaternionForFace,
  getTopFaceIndex,
  rotateVecByQuat,
  sub3,
  type Vec3,
} from '@core/theater/fateDiceGeometry.js';
import {
  computeFlickImpulse,
  createIdleDiceState,
  createPresetThrowImpulse,
  isSettledOnTargetFace,
  launchDice,
  snapDiceToSettled,
  stepDicePhysics,
} from '@core/theater/fateDicePhysics.js';
import {
  formatRollDelta,
  mapOutcomeToD12FaceIndex,
  resolveCausalGlow,
  resolveDiceMaterialPalette,
} from '@core/theater/fateDiceVisual.js';
import {
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  rollInlineFateOutcome,
  type FateQuadrant,
} from '@core/theater/fateDice.js';

describe('Stage 5C — Universal 3D Physical Fate Dice (Geometry, Physics & Visuals)', () => {
  it('builds a watertight convex beveled D12 mesh with exact outward normals and opposite-13 face layout', () => {
    const mesh = buildBeveledD12Mesh(0.855);
    expect(mesh.faces).toHaveLength(12);
    expect(mesh.faceSlices).toHaveLength(12);

    // 12 pentagons (36 tris) + 30 edge bevel quads (60 tris) + 20 corner tris (20 tris) = 116 tris = 348 verts
    const totalVerts = mesh.positions.length / 3;
    expect(totalVerts).toBe(348);
    expect(mesh.bevelSlice.count).toBe(240);

    // Opposite faces sum to 13 and have exact opposite unit normals
    for (let i = 0; i < 6; i++) {
      const a = mesh.faces[i];
      const b = mesh.faces[11 - i];
      expect(a.number + b.number).toBe(13);
      const d = dot3(a.normal, b.normal);
      expect(d).toBeCloseTo(-1, 5);
    }

    // Every triangle has outward CCW winding and unit finite normal
    for (let t = 0; t < totalVerts; t += 3) {
      const a: Vec3 = {
        x: mesh.positions[t * 3],
        y: mesh.positions[t * 3 + 1],
        z: mesh.positions[t * 3 + 2],
      };
      const b: Vec3 = {
        x: mesh.positions[(t + 1) * 3],
        y: mesh.positions[(t + 1) * 3 + 1],
        z: mesh.positions[(t + 1) * 3 + 2],
      };
      const c: Vec3 = {
        x: mesh.positions[(t + 2) * 3],
        y: mesh.positions[(t + 2) * 3 + 1],
        z: mesh.positions[(t + 2) * 3 + 2],
      };
      const n: Vec3 = {
        x: mesh.normals[t * 3],
        y: mesh.normals[t * 3 + 1],
        z: mesh.normals[t * 3 + 2],
      };
      const centroid: Vec3 = {
        x: (a.x + b.x + c.x) / 3,
        y: (a.y + b.y + c.y) / 3,
        z: (a.z + b.z + c.z) / 3,
      };
      const faceCross = cross3(sub3(b, a), sub3(c, a));
      expect(dot3(faceCross, n)).toBeGreaterThan(0);
      expect(dot3(n, centroid)).toBeGreaterThan(0);
      expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 5);
    }
  });

  it('computes exact target resting quaternions placing every D12 face (1..12) horizontally upward', () => {
    const faces = getD12Faces();
    for (let faceIdx = 0; faceIdx < 12; faceIdx++) {
      for (const yaw of [-0.35, 0, 0.28]) {
        const q = getTargetQuaternionForFace(faceIdx, yaw);
        const worldNormal = rotateVecByQuat(faces[faceIdx].normal, q);
        expect(worldNormal.y).toBeCloseTo(1, 5);
        expect(Math.hypot(worldNormal.x, worldNormal.z)).toBeLessThan(1e-4);
        expect(getTopFaceIndex(q)).toBe(faceIdx);
      }
    }
  });

  it('simulates physical bounces, wall rebounds, decaying collision intensity, and exact causal convergence for all 12 faces', () => {
    const arena = { halfX: 2.2, halfZ: 1.9 };
    for (let faceIdx = 0; faceIdx < 12; faceIdx++) {
      const idle = createIdleDiceState(0, arena);
      const impulse =
        faceIdx % 2 === 0
          ? createPresetThrowImpulse(arena, (faceIdx + 1) / 13)
          : computeFlickImpulse({
              dragDx: 280 * (faceIdx % 3 === 0 ? 1 : -1),
              dragDy: -220,
              durationMs: 110,
              arena,
              seed: (faceIdx + 2) / 14,
            });
      let state = launchDice(idle, faceIdx, impulse);
      const floorIntensities: number[] = [];
      let totalImpacts = 0;

      for (let step = 0; step < 180 && state.phase !== 'settled'; step++) {
        const res = stepDicePhysics(state, 1 / 60);
        state = res.state;
        for (const imp of res.impacts) {
          totalImpacts += 1;
          expect(imp.intensity).toBeGreaterThan(0);
          expect(imp.intensity).toBeLessThanOrEqual(1);
          if (imp.kind === 'floor') floorIntensities.push(imp.intensity);
        }
      }

      expect(state.phase).toBe('settled');
      expect(isSettledOnTargetFace(state)).toBe(true);
      expect(getTopFaceIndex(state.quaternion)).toBe(faceIdx);
      expect(floorIntensities.length).toBeGreaterThanOrEqual(2);
      expect(totalImpacts).toBeGreaterThanOrEqual(2);
      // Bounce energy naturally decays from first heavy impact to later settles
      expect(floorIntensities[0]).toBeGreaterThan(floorIntensities[floorIntensities.length - 1]);
    }
  });

  it('supports instant snap-to-settled for skip and reduced motion', () => {
    const idle = createIdleDiceState(2);
    const rolling = launchDice(idle, 9, createPresetThrowImpulse(idle.arena, 0.4));
    const settled = snapDiceToSettled(rolling, 9);
    expect(settled.phase).toBe('settled');
    expect(isSettledOnTargetFace(settled)).toBe(true);
    expect(settled.velocity.x).toBe(0);
    expect(settled.velocity.y).toBe(0);
    expect(settled.velocity.z).toBe(0);
  });

  it('maps themes and causal quadrants to valid PBR palettes, glow specs, and D12 faces without color-mix()', () => {
    for (const themeId of ['paper', 'clear', 'ink-night'] as const) {
      const p = resolveDiceMaterialPalette(themeId);
      expect(p.themeId).toBe(themeId);
      expect(JSON.stringify(p)).not.toContain('color-mix');
      expect(p.bevelMetalness).toBeGreaterThan(0.7);
      expect(p.faceRoughness).toBeGreaterThan(0.4);
    }

    const quadrants: FateQuadrant[] = ['smooth', 'gainWithCost', 'lossWithGain', 'setback', 'calm'];
    for (const q of quadrants) {
      const light = resolveCausalGlow(q, false);
      const dark = resolveCausalGlow(q, true);
      expect(light.title.length).toBeGreaterThan(0);
      expect(light.verdict.length).toBeGreaterThan(0);
      expect(dark.glowHex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }

    const cfg = { ...DEFAULT_FATE_DICE_CONFIG, enabled: true };
    const mom = createInitialFateMomentum(11);
    for (const unit of [0.05, 0.45, 0.72, 0.96]) {
      const outcome = rollInlineFateOutcome({
        config: cfg,
        momentum: mom,
        actionText: '纵身跃上渡船拦截来人',
        unit,
        wonderUnit: 0.99,
      });
      const faceIdx = mapOutcomeToD12FaceIndex(outcome);
      expect(faceIdx).toBeGreaterThanOrEqual(0);
      expect(faceIdx).toBeLessThanOrEqual(11);
      expect(formatRollDelta(outcome.rollDelta)).toMatch(/^[+-]?\d+$/);
    }
  });
});
