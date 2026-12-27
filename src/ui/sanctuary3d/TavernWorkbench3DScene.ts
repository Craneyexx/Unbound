/**
 * TavernWorkbench3DScene (Stage 6D) — Full-3D Miniature Tavern Creation Workbench.
 *
 * Strictly plugs into Stage 6A's single shared WebGLRenderer via `SanctuaryViewport`:
 * - Slightly overhead diorama angle of a beveled walnut/maple × brushed-brass craftsman's desk
 *   bathed in a warm brass banker's lamp light pool (3 bespoke theme moods: paper / clear / ink-night).
 * - 5 museum-grade multi-part beveled PBR artifacts arranged with guaranteed zero overlap:
 *   1) `cards`      — Fanned Portrait Character Deck (front card dynamically textured with real local avatar)
 *   2) `lore`       — Gilt Leather-Bound Grimoire with raised spine ribs, brass corners & vermilion silk ribbon
 *   3) `tuning`     — Brushed-Brass Precision Interlocking Spur Gear Tuner on octagonal walnut plinth
 *   4) `extensions` — Frosted Glaze Crystal Extension Cube inside a 12-strut brass horological cage
 *   5) `compass`    — Astral Crystal Compass with engraved star-chart dial, dual orbital rings & crystal dome
 * - Event-driven demand rendering: wakes on entrance, micro-parallax, hover/tap lift & subtle
 *   kinetic accents, then automatically stops rAF at 0% GPU (`data-3d-idle="true"`).
 */

import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Intersection,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  OctahedronGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type Material,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import {
  WORKBENCH_ARTIFACT_ORDER,
  computeWorkbenchArtifactLayout,
  createInitialArtifactMotion,
  getWorkbenchThemeSpec,
  stepWorkbenchArtifactMotion,
  type ArtifactMotionState,
  type WorkbenchArtifactId,
  type WorkbenchLayoutResult,
} from '@core/tavern/workbench3dLogic.js';
import {
  CharacterCardTextureCache,
  type WorkbenchCardPreviewInput,
} from './CharacterCardTextureCache.js';
import type { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';
import type { SanctuaryViewportSceneHandle } from './SanctuaryViewport.js';

export interface ProjectedArtifactAnchor {
  id: WorkbenchArtifactId;
  leftPct: number;
  topPct: number;
}

export interface TavernWorkbench3DSceneOptions {
  materials: SanctuaryMaterialLibrary;
  initialTheme: BuiltinThemeId;
  initialCards: WorkbenchCardPreviewInput[];
  invalidate: () => void;
  onSelectArtifact: (id: WorkbenchArtifactId) => void;
  onHoverArtifact?: (id: WorkbenchArtifactId | null) => void;
  onAnchorsChange?: (anchors: ProjectedArtifactAnchor[]) => void;
}

export interface TavernWorkbench3DSceneController extends SanctuaryViewportSceneHandle {
  syncCards: (cards: WorkbenchCardPreviewInput[]) => void;
  setExternalHighlight: (id: WorkbenchArtifactId | null) => void;
  getProjectedAnchors: () => ProjectedArtifactAnchor[];
}

function buildRoundedRectShape(width: number, height: number, radius: number): Shape {
  const s = new Shape();
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw * 0.45, hh * 0.45);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function buildSpurGearGeometry(
  teeth: number,
  rootRadius: number,
  tipRadius: number,
  boreRadius: number,
  thickness: number,
): ExtrudeGeometry {
  const shape = new Shape();
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i += 1) {
    const a0 = i * step;
    const a1 = a0 + step * 0.16;
    const a2 = a0 + step * 0.30;
    const a3 = a0 + step * 0.54;
    const a4 = a0 + step * 0.68;

    const p0x = Math.cos(a0) * rootRadius;
    const p0y = Math.sin(a0) * rootRadius;
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    shape.lineTo(Math.cos(a1) * rootRadius, Math.sin(a1) * rootRadius);
    shape.lineTo(Math.cos(a2) * tipRadius, Math.sin(a2) * tipRadius);
    shape.lineTo(Math.cos(a3) * tipRadius, Math.sin(a3) * tipRadius);
    shape.lineTo(Math.cos(a4) * rootRadius, Math.sin(a4) * rootRadius);
  }
  shape.closePath();

  if (boreRadius > 0.01) {
    const hole = new Shape();
    hole.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  const geo = new ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.center();
  return geo;
}

function createSoftShadowTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    g.addColorStop(0, 'rgba(12, 8, 5, 0.44)');
    g.addColorStop(0.55, 'rgba(12, 8, 5, 0.18)');
    g.addColorStop(1, 'rgba(12, 8, 5, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new CanvasTexture(c);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createLampPoolTexture(hex: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(128, 118, 12, 128, 128, 124);
    g.addColorStop(0, hex);
    g.addColorStop(0.48, 'rgba(255, 224, 156, 0.24)');
    g.addColorStop(1, 'rgba(255, 224, 156, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createGrimoireCoverTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 320;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 256, 320);
    grad.addColorStop(0, '#22453B');
    grad.addColorStop(0.55, '#19352D');
    grad.addColorStop(1, '#122621');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 320);

    // Fine leather grain speckles
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let i = 0; i < 650; i += 1) {
      const x = (i * 53) % 256;
      const y = (i * 97) % 320;
      ctx.fillRect(x, y, 2, 2);
    }

    // Gilt embossed outer border & corner ornaments
    ctx.strokeStyle = '#DFBA72';
    ctx.lineWidth = 3;
    ctx.strokeRect(22, 20, 212, 280);
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.65;
    ctx.strokeRect(30, 28, 196, 264);

    // Central gilt astrolabe / lore medallion
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(128, 146, 42, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(128, 146, 30, 0, Math.PI * 2);
    ctx.stroke();

    // Four-point compass star inside medallion
    ctx.fillStyle = '#DFBA72';
    ctx.beginPath();
    ctx.moveTo(128, 114);
    ctx.lineTo(135, 139);
    ctx.lineTo(160, 146);
    ctx.lineTo(135, 153);
    ctx.lineTo(128, 178);
    ctx.lineTo(121, 153);
    ctx.lineTo(96, 146);
    ctx.lineTo(121, 139);
    ctx.closePath();
    ctx.fill();

    // Subtle debossed title bar at bottom
    ctx.strokeStyle = '#DFBA72';
    ctx.globalAlpha = 0.72;
    ctx.fillRect(72, 224, 112, 2);
    ctx.fillRect(88, 238, 80, 1.5);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createCompassDialTexture(bgHex: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const cx = 128;
    const cy = 128;
    const rad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 122);
    rad.addColorStop(0, '#27435A');
    rad.addColorStop(0.65, bgHex);
    rad.addColorStop(1, '#0C1219');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, 256, 256);

    // Concentric gilt rings
    ctx.strokeStyle = '#DFBA72';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.stroke();

    // 32 degree ticks
    for (let i = 0; i < 32; i += 1) {
      const a = (i / 32) * Math.PI * 2;
      const major = i % 8 === 0;
      const mid = i % 4 === 0;
      const r0 = major ? 84 : mid ? 92 : 98;
      const r1 = 107;
      ctx.globalAlpha = major ? 0.95 : mid ? 0.72 : 0.42;
      ctx.lineWidth = major ? 2.4 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    // Subtle 8-point star lines
    ctx.globalAlpha = 0.45;
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * 80, cy + Math.sin(a) * 80);
      ctx.stroke();
    }

    // Subtle tiny constellation dots
    ctx.fillStyle = '#F5DFAC';
    ctx.globalAlpha = 0.78;
    const stars = [
      [84, 72],
      [168, 80],
      [176, 152],
      [96, 178],
      [128, 62],
      [68, 128],
    ];
    for (const [sx, sy] of stars) {
      ctx.beginPath();
      ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createFrostedGlazeTexture(tintHex: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 256, 256);
    g.addColorStop(0, '#EEF7F4');
    g.addColorStop(0.5, tintHex);
    g.addColorStop(1, '#2D6059');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);

    // Delicate frosted etched lattice lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, 216, 216);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(128, 20);
    ctx.lineTo(128, 236);
    ctx.moveTo(20, 128);
    ctx.lineTo(236, 128);
    ctx.stroke();

    // Central luminous bevel glow
    const rad = ctx.createRadialGradient(128, 128, 6, 128, 128, 86);
    rad.addColorStop(0, 'rgba(255, 252, 238, 0.56)');
    rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function findArtifactId(obj: Object3D | null): WorkbenchArtifactId | null {
  let cur: Object3D | null = obj;
  while (cur) {
    const id = cur.userData?.artifactId as WorkbenchArtifactId | undefined;
    if (id) return id;
    cur = cur.parent;
  }
  return null;
}

