/**
 * TheaterPortal3DScene (Stage 6C) — Three.js "Enter the Book" 3D Doorway Stage.
 *
 * - Strictly plugs into Stage 6A's single shared WebGLRenderer via `SanctuaryViewport`.
 * - Demand-driven rendering: animates the gentle doorway ajar opening + calm dust drift
 *   during entrance (~1s) and pointer micro-parallax, then settles cleanly to `false` so
 *   `SanctuaryEngine` stops rAF and sleeps at 0% GPU (`data-3d-idle="true"`).
 * - Adapts architectural lighting, backdrop depth, mist veils, and dust hue to the active
 *   StoryWorldMotif (e.g. harbor mist for 《神秘复苏》, cyan cloud for xianxia, deep orbit
 *   for sci-fi, warm lantern courtyard for historical, or jade/azure/obsidian sanctuary).
 * - Renders a beveled hardcover volume floating softly inside the doorway threshold,
 *   textured with the real book cover via Stage 6B's `BookCoverTextureCache`.
 */

import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  Scene,
  Shape,
  SRGBColorSpace,
  TorusGeometry,
  type Material,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import type { StoryWorldMotif } from '@core/theater/storyVisualTheme.js';
import {
  resolveTheaterPortalAtmosphere,
  stepPortalEntrance,
  type PortalEntranceState,
  type TheaterPortalAtmosphereSpec,
} from '@core/theater/theaterPortal3dLogic.js';
import { BookCoverTextureCache } from './BookCoverTextureCache.js';
import type { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';
import type { SanctuaryViewportSceneHandle } from './SanctuaryViewport.js';

export interface TheaterPortalBookInput {
  id: string;
  title: string;
  author: string;
  format: 'txt' | 'epub';
  coverUrl?: string;
}

export interface TheaterPortal3DSceneOptions {
  materials: SanctuaryMaterialLibrary;
  initialTheme: BuiltinThemeId;
  initialMotif?: StoryWorldMotif | 'auto';
  initialTitle: string;
  initialExcerpt?: string;
  initialBook?: TheaterPortalBookInput | null;
  invalidate: () => void;
}

export interface TheaterPortal3DSceneController extends SanctuaryViewportSceneHandle {
  syncContext: (args: {
    motif?: StoryWorldMotif | 'auto';
    title: string;
    excerpt?: string;
    book?: TheaterPortalBookInput | null;
  }) => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createBackdropTexture(spec: TheaterPortalAtmosphereSpec): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, spec.skyTopHex);
    grad.addColorStop(0.54, spec.skyMidHex);
    grad.addColorStop(1, spec.skyBottomHex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Central luminous doorway depth bloom
    const beacon = ctx.createRadialGradient(128, 122, 8, 128, 122, 118);
    beacon.addColorStop(0, spec.beaconHex);
    beacon.addColorStop(0.42, spec.fallbackGlowRgba);
    beacon.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = spec.isDark ? 0.52 : 0.36;
    ctx.fillStyle = beacon;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle secondary horizon mist accent
    const mist = ctx.createRadialGradient(128, 212, 12, 128, 212, 126);
    mist.addColorStop(0, spec.mistHex);
    mist.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = spec.isDark ? 0.24 : 0.16;
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, 256, 256);
    ctx.globalAlpha = 1;
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createSoftParticleTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    g.addColorStop(0.38, 'rgba(255, 255, 255, 0.42)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new CanvasTexture(c);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createSoftMistBandTexture(hex: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(128, 74, 8, 128, 74, 124);
    g.addColorStop(0, hex);
    g.addColorStop(0.6, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a precision chamfered architectural arch doorway frame (outer & inner cutout).
 */
function buildBeveledArchFrameGeometry(
  outerW: number,
  outerH: number,
  innerW: number,
  innerH: number,
  depth: number,
): ExtrudeGeometry {
  const shape = new Shape();
  const hw = outerW / 2;
  const hh = outerH / 2;
  const archR = hw;
  const rectTop = hh - archR * 0.48;

  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, rectTop);
  shape.absarc(0, rectTop, archR, 0, Math.PI, false);
  shape.lineTo(-hw, -hh);

  const hole = new Shape();
  const ihw = innerW / 2;
  const ihh = innerH / 2;
  const iArchR = ihw;
  const iRectTop = ihh - iArchR * 0.48;
  hole.moveTo(-ihw, -ihh);
  hole.lineTo(ihw, -ihh);
  hole.lineTo(ihw, iRectTop);
  hole.absarc(0, iRectTop, iArchR, 0, Math.PI, false);
  hole.lineTo(-ihw, -ihh);
  shape.holes.push(hole);

  const geo = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.036,
    bevelSegments: 3,
    curveSegments: 28,
  });
  geo.center();
  return geo;
}

