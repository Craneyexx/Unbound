/**
 * Pure-TS rigid-body throw, bounce, wall-rebound, and guided causal-convergence physics
 * for the Slice 5C Universal 3D Physical Fate Dice.
 *
 * Zero React, DOM, WebGL, Three.js, or Capacitor imports — 100% deterministically testable.
 */

import {
  D12_INRADIUS,
  getClosestReadableTargetQuaternion,
  getTargetQuaternionForFace,
  getTopFaceIndex,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatSlerp,
  type Quat,
  type Vec3,
} from './fateDiceGeometry.js';

export type DicePhase = 'idle' | 'charging' | 'rolling' | 'settling' | 'settled';

export interface DiceImpactEvent {
  kind: 'floor' | 'wall' | 'settle';
  /** Normalized collision intensity in (0, 1] for velocity-mapped audio & haptics. */
  intensity: number;
  position: Vec3;
}

export interface DiceArenaBounds {
  halfX: number;
  halfZ: number;
}

export interface DiceLaunchImpulse {
  position: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
}

export interface DicePhysicsState {
  phase: DicePhase;
  position: Vec3;
  velocity: Vec3;
  quaternion: Quat;
  angularVelocity: Vec3;
  targetFaceIndex: number;
  targetQuaternion: Quat | null;
  elapsed: number;
  settleElapsed: number;
  bounceCount: number;
  arena: DiceArenaBounds;
  idleTime: number;
}

const GRAVITY = -28.0;
const FLOOR_Y = D12_INRADIUS;
const SETTLE_DURATION = 0.56;
const MAX_ROLL_TIME = 1.95;

