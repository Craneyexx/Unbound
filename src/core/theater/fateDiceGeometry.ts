/**
 * Pure-TS exact mathematical builder for a chamfered / beveled regular dodecahedron (D12).
 *
 * Architecture guarantee:
 * - Zero React, DOM, WebGL, Three.js, or Capacitor imports.
 * - Produces a watertight, convex, analytical-normal beveled D12 mesh split into:
 *     - 12 inset pentagonal faces (each with crisp planar UV mapped into a 4x3 atlas)
 *     - 30 chamfered edge quads + 20 corner bevel triangles (dedicated metallic bevel group)
 * - Exact orthonormal face frames & target resting quaternions so any target face (0..11)
 *   lands perfectly horizontal (+Y) and legible toward the viewer camera.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface D12FaceMeta {
  /** 0..11 */
  index: number;
  /** Printed die number 1..12 (opposite faces sum to 13). */
  number: number;
  /** Outward unit normal in local die space. */
  normal: Vec3;
  /** Center of the pentagonal face in local die space (at distance = D12_INRADIUS). */
  center: Vec3;
  /** Orthonormal right vector in face plane (local +X for UV). */
  tangentU: Vec3;
  /** Orthonormal up vector in face plane pointing toward pentagon apex (local +Y for UV). */
  tangentV: Vec3;
  /** 5 original un-beveled vertex indices (CCW when viewed from outside). */
  vertexIndices: [number, number, number, number, number];
}

export interface BeveledD12MeshData {
  /** Interleaved xyz positions (Float32Array). */
  positions: Float32Array;
  /** Interleaved xyz outward unit normals (Float32Array). */
  normals: Float32Array;
  /** Interleaved uv coordinates (Float32Array). */
  uvs: Float32Array;
  /** Per-face vertex slice [startVertex, vertexCount] for each of the 12 faces (15 verts / 5 tris -> actually 9 verts / 3 tris per pentagon fan). */
  faceSlices: Array<{ faceIndex: number; start: number; count: number }>;
  /** Vertex slice for all 30 bevel edge quads + 20 bevel corner triangles. */
  bevelSlice: { start: number; count: number };
  /** Face metadata array (length 12). */
  faces: D12FaceMeta[];
  /** Resting center height above tabletop (y = 0). */
  inradius: number;
}

const PHI = (1 + Math.sqrt(5)) / 2;
const INV_PHI = 1 / PHI;

/** Exact inradius of a unit-circumradius regular dodecahedron (~0.79465447). */
export const D12_INRADIUS = (PHI * PHI) / Math.sqrt(3 * (1 + PHI * PHI));

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function len3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function norm3(v: Vec3): Vec3 {
  const l = len3(v);
  if (l < 1e-12) return { x: 0, y: 1, z: 0 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  if (l < 1e-12) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatDot(a: Quat, b: Quat): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const n = norm3(axis);
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return quatNormalize({
    x: n.x * s,
    y: n.y * s,
    z: n.z * s,
    w: Math.cos(half),
  });
}

export function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  // v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v)
  const qv: Vec3 = { x: q.x, y: q.y, z: q.z };
  const t = scale3(cross3(qv, v), 2);
  return add3(add3(v, scale3(t, q.w)), cross3(qv, t));
}

export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  const clamped = Math.max(0, Math.min(1, t));
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cosHalf = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cosHalf > 0.9995) {
    return quatNormalize({
      x: a.x + (bx - a.x) * clamped,
      y: a.y + (by - a.y) * clamped,
      z: a.z + (bz - a.z) * clamped,
      w: a.w + (bw - a.w) * clamped,
    });
  }
  const halfTheta = Math.acos(Math.min(1, Math.max(-1, cosHalf)));
  const sinHalf = Math.sin(halfTheta);
  const ratioA = Math.sin((1 - clamped) * halfTheta) / sinHalf;
  const ratioB = Math.sin(clamped * halfTheta) / sinHalf;
  return quatNormalize({
    x: a.x * ratioA + bx * ratioB,
    y: a.y * ratioA + by * ratioB,
    z: a.z * ratioA + bz * ratioB,
    w: a.w * ratioA + bw * ratioB,
  });
}