export function createTheaterPortal3DScene(
  options: TheaterPortal3DSceneOptions,
): TheaterPortal3DSceneController {
  const { materials, invalidate } = options;
  let currentTheme: BuiltinThemeId = options.initialTheme;
  let currentMotif: StoryWorldMotif | 'auto' | undefined = options.initialMotif;
  let currentTitle = options.initialTitle;
  let currentExcerpt = options.initialExcerpt ?? '';
  let currentBook: TheaterPortalBookInput | null = options.initialBook ?? null;

  let spec = resolveTheaterPortalAtmosphere({
    themeId: currentTheme,
    motifOverride: currentMotif,
    title: currentTitle,
    excerpt: currentExcerpt,
  });

  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1.5, 0.1, 40);
  camera.position.set(0, 0.12, 5.25);
  camera.lookAt(0, 0.08, 0);

  const disposableGeos: BufferGeometry[] = [];
  const disposableMats: Material[] = [];
  const disposableTex: CanvasTexture[] = [];
  const coverCache = new BookCoverTextureCache();

  // Lights
  const hemi = new HemisphereLight(0xfffaf0, 0x26221e, 0.85);
  scene.add(hemi);
  const ambient = new AmbientLight(0xffffff, 0.35);
  scene.add(ambient);
  const keyLight = new DirectionalLight(0xfff2dc, spec.keyLightIntensity);
  keyLight.position.set(2.4, 4.2, 4.8);
  scene.add(keyLight);
  const beaconLight = new PointLight(new Color(spec.beaconHex), spec.beaconIntensity, 8.5, 1.8);
  beaconLight.position.set(0, 0.28, -0.75);
  scene.add(beaconLight);
  const rimLight = new PointLight(new Color(spec.mistHex), 0.75, 7, 2);
  rimLight.position.set(-2.2, -0.5, 1.8);
  scene.add(rimLight);

  const worldRoot = new Group();
  scene.add(worldRoot);

  // 1. Atmospheric Depth Backdrop Plane
  const bgGeo = new PlaneGeometry(10.5, 6.2);
  disposableGeos.push(bgGeo);
  let backdropTex = createBackdropTexture(spec);
  const bgMat = new MeshBasicMaterial({ map: backdropTex });
  disposableMats.push(bgMat);
  const bgMesh = new Mesh(bgGeo, bgMat);
  bgMesh.position.set(0, 0.05, -2.2);
  worldRoot.add(bgMesh);

  // 2. Layered Translucent Mist / Halo Veil behind the doorway
  const mistGeo = new PlaneGeometry(4.4, 2.4);
  disposableGeos.push(mistGeo);
  let mistTex = createSoftMistBandTexture(spec.beaconHex);
  const mistMat = new MeshBasicMaterial({
    map: mistTex,
    transparent: true,
    opacity: spec.isDark ? 0.36 : 0.24,
    depthWrite: false,
  });
  disposableMats.push(mistMat);
  const mistMesh = new Mesh(mistGeo, mistMat);
  mistMesh.position.set(0, -0.35, -1.35);
  worldRoot.add(mistMesh);

  // 3. Precision Architectural Archway Door Frame (Timber + Brushed Brass Inlay)
  const archFrameGeo = buildBeveledArchFrameGeometry(3.46, 3.05, 2.74, 2.46, 0.28);
  disposableGeos.push(archFrameGeo);
  const archFrameMesh = new Mesh(archFrameGeo, materials.get(spec.woodVariant));
  archFrameMesh.position.set(0, -0.02, -0.18);
  worldRoot.add(archFrameMesh);

  const brassInlayGeo = buildBeveledArchFrameGeometry(2.86, 2.56, 2.74, 2.46, 0.31);
  disposableGeos.push(brassInlayGeo);
  const brassInlayMesh = new Mesh(brassInlayGeo, materials.get('brushedBrass'));
  brassInlayMesh.position.set(0, -0.02, -0.16);
  worldRoot.add(brassInlayMesh);

  // Threshold sill with beveled brass trim
  const sillGeo = new BoxGeometry(3.96, 0.14, 0.72);
  disposableGeos.push(sillGeo);
  const sillMesh = new Mesh(sillGeo, materials.get(spec.woodVariant));
  sillMesh.position.set(0, -1.52, 0.02);
  worldRoot.add(sillMesh);

  const sillTrimGeo = new BoxGeometry(3.84, 0.032, 0.74);
  disposableGeos.push(sillTrimGeo);
  const sillTrimMesh = new Mesh(sillTrimGeo, materials.get('brushedBrass'));
  sillTrimMesh.position.set(0, -1.44, 0.04);
  worldRoot.add(sillTrimMesh);

  // 4. Twin Hinged Sanctuary Doors (gently pushed ajar during entrance)
  const doorWidth = 1.32;
  const doorHeight = 2.34;
  const doorDepth = 0.075;
  const doorPanelGeo = new BoxGeometry(doorWidth, doorHeight, doorDepth);
  const doorBarGeo = new BoxGeometry(doorWidth * 0.76, 0.042, doorDepth + 0.02);
  const doorHandleGeo = new TorusGeometry(0.065, 0.015, 10, 24);
  disposableGeos.push(doorPanelGeo, doorBarGeo, doorHandleGeo);

  const buildDoorLeaf = (side: -1 | 1): { pivot: Group; panel: Mesh } => {
    const pivot = new Group();
    pivot.position.set(side * 1.34, -0.26, -0.14);

    const panel = new Mesh(doorPanelGeo, materials.get(spec.woodVariant));
    panel.position.set(-side * (doorWidth / 2), 0, 0);
    pivot.add(panel);

    // Horizontal brass lattice trims for museum-grade architectural craft
    for (const yOff of [-0.62, 0.08, 0.72]) {
      const bar = new Mesh(doorBarGeo, materials.get('brushedBrass'));
      bar.position.set(-side * (doorWidth / 2), yOff, 0);
      pivot.add(bar);
    }

    const handle = new Mesh(doorHandleGeo, materials.get('brushedBrass'));
    handle.position.set(-side * (doorWidth - 0.18), -0.05, doorDepth * 0.68);
    pivot.add(handle);

    worldRoot.add(pivot);
    return { pivot, panel };
  };

  const leftDoor = buildDoorLeaf(-1);
  const rightDoor = buildDoorLeaf(1);

  // 5. Floating Hardcover Volume inside the Doorway Threshold (Real cover if from book!)
  const bookPivot = new Group();
  bookPivot.position.set(0, -0.06, -0.35);
  worldRoot.add(bookPivot);

  const bookW = 0.88;
  const bookH = 1.24;
  const bookD = 0.14;
  const coverGeo = new BoxGeometry(bookW, bookH, 0.026);
  const spineGeo = new BoxGeometry(0.032, bookH, bookD);
  const pagesGeo = new BoxGeometry(bookW - 0.04, bookH - 0.05, bookD - 0.045);
  const ribbonGeo = new BoxGeometry(0.044, 0.34, 0.008);
  disposableGeos.push(coverGeo, spineGeo, pagesGeo, ribbonGeo);

  const frontCoverMat = new MeshStandardMaterial({
    roughness: 0.56,
    metalness: 0.06,
    envMapIntensity: 0.9,
  });
  const spineMat = new MeshStandardMaterial({
    roughness: 0.62,
    metalness: 0.05,
    envMapIntensity: 0.85,
  });
  disposableMats.push(frontCoverMat, spineMat);

  const frontCoverMesh = new Mesh(coverGeo, frontCoverMat);
  frontCoverMesh.position.set(0, 0, bookD / 2 - 0.013);
  const backCoverMesh = new Mesh(coverGeo, materials.get('bookclothInk'));
  backCoverMesh.position.set(0, 0, -(bookD / 2 - 0.013));
  const spineMesh = new Mesh(spineGeo, spineMat);
  spineMesh.position.set(-(bookW / 2 - 0.014), 0, 0);
  const pagesMesh = new Mesh(pagesGeo, materials.get('pageEdges'));
  pagesMesh.position.set(0.014, 0, 0);
  const ribbonMesh = new Mesh(ribbonGeo, materials.get('vermilionSilk'));
  ribbonMesh.position.set(0.18, -(bookH / 2 + 0.09), 0.012);
  ribbonMesh.rotation.z = -0.08;

  bookPivot.add(frontCoverMesh, backCoverMesh, spineMesh, pagesMesh, ribbonMesh);

  // Subtle brass halo ring behind floating volume (very delicate architectural astrolabe feel)
  const haloRingGeo = new TorusGeometry(0.96, 0.01, 10, 56);
  disposableGeos.push(haloRingGeo);
  const haloRingMat = new MeshBasicMaterial({
    color: new Color(spec.beaconHex),
    transparent: true,
    opacity: spec.isDark ? 0.32 : 0.24,
  });
  disposableMats.push(haloRingMat);
  const haloRing = new Mesh(haloRingGeo, haloRingMat);
  haloRing.position.set(0, 0.02, -0.92);
  worldRoot.add(haloRing);

  // 6. Restrained Atmospheric Dust / Starlight Motes (strictly demand-driven, stops on settle)
  const MAX_PARTICLES = 36;
  const particleGeo = new BufferGeometry();
  const basePositions = new Float32Array(MAX_PARTICLES * 3);
  const livePositions = new Float32Array(MAX_PARTICLES * 3);
  const phases = new Float32Array(MAX_PARTICLES);
  const rand = mulberry32(60319);
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const x = (rand() - 0.5) * 3.8;
    const y = (rand() - 0.5) * 2.5;
    const z = -1.6 + rand() * 2.4;
    basePositions[i * 3] = x;
    basePositions[i * 3 + 1] = y;
    basePositions[i * 3 + 2] = z;
    livePositions[i * 3] = x;
    livePositions[i * 3 + 1] = y;
    livePositions[i * 3 + 2] = z;
    phases[i] = rand() * Math.PI * 2;
  }
  const posAttr = new BufferAttribute(livePositions, 3);
  particleGeo.setAttribute('position', posAttr);
  particleGeo.setDrawRange(0, Math.min(MAX_PARTICLES, spec.particleCount));
  disposableGeos.push(particleGeo);

  const particleTex = createSoftParticleTexture();
  disposableTex.push(particleTex);
  const particleMat = new PointsMaterial({
    map: particleTex,
    color: new Color(spec.particleHex),
    size: spec.isDark ? 0.13 : 0.105,
    transparent: true,
    opacity: spec.isDark ? 0.72 : 0.52,
    depthWrite: false,
    blending: spec.isDark ? AdditiveBlending : undefined,
  });
  disposableMats.push(particleMat);
  const particles = new Points(particleGeo, particleMat);
  worldRoot.add(particles);

  let entrance: PortalEntranceState = { doorProgress: 0, driftPhase: 0 };

  const applyBookTexture = () => {
    const bookData = currentBook ?? {
      id: `portal:${currentTitle || 'unbound'}`,
      title: currentTitle || '未完之卷',
      author: '未完剧场',
      format: 'epub' as const,
      coverUrl: undefined,
    };
    const bundle = coverCache.getOrCreate({
      bookId: bookData.id,
      title: bookData.title,
      author: bookData.author,
      format: bookData.format,
      coverUrl: bookData.coverUrl,
      onImageReady: () => {
        frontCoverMat.map = bundle.frontMap;
        frontCoverMat.needsUpdate = true;
        invalidate();
      },
    });
    frontCoverMat.map = bundle.frontMap;
    frontCoverMat.needsUpdate = true;
    spineMat.map = bundle.spineMap;
    spineMat.needsUpdate = true;
  };

  const applyAtmosphere = (restartEntrance = false) => {
    spec = resolveTheaterPortalAtmosphere({
      themeId: currentTheme,
      motifOverride: currentMotif,
      title: currentTitle,
      excerpt: currentExcerpt,
    });

    const woodMat = materials.get(spec.woodVariant);
    archFrameMesh.material = woodMat;
    sillMesh.material = woodMat;
    leftDoor.panel.material = woodMat;
    rightDoor.panel.material = woodMat;

    const nextBgTex = createBackdropTexture(spec);
    backdropTex.dispose();
    backdropTex = nextBgTex;
    bgMat.map = backdropTex;
    bgMat.needsUpdate = true;

    const nextMistTex = createSoftMistBandTexture(spec.beaconHex);
    mistTex.dispose();
    mistTex = nextMistTex;
    mistMat.map = mistTex;
    mistMat.opacity = spec.isDark ? 0.36 : 0.24;
    mistMat.needsUpdate = true;

    keyLight.intensity = spec.keyLightIntensity;
    beaconLight.color.set(spec.beaconHex);
    beaconLight.intensity = spec.beaconIntensity;
    rimLight.color.set(spec.mistHex);
    haloRingMat.color.set(spec.beaconHex);
    haloRingMat.opacity = spec.isDark ? 0.32 : 0.24;

    particleMat.color.set(spec.particleHex);
    particleMat.size = spec.isDark ? 0.13 : 0.105;
    particleMat.opacity = spec.isDark ? 0.72 : 0.52;
    particleMat.needsUpdate = true;
    particleGeo.setDrawRange(0, Math.min(MAX_PARTICLES, spec.particleCount));

    if (restartEntrance) {
      entrance = { doorProgress: 0.18, driftPhase: 0 };
    }
    invalidate();
  };

  applyBookTexture();
  applyAtmosphere(false);

  return {
    scene,
    camera,
    syncContext: (args) => {
      const changed =
        args.motif !== currentMotif ||
        args.title !== currentTitle ||
        (args.excerpt ?? '') !== currentExcerpt ||
        args.book?.id !== currentBook?.id ||
        args.book?.coverUrl !== currentBook?.coverUrl;
      currentMotif = args.motif;
      currentTitle = args.title;
      currentExcerpt = args.excerpt ?? '';
      currentBook = args.book ?? null;
      if (changed) {
        applyBookTexture();
        applyAtmosphere(false);
      }
    },
    onResize: (width, height) => {
      const aspect = Math.max(0.6, width / Math.max(1, height));
      camera.aspect = aspect;
      // Frame the full beveled arch crown and sill comfortably on both 390px mobile & 1280px desktop
      const zDist = aspect < 1.25 ? 6.05 : aspect < 1.85 ? 5.65 : 5.35;
      camera.position.set(0, 0.08, zDist);
      camera.lookAt(0, -0.02, 0);
      camera.updateProjectionMatrix();
    },
    onThemeChange: (nextTheme) => {
      currentTheme = nextTheme;
      applyAtmosphere(false);
    },
    update: ({ dtSeconds, parallaxX, parallaxY }) => {
      const step = stepPortalEntrance(entrance, dtSeconds);
      entrance = step.next;

      // Smoothly ease doors ajar into welcoming architectural angle (~56 deg)
      const openAngle = 0.18 + entrance.doorProgress * 0.84;
      leftDoor.pivot.rotation.y = openAngle + parallaxX * 0.06;
      rightDoor.pivot.rotation.y = -openAngle + parallaxX * 0.06;

      // Floating book settles at an inviting 3/4 editorial tilt reacting subtly to parallax
      bookPivot.position.y = -0.14 + entrance.doorProgress * 0.11 + parallaxY * -0.05;
      bookPivot.rotation.y = -0.34 + entrance.doorProgress * 0.12 + parallaxX * 0.22;
      bookPivot.rotation.x = 0.06 + parallaxY * 0.1;

      haloRing.rotation.z = entrance.driftPhase * 0.42 + parallaxX * 0.12;
      worldRoot.rotation.y = parallaxX * 0.075;
      worldRoot.rotation.x = parallaxY * 0.04;

      // Gently drift dust particles during entrance / parallax, then freeze crisply on idle
      const t = entrance.driftPhase * Math.PI * 1.4;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const p = phases[i];
        arr[i * 3] = basePositions[i * 3] + Math.sin(t + p) * 0.08 + parallaxX * 0.14;
        arr[i * 3 + 1] = basePositions[i * 3 + 1] + Math.cos(t * 0.85 + p) * 0.07 - parallaxY * 0.08;
        arr[i * 3 + 2] = basePositions[i * 3 + 2];
      }
      posAttr.needsUpdate = true;

      return !step.settled;
    },
    dispose: () => {
      backdropTex.dispose();
      mistTex.dispose();
      coverCache.dispose();
      for (const tex of disposableTex) tex.dispose();
      for (const geo of disposableGeos) geo.dispose();
      for (const mat of disposableMats) mat.dispose();
    },
  };
}
