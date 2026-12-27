/**
 * Bookshelf3DScene (Stage 6B) — Museum-Grade Full-3D Warm-Lit Wooden Bookshelf & Physical Book Unfold.
 *
 * Built strictly on top of Stage 6A's single shared WebGLRenderer (`SanctuaryEngine`) and
 * procedural PBR material library (`SanctuaryMaterials`), enforcing:
 * - Authentic wooden cabinet craftsmanship across all 3 themes:
 *     paper     = Warm Honey-Walnut / White-Oak Sanctuary (浅胡桃温润木阁)
 *     clear     = Pale Blonde Maple Gallery Cabinet (素雅枫木画阁)
 *     ink-night = Deep Darkroom Walnut Library (深胡桃暗房书柜)
 * - Recessed beadboard backboard, beveled wooden shelf planks with front chamfer catchlights,
 *   side pilasters, crown molding, concealed brushed-brass LED lamp bars, warm overhead shelf spots,
 *   and soft contact shadows beneath every book & bookend.
 * - Multi-part hardcover 3D book rigs: real hinged front cover pivot (for ~260ms cover-open unfold),
 *   curved cylinder spine with vertical serif typography, recessed page-edge block with overhang,
 *   high-res cover textures (EPUB / custom / fine-press cloth), and 3D vermilion silk bookmark ribbon.
 * - Sculpted L-shaped brushed-brass bookends & luminous add-book slots on open tiers so 0–2 books
 *   feel warm, curated, and museum-grade rather than barren.
 * - Strict demand-driven rendering: settles automatically into 0%-GPU idle sleep (`data-3d-idle="true"`).
 */