/** Converts a proper 3x3 rotation matrix (column vectors col0, col1, col2) to unit quaternion. */
function quatFromBasisColumns(c0: Vec3, c1: Vec3, c2: Vec3): Quat {
  const m00 = c0.x, m01 = c1.x, m02 = c2.x;
  const m10 = c0.y, m11 = c1.y, m12 = c2.y;
  const m20 = c0.z, m21 = c1.z, m22 = c2.z;
  const trace = m00 + m11 + m22;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2.0 * Math.sqrt(1.0 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2.0 * Math.sqrt(1.0 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2.0 * Math.sqrt(1.0 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return quatNormalize({ x, y, z, w });
}

/**
 * 12 icosahedron vertex directions ordered in opposite pairs: face[i] is opposite face[11 - i].
 * Face index 0..11 corresponds to printed number 1..12 (so opposite faces sum to 13).
 */
const RAW_FACE_NORMALS: Array<[number, number, number]> = [
  [0, 1, PHI],      // 0  (#1)
  [1, PHI, 0],      // 1  (#2)
  [PHI, 0, 1],      // 2  (#3)
  [0, -1, PHI],     // 3  (#4)
  [-1, PHI, 0],     // 4  (#5)
  [PHI, 0, -1],     // 5  (#6)
  [-PHI, 0, 1],     // 6  (#7)  opposite #6
  [1, -PHI, 0],     // 7  (#8)  opposite #5
  [0, 1, -PHI],     // 8  (#9)  opposite #4
  [-PHI, 0, -1],    // 9  (#10) opposite #3
  [-1, -PHI, 0],    // 10 (#11) opposite #2
  [0, -1, -PHI],    // 11 (#12) opposite #1
];

/** 20 dual vertices of unit-circumradius regular dodecahedron. */
function buildDodecahedronVertices(): Vec3[] {
  const raw: Array<[number, number, number]> = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        raw.push([sx, sy, sz]);
      }
    }
  }
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      raw.push([0, sy * PHI, sz * INV_PHI]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      raw.push([sx * PHI, sy * INV_PHI, 0]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      raw.push([sx * INV_PHI, 0, sz * PHI]);
    }
  }
  const invSqrt3 = 1 / Math.sqrt(3);
  return raw.map(([x, y, z]) => ({
    x: x * invSqrt3,
    y: y * invSqrt3,
    z: z * invSqrt3,
  }));
}

let cachedFaces: D12FaceMeta[] | null = null;
let cachedVertices: Vec3[] | null = null;

function ensureBaseTopology(): { vertices: Vec3[]; faces: D12FaceMeta[] } {
  if (cachedVertices && cachedFaces) {
    return { vertices: cachedVertices, faces: cachedFaces };
  }
  const vertices = buildDodecahedronVertices();
  const faces: D12FaceMeta[] = RAW_FACE_NORMALS.map(([nx, ny, nz], index) => {
    const normal = norm3({ x: nx, y: ny, z: nz });
    // Find the 5 vertices maximizing dot(v, normal)
    const scored = vertices
      .map((v, vIdx) => ({ vIdx, v, d: dot3(v, normal) }))
      .sort((a, b) => b.d - a.d)
      .slice(0, 5);

    const center = scale3(normal, D12_INRADIUS);

    // Pick a deterministic seed tangent perpendicular to normal for CCW angular sorting
    const refAxis = Math.abs(normal.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0);
    const seedU = norm3(cross3(refAxis, normal));
    const seedV = norm3(cross3(normal, seedU));

    scored.sort((a, b) => {
      const da = sub3(a.v, center);
      const db = sub3(b.v, center);
      const angA = Math.atan2(dot3(da, seedV), dot3(da, seedU));
      const angB = Math.atan2(dot3(db, seedV), dot3(db, seedU));
      return angA - angB;
    });

    // Guarantee CCW winding when viewed from outside
    const v0 = scored[0].v;
    const v1 = scored[1].v;
    const v2 = scored[2].v;
    if (dot3(cross3(sub3(v1, v0), sub3(v2, v0)), normal) < 0) {
      scored.reverse();
    }

    // Align tangentV to vertex 0 (top apex of pentagon) so bottom edge (v2-v3) sits flat
    const tangentV = norm3(sub3(scored[0].v, center));
    const tangentU = norm3(cross3(tangentV, normal));

    return {
      index,
      number: index + 1,
      normal,
      center,
      tangentU,
      tangentV,
      vertexIndices: [
        scored[0].vIdx,
        scored[1].vIdx,
        scored[2].vIdx,
        scored[3].vIdx,
        scored[4].vIdx,
      ],
    };
  });

  cachedVertices = vertices;
  cachedFaces = faces;
  return { vertices, faces };
}

export function getD12Faces(): D12FaceMeta[] {
  return ensureBaseTopology().faces;
}

/**
 * Returns the exact unit quaternion that places `faceIndex` horizontally on top (+Y),
 * with its upright axis (`tangentV`) rotated by `yawRad` from camera-up (-Z).
 */