export function createIdleDiceState(
  initialFaceIndex = 11,
  arena: DiceArenaBounds = { halfX: 2.35, halfZ: 1.95 },
): DicePhysicsState {
  const safeFace = ((Math.round(initialFaceIndex) % 12) + 12) % 12;
  return {
    phase: 'idle',
    position: { x: 0, y: FLOOR_Y + 0.14, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    quaternion: getTargetQuaternionForFace(safeFace, 0.14),
    angularVelocity: { x: 0, y: 0, z: 0 },
    targetFaceIndex: safeFace,
    targetQuaternion: null,
    elapsed: 0,
    settleElapsed: 0,
    bounceCount: 0,
    arena,
    idleTime: 0,
  };
}

/**
 * Converts a user's touch/mouse drag & flick vector into a physical 3D throw impulse.
 */
export function computeFlickImpulse(options: {
  dragDx: number;
  dragDy: number;
  durationMs: number;
  arena: DiceArenaBounds;
  seed?: number;
}): DiceLaunchImpulse {
  const { dragDx, dragDy, durationMs, arena } = options;
  const seed = options.seed ?? 0.5;
  const dt = Math.max(0.06, Math.min(0.65, durationMs / 1000));
  const rawVx = dragDx / dt;
  const rawVy = dragDy / dt;
  const speedPx = Math.hypot(rawVx, rawVy);

  // Normalize speed into a tactile range so gentle flicks roll softly and brisk flicks ricochet
  const energy = Math.max(0.35, Math.min(1.35, speedPx / 720));
  const dirX = speedPx > 12 ? rawVx / speedPx : (seed - 0.5) * 1.4;
  const dirZ = speedPx > 12 ? rawVy / speedPx : -0.85;
  const dirLen = Math.hypot(dirX, dirZ) || 1;
  const nx = dirX / dirLen;
  const nz = dirZ / dirLen;

  // Start slightly opposite the flick direction so the die travels cleanly across the tabletop
  const startX = Math.max(-arena.halfX * 0.65, Math.min(arena.halfX * 0.65, -nx * 0.95));
  const startZ = Math.max(-arena.halfZ * 0.65, Math.min(arena.halfZ * 0.65, -nz * 0.85));

  const horizSpeed = 4.4 + energy * 4.8;
  const liftVy = 5.4 + energy * 3.1;

  // Couple spin to throw direction (rolling forward) plus crisp cross-axis tumble
  const spinScale = 9.2 + energy * 7.8;
  return {
    position: { x: startX, y: FLOOR_Y + 1.55, z: startZ },
    velocity: {
      x: nx * horizSpeed,
      y: liftVy,
      z: nz * horizSpeed,
    },
    angularVelocity: {
      x: nz * spinScale + (seed - 0.5) * 4.5,
      y: (seed > 0.5 ? 1 : -1) * (4.2 + energy * 3.8),
      z: -nx * spinScale + (0.5 - seed) * 3.6,
    },
  };
}

/**
 * Generates a balanced one-tap / auto-roll launch impulse with gentle deterministic variety.
 */
export function createPresetThrowImpulse(
  arena: DiceArenaBounds,
  seed = 0.37,
): DiceLaunchImpulse {
  const s = ((seed % 1) + 1) % 1;
  const side = s < 0.5 ? -1 : 1;
  return {
    position: {
      x: side * Math.min(1.15, arena.halfX * 0.52),
      y: FLOOR_Y + 2.15,
      z: Math.min(0.95, arena.halfZ * 0.48),
    },
    velocity: {
      x: -side * (3.6 + s * 1.9),
      y: 4.9 + (1 - s) * 1.6,
      z: -(2.4 + s * 1.5),
    },
    angularVelocity: {
      x: -(11.5 + s * 4.2),
      y: side * (5.6 + s * 3.4),
      z: side * (9.2 + (1 - s) * 4.4),
    },
  };
}

export function launchDice(
  prev: DicePhysicsState,
  targetFaceIndex: number,
  impulse: DiceLaunchImpulse,
): DicePhysicsState {
  const safeTarget = ((Math.round(targetFaceIndex) % 12) + 12) % 12;
  // Start with a tumbled orientation away from the final resting pose so the roll feels rich
  const tumble = quatFromAxisAngle({ x: 0.72, y: 0.48, z: -0.5 }, 1.95);
  return {
    ...prev,
    phase: 'rolling',
    position: { ...impulse.position },
    velocity: { ...impulse.velocity },
    quaternion: quatMultiply(tumble, prev.quaternion),
    angularVelocity: { ...impulse.angularVelocity },
    targetFaceIndex: safeTarget,
    targetQuaternion: null,
    elapsed: 0,
    settleElapsed: 0,
    bounceCount: 0,
  };
}

/**
 * Instantaneously settles the die onto its exact causal target face (for skip / reduced motion).
 */
export function snapDiceToSettled(
  prev: DicePhysicsState,
  targetFaceIndex?: number,
): DicePhysicsState {
  const faceIdx =
    targetFaceIndex !== undefined
      ? ((Math.round(targetFaceIndex) % 12) + 12) % 12
      : prev.targetFaceIndex;
  const targetQ =
    prev.targetQuaternion && faceIdx === prev.targetFaceIndex
      ? prev.targetQuaternion
      : getTargetQuaternionForFace(faceIdx, 0.08);
  return {
    ...prev,
    phase: 'settled',
    position: { x: prev.position.x * 0.35, y: FLOOR_Y, z: prev.position.z * 0.35 },
    velocity: { x: 0, y: 0, z: 0 },
    quaternion: targetQ,
    angularVelocity: { x: 0, y: 0, z: 0 },
    targetFaceIndex: faceIdx,
    targetQuaternion: targetQ,
    settleElapsed: SETTLE_DURATION,
  };
}

/**
 * Advances rigid-body simulation by `dtSec` (clamped safely to <= 1/24 s to resist frame drops).
 * Returns any physical collision events triggered during this step for audio + haptics sync.
 */
export function stepDicePhysics(
  state: DicePhysicsState,
  dtSec: number,
): { state: DicePhysicsState; impacts: DiceImpactEvent[] } {
  const dt = Math.max(0.001, Math.min(1 / 24, dtSec));
  const impacts: DiceImpactEvent[] = [];

  if (state.phase === 'idle') {
    const idleTime = state.idleTime + dt;
    // Gentle weightless levitation & slow contemplative rotation while waiting for flick
    const bobY = FLOOR_Y + 0.16 + Math.sin(idleTime * 1.9) * 0.055;
    const spinDelta = quatFromAxisAngle({ x: 0.28, y: 1, z: 0.15 }, dt * 0.55);
    return {
      state: {
        ...state,
        idleTime,
        position: { x: state.position.x * (1 - Math.min(1, dt * 6)), y: bobY, z: state.position.z * (1 - Math.min(1, dt * 6)) },
        quaternion: quatNormalize(quatMultiply(spinDelta, state.quaternion)),
      },
      impacts,
    };
  }

  if (state.phase === 'charging' || state.phase === 'settled') {
    return { state, impacts };
  }

  let { x, y, z } = state.position;
  let { x: vx, y: vy, z: vz } = state.velocity;
  let { x: wx, y: wy, z: wz } = state.angularVelocity;
  let q = state.quaternion;
  let bounceCount = state.bounceCount;
  const elapsed = state.elapsed + dt;
  let phase: DicePhase = state.phase;
  let targetQuaternion = state.targetQuaternion;
  let settleElapsed = state.settleElapsed;

  // Integrate gravity & linear position
  vy += GRAVITY * dt;
  x += vx * dt;
  y += vy * dt;
  z += vz * dt;

  // Floor collision with decaying restitution
  if (y <= FLOOR_Y) {
    y = FLOOR_Y;
    if (vy < -0.55) {
      const impactSpeed = Math.abs(vy);
      const restitution = Math.max(0.18, 0.56 * Math.pow(0.75, bounceCount));
      vy = impactSpeed * restitution;
      bounceCount += 1;

      // Table friction damps horizontal slide and deflects spin organically
      vx *= 0.74;
      vz *= 0.74;
      wx = wx * 0.68 + vz * 0.55;
      wy *= 0.65;
      wz = wz * 0.68 - vx * 0.55;

      const intensity = Math.max(0.1, Math.min(1, (impactSpeed - 0.5) / 10.5));
      impacts.push({ kind: 'floor', intensity, position: { x, y, z } });
    } else {
      vy = 0;
      // Continuous rolling friction on the tabletop
      const drag = Math.exp(-3.4 * dt);
      vx *= drag;
      vz *= drag;
      const angDrag = Math.exp(-3.6 * dt);
      wx *= angDrag;
      wy *= angDrag;
      wz *= angDrag;
    }
  } else {
    // Subtle air drag
    const air = Math.exp(-0.22 * dt);
    vx *= air;
    vz *= air;
  }

  // Four arena boundary walls
  const boundX = Math.max(0.8, state.arena.halfX - 0.58);
  const boundZ = Math.max(0.8, state.arena.halfZ - 0.58);
  if (x > boundX) {
    x = boundX;
    if (vx > 0.2) {
      const speed = Math.abs(vx);
      vx = -speed * 0.58;
      wz += speed * 0.4;
      impacts.push({
        kind: 'wall',
        intensity: Math.max(0.12, Math.min(0.85, speed / 9.5)),
        position: { x, y, z },
      });
    }
  } else if (x < -boundX) {
    x = -boundX;
    if (vx < -0.2) {
      const speed = Math.abs(vx);
      vx = speed * 0.58;
      wz -= speed * 0.4;
      impacts.push({
        kind: 'wall',
        intensity: Math.max(0.12, Math.min(0.85, speed / 9.5)),
        position: { x, y, z },
      });
    }
  }

  if (z > boundZ) {
    z = boundZ;
    if (vz > 0.2) {
      const speed = Math.abs(vz);
      vz = -speed * 0.58;
      wx -= speed * 0.4;
      impacts.push({
        kind: 'wall',
        intensity: Math.max(0.12, Math.min(0.85, speed / 9.5)),
        position: { x, y, z },
      });
    }
  } else if (z < -boundZ) {
    z = -boundZ;
    if (vz < -0.2) {
      const speed = Math.abs(vz);
      vz = speed * 0.58;
      wx += speed * 0.4;
      impacts.push({
        kind: 'wall',
        intensity: Math.max(0.12, Math.min(0.85, speed / 9.5)),
        position: { x, y, z },
      });
    }
  }

  // Integrate rigid-body angular velocity into quaternion
  const angSpeed = Math.hypot(wx, wy, wz);
  if (angSpeed > 1e-4) {
    const dq = quatFromAxisAngle({ x: wx / angSpeed, y: wy / angSpeed, z: wz / angSpeed }, angSpeed * dt);
    q = quatNormalize(quatMultiply(dq, q));
  }

  // Gently center the die during late stage so the verdict sits comfortably over it
  if (phase === 'settling') {
    const centerPull = Math.exp(-2.8 * dt);
    x *= centerPull;
    z *= centerPull;
    vx *= Math.exp(-5.2 * dt);
    vz *= Math.exp(-5.2 * dt);
    wx *= Math.exp(-7.5 * dt);
    wy *= Math.exp(-7.5 * dt);
    wz *= Math.exp(-7.5 * dt);
  }

  // Transition from free tumbling (`rolling`) to guided convergence (`settling`)
  const verticalCalm = y <= FLOOR_Y + 0.45 && Math.abs(vy) < 4.2;
  if (
    phase === 'rolling' &&
    ((bounceCount >= 2 && elapsed >= 0.62 && verticalCalm) || elapsed >= 1.15)
  ) {
    phase = 'settling';
    settleElapsed = 0;
    targetQuaternion = getClosestReadableTargetQuaternion(q, state.targetFaceIndex, 0.34);
  }

  if (phase === 'settling') {
    if (!targetQuaternion) {
      targetQuaternion = getClosestReadableTargetQuaternion(q, state.targetFaceIndex, 0.34);
    }
    settleElapsed += dt;
    const progress = Math.min(1, settleElapsed / SETTLE_DURATION);
    // Smooth exponential convergence toward target face orientation (no abrupt pop!)
    const blend = 1 - Math.exp(-(6.2 + progress * 14.0) * dt);
    q = quatSlerp(q, targetQuaternion, blend);

    // Final crisp lock once settled on floor
    if (progress >= 1 || elapsed >= MAX_ROLL_TIME) {
      phase = 'settled';
      y = FLOOR_Y;
      vx = 0;
      vy = 0;
      vz = 0;
      wx = 0;
      wy = 0;
      wz = 0;
      q = targetQuaternion;
      impacts.push({ kind: 'settle', intensity: 0.22, position: { x, y, z } });
    }
  }

  // Defensive safety: guaranteed convergence before MAX_ROLL_TIME
  if (phase !== 'settled' && elapsed >= MAX_ROLL_TIME) {
    const finalQ = targetQuaternion ?? getClosestReadableTargetQuaternion(q, state.targetFaceIndex, 0.28);
    return {
      state: {
        ...state,
        phase: 'settled',
        position: { x: x * 0.5, y: FLOOR_Y, z: z * 0.5 },
        velocity: { x: 0, y: 0, z: 0 },
        quaternion: finalQ,
        angularVelocity: { x: 0, y: 0, z: 0 },
        targetQuaternion: finalQ,
        elapsed,
        settleElapsed: SETTLE_DURATION,
        bounceCount,
      },
      impacts: [...impacts, { kind: 'settle', intensity: 0.22, position: { x, y: FLOOR_Y, z } }],
    };
  }

  return {
    state: {
      ...state,
      phase,
      position: { x, y, z },
      velocity: { x: vx, y: vy, z: vz },
      quaternion: q,
      angularVelocity: { x: wx, y: wy, z: wz },
      targetQuaternion,
      elapsed,
      settleElapsed,
      bounceCount,
    },
    impacts,
  };
}

/** Verifies whether the settled quaternion accurately shows `targetFaceIndex` on top. */
export function isSettledOnTargetFace(state: DicePhysicsState): boolean {
  return state.phase === 'settled' && getTopFaceIndex(state.quaternion) === state.targetFaceIndex;
}