export function createTavernWorkbench3DScene(
  options: TavernWorkbench3DSceneOptions,
): TavernWorkbench3DSceneController {
  const { materials, invalidate, onSelectArtifact, onHoverArtifact, onAnchorsChange } = options;

  let currentTheme: BuiltinThemeId = options.initialTheme;
  let themeSpec = getWorkbenchThemeSpec(currentTheme);
  let viewportWidth = 390;
  let viewportHeight = 340;
  let layout: WorkbenchLayoutResult = computeWorkbenchArtifactLayout(viewportWidth);

  const scene = new Scene();
  const camera = new PerspectiveCamera(layout.cameraFov, viewportWidth / viewportHeight, 0.1, 45);
  camera.position.set(...layout.cameraPosition);
  camera.lookAt(...layout.cameraTarget);

  const disposableGeos: BufferGeometry[] = [];
  const disposableMats: Material[] = [];
  const disposableTex: CanvasTexture[] = [];
  const cardTextureCache = new CharacterCardTextureCache();

  const trackGeo = <T extends BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends CanvasTexture>(t: T): T => {
    disposableTex.push(t);
    return t;
  };

  // --- Lighting Rig ---
  const hemiLight = new HemisphereLight(themeSpec.ambientHex, '#261A12', themeSpec.ambientIntensity);
  scene.add(hemiLight);

  const ambientLight = new AmbientLight(0xffffff, 0.24);
  scene.add(ambientLight);

  // Main overhead warm craftsman desk lamp
  const deskLampLight = new PointLight(themeSpec.lampConeHex, themeSpec.lampIntensity, 16, 1.35);
  deskLampLight.position.set(0, 3.15, -0.35);
  scene.add(deskLampLight);

  // Sculptural key & cool gallery fill for crisp bevel edges
  const keyLight = new DirectionalLight(themeSpec.rimHex, themeSpec.rimIntensity);
  keyLight.position.set(2.8, 5.2, 3.4);
  scene.add(keyLight);

  const fillLight = new DirectionalLight(themeSpec.fillHex, themeSpec.fillIntensity);
  fillLight.position.set(-3.4, 2.8, 2.2);
  scene.add(fillLight);

  // World root rotates subtly for tactile micro-parallax
  const worldRoot = new Group();
  scene.add(worldRoot);

  // --- Tabletop Architecture ---
  const tableGroup = new Group();
  worldRoot.add(tableGroup);

  const woodSlabGeo = trackGeo(
    new ExtrudeGeometry(buildRoundedRectShape(6.8, 3.7, 0.22), {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.045,
      bevelSegments: 3,
      curveSegments: 14,
    }),
  );
  woodSlabGeo.rotateX(Math.PI / 2);
  woodSlabGeo.center();
  const tableSlabMesh = new Mesh(woodSlabGeo, materials.get(themeSpec.tableWoodKey));
  tableSlabMesh.position.set(0, -0.14, 0.05);
  tableGroup.add(tableSlabMesh);

  // Brushed brass perimeter inlay rails on tabletop
  const brassMat = materials.get('brushedBrass');
  const createBrassRail = (w: number, d: number, x: number, z: number) => {
    const rail = new Mesh(trackGeo(new BoxGeometry(w, 0.018, d)), brassMat);
    rail.position.set(x, -0.002, z);
    tableGroup.add(rail);
    return rail;
  };
  createBrassRail(6.16, 0.034, 0, -1.52);
  createBrassRail(6.16, 0.034, 0, 1.62);
  createBrassRail(0.034, 3.18, -3.08, 0.05);
  createBrassRail(0.034, 3.18, 3.08, 0.05);

  // Four precision corner brass brackets
  for (const [cx, cz] of [
    [-3.06, -1.5],
    [3.06, -1.5],
    [-3.06, 1.6],
    [3.06, 1.6],
  ]) {
    const corner = new Mesh(trackGeo(new CylinderGeometry(0.042, 0.048, 0.024, 12)), brassMat);
    corner.position.set(cx, 0.006, cz);
    tableGroup.add(corner);
  }

  // Soft archival desk blotter mat
  const blotterGeo = trackGeo(
    new ExtrudeGeometry(buildRoundedRectShape(5.5, 2.66, 0.12), {
      depth: 0.014,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 2,
    }),
  );
  blotterGeo.rotateX(Math.PI / 2);
  blotterGeo.center();
  const blotterMat = trackMat(
    new MeshStandardMaterial({
      color: new Color(themeSpec.blotterHex),
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.42,
    }),
  );
  const blotterMesh = new Mesh(blotterGeo, blotterMat);
  blotterMesh.position.set(0, 0.004, 0.08);
  tableGroup.add(blotterMesh);

  // Authentic vintage library banker's lamp tucked at the rear center edge
  const lampGroup = new Group();
  lampGroup.position.set(0, 0, -1.44);
  const lampBase = new Mesh(trackGeo(new CylinderGeometry(0.22, 0.28, 0.065, 24)), brassMat);
  lampBase.position.y = 0.032;
  lampGroup.add(lampBase);
  const lampNeck = new Mesh(trackGeo(new CylinderGeometry(0.055, 0.09, 0.08, 16)), brassMat);
  lampNeck.position.y = 0.095;
  lampGroup.add(lampNeck);
  const lampStem = new Mesh(trackGeo(new CylinderGeometry(0.026, 0.034, 1.18, 12)), brassMat);
  lampStem.position.set(0, 0.68, -0.02);
  lampGroup.add(lampStem);
  const lampJoint = new Mesh(trackGeo(new SphereGeometry(0.044, 12, 10)), brassMat);
  lampJoint.position.set(0, 1.28, -0.01);
  lampGroup.add(lampJoint);
  const lampArm = new Mesh(trackGeo(new CylinderGeometry(0.02, 0.022, 0.42, 12)), brassMat);
  lampArm.rotation.x = Math.PI * 0.42;
  lampArm.position.set(0, 1.32, 0.16);
  lampGroup.add(lampArm);

  // Arched horizontal emerald-jade / celadon-azure banker's glass cowl + brass end caps
  const bankerShadeMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(themeSpec.lampShadeHex),
      emissive: new Color(themeSpec.lampShadeHex),
      emissiveIntensity: 0.24,
      roughness: 0.18,
      metalness: 0.08,
      clearcoat: 0.92,
      clearcoatRoughness: 0.1,
      side: DoubleSide,
      envMapIntensity: 1.25,
    }),
  );
  const shadeArchGeo = trackGeo(
    new CylinderGeometry(0.24, 0.24, 0.78, 22, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
  );
  shadeArchGeo.rotateZ(Math.PI / 2);
  const bankerShade = new Mesh(shadeArchGeo, bankerShadeMat);
  bankerShade.position.set(0, 1.24, 0.34);
  bankerShade.rotation.x = 0.22;
  lampGroup.add(bankerShade);

  // Brass side brackets capping the banker's glass shade
  for (const sx of [-0.395, 0.395]) {
    const cap = new Mesh(trackGeo(new CylinderGeometry(0.036, 0.036, 0.028, 12)), brassMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(sx, 1.24, 0.34);
    lampGroup.add(cap);
  }
  const lampBulbMat = trackMat(
    new MeshBasicMaterial({
      color: new Color('#FFF1C8'),
    }),
  );
  const lampBulb = new Mesh(trackGeo(new CylinderGeometry(0.045, 0.045, 0.56, 12)), lampBulbMat);
  lampBulb.rotation.z = Math.PI / 2;
  lampBulb.position.set(0, 1.24, 0.36);
  lampGroup.add(lampBulb);
  tableGroup.add(lampGroup);

  // Soft warm radial desk-lamp light pool on blotter surface
  const lampPoolTex = trackTex(createLampPoolTexture(themeSpec.lampConeHex));
  const lampPoolMat = trackMat(
    new MeshBasicMaterial({
      map: lampPoolTex,
      transparent: true,
      opacity: currentTheme === 'ink-night' ? 0.34 : 0.24,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
  );
  const lampPoolMesh = new Mesh(trackGeo(new PlaneGeometry(4.8, 3.1)), lampPoolMat);
  lampPoolMesh.rotation.x = -Math.PI / 2;
  lampPoolMesh.position.set(0, 0.017, -0.06);
  tableGroup.add(lampPoolMesh);

  // Shared soft contact shadow material
  const shadowTex = trackTex(createSoftShadowTexture());
  const shadowMat = trackMat(
    new MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    }),
  );

  // --- Artifact Groups & Animated Parts ---
  const artifactRoots = {} as Record<WorkbenchArtifactId, Group>;
  const artifactLiftGroups = {} as Record<WorkbenchArtifactId, Group>;
  const artifactGlowRings = {} as Record<WorkbenchArtifactId, MeshStandardMaterial>;
  const pickTargets: Object3D[] = [];

  // Shared artifact wrapper builder (ground shadow + hover ring + lift container + generous hit proxy)
  function createArtifactVessel(
    id: WorkbenchArtifactId,
    shadowRadius: number,
    hitRadius: number,
    hitHeight: number,
  ): { root: Group; liftGroup: Group } {
    const root = new Group();
    root.userData.artifactId = id;

    const shadow = new Mesh(
      trackGeo(new PlaneGeometry(shadowRadius * 2.1, shadowRadius * 2.1)),
      shadowMat,
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.016;
    root.add(shadow);

    // Subtle brass halo ring on the desk that gently illuminates when hovered/picked
    const glowMat = trackMat(
      new MeshStandardMaterial({
        color: new Color('#DFBA74'),
        emissive: new Color('#E3B662'),
        emissiveIntensity: 0.08,
        roughness: 0.32,
        metalness: 0.85,
        transparent: true,
        opacity: 0.28,
      }),
    );
    const haloRing = new Mesh(
      trackGeo(new TorusGeometry(shadowRadius * 0.86, 0.014, 10, 36)),
      glowMat,
    );
    haloRing.rotation.x = Math.PI / 2;
    haloRing.position.y = 0.022;
    root.add(haloRing);
    artifactGlowRings[id] = glowMat;

    const liftGroup = new Group();
    root.add(liftGroup);

    // Invisible generous hit proxy so mobile taps always register cleanly
    const hitMat = trackMat(
      new MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const hitProxy = new Mesh(
      trackGeo(new CylinderGeometry(hitRadius, hitRadius, hitHeight, 14)),
      hitMat,
    );
    hitProxy.position.y = hitHeight * 0.5;
    hitProxy.userData.artifactId = id;
    root.add(hitProxy);

    worldRoot.add(root);
    artifactRoots[id] = root;
    artifactLiftGroups[id] = liftGroup;
    pickTargets.push(root);
    return { root, liftGroup };
  }

  // =========================================================================
  // 1. ARTIFACT: `cards` — Fanned Portrait Character Deck (扇形立绘角色牌组)
  // =========================================================================
  const cardsVessel = createArtifactVessel('cards', 0.54, 0.58, 0.98);
  const cardStand = new Mesh(
    trackGeo(
      new ExtrudeGeometry(buildRoundedRectShape(0.68, 0.24, 0.04), {
        depth: 0.06,
        bevelEnabled: true,
        bevelThickness: 0.014,
        bevelSize: 0.014,
        bevelSegments: 2,
      }),
    ),
    brassMat,
  );
  cardStand.rotation.x = Math.PI / 2;
  cardStand.position.set(0, 0.055, 0.02);
  cardsVessel.liftGroup.add(cardStand);

  const cardBodyGeo = trackGeo(
    new ExtrudeGeometry(buildRoundedRectShape(0.52, 0.74, 0.042), {
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    }),
  );
  cardBodyGeo.center();
  const cardFacePlaneGeo = trackGeo(new PlaneGeometry(0.495, 0.715));

  const cardSlotGroups: Group[] = [];
  const cardFaceMaterials: MeshStandardMaterial[] = [];

  const cardConfigs = [
    { x: -0.17, y: 0.43, z: -0.065, rotZ: 0.25, rotX: -0.16, rotY: -0.06 },
    { x: 0.17, y: 0.43, z: -0.045, rotZ: -0.25, rotX: -0.16, rotY: 0.06 },
    { x: 0, y: 0.46, z: 0.025, rotZ: 0.02, rotX: -0.18, rotY: 0 }, // Frontmost hero portrait card
  ];

  const cardRimMat = trackMat(
    new MeshStandardMaterial({
      color: new Color('#C9A45C'),
      roughness: 0.36,
      metalness: 0.72,
    }),
  );

  for (let i = 0; i < cardConfigs.length; i += 1) {
    const cfg = cardConfigs[i];
    const cardGrp = new Group();
    cardGrp.position.set(cfg.x, cfg.y, cfg.z);
    cardGrp.rotation.set(cfg.rotX, cfg.rotY, cfg.rotZ);

    const slab = new Mesh(cardBodyGeo, cardRimMat);
    cardGrp.add(slab);

    const faceMat = trackMat(
      new MeshStandardMaterial({
        map: cardTextureCache.getCardBack(i),
        roughness: 0.42,
        metalness: 0.06,
        envMapIntensity: 0.82,
      }),
    );
    const faceMesh = new Mesh(cardFacePlaneGeo, faceMat);
    faceMesh.position.z = 0.021;
    cardGrp.add(faceMesh);

    const backMat = trackMat(
      new MeshStandardMaterial({
        map: cardTextureCache.getCardBack(i + 1),
        roughness: 0.56,
        metalness: 0.08,
      }),
    );
    const backMesh = new Mesh(cardFacePlaneGeo, backMat);
    backMesh.rotation.y = Math.PI;
    backMesh.position.z = -0.021;
    cardGrp.add(backMesh);

    cardsVessel.liftGroup.add(cardGrp);
    cardSlotGroups.push(cardGrp);
    cardFaceMaterials.push(faceMat);
  }

  function applyCardTextures(cards: WorkbenchCardPreviewInput[]): void {
    // Prioritize cards with real raster portraits for the frontmost card (index 2)
    const sorted = [...cards].sort((a, b) => {
      const aHas = a.avatarDataUrl ? 1 : 0;
      const bHas = b.avatarDataUrl ? 1 : 0;
      return bHas - aHas;
    });
    const frontCard = sorted[0] ?? null;
    const leftCard = sorted[1] ?? null;
    const rightCard = sorted[2] ?? null;
    const slotInputs: Array<WorkbenchCardPreviewInput | null> = [leftCard, rightCard, frontCard];

    const activeKeys = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const c = slotInputs[i];
      const tex = cardTextureCache.getOrCreate(c, i === 2 ? 0 : i + 1, () => invalidate());
      cardFaceMaterials[i].map = tex;
      cardFaceMaterials[i].needsUpdate = true;
      const safeUrl =
        c?.avatarDataUrl && /^data:image\/(?:png|jpeg|webp);base64,/i.test(c.avatarDataUrl)
          ? c.avatarDataUrl
          : '';
      activeKeys.add(
        c
          ? `${c.id}|${c.name}|${c.specVersion}|${safeUrl.length}:${safeUrl.slice(-24)}`
          : `placeholder|${i === 2 ? 0 : i + 1}`,
      );
    }
    cardTextureCache.retainOnly(activeKeys);
    invalidate();
  }
  applyCardTextures(options.initialCards);

  // =========================================================================
  // 2. ARTIFACT: `lore` — Gilt Leather-Bound Grimoire & Bookmark (皮面烫金古籍)
  // =========================================================================
  const loreVessel = createArtifactVessel('lore', 0.56, 0.6, 0.72);
  const tomeGroup = new Group();
  tomeGroup.position.set(0, 0.145, 0);
  tomeGroup.rotation.set(0.06, 0.18, -0.02);

  const grimoireTex = trackTex(createGrimoireCoverTexture());
  const leatherTopMat = trackMat(
    new MeshStandardMaterial({
      map: grimoireTex,
      roughness: 0.54,
      metalness: 0.14,
      envMapIntensity: 0.85,
    }),
  );
  const leatherSpineMat = materials.get('bookclothJade');

  const coverBoardGeo = trackGeo(
    new ExtrudeGeometry(buildRoundedRectShape(0.76, 0.94, 0.045), {
      depth: 0.032,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.01,
      bevelSegments: 2,
    }),
  );
  coverBoardGeo.rotateX(Math.PI / 2);
  coverBoardGeo.center();

  const bottomBoard = new Mesh(coverBoardGeo, leatherSpineMat);
  bottomBoard.position.y = -0.092;
  tomeGroup.add(bottomBoard);

  const pagesBlock = new Mesh(
    trackGeo(new BoxGeometry(0.70, 0.145, 0.88)),
    materials.get('pageEdges'),
  );
  pagesBlock.position.set(0.015, 0, 0);
  tomeGroup.add(pagesBlock);

  const topBoard = new Mesh(coverBoardGeo, leatherSpineMat);
  topBoard.position.y = 0.092;
  tomeGroup.add(topBoard);

  // Embossed gilt top cover artwork inset
  const coverPlate = new Mesh(trackGeo(new PlaneGeometry(0.70, 0.88)), leatherTopMat);
  coverPlate.rotation.x = -Math.PI / 2;
  coverPlate.position.y = 0.121;
  tomeGroup.add(coverPlate);

  // Curved leather spine + 4 raised brass binding ribs
  const spineGeo = trackGeo(new CylinderGeometry(0.115, 0.115, 0.94, 16, 1, false, Math.PI * 0.5, Math.PI));
  spineGeo.rotateX(Math.PI / 2);
  const spineMesh = new Mesh(spineGeo, leatherSpineMat);
  spineMesh.position.set(-0.36, 0, 0);
  tomeGroup.add(spineMesh);

  for (const rz of [-0.31, -0.11, 0.11, 0.31]) {
    const rib = new Mesh(trackGeo(new TorusGeometry(0.122, 0.014, 8, 16, Math.PI)), brassMat);
    rib.rotation.z = Math.PI / 2;
    rib.position.set(-0.36, 0, rz);
    tomeGroup.add(rib);
  }

  // Brass corner protectors on right fore-edge corners
  for (const cz of [-0.41, 0.41]) {
    const clasp = new Mesh(trackGeo(new BoxGeometry(0.11, 0.048, 0.11)), brassMat);
    clasp.position.set(0.32, 0.095, cz);
    tomeGroup.add(clasp);
  }

  // Flowing vermilion silk ribbon bookmark draping out of the front edge
  const ribbonShape = new Shape();
  ribbonShape.moveTo(-0.04, 0);
  ribbonShape.lineTo(0.04, 0);
  ribbonShape.lineTo(0.042, 0.34);
  ribbonShape.lineTo(0, 0.28);
  ribbonShape.lineTo(-0.042, 0.34);
  ribbonShape.closePath();
  const ribbonGeo = trackGeo(
    new ExtrudeGeometry(ribbonShape, {
      depth: 0.008,
      bevelEnabled: false,
    }),
  );
  ribbonGeo.rotateX(Math.PI / 2);
  const ribbonMesh = new Mesh(ribbonGeo, materials.get('vermilionSilk'));
  ribbonMesh.position.set(0.14, 0.015, 0.43);
  ribbonMesh.rotation.set(0.22, 0.16, 0);
  tomeGroup.add(ribbonMesh);

  loreVessel.liftGroup.add(tomeGroup);

  // =========================================================================
  // 3. ARTIFACT: `tuning` — Brushed-Brass Precision Gear Tuner (黄铜精密齿轮调律仪)
  // =========================================================================
  const tuningVessel = createArtifactVessel('tuning', 0.54, 0.58, 0.86);

  // Stepped chamfered octagonal walnut + brass base plinth
  const tunerPlinthWood = new Mesh(
    trackGeo(new CylinderGeometry(0.46, 0.51, 0.11, 8)),
    materials.get('walnut'),
  );
  tunerPlinthWood.position.y = 0.06;
  tuningVessel.liftGroup.add(tunerPlinthWood);

  const tunerBrassCollar = new Mesh(
    trackGeo(new CylinderGeometry(0.42, 0.45, 0.036, 24)),
    brassMat,
  );
  tunerBrassCollar.position.y = 0.125;
  tuningVessel.liftGroup.add(tunerBrassCollar);

  // Angled horological brass easel holding the 3 interlocking toothed gears
  const gearStage = new Group();
  gearStage.position.set(0, 0.44, 0.02);
  gearStage.rotation.x = -0.34;
  tuningVessel.liftGroup.add(gearStage);

  const backPlate = new Mesh(
    trackGeo(new TorusGeometry(0.36, 0.022, 10, 32, Math.PI * 1.15)),
    brassMat,
  );
  backPlate.rotation.z = -Math.PI * 0.075;
  backPlate.position.set(0, 0.04, -0.055);
  gearStage.add(backPlate);

  // Brass support pillars connecting plinth to gear stage
  for (const px of [-0.24, 0.24]) {
    const pillar = new Mesh(trackGeo(new CylinderGeometry(0.022, 0.028, 0.34, 10)), brassMat);
    pillar.position.set(px, 0.25, -0.05);
    tuningVessel.liftGroup.add(pillar);
  }

  const gearMain = new Mesh(
    trackGeo(buildSpurGearGeometry(12, 0.21, 0.27, 0.065, 0.042)),
    brassMat,
  );
  gearMain.position.set(-0.08, 0.02, 0.01);
  gearStage.add(gearMain);

  const gearMid = new Mesh(
    trackGeo(buildSpurGearGeometry(8, 0.13, 0.18, 0.045, 0.038)),
    brassMat,
  );
  gearMid.position.set(0.24, 0.14, 0.025);
  gearMid.rotation.z = 0.22;
  gearStage.add(gearMid);

  const gearSmall = new Mesh(
    trackGeo(buildSpurGearGeometry(7, 0.105, 0.148, 0.036, 0.036)),
    brassMat,
  );
  gearSmall.position.set(0.21, -0.14, 0.035);
  gearSmall.rotation.z = 0.42;
  gearStage.add(gearSmall);

  // Jeweled bearings on gear hubs
  const jewelJade = new Mesh(trackGeo(new SphereGeometry(0.044, 14, 12)), materials.get('muttonFatJade'));
  jewelJade.position.set(-0.08, 0.02, 0.04);
  gearStage.add(jewelJade);

  const jewelRuby = new Mesh(trackGeo(new SphereGeometry(0.032, 12, 10)), materials.get('vermilionSilk'));
  jewelRuby.position.set(0.24, 0.14, 0.052);
  gearStage.add(jewelRuby);

  // =========================================================================
  // 4. ARTIFACT: `extensions` — Frosted Glaze Extension Cube (磨砂琉璃扩展魔方)
  // =========================================================================
  const extVessel = createArtifactVessel('extensions', 0.48, 0.54, 0.94);

  const cubePedestal = new Mesh(trackGeo(new CylinderGeometry(0.32, 0.38, 0.075, 24)), brassMat);
  cubePedestal.position.y = 0.042;
  extVessel.liftGroup.add(cubePedestal);

  const cubeStandRing = new Mesh(trackGeo(new TorusGeometry(0.24, 0.018, 10, 28)), brassMat);
  cubeStandRing.rotation.x = Math.PI / 2;
  cubeStandRing.position.y = 0.095;
  extVessel.liftGroup.add(cubeStandRing);

  const cubePivot = new Group();
  cubePivot.position.set(0, 0.48, 0);
  cubePivot.rotation.set(0.26, 0.62, 0.18);
  extVessel.liftGroup.add(cubePivot);

  const cubeSize = 0.46;
  const frostedTex = trackTex(createFrostedGlazeTexture(themeSpec.cubeTintHex));
  const frostedCubeMat = trackMat(
    new MeshPhysicalMaterial({
      map: frostedTex,
      color: new Color(themeSpec.cubeTintHex),
      roughness: 0.22,
      metalness: 0.06,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      transparent: true,
      opacity: 0.84,
      envMapIntensity: 1.32,
    }),
  );

  // Beveled frosted crystal cube core
  const frostedBodyGeo = trackGeo(
    new ExtrudeGeometry(buildRoundedRectShape(cubeSize, cubeSize, 0.055), {
      depth: cubeSize - 0.06,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 3,
    }),
  );
  frostedBodyGeo.center();
  const frostedCubeMesh = new Mesh(frostedBodyGeo, frostedCubeMat);
  cubePivot.add(frostedCubeMesh);

  // Glowing inner faceted prism core
  const innerCoreMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(themeSpec.cubeCoreHex),
      emissive: new Color(themeSpec.cubeCoreHex),
      emissiveIntensity: 0.55,
      roughness: 0.14,
      metalness: 0.22,
      clearcoat: 0.9,
    }),
  );
  const innerCoreMesh = new Mesh(trackGeo(new OctahedronGeometry(0.16, 0)), innerCoreMat);
  cubePivot.add(innerCoreMesh);

  // 12 brushed-brass horological cage edges & 8 corner spheres
  const halfCage = cubeSize / 2 + 0.025;
  const strutLen = halfCage * 2;
  const strutGeoX = trackGeo(new CylinderGeometry(0.013, 0.013, strutLen, 8));
  strutGeoX.rotateZ(Math.PI / 2);
  const strutGeoY = trackGeo(new CylinderGeometry(0.013, 0.013, strutLen, 8));
  const strutGeoZ = trackGeo(new CylinderGeometry(0.013, 0.013, strutLen, 8));
  strutGeoZ.rotateX(Math.PI / 2);

  for (const s1 of [-halfCage, halfCage]) {
    for (const s2 of [-halfCage, halfCage]) {
      const sx = new Mesh(strutGeoX, brassMat);
      sx.position.set(0, s1, s2);
      cubePivot.add(sx);

      const sy = new Mesh(strutGeoY, brassMat);
      sy.position.set(s1, 0, s2);
      cubePivot.add(sy);

      const sz = new Mesh(strutGeoZ, brassMat);
      sz.position.set(s1, s2, 0);
      cubePivot.add(sz);
    }
  }
  const nodeGeo = trackGeo(new SphereGeometry(0.024, 10, 10));
  for (const nx of [-halfCage, halfCage]) {
    for (const ny of [-halfCage, halfCage]) {
      for (const nz of [-halfCage, halfCage]) {
        const node = new Mesh(nodeGeo, brassMat);
        node.position.set(nx, ny, nz);
        cubePivot.add(node);
      }
    }
  }

  // =========================================================================
  // 5. ARTIFACT: `compass` — Astral Crystal Compass (星轨水晶罗盘)
  // =========================================================================
  const compassVessel = createArtifactVessel('compass', 0.54, 0.58, 0.88);
  const compassAssembly = new Group();
  compassAssembly.position.set(0, 0.24, 0);
  compassAssembly.rotation.set(0.32, 0, 0);
  compassVessel.liftGroup.add(compassAssembly);

  // Stepped brass base housing + beveled outer torus bezel
  const compassBody = new Mesh(trackGeo(new CylinderGeometry(0.39, 0.43, 0.11, 32)), brassMat);
  compassAssembly.add(compassBody);

  const compassBezel = new Mesh(trackGeo(new TorusGeometry(0.39, 0.036, 12, 36)), brassMat);
  compassBezel.rotation.x = Math.PI / 2;
  compassBezel.position.y = 0.055;
  compassAssembly.add(compassBezel);

  // North suspension crown ring
  const compassCrown = new Mesh(trackGeo(new TorusGeometry(0.075, 0.016, 10, 20)), brassMat);
  compassCrown.position.set(0, 0.04, -0.45);
  compassAssembly.add(compassCrown);

  // Engraved star-chart dial
  const dialTex = trackTex(createCompassDialTexture(themeSpec.compassDialHex));
  const dialMat = trackMat(
    new MeshStandardMaterial({
      map: dialTex,
      roughness: 0.34,
      metalness: 0.28,
      envMapIntensity: 0.9,
    }),
  );
  const dialMesh = new Mesh(trackGeo(new CylinderGeometry(0.355, 0.355, 0.012, 32)), dialMat);
  dialMesh.position.y = 0.058;
  compassAssembly.add(dialMesh);

  // Sculpted two-tone compass needle (rotates smoothly on highlight!)
  const needlePivot = new Group();
  needlePivot.position.y = 0.088;
  needlePivot.rotation.y = 0.42;
  const northNeedle = new Mesh(
    trackGeo(new ConeGeometry(0.036, 0.26, 4)),
    materials.get('vermilionSilk'),
  );
  northNeedle.rotation.x = -Math.PI / 2;
  northNeedle.position.z = -0.12;
  needlePivot.add(northNeedle);

  const southNeedle = new Mesh(trackGeo(new ConeGeometry(0.032, 0.22, 4)), brassMat);
  southNeedle.rotation.x = Math.PI / 2;
  southNeedle.position.z = 0.1;
  needlePivot.add(southNeedle);

  const centerCap = new Mesh(trackGeo(new SphereGeometry(0.048, 14, 12)), materials.get('skyGlaze'));
  centerCap.scale.set(1, 0.68, 1);
  needlePivot.add(centerCap);
  compassAssembly.add(needlePivot);

  // Clear curved crystal dome over compass dial
  const crystalDomeMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color('#DDF0FF'),
      roughness: 0.08,
      metalness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.26,
      side: DoubleSide,
      envMapIntensity: 1.5,
    }),
  );
  const crystalDome = new Mesh(
    trackGeo(new SphereGeometry(0.355, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.42)),
    crystalDomeMat,
  );
  crystalDome.scale.set(1, 0.48, 1);
  crystalDome.position.y = 0.056;
  compassAssembly.add(crystalDome);

  // Dual tilted brass astral orbital rings + tiny sky-glaze planetary beads
  const orbitRingA = new Group();
  const ringAMesh = new Mesh(trackGeo(new TorusGeometry(0.47, 0.012, 10, 40)), brassMat);
  orbitRingA.add(ringAMesh);
  const planetA = new Mesh(trackGeo(new SphereGeometry(0.036, 12, 10)), materials.get('skyGlaze'));
  planetA.position.set(0.47, 0, 0);
  orbitRingA.add(planetA);
  orbitRingA.rotation.set(0.76, 0.35, 0.28);
  orbitRingA.position.y = 0.12;
  compassAssembly.add(orbitRingA);

  const orbitRingB = new Group();
  const ringBMesh = new Mesh(trackGeo(new TorusGeometry(0.51, 0.01, 10, 40)), brassMat);
  orbitRingB.add(ringBMesh);
  const planetB = new Mesh(trackGeo(new SphereGeometry(0.028, 12, 10)), brassMat);
  planetB.position.set(-0.51, 0, 0);
  orbitRingB.add(planetB);
  orbitRingB.rotation.set(-0.62, -0.52, 0.42);
  orbitRingB.position.y = 0.12;
  compassAssembly.add(orbitRingB);

  // --- Layout Application & Anchor Projection ---
  const projVec = new Vector3();

  function applyLayoutToObjects(): void {
    camera.fov = layout.cameraFov;
    camera.aspect = Math.max(0.4, viewportWidth / Math.max(1, viewportHeight));
    camera.position.set(...layout.cameraPosition);
    camera.lookAt(...layout.cameraTarget);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    for (const p of layout.placements) {
      const root = artifactRoots[p.id];
      root.position.set(p.x, p.y, p.z);
      root.rotation.y = p.rotY;
      root.scale.setScalar(p.scale);
    }
  }

  function computeProjectedAnchors(): ProjectedArtifactAnchor[] {
    worldRoot.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    return layout.placements.map((p) => {
      projVec.set(p.x, p.labelAnchorY, p.z);
      projVec.applyMatrix4(worldRoot.matrixWorld);
      projVec.project(camera);
      const leftPct = Math.max(11, Math.min(89, (projVec.x * 0.5 + 0.5) * 100));
      const topPct = Math.max(11, Math.min(91, (-projVec.y * 0.5 + 0.5) * 100));
      return { id: p.id, leftPct, topPct };
    });
  }

  applyLayoutToObjects();

  // --- Demand-Driven Animation & Interaction State ---
  let motionState: Record<WorkbenchArtifactId, ArtifactMotionState> = createInitialArtifactMotion();
  let entranceProgress = 0;
  let hoveredArtifact: WorkbenchArtifactId | null = null;
  let externalHighlight: WorkbenchArtifactId | null = null;
  let lastAnchorEmitHash = '';

  const getActiveHighlight = (): WorkbenchArtifactId | null =>
    hoveredArtifact ?? externalHighlight;

  function emitAnchorsIfChanged(): void {
    if (!onAnchorsChange) return;
    const anchors = computeProjectedAnchors();
    const hash = anchors
      .map((a) => `${a.id}:${Math.round(a.leftPct)}:${Math.round(a.topPct)}`)
      .join('|');
    if (hash !== lastAnchorEmitHash) {
      lastAnchorEmitHash = hash;
      onAnchorsChange(anchors);
    }
  }

  function applyTheme(nextTheme: BuiltinThemeId): void {
    currentTheme = nextTheme;
    themeSpec = getWorkbenchThemeSpec(nextTheme);

    tableSlabMesh.material = materials.get(themeSpec.tableWoodKey);
    blotterMat.color.set(themeSpec.blotterHex);
    bankerShadeMat.color.set(themeSpec.lampShadeHex);
    bankerShadeMat.emissive.set(themeSpec.lampShadeHex);
    hemiLight.color.set(themeSpec.ambientHex);
    hemiLight.intensity = themeSpec.ambientIntensity;
    deskLampLight.color.set(themeSpec.lampConeHex);
    deskLampLight.intensity = themeSpec.lampIntensity;
    keyLight.color.set(themeSpec.rimHex);
    keyLight.intensity = themeSpec.rimIntensity;
    fillLight.color.set(themeSpec.fillHex);
    fillLight.intensity = themeSpec.fillIntensity;
    lampPoolMat.opacity = nextTheme === 'ink-night' ? 0.36 : 0.24;

    frostedCubeMat.color.set(themeSpec.cubeTintHex);
    innerCoreMat.color.set(themeSpec.cubeCoreHex);
    innerCoreMat.emissive.set(themeSpec.cubeCoreHex);
    invalidate();
  }

  return {
    scene,
    camera,
    getPickTargets: () => pickTargets,
    syncCards: (cards) => applyCardTextures(cards),
    setExternalHighlight: (id) => {
      if (externalHighlight === id) return;
      externalHighlight = id;
      invalidate();
    },
    getProjectedAnchors: () => computeProjectedAnchors(),
    onResize: (width, height) => {
      viewportWidth = Math.max(1, width);
      viewportHeight = Math.max(1, height);
      layout = computeWorkbenchArtifactLayout(viewportWidth);
      applyLayoutToObjects();
      lastAnchorEmitHash = '';
      emitAnchorsIfChanged();
      invalidate();
    },
    onThemeChange: (nextTheme) => {
      applyTheme(nextTheme);
    },
    onHover: (hit: Intersection | null) => {
      const next = hit ? findArtifactId(hit.object) : null;
      if (next !== hoveredArtifact) {
        hoveredArtifact = next;
        onHoverArtifact?.(next);
        invalidate();
      }
    },
    onPick: (hit: Intersection | null) => {
      const id = hit ? findArtifactId(hit.object) : null;
      if (id) {
        hoveredArtifact = id;
        onSelectArtifact(id);
        invalidate();
      }
    },
    update: ({ dtSeconds, parallaxX, parallaxY }) => {
      const step = stepWorkbenchArtifactMotion({
        state: motionState,
        entranceProgress,
        highlightedId: getActiveHighlight(),
        dtSeconds,
      });
      motionState = step.next;
      entranceProgress = step.entranceProgress;

      // Subtle craftsman desk micro-parallax (gentle perspective shift & brass specular glide)
      const easeOut = 1 - Math.pow(1 - entranceProgress, 3);
      worldRoot.rotation.y = parallaxX * 0.11;
      worldRoot.rotation.x = parallaxY * 0.055;
      worldRoot.position.y = (1 - easeOut) * -0.14;

      // Apply per-artifact lift, halo glow, and bespoke micro-kinematics
      for (const id of WORKBENCH_ARTIFACT_ORDER) {
        const m = motionState[id];
        const liftGrp = artifactLiftGroups[id];
        liftGrp.position.y = m.lift * 0.14;
        const glowMat = artifactGlowRings[id];
        glowMat.emissiveIntensity = 0.08 + m.glow * 1.15;
        glowMat.opacity = 0.26 + m.glow * 0.62;
      }

      // 1. Cards subtle fan bloom on highlight
      const cSpin = motionState.cards.accentSpin;
      cardSlotGroups[0].rotation.z = 0.25 + cSpin * 0.09;
      cardSlotGroups[1].rotation.z = -0.25 - cSpin * 0.09;
      cardSlotGroups[2].position.z = 0.025 + cSpin * 0.03;

      // 2. Grimoire gentle poise tilt
      tomeGroup.rotation.x = 0.06 + motionState.lore.accentSpin * 0.09;

      // 3. Interlocking brass spur gears rotate in authentic meshed ratios!
      const gAngle = easeOut * 0.55 + motionState.tuning.accentSpin * 1.15;
      gearMain.rotation.z = gAngle;
      gearMid.rotation.z = 0.22 - gAngle * (12 / 8);
      gearSmall.rotation.z = 0.42 + gAngle * (12 / 7);

      // 4. Frosted glaze cube gentle horological turn + inner core glow
      const eSpin = motionState.extensions.accentSpin;
      cubePivot.rotation.y = 0.62 + easeOut * 0.28 + eSpin * 0.62;
      innerCoreMesh.rotation.y = -eSpin * 1.25;
      innerCoreMat.emissiveIntensity = 0.52 + motionState.extensions.glow * 0.72;

      // 5. Astral crystal compass needle & orbital armillary rings subtle alignment
      const kSpin = motionState.compass.accentSpin;
      needlePivot.rotation.y = 0.42 - easeOut * 0.26 + kSpin * 0.85;
      orbitRingA.rotation.z = 0.28 + kSpin * 0.52;
      orbitRingB.rotation.z = 0.42 - kSpin * 0.46;

      emitAnchorsIfChanged();
      return !step.settled;
    },
    dispose: () => {
      cardTextureCache.dispose();
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
      for (const t of disposableTex) t.dispose();
    },
  };
}