export function getTargetQuaternionForFace(faceIndex: number, yawRad = 0): Quat {
  const faces = getD12Faces();
  const safeIdx = ((Math.round(faceIndex) % 12) + 12) % 12;
  const face = faces[safeIdx];

  // Local right-handed basis: L = [tangentU, normal, -tangentV]
  const lx = face.tangentU;
  const ly = face.normal;
  const lz = scale3(face.tangentV, -1);

  // World target basis with yaw around +Y:
  // W = [(cos y, 0, -sin y), (0, 1, 0), (sin y, 0, cos y)]
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const wx = vec3(c, 0, -s);
  const wy = vec3(0, 1, 0);
  const wz = vec3(s, 0, c);

  // Rotation matrix R = W * L^T -> column k of R is W * (row k of L^T) = W * (L_x.k, L_y.k, L_z.k)
  const col0 = add3(add3(scale3(wx, lx.x), scale3(wy, ly.x)), scale3(wz, lz.x));
  const col1 = add3(add3(scale3(wx, lx.y), scale3(wy, ly.y)), scale3(wz, lz.y));
  const col2 = add3(add3(scale3(wx, lx.z), scale3(wy, ly.z)), scale3(wz, lz.z));

  return quatFromBasisColumns(col0, col1, col2);
}

/**
 * Given the die's current quaternion, picks a natural camera-readable resting yaw
 * within `[-maxYawRad, +maxYawRad]` that minimizes rotation distance to land `faceIndex` up.
 */
export function getClosestReadableTargetQuaternion(
  current: Quat,
  faceIndex: number,
  maxYawRad = 0.38,
): Quat {
  const face = getD12Faces()[((Math.round(faceIndex) % 12) + 12) % 12];
  // Project current rotated tangentV onto XZ plane to find natural yaw
  const worldV = rotateVecByQuat(face.tangentV, current);
  // At yaw = 0, tangentV points along (0, 0, -1); at yaw = a, (-sin a, 0, -cos a)
  const rawYaw = Math.atan2(-worldV.x, -worldV.z);
  const clampedYaw = Math.max(-maxYawRad, Math.min(maxYawRad, rawYaw));
  return getTargetQuaternionForFace(faceIndex, clampedYaw);
}

/** Returns which face (0..11) is currently pointing most upward (+Y). */
export function getTopFaceIndex(q: Quat): number {
  const faces = getD12Faces();
  let bestIdx = 0;
  let bestY = -Infinity;
  for (const face of faces) {
    const worldN = rotateVecByQuat(face.normal, q);
    if (worldN.y > bestY) {
      bestY = worldN.y;
      bestIdx = face.index;
    }
  }
  return bestIdx;
}

/**
 * Builds the complete watertight beveled D12 mesh:
 * - 12 flat inset pentagons (3 triangles each = 36 tris), UV-mapped into a 4x3 atlas
 * - 30 chamfered edge quads (2 triangles each = 60 tris)
 * - 20 chamfered corner triangles (20 tris)
 * Total: 116 triangles, 348 non-indexed vertices, exact analytical outward normals.
 */