import {
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  type Intersection,
  type Object3D,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import {
  applyInspectDragDelta,
  computeBookshelf3DLayout,
  createInitialInspectState,
  getShelfThemeWoodSpec,
  stepBookInspectKinematics,
  type BookInspectState,
  type Bookshelf3DBookInput,
  type Bookshelf3DLayoutResult,
  type ShelfAddBookSlot,
  type ShelfBookSlot,
  type ShelfBrassBookendSlot,
} from '@core/books/bookshelf3dLayout.js';
import type { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';
import type { SanctuaryViewportSceneHandle } from './SanctuaryViewport.js';
import { BookCoverTextureCache } from './BookCoverTextureCache.js';

export interface Bookshelf3DSceneBook extends Bookshelf3DBookInput {
  coverUrl?: string;
}

export interface Bookshelf3DSceneController extends SanctuaryViewportSceneHandle {
  syncBooks: (books: Bookshelf3DSceneBook[], pageIndex: number) => void;
  setInspectBook: (bookId: string | null) => void;
  triggerUnfold: (onComplete: () => void) => void;
  getLayoutSnapshot: () => Bookshelf3DLayoutResult;
}

interface BookMeshRig {
  bookId: string;
  slot: ShelfBookSlot;
  root: Group;
  frontCoverPivot: Group;
  frontMat: MeshPhysicalMaterial;
  spineMat: MeshStandardMaterial;
  backMat: MeshStandardMaterial;
  shadowPlane: Mesh;
  hoverOffset: number;
  geometries: Array<{ dispose: () => void }>;
}

function createBeadboardBackTexture(baseHex: number, isDark: boolean): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const base = new Color(baseHex);
    const r = Math.round(base.r * 255);
    const g = Math.round(base.g * 255);
    const b = Math.round(base.b * 255);

    // Subtle warm vertical vignette simulating overhead lamp falloff inside each shelf bay
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, `rgb(${Math.min(255, r + 18)}, ${Math.min(255, g + 14)}, ${Math.min(255, b + 10)})`);
    grad.addColorStop(0.5, `rgb(${r}, ${g}, ${b})`);
    grad.addColorStop(1, `rgb(${Math.max(0, r - 18)}, ${Math.max(0, g - 16)}, ${Math.max(0, b - 14)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Fine vertical wainscoting / beadboard grooves
    const slats = 16;
    const slatW = size / slats;
    for (let i = 0; i < slats; i += 1) {
      const x = Math.round(i * slatW);
      ctx.fillStyle = isDark ? 'rgba(0, 0, 0, 0.34)' : 'rgba(28, 18, 10, 0.16)';
      ctx.fillRect(x, 0, 2, size);
      ctx.fillStyle = isDark ? 'rgba(255, 224, 172, 0.045)' : 'rgba(255, 248, 236, 0.08)';
      ctx.fillRect(x + 2, 0, 1.5, size);
    }

    // Subtle horizontal shelf bay shadow bands
    const midShadow = ctx.createLinearGradient(0, size * 0.44, 0, size * 0.56);
    midShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
    midShadow.addColorStop(0.4, isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(30, 18, 10, 0.22)');
    midShadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = midShadow;
    ctx.fillRect(0, size * 0.44, size, size * 0.12);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSoftContactShadowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size * 0.48);
    grad.addColorStop(0, 'rgba(12, 8, 5, 0.52)');
    grad.addColorStop(0.55, 'rgba(12, 8, 5, 0.24)');
    grad.addColorStop(1, 'rgba(12, 8, 5, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createWarmPoolTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size * 0.48, 8, size / 2, size * 0.5, size * 0.5);
    grad.addColorStop(0, 'rgba(255, 224, 158, 0.24)');
    grad.addColorStop(0.55, 'rgba(244, 204, 128, 0.09)');
    grad.addColorStop(1, 'rgba(244, 200, 120, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAddSlotPlaqueTexture(label: string, isDark: boolean, accentHex: string): CanvasTexture {
  const w = 256;
  const h = 360;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Soft luminous frosted glass card background
    const bg = ctx.createLinearGradient(0, 0, w, h);
    if (isDark) {
      bg.addColorStop(0, 'rgba(217, 169, 91, 0.18)');
      bg.addColorStop(1, 'rgba(26, 20, 14, 0.52)');
    } else {
      bg.addColorStop(0, 'rgba(255, 249, 236, 0.36)');
      bg.addColorStop(1, 'rgba(66, 48, 34, 0.30)');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Fine gilt outer & inner architectural frame
    ctx.strokeStyle = accentHex;
    ctx.globalAlpha = isDark ? 0.72 : 0.78;
    ctx.lineWidth = 3.2;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(20, 20, w - 40, h - 40);

    // Center minimalist plus emblem inside crisp circle
    ctx.globalAlpha = 0.94;
    ctx.strokeStyle = isDark ? '#F2D9A2' : '#FFF9EE';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.41, 31, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 13, h * 0.41);
    ctx.lineTo(w / 2 + 13, h * 0.41);
    ctx.moveTo(w / 2, h * 0.41 - 13);
    ctx.lineTo(w / 2, h * 0.41 + 13);
    ctx.stroke();

    // Crisp serif label below emblem
    ctx.fillStyle = isDark ? '#F6E8CC' : '#FFFBF2';
    ctx.font = '700 27px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, h * 0.66);

    ctx.fillStyle = isDark ? 'rgba(246, 232, 204, 0.72)' : 'rgba(255, 251, 242, 0.80)';
    ctx.font = '600 16px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillText('TXT · EPUB', w / 2, h * 0.78);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createVermilionRibbonGeometry(): ShapeGeometry {
  // Elegant tapered bookmark ribbon with classic dovetail swallowtail notch at bottom
  const shape = new Shape();
  const rw = 0.044;
  const rh = 0.28;
  shape.moveTo(-rw / 2, 0);
  shape.lineTo(rw / 2, 0);
  shape.lineTo(rw / 2, -rh);
  shape.lineTo(0, -rh + 0.055);
  shape.lineTo(-rw / 2, -rh);
  shape.closePath();
  return new ShapeGeometry(shape);
}

export function createBookshelf3DScene(options: {
  materials: SanctuaryMaterialLibrary;
  initialTheme: BuiltinThemeId;
  initialBooks: Bookshelf3DSceneBook[];
  initialPageIndex?: number;
  invalidate: () => void;
  onSelectBook: (bookId: string) => void;
  onSelectAddSlot: () => void;
  onDismissInspect?: () => void;
}): Bookshelf3DSceneController {
  const { materials, invalidate, onSelectBook, onSelectAddSlot, onDismissInspect } = options;

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1.12, 0.1, 40);
  camera.position.set(0, 0.16, 6.8);
  camera.lookAt(0, -0.04, 0);

  const rootGroup = new Group();
  const cabinetGroup = new Group();
  const booksGroup = new Group();
  const decorGroup = new Group();
  rootGroup.add(cabinetGroup);
  rootGroup.add(booksGroup);
  rootGroup.add(decorGroup);
  scene.add(rootGroup);

  // Warm museum lighting rig
  const hemi = new HemisphereLight(0xfff5e4, 0x3c2b1e, 0.75);
  scene.add(hemi);

  const ambient = new AmbientLight(0xf6ecd8, 0.36);
  scene.add(ambient);

  const keyLight = new DirectionalLight(0xfff2d6, 1.38);
  keyLight.position.set(2.4, 5.2, 5.4);
  scene.add(keyLight);

  const rimLight = new DirectionalLight(0xd2e4da, 0.52);
  rimLight.position.set(-4.2, 2.2, 2.6);
  scene.add(rimLight);

  // Two dedicated warm under-shelf gallery spotlights (one per tier)
  const tierLights: PointLight[] = [
    new PointLight(0xffe4b2, 1.55, 6.5, 1.75),
    new PointLight(0xffe4b2, 1.55, 6.5, 1.75),
  ];
  tierLights.forEach((l) => rootGroup.add(l));

  // Dedicated inspect front-raking sheen light (activates smoothly when drawing a book out)
  const inspectKeyLight = new PointLight(0xfff5e2, 0, 6.0, 1.5);
  inspectKeyLight.position.set(1.2, 0.85, 4.4);
  scene.add(inspectKeyLight);

  const coverCache = new BookCoverTextureCache();
  const contactShadowTex = createSoftContactShadowTexture();
  const warmPoolTex = createWarmPoolTexture();
  const contactShadowMat = new MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.78,
  });
  const warmPoolMat = new MeshBasicMaterial({
    map: warmPoolTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.65,
  });
  const lampGlowMat = new MeshBasicMaterial({
    color: 0xfff0cc,
  });

  const ribbonGeo = createVermilionRibbonGeometry();

  let activeTheme: BuiltinThemeId = options.initialTheme;
  let currentBooks: Bookshelf3DSceneBook[] = options.initialBooks;
  let currentPageIndex = options.initialPageIndex ?? 0;
  let viewportWidth = 390;
  let viewportHeight = 360;

  let backboardTex: CanvasTexture | null = null;
  let backboardMat: MeshStandardMaterial | null = null;
  const cabinetGeometries: Array<{ dispose: () => void }> = [];
  const decorDisposables: Array<{ dispose: () => void }> = [];
  let bookRigs: BookMeshRig[] = [];
  let pickTargets: Object3D[] = [];

  let hoveredBookId: string | null = null;
  let inspectingBookId: string | null = null;
  let inspectState: BookInspectState = createInitialInspectState();
  let isUnfolding = false;
  let pendingUnfoldCallback: (() => void) | null = null;
  let inspectTransitionCameraZ = 0;

  let layout: Bookshelf3DLayoutResult = computeBookshelf3DLayout({
    books: currentBooks,
    viewportWidth,
    pageIndex: currentPageIndex,
  });

  const getWoodMat = (themeId: BuiltinThemeId) => {
    const spec = getShelfThemeWoodSpec(themeId);
    return materials.get(spec.woodMaterial);
  };

  const applyThemeLighting = (themeId: BuiltinThemeId) => {
    const spec = getShelfThemeWoodSpec(themeId);
    const isDark = themeId === 'ink-night';
    hemi.color.setHex(spec.keyLightColor);
    hemi.groundColor.setHex(spec.backboardColor);
    hemi.intensity = isDark ? 0.56 : 0.78;
    ambient.color.setHex(spec.ambientColor);
    ambient.intensity = spec.ambientIntensity;
    keyLight.color.setHex(spec.keyLightColor);
    keyLight.intensity = spec.keyLightIntensity;
    rimLight.color.setHex(spec.rimLightColor);
    rimLight.intensity = spec.rimLightIntensity;

    tierLights.forEach((l) => {
      l.color.setHex(spec.lampColor);
      l.intensity = spec.lampIntensity;
    });

    lampGlowMat.color.setHex(isDark ? 0xffdfa0 : themeId === 'clear' ? 0xfffaf0 : 0xffefc8);
    warmPoolMat.opacity = isDark ? 0.68 : themeId === 'clear' ? 0.26 : 0.42;
    contactShadowMat.opacity = isDark ? 0.88 : 0.72;

    // Update wood material on cabinet structural meshes
    const woodMat = getWoodMat(themeId);
    cabinetGroup.traverse((obj) => {
      if (obj instanceof Mesh && obj.userData.isWood) {
        obj.material = woodMat;
      }
    });

    // Rebuild beadboard backboard texture for the new theme tone
    if (backboardMat) {
      const nextTex = createBeadboardBackTexture(spec.backboardColor, isDark);
      const oldTex = backboardTex;
      backboardTex = nextTex;
      backboardMat.map = nextTex;
      backboardMat.needsUpdate = true;
      oldTex?.dispose();
    }
  };

  const clearCabinet = () => {
    while (cabinetGroup.children.length > 0) {
      cabinetGroup.remove(cabinetGroup.children[0]);
    }
    for (const g of cabinetGeometries) g.dispose();
    cabinetGeometries.length = 0;
  };

  const buildCabinet = () => {
    clearCabinet();
    const spec = getShelfThemeWoodSpec(activeTheme);
    const woodMat = getWoodMat(activeTheme);
    const brassMat = materials.get('brushedBrass');
    const isDark = activeTheme === 'ink-night';

    const w = layout.cabinetWidth;
    const h = layout.cabinetHeight;
    const d = layout.cabinetDepth;
    const wallThick = 0.14;
    const centerY =
      layout.planks.length >= 2
        ? (layout.planks[0].surfaceY + layout.planks[layout.planks.length - 1].surfaceY) / 2 + 0.56
        : 0;

    // 1. Recessed Beadboard Backboard
    if (!backboardMat) {
      backboardTex = createBeadboardBackTexture(spec.backboardColor, isDark);
      backboardMat = new MeshStandardMaterial({
        map: backboardTex,
        roughness: 0.78,
        metalness: 0.03,
        envMapIntensity: 0.48,
      });
    }
    const backGeo = new PlaneGeometry(w - wallThick * 0.5, h - 0.1);
    cabinetGeometries.push(backGeo);
    const backMesh = new Mesh(backGeo, backboardMat);
    backMesh.position.set(0, centerY, -d / 2 + 0.04);
    cabinetGroup.add(backMesh);

    // 2. Left & Right Solid Beveled Side Pilasters
    const sideGeo = new BoxGeometry(wallThick, h, d);
    const sideBevelGeo = new BoxGeometry(0.035, h - 0.06, 0.035);
    cabinetGeometries.push(sideGeo, sideBevelGeo);
    for (const dir of [-1, 1]) {
      const side = new Mesh(sideGeo, woodMat);
      side.userData.isWood = true;
      side.position.set(dir * (w / 2 - wallThick / 2), centerY, 0);
      cabinetGroup.add(side);

      // Front chamfered inner edge highlight trim
      const trim = new Mesh(sideBevelGeo, woodMat);
      trim.userData.isWood = true;
      trim.position.set(dir * (w / 2 - wallThick - 0.008), centerY, d / 2 - 0.012);
      trim.rotation.y = Math.PI / 4;
      cabinetGroup.add(trim);
    }

    // 3. Crown Molding (Top Cornice with stepped overhang + fine brass inlay)
    const topY = layout.planks[0].lampY + 0.11;
    const crownMainGeo = new BoxGeometry(w + 0.14, 0.16, d + 0.08);
    const crownLipGeo = new BoxGeometry(w + 0.22, 0.06, d + 0.12);
    const crownBrassGeo = new BoxGeometry(w - wallThick * 1.4, 0.016, 0.018);
    cabinetGeometries.push(crownMainGeo, crownLipGeo, crownBrassGeo);

    const crownMain = new Mesh(crownMainGeo, woodMat);
    crownMain.userData.isWood = true;
    crownMain.position.set(0, topY, 0.02);
    cabinetGroup.add(crownMain);

    const crownLip = new Mesh(crownLipGeo, woodMat);
    crownLip.userData.isWood = true;
    crownLip.position.set(0, topY + 0.1, 0.04);
    cabinetGroup.add(crownLip);

    const crownBrass = new Mesh(crownBrassGeo, brassMat);
    crownBrass.position.set(0, topY - 0.06, d / 2 + 0.055);
    cabinetGroup.add(crownBrass);

    // 4. Stepped Wooden Planks with Beveled Front Catchlight + Under-Shelf Concealed Brass Lamps
    const plankGeo = new BoxGeometry(w - wallThick * 1.2, 0.13, d - 0.04);
    const frontChamferGeo = new BoxGeometry(w - wallThick * 1.2, 0.042, 0.042);
    const frontBrassFilletGeo = new BoxGeometry(w - wallThick * 1.6, 0.011, 0.014);
    const lampHousingGeo = new BoxGeometry(w - wallThick * 2.4, 0.024, 0.052);
    const lampEmitterGeo = new BoxGeometry(w - wallThick * 2.7, 0.01, 0.024);
    const warmPoolGeo = new PlaneGeometry(w - wallThick * 2.1, d * 0.78);
    cabinetGeometries.push(
      plankGeo,
      frontChamferGeo,
      frontBrassFilletGeo,
      lampHousingGeo,
      lampEmitterGeo,
      warmPoolGeo,
    );

    layout.planks.forEach((p, idx) => {
      // Main wooden shelf plank
      const plankMesh = new Mesh(plankGeo, woodMat);
      plankMesh.userData.isWood = true;
      plankMesh.position.set(0, p.plankY, 0.01);
      cabinetGroup.add(plankMesh);

      // 45-deg front beveled edge to catch warm gallery specular light
      const chamfer = new Mesh(frontChamferGeo, woodMat);
      chamfer.userData.isWood = true;
      chamfer.position.set(0, p.surfaceY - 0.02, d / 2 - 0.004);
      chamfer.rotation.x = Math.PI / 4;
      cabinetGroup.add(chamfer);

      // Fine brushed-brass front inlay groove along shelf nosing
      const fillet = new Mesh(frontBrassFilletGeo, brassMat);
      fillet.position.set(0, p.plankY - 0.01, d / 2 - 0.002);
      cabinetGroup.add(fillet);

      // Overhead concealed brass lamp housing + warm emitter strip
      const housing = new Mesh(lampHousingGeo, brassMat);
      housing.position.set(0, p.lampY + 0.015, 0.14);
      cabinetGroup.add(housing);

      const emitter = new Mesh(lampEmitterGeo, lampGlowMat);
      emitter.position.set(0, p.lampY, 0.14);
      cabinetGroup.add(emitter);

      // Soft warm pool of light falling directly on the wooden plank surface
      const pool = new Mesh(warmPoolGeo, warmPoolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(0, p.surfaceY + 0.002, 0.04);
      cabinetGroup.add(pool);

      // Position overhead PointLight for this tier
      if (tierLights[idx]) {
        tierLights[idx].position.set(0, p.lampY - 0.14, 0.42);
      }
    });

    // Full-width flush bottom plinth skirt beneath lowest shelf (extends cleanly to bottom edge)
    const bottomPlank = layout.planks[layout.planks.length - 1];
    if (bottomPlank) {
      const skirtGeo = new BoxGeometry(w + 0.28, 0.44, d + 0.08);
      cabinetGeometries.push(skirtGeo);
      const skirt = new Mesh(skirtGeo, woodMat);
      skirt.userData.isWood = true;
      skirt.position.set(0, bottomPlank.plankY - 0.25, 0.02);
      cabinetGroup.add(skirt);
    }
  };

  const clearDecorAndBooks = () => {
    while (booksGroup.children.length > 0) {
      booksGroup.remove(booksGroup.children[0]);
    }
    while (decorGroup.children.length > 0) {
      decorGroup.remove(decorGroup.children[0]);
    }
    for (const rig of bookRigs) {
      for (const g of rig.geometries) g.dispose();
      rig.frontMat.dispose();
      rig.spineMat.dispose();
      rig.backMat.dispose();
    }
    bookRigs = [];
    for (const d of decorDisposables) d.dispose();
    decorDisposables.length = 0;
    pickTargets = [];
  };

  const buildBookRig = (book: Bookshelf3DSceneBook, slot: ShelfBookSlot): BookMeshRig => {
    const { width: w, height: h, thickness: t } = slot.dims;
    const boardThick = 0.024;
    const overhang = 0.026;
    const pageW = w - overhang * 1.25;
    const pageH = h - overhang * 2;
    const pageT = Math.max(0.08, t - boardThick * 2);

    const bundle = coverCache.getOrCreate({
      bookId: book.id,
      title: book.title,
      author: book.author,
      format: book.format,
      coverUrl: book.coverUrl,
      onImageReady: () => {
        // Hot-swap texture once async image finishes decoding and wake renderer
        frontMat.map = bundle.frontMap;
        frontMat.needsUpdate = true;
        invalidate();
      },
    });

    const frontMat = new MeshPhysicalMaterial({
      map: bundle.frontMap,
      roughness: bundle.hasCustomImage ? 0.36 : 0.62,
      metalness: 0.03,
      clearcoat: bundle.hasCustomImage ? 0.32 : 0.12,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.78,
    });
    const spineMat = new MeshStandardMaterial({
      map: bundle.spineMap,
      roughness: 0.68,
      metalness: 0.04,
      envMapIntensity: 0.62,
    });
    const backMat = new MeshStandardMaterial({
      color: bundle.backColor,
      roughness: 0.76,
      metalness: 0.03,
      envMapIntensity: 0.55,
    });
    const pageEdgesMat = materials.get('pageEdges');
    const endpaperMat = materials.get('endpaper');
    const silkMat = materials.get('vermilionSilk');

    const root = new Group();
    root.position.set(slot.x, slot.y, slot.z);
    root.rotation.set(0, slot.restingYaw, 0);
    root.userData.bookId = book.id;

    const geometries: Array<{ dispose: () => void }> = [];

    // 1. Recessed Inner Page Block (with realistic hardcover overhang & stacked page-edge texture)
    const pageGeo = new BoxGeometry(pageW, pageH, pageT);
    geometries.push(pageGeo);
    const pageBlock = new Mesh(pageGeo, [
      pageEdgesMat, // +x right fore-edge
      endpaperMat, // -x spine interior
      pageEdgesMat, // +y top page edge
      pageEdgesMat, // -y bottom page edge
      endpaperMat, // +z front first page (revealed on unfold!)
      endpaperMat, // -z back endpaper
    ]);
    pageBlock.position.set(-overhang * 0.15, 0, 0);
    pageBlock.userData.bookId = book.id;
    root.add(pageBlock);

    // 2. Back Hardcover Board
    const backBoardGeo = new BoxGeometry(w, h, boardThick);
    geometries.push(backBoardGeo);
    const backBoard = new Mesh(backBoardGeo, backMat);
    backBoard.position.set(0, 0, -(pageT / 2 + boardThick / 2));
    backBoard.userData.bookId = book.id;
    root.add(backBoard);

    // 3. Curved Fine-Press Spine (smooth half-cylinder along left edge, zero boxy seams)
    const spineRadius = t / 2;
    const spineGeo = new CylinderGeometry(
      spineRadius,
      spineRadius,
      h,
      18,
      1,
      false,
      Math.PI,
      Math.PI,
    );
    geometries.push(spineGeo);
    const spineMesh = new Mesh(spineGeo, spineMat);
    spineMesh.position.set(-w / 2 + 0.008, 0, 0);
    spineMesh.scale.set(0.65, 1, 1);
    spineMesh.userData.bookId = book.id;
    root.add(spineMesh);

    // 4. Hinged Front Cover Pivot (rotates around left spine axis during 260ms cover-open unfold)
    const frontCoverPivot = new Group();
    frontCoverPivot.position.set(-w / 2, 0, pageT / 2 + boardThick / 2);

    const frontBoardGeo = new BoxGeometry(w, h, boardThick);
    geometries.push(frontBoardGeo);
    const frontBoard = new Mesh(frontBoardGeo, [
      backMat, // +x edge
      backMat, // -x hinge
      backMat, // +y top edge
      backMat, // -y bottom edge
      frontMat, // +z crisp high-res front artwork
      endpaperMat, // -z cream cotton inside endpaper
    ]);
    frontBoard.position.set(w / 2, 0, 0);
    frontBoard.userData.bookId = book.id;
    frontCoverPivot.add(frontBoard);
    root.add(frontCoverPivot);

    // 5. 3D Vermilion Silk Bookmark Ribbon on actively-read books
    if (slot.hasRibbon) {
      const ribbon = new Mesh(ribbonGeo, silkMat);
      ribbon.position.set(w * 0.28, h / 2 - 0.004, pageT / 2 + boardThick + 0.006);
      ribbon.rotation.x = -0.04;
      ribbon.userData.bookId = book.id;
      frontCoverPivot.add(ribbon);
      // Adjust ribbon X relative to frontCoverPivot (whose origin is at -w/2)
      ribbon.position.x = w * 0.78;
      ribbon.position.z = boardThick / 2 + 0.005;
    }

    // 6. Grounded Soft Contact Shadow Plane resting on the wooden shelf plank
    const shadowGeo = new PlaneGeometry(w * 1.24, t * 2.4);
    geometries.push(shadowGeo);
    const shadowPlane = new Mesh(shadowGeo, contactShadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(slot.x, slot.y - h / 2 - 0.001, slot.z + 0.02);
    decorGroup.add(shadowPlane);

    booksGroup.add(root);
    pickTargets.push(frontBoard, backBoard, spineMesh, pageBlock);

    return {
      bookId: book.id,
      slot,
      root,
      frontCoverPivot,
      frontMat,
      spineMat,
      backMat,
      shadowPlane,
      hoverOffset: 0,
      geometries,
    };
  };

  const buildBrassBookend = (be: ShelfBrassBookendSlot) => {
    // Architectural museum-grade L-shaped brushed brass bookend with stepped monolith counterweight
    const brassMat = materials.get('brushedBrass');
    const g = new Group();
    g.position.set(be.x, be.y, be.z);

    const baseGeo = new BoxGeometry(0.24, 0.026, 0.36);
    const plateGeo = new BoxGeometry(0.036, 0.56, 0.34);
    const bevelTopGeo = new BoxGeometry(0.036, 0.036, 0.34);
    const stepBlockGeo = new BoxGeometry(0.11, 0.26, 0.26);
    const accentBlockGeo = new BoxGeometry(0.06, 0.14, 0.22);
    const shadowGeo = new PlaneGeometry(0.38, 0.46);
    decorDisposables.push(baseGeo, plateGeo, bevelTopGeo, stepBlockGeo, accentBlockGeo, shadowGeo);

    const dir = be.side === 'right' ? 1 : -1;

    const base = new Mesh(baseGeo, brassMat);
    base.position.set(dir * 0.1, 0.013, 0);
    g.add(base);

    const plate = new Mesh(plateGeo, brassMat);
    plate.position.set(0, 0.28, 0);
    g.add(plate);

    // Subtle chamfered crown strip along top edge of vertical brass plate
    const bevelTop = new Mesh(bevelTopGeo, brassMat);
    bevelTop.position.set(dir * 0.008, 0.56, 0);
    bevelTop.rotation.z = dir * -0.35;
    g.add(bevelTop);

    // Stepped architectural brass buttress blocks supporting the upright plate
    const stepBlock = new Mesh(stepBlockGeo, brassMat);
    stepBlock.position.set(dir * 0.072, 0.145, 0);
    g.add(stepBlock);

    const accentBlock = new Mesh(accentBlockGeo, brassMat);
    accentBlock.position.set(dir * 0.145, 0.085, 0);
    g.add(accentBlock);

    const shadow = new Mesh(shadowGeo, contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(dir * 0.07, 0.003, 0.01);
    g.add(shadow);

    decorGroup.add(g);
  };

  const buildAddSlot = (slot: ShelfAddBookSlot) => {
    const isDark = activeTheme === 'ink-night';
    const accentHex =
      activeTheme === 'clear' ? '#7BB6E6' : activeTheme === 'ink-night' ? '#D9A95B' : '#E2BE78';
    const brassMat = materials.get('brushedBrass');

    const tex = createAddSlotPlaqueTexture(slot.label, isDark, accentHex);
    const plaqueMat = new MeshPhysicalMaterial({
      map: tex,
      transparent: true,
      opacity: isDark ? 0.9 : 0.88,
      roughness: 0.28,
      metalness: 0.08,
      side: DoubleSide,
      envMapIntensity: 0.9,
    });
    decorDisposables.push(tex, plaqueMat);

    const group = new Group();
    group.position.set(slot.x, slot.y, slot.z);
    group.userData.addSlotId = slot.id;

    // Delicate brushed-brass easel tray resting on the wooden plank
    const trayGeo = new BoxGeometry(0.68, 0.032, 0.16);
    const plaqueGeo = new PlaneGeometry(0.76, 1.08);
    const shadowGeo = new PlaneGeometry(0.86, 0.3);
    decorDisposables.push(trayGeo, plaqueGeo, shadowGeo);

    const tray = new Mesh(trayGeo, brassMat);
    tray.position.set(0, -0.605, 0);
    tray.userData.addSlotId = slot.id;
    group.add(tray);

    const plaque = new Mesh(plaqueGeo, plaqueMat);
    plaque.position.set(0, -0.02, 0.01);
    plaque.rotation.x = -0.06;
    plaque.userData.addSlotId = slot.id;
    group.add(plaque);

    const shadow = new Mesh(shadowGeo, contactShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, -0.618, 0.01);
    group.add(shadow);

    decorGroup.add(group);
    pickTargets.push(plaque, tray);
  };

  const rebuildSceneContents = () => {
    layout = computeBookshelf3DLayout({
      books: currentBooks,
      viewportWidth,
      pageIndex: currentPageIndex,
    });

    buildCabinet();
    clearDecorAndBooks();

    const activeIds = new Set(currentBooks.map((b) => b.id));
    coverCache.pruneExcept(activeIds);

    const bookMap = new Map(currentBooks.map((b) => [b.id, b]));
    for (const slot of layout.books) {
      const book = bookMap.get(slot.bookId);
      if (book) {
        bookRigs.push(buildBookRig(book, slot));
      }
    }

    for (const be of layout.bookends) {
      buildBrassBookend(be);
    }

    for (const addSlot of layout.addSlots) {
      buildAddSlot(addSlot);
    }

    // If inspected book disappeared (deleted/filtered out), reset inspect cleanly
    if (inspectingBookId && !bookRigs.some((r) => r.bookId === inspectingBookId)) {
      inspectingBookId = null;
      isUnfolding = false;
      pendingUnfoldCallback = null;
      inspectState = createInitialInspectState();
    }

    updateCameraFraming();
    applyThemeLighting(activeTheme);
    invalidate();
  };

  const getBaseCameraDistance = (): number => {
    const aspect = Math.max(0.65, viewportWidth / Math.max(1, viewportHeight));
    const vFovRad = (camera.fov * Math.PI) / 180;
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);

    // Tight architectural alcove framing so walnut pilasters & cornice fill the viewport cleanly
    const neededH = (layout.cabinetHeight * 0.49) / Math.tan(vFovRad / 2);
    const neededW = (layout.cabinetWidth * 0.495) / Math.tan(hFovRad / 2);
    return Math.max(neededH, neededW) + layout.cabinetDepth * 0.48;
  };

  const updateCameraFraming = () => {
    const aspect = Math.max(0.65, viewportWidth / Math.max(1, viewportHeight));
    camera.aspect = aspect;
    const baseDist = getBaseCameraDistance();
    camera.position.set(0, -0.02, baseDist - inspectTransitionCameraZ);
    camera.lookAt(0, -0.1, 0);
    camera.updateProjectionMatrix();
  };

  const extractHitInfo = (
    hit: Intersection | null,
  ): { bookId?: string; addSlotId?: string } => {
    let node: Object3D | null = hit?.object ?? null;
    while (node) {
      if (typeof node.userData?.bookId === 'string') {
        return { bookId: node.userData.bookId };
      }
      if (typeof node.userData?.addSlotId === 'string') {
        return { addSlotId: node.userData.addSlotId };
      }
      node = node.parent;
    }
    return {};
  };

  rebuildSceneContents();

  return {
    scene,
    camera,
    getPickTargets: () => pickTargets,
    getLayoutSnapshot: () => layout,
    syncBooks: (books, pageIndex) => {
      currentBooks = books;
      currentPageIndex = pageIndex;
      rebuildSceneContents();
    },
    setInspectBook: (bookId) => {
      if (inspectingBookId === bookId) return;
      inspectingBookId = bookId;
      isUnfolding = false;
      pendingUnfoldCallback = null;
      if (bookId) {
        inspectState = createInitialInspectState();
      } else {
        inspectState = {
          ...inspectState,
          targetYaw: 0,
          targetPitch: 0,
        };
      }
      invalidate();
    },
    triggerUnfold: (onComplete) => {
      if (!inspectingBookId) {
        onComplete();
        return;
      }
      isUnfolding = true;
      pendingUnfoldCallback = onComplete;
      invalidate();
    },
    onResize: (width, height) => {
      const prevCols = layout.columns;
      viewportWidth = Math.max(1, width);
      viewportHeight = Math.max(1, height);
      const nextLayout = computeBookshelf3DLayout({
        books: currentBooks,
        viewportWidth,
        pageIndex: currentPageIndex,
      });
      if (nextLayout.columns !== prevCols) {
        rebuildSceneContents();
      } else {
        updateCameraFraming();
      }
    },
    onThemeChange: (nextTheme) => {
      activeTheme = nextTheme;
      // Rebuild add-slot plaques so their tint harmonizes with the new theme
      rebuildSceneContents();
    },
    onHover: (hit) => {
      const info = extractHitInfo(hit);
      const nextHover = info.bookId ?? null;
      if (nextHover !== hoveredBookId) {
        hoveredBookId = nextHover;
        invalidate();
      }
    },
    onPick: (hit) => {
      const info = extractHitInfo(hit);
      if (info.bookId) {
        onSelectBook(info.bookId);
        return;
      }
      if (info.addSlotId) {
        onSelectAddSlot();
        return;
      }
      if (inspectingBookId && onDismissInspect) {
        onDismissInspect();
      }
    },
    onLongPressPick: (hit) => {
      const info = extractHitInfo(hit);
      if (info.bookId) {
        onSelectBook(info.bookId);
      }
    },
    onDragDelta: (dx, dy) => {
      if (!inspectingBookId || isUnfolding) return;
      inspectState = applyInspectDragDelta(inspectState, dx, dy);
      invalidate();
    },
    update: ({ dtSeconds, parallaxX, parallaxY }) => {
      let needsMore = false;
      const isInspectActive = Boolean(inspectingBookId);

      // Step damped inspect / drag-rotate / 260ms cover-unfold kinematics
      const kin = stepBookInspectKinematics({
        state: inspectState,
        isInspecting: isInspectActive,
        isUnfolding,
        dtSeconds,
        unfoldDurationSeconds: 0.26,
      });
      inspectState = kin.next;
      if (!kin.settled) {
        needsMore = true;
      }

      if (kin.unfoldCompleted && pendingUnfoldCallback) {
        const cb = pendingUnfoldCallback;
        pendingUnfoldCallback = null;
        isUnfolding = false;
        cb();
      }

      const pull = inspectState.pullProgress;
      const unfold = inspectState.unfoldProgress;

      // Subtle touch/mouse parallax on the cabinet when browsing; damp out when inspecting
      const parallaxScale = 1 - pull * 0.85;
      rootGroup.rotation.y = parallaxX * 0.085 * parallaxScale;
      rootGroup.rotation.x = parallaxY * 0.045 * parallaxScale;

      // Smooth camera zoom-in during inspect & 260ms cover unfold push-into-page
      const targetCamPush = pull * 0.92 + unfold * 1.45;
      if (Math.abs(targetCamPush - inspectTransitionCameraZ) > 0.002) {
        inspectTransitionCameraZ += (targetCamPush - inspectTransitionCameraZ) * (1 - Math.exp(-10 * dtSeconds));
        needsMore = true;
      } else {
        inspectTransitionCameraZ = targetCamPush;
      }
      updateCameraFraming();

      // Illuminate inspected cover with warm raking key light so matte finish & foil catch sheen
      inspectKeyLight.intensity = pull * 1.55;

      // Update each book rig
      const baseDist = getBaseCameraDistance();
      const inspectTargetZ = Math.min(baseDist * 0.44, 2.55);
      const hoverEase = 1 - Math.exp(-11 * dtSeconds);

      for (const rig of bookRigs) {
        const isTarget = rig.bookId === inspectingBookId;
        const targetHover = !isInspectActive && hoveredBookId === rig.bookId ? 0.16 : 0;

        if (Math.abs(targetHover - rig.hoverOffset) > 0.0015) {
          rig.hoverOffset += (targetHover - rig.hoverOffset) * hoverEase;
          needsMore = true;
        } else {
          rig.hoverOffset = targetHover;
        }

        if (isTarget) {
          // Smoothly glide book from shelf slot out to front-center inspect stage
          const targetX = unfold * 0.16;
          const targetY = -0.16;
          const curX = rig.slot.x + (targetX - rig.slot.x) * pull;
          const curY = rig.slot.y + (targetY - rig.slot.y) * pull;
          const curZ = rig.slot.z + (inspectTargetZ - rig.slot.z) * pull + unfold * 0.48;
          const scale = 1 + pull * 0.42 + unfold * 0.18;

          rig.root.position.set(curX, curY, curZ);
          rig.root.scale.setScalar(scale);

          const baseYaw = rig.slot.restingYaw * (1 - pull);
          rig.root.rotation.set(
            inspectState.currentPitch * pull,
            baseYaw + inspectState.currentYaw * pull,
            0,
          );

          // 3D front cover swings open around left spine hinge (~120 deg) on unfold!
          const easedUnfold = 1 - Math.pow(1 - unfold, 3);
          rig.frontCoverPivot.rotation.y = -easedUnfold * 2.12;

          // Fade shelf shadow smoothly as book lifts off the plank
          rig.shadowPlane.visible = pull < 0.85;
        } else {
          // Non-selected books gently recede slightly when another book is inspected
          const recedeZ = -pull * 0.18;
          rig.root.position.set(rig.slot.x, rig.slot.y, rig.slot.z + rig.hoverOffset + recedeZ);
          rig.root.scale.setScalar(1);
          rig.root.rotation.set(0, rig.slot.restingYaw, 0);
          rig.frontCoverPivot.rotation.y = 0;
          rig.shadowPlane.visible = true;
        }
      }

      return needsMore;
    },
    dispose: () => {
      clearCabinet();
      clearDecorAndBooks();
      coverCache.dispose();
      ribbonGeo.dispose();
      contactShadowTex.dispose();
      contactShadowMat.dispose();
      warmPoolTex.dispose();
      warmPoolMat.dispose();
      lampGlowMat.dispose();
      if (backboardTex) {
        backboardTex.dispose();
        backboardTex = null;
      }
      if (backboardMat) {
        backboardMat.dispose();
        backboardMat = null;
      }
    },
  };
}