export function buildBeveledD12Mesh(bevelInset = 0.855): BeveledD12MeshData {
  const { vertices, faces } = ensureBaseTopology();
  const inset = Math.max(0.72, Math.min(0.95, bevelInset));

  // For each face, compute its 5 inset corners on the face plane
  const insetByFace: Vec3[][] = faces.map((face) =>
    face.vertexIndices.map((vIdx) => {
      const v = vertices[vIdx];
      return add3(face.center, scale3(sub3(v, face.center), inset));
    }),
  );

  // Measure pentagon circumradius on the inset plane for exact centered atlas UV
  const insetRadius = len3(sub3(insetByFace[0][0], faces[0].center));
  const uvScale = 0.44 / Math.max(1e-6, insetRadius);

  const posArr: number[] = [];
  const normArr: number[] = [];
  const uvArr: number[] = [];

  const pushTri = (
    a: Vec3,
    b: Vec3,
    c: Vec3,
    normal: Vec3,
    uva: [number, number],
    uvb: [number, number],
    uvc: [number, number],
  ) => {
    // Enforce outward CCW winding relative to normal
    const e1 = sub3(b, a);
    const e2 = sub3(c, a);
    const cross = cross3(e1, e2);
    const flip = dot3(cross, normal) < 0;
    const p1 = a;
    const p2 = flip ? c : b;
    const p3 = flip ? b : c;
    const t1 = uva;
    const t2 = flip ? uvc : uvb;
    const t3 = flip ? uvb : uvc;

    posArr.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
    normArr.push(
      normal.x, normal.y, normal.z,
      normal.x, normal.y, normal.z,
      normal.x, normal.y, normal.z,
    );
    uvArr.push(t1[0], t1[1], t2[0], t2[1], t3[0], t3[1]);
  };

  // 1. 12 inset pentagonal faces (each mapped to its 4x3 atlas cell)
  // Row 0 = faces 0..3 (top of canvas -> UV v in [2/3, 1]), Row 1 = 4..7, Row 2 = 8..11
  const faceSlices: Array<{ faceIndex: number; start: number; count: number }> = [];
  for (let fIdx = 0; fIdx < faces.length; fIdx++) {
    const face = faces[fIdx];
    const corners = insetByFace[fIdx];
    const start = posArr.length / 3;

    const col = fIdx % 4;
    const row = Math.floor(fIdx / 4);
    const uOrigin = col * 0.25;
    const vOrigin = (2 - row) / 3; // WebGL CanvasTexture flipY=true -> top canvas row has highest v

    const uvOf = (p: Vec3): [number, number] => {
      const rel = sub3(p, face.center);
      const localU = 0.5 + dot3(rel, face.tangentU) * uvScale;
      const localV = 0.5 + dot3(rel, face.tangentV) * uvScale;
      return [uOrigin + localU * 0.25, vOrigin + localV / 3];
    };

    const uvs = corners.map(uvOf);
    // Fan triangulation from corner 0: (0,1,2), (0,2,3), (0,3,4)
    pushTri(corners[0], corners[1], corners[2], face.normal, uvs[0], uvs[1], uvs[2]);
    pushTri(corners[0], corners[2], corners[3], face.normal, uvs[0], uvs[2], uvs[3]);
    pushTri(corners[0], corners[3], corners[4], face.normal, uvs[0], uvs[3], uvs[4]);

    faceSlices.push({
      faceIndex: fIdx,
      start,
      count: posArr.length / 3 - start,
    });
  }

  // 2. 30 chamfered edge quads + 20 corner bevel triangles
  const bevelStart = posArr.length / 3;

  // Map undirected edge key "minV-maxV" -> incident faces & their inset endpoints
  interface HalfEdgeInfo {
    faceIndex: number;
    pA: Vec3; // inset corner corresponding to minV
    pB: Vec3; // inset corner corresponding to maxV
  }
  const edgeMap = new Map<string, HalfEdgeInfo[]>();
  const vertexIncidence: Array<Array<{ faceIndex: number; insetPos: Vec3 }>> = Array.from(
    { length: vertices.length },
    () => [],
  );

  for (let fIdx = 0; fIdx < faces.length; fIdx++) {
    const face = faces[fIdx];
    const corners = insetByFace[fIdx];
    for (let k = 0; k < 5; k++) {
      const vA = face.vertexIndices[k];
      const vB = face.vertexIndices[(k + 1) % 5];
      vertexIncidence[vA].push({ faceIndex: fIdx, insetPos: corners[k] });

      const lo = Math.min(vA, vB);
      const hi = Math.max(vA, vB);
      const key = `${lo}-${hi}`;
      const info: HalfEdgeInfo = {
        faceIndex: fIdx,
        pA: vA === lo ? corners[k] : corners[(k + 1) % 5],
        pB: vA === lo ? corners[(k + 1) % 5] : corners[k],
      };
      const list = edgeMap.get(key);
      if (list) list.push(info);
      else edgeMap.set(key, [info]);
    }
  }

  // Push 30 edge bevel quads
  for (const pair of edgeMap.values()) {
    if (pair.length !== 2) continue;
    const [h1, h2] = pair;
    const bevelNormal = norm3(add3(faces[h1.faceIndex].normal, faces[h2.faceIndex].normal));
    pushTri(h1.pA, h1.pB, h2.pB, bevelNormal, [0, 0], [1, 0], [1, 1]);
    pushTri(h1.pA, h2.pB, h2.pA, bevelNormal, [0, 0], [1, 1], [0, 1]);
  }

  // Push 20 vertex corner bevel triangles
  for (let vIdx = 0; vIdx < vertices.length; vIdx++) {
    const inc = vertexIncidence[vIdx];
    if (inc.length !== 3) continue;
    const cornerNormal = norm3(vertices[vIdx]);
    pushTri(
      inc[0].insetPos,
      inc[1].insetPos,
      inc[2].insetPos,
      cornerNormal,
      [0.5, 1],
      [0, 0],
      [1, 0],
    );
  }

  return {
    positions: new Float32Array(posArr),
    normals: new Float32Array(normArr),
    uvs: new Float32Array(uvArr),
    faceSlices,
    bevelSlice: {
      start: bevelStart,
      count: posArr.length / 3 - bevelStart,
    },
    faces,
    inradius: D12_INRADIUS,
  };
}
