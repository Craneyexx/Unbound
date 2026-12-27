/**
 * BookInspect3DScene — Focused Single-Book 3D Pull-Out Inspection & Hinged Cover-Unfold Stage.
 *
 * Uses Stage 6A's single shared WebGLRenderer (`SanctuaryEngine`) strictly for the hero physical
 * hardcover book (never low-poly furniture):
 * - Smooth spring pull-out entrance from shelf rest pose to gallery showcase angle
 * - Interactive touch/mouse 3D rotation with inertial damping to admire cover sheen, curved spine,
 *   stacked cream page edges & vermilion silk ribbon
 * - 3-stage hinged front-cover unfold (`0 -> -148deg`) + luminous page push-in into the reader
 * - Strict demand-driven rendering: settles cleanly into 0%-GPU idle sleep (`data-3d-idle="true"`)
 */

import {
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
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
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import type { BookFormat } from '@core/books/bookStore.js';
import type { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';
import type { SanctuaryViewportSceneHandle } from './SanctuaryViewport.js';
import { BookCoverTextureCache } from './BookCoverTextureCache.js';

export interface BookInspect3DInput {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  coverUrl?: string;
  hasRibbon?: boolean;
  thicknessFactor?: number;
}

export interface BookInspect3DController extends SanctuaryViewportSceneHandle {
  syncBook: (book: BookInspect3DInput) => void;
  triggerUnfold: (onComplete: () => void) => void;
}

function createSoftHaloShadowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size * 0.48);
    grad.addColorStop(0, 'rgba(8, 5, 3, 0.56)');
    grad.addColorStop(0.55, 'rgba(8, 5, 3, 0.22)');
    grad.addColorStop(1, 'rgba(8, 5, 3, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createOpeningPageTexture(title: string, author: string): CanvasTexture {
  const w = 512;
  const h = 728;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#FAF5EA');
    bg.addColorStop(0.55, '#F4ECDC');
    bg.addColorStop(1, '#EBE0CA');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle gutter spine shadow along left inner margin
    const gutter = ctx.createLinearGradient(0, 0, 56, 0);
    gutter.addColorStop(0, 'rgba(54, 38, 22, 0.22)');
    gutter.addColorStop(0.5, 'rgba(54, 38, 22, 0.06)');
    gutter.addColorStop(1, 'rgba(54, 38, 22, 0)');
    ctx.fillStyle = gutter;
    ctx.fillRect(0, 0, 56, h);

    // Refined inner press border
    ctx.strokeStyle = 'rgba(138, 108, 66, 0.26)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(42, 46, w - 84, h - 92);

    // Title & author set like a fine-press half-title page
    ctx.fillStyle = '#2B231D';
    ctx.font = '700 34px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const clipped = title.length > 14 ? `${title.slice(0, 14)}…` : title;
    ctx.fillText(clipped, w / 2 + 6, h * 0.42);

    // Delicate horizontal divider
    ctx.strokeStyle = 'rgba(189, 71, 56, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 36, h * 0.49);
    ctx.lineTo(w / 2 + 48, h * 0.49);
    ctx.stroke();

    ctx.fillStyle = 'rgba(72, 60, 48, 0.72)';
    ctx.font = '500 20px "Noto Serif SC Variable", "Noto Serif SC", "Songti SC", Georgia, serif';
    const sub = author && author !== '未知作者' ? author : '私藏卷帙';
    ctx.fillText(sub, w / 2 + 6, h * 0.55);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createRibbonGeometry(): ShapeGeometry {
  const shape = new Shape();
  const rw = 0.068;
  const rh = 0.42;
  shape.moveTo(-rw / 2, 0);
  shape.lineTo(rw / 2, 0);
  shape.lineTo(rw / 2, -rh);
  shape.lineTo(0, -rh + 0.075);
  shape.lineTo(-rw / 2, -rh);
  shape.closePath();
  return new ShapeGeometry(shape);
}

export function createBookInspect3DScene(options: {
  materials: SanctuaryMaterialLibrary;
  initialTheme: BuiltinThemeId;
  initialBook: BookInspect3DInput;
  invalidate: () => void;
}): BookInspect3DController {
  const { materials, invalidate } = options;

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1.2, 0.1, 30);
  camera.position.set(0, 0.08, 4.95);
  camera.lookAt(0, 0, 0);

  // Museum three-point gallery lighting for rich cover sheen & curved spine shading
  const hemi = new HemisphereLight(0xfff6e8, 0x3b2d22, 0.86);
  scene.add(hemi);

  const ambient = new AmbientLight(0xf6eedf, 0.42);
  scene.add(ambient);

  const keyLight = new DirectionalLight(0xfff1d6, 1.68);
  keyLight.position.set(2.8, 3.6, 4.4);
  scene.add(keyLight);

  const rimLight = new DirectionalLight(0xd4e8df, 0.72);
  rimLight.position.set(-3.4, 1.6, 2.2);
  scene.add(rimLight);

  const rakingSheen = new PointLight(0xffe6ba, 1.15, 9, 1.6);
  rakingSheen.position.set(1.6, 0.9, 3.3);
  scene.add(rakingSheen);

  const bookPivot = new Group();
  scene.add(bookPivot);

  const shadowTex = createSoftHaloShadowTexture();
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.62,
  });
  const shadowGeo = new PlaneGeometry(2.35, 1.05);
  const shadowMesh = new Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.set(0, -1.16, -0.04);
  scene.add(shadowMesh);

  const coverCache = new BookCoverTextureCache();
  const ribbonGeo = createRibbonGeometry();

  let currentBook: BookInspect3DInput = options.initialBook;
  let frontCoverPivot: Group | null = null;
  let innerPageMat: MeshStandardMaterial | null = null;
  let innerPageTex: CanvasTexture | null = null;
  let frontMat: MeshPhysicalMaterial | null = null;
  let spineMat: MeshStandardMaterial | null = null;
  let backMat: MeshStandardMaterial | null = null;
  const rigGeometries: Array<{ dispose: () => void }> = [];

  // Pull-out spring kinematics
  let curYaw = -0.78;
  let targetYaw = -0.32;
  let curPitch = 0.14;
  let targetPitch = 0.05;
  let curScale = 0.78;
  let curPosY = -0.26;
  let curPosZ = -0.45;
  let unfoldProgress = 0;
  let isUnfolding = false;
  let unfoldCallback: (() => void) | null = null;
  let unfoldCompleted = false;

  const disposeRig = () => {
    while (bookPivot.children.length > 0) {
      bookPivot.remove(bookPivot.children[0]);
    }
    for (const g of rigGeometries) g.dispose();
    rigGeometries.length = 0;
    frontMat?.dispose();
    spineMat?.dispose();
    backMat?.dispose();
    innerPageMat?.dispose();
    innerPageTex?.dispose();
    frontMat = null;
    spineMat = null;
    backMat = null;
    innerPageMat = null;
    innerPageTex = null;
    frontCoverPivot = null;
  };

  const buildBookRig = (book: BookInspect3DInput) => {
    disposeRig();

    const w = 1.46;
    const h = 2.06;
    const thickness = Math.max(0.20, Math.min(0.34, 0.22 + (book.thicknessFactor ?? 0.3) * 0.12));
    const boardThick = 0.032;
    const overhang = 0.038;
    const pageW = w - overhang * 1.25;
    const pageH = h - overhang * 2;
    const pageT = Math.max(0.11, thickness - boardThick * 2);

    const bundle = coverCache.getOrCreate({
      bookId: book.id,
      title: book.title,
      author: book.author,
      format: book.format,
      coverUrl: book.coverUrl,
      onImageReady: () => {
        if (frontMat) {
          frontMat.map = bundle.frontMap;
          frontMat.needsUpdate = true;
          invalidate();
        }
      },
    });

    frontMat = new MeshPhysicalMaterial({
      map: bundle.frontMap,
      roughness: bundle.hasCustomImage ? 0.30 : 0.56,
      metalness: 0.03,
      clearcoat: bundle.hasCustomImage ? 0.38 : 0.14,
      clearcoatRoughness: 0.28,
      envMapIntensity: 0.88,
    });
    spineMat = new MeshStandardMaterial({
      map: bundle.spineMap,
      roughness: 0.62,
      metalness: 0.04,
      envMapIntensity: 0.68,
    });
    backMat = new MeshStandardMaterial({
      color: bundle.backColor,
      roughness: 0.72,
      metalness: 0.03,
      envMapIntensity: 0.58,
    });

    innerPageTex = createOpeningPageTexture(book.title, book.author);
    innerPageMat = new MeshStandardMaterial({
      map: innerPageTex,
      roughness: 0.86,
      metalness: 0.01,
      envMapIntensity: 0.36,
    });

    const pageEdgesMat = materials.get('pageEdges');
    const endpaperMat = materials.get('endpaper');
    const silkMat = materials.get('vermilionSilk');

    // 1. Recessed Cream Page Block (front face displays the bespoke half-title opening page!)
    const pageGeo = new BoxGeometry(pageW, pageH, pageT);
    rigGeometries.push(pageGeo);
    const pageBlock = new Mesh(pageGeo, [
      pageEdgesMat,
      endpaperMat,
      pageEdgesMat,
      pageEdgesMat,
      innerPageMat,
      endpaperMat,
    ]);
    pageBlock.position.set(-overhang * 0.18, 0, 0);
    bookPivot.add(pageBlock);

    // 2. Back Hardcover Board
    const backBoardGeo = new BoxGeometry(w, h, boardThick);
    rigGeometries.push(backBoardGeo);
    const backBoard = new Mesh(backBoardGeo, backMat);
    backBoard.position.set(0, 0, -(pageT / 2 + boardThick / 2));
    bookPivot.add(backBoard);

    // 3. Curved Fine-Press Spine
    const spineRadius = thickness / 2;
    const spineGeo = new CylinderGeometry(
      spineRadius,
      spineRadius,
      h,
      24,
      1,
      false,
      Math.PI,
      Math.PI,
    );
    rigGeometries.push(spineGeo);
    const spineMesh = new Mesh(spineGeo, spineMat);
    spineMesh.position.set(-w / 2 + 0.01, 0, 0);
    spineMesh.scale.set(0.68, 1, 1);
    bookPivot.add(spineMesh);

    // 4. Hinged Front Cover Pivot
    const coverPivot = new Group();
    coverPivot.position.set(-w / 2, 0, pageT / 2 + boardThick / 2);

    const frontBoardGeo = new BoxGeometry(w, h, boardThick);
    rigGeometries.push(frontBoardGeo);
    const frontBoard = new Mesh(frontBoardGeo, [
      backMat,
      backMat,
      backMat,
      backMat,
      frontMat,
      endpaperMat,
    ]);
    frontBoard.position.set(w / 2, 0, 0);
    coverPivot.add(frontBoard);

    if (book.hasRibbon) {
      const ribbon = new Mesh(ribbonGeo, silkMat);
      ribbon.position.set(w * 0.80, h / 2 - 0.005, boardThick / 2 + 0.008);
      ribbon.rotation.x = -0.05;
      coverPivot.add(ribbon);
    }

    bookPivot.add(coverPivot);
    frontCoverPivot = coverPivot;
  };

  const applyThemeLighting = (themeId: BuiltinThemeId) => {
    const isDark = themeId === 'ink-night';
    const isClear = themeId === 'clear';
    hemi.intensity = isDark ? 0.72 : isClear ? 0.96 : 0.86;
    keyLight.color.setHex(isClear ? 0xfffaf2 : 0xfff0d2);
    keyLight.intensity = isDark ? 1.52 : 1.72;
    rakingSheen.color.setHex(isClear ? 0xeef6ff : 0xffe4b6);
    rakingSheen.intensity = isDark ? 1.35 : 1.05;
    shadowMat.opacity = isDark ? 0.78 : 0.48;
  };

  buildBookRig(currentBook);
  applyThemeLighting(options.initialTheme);

  const onResize = (width: number, height: number) => {
    const aspect = Math.max(0.5, width / Math.max(1, height));
    camera.aspect = aspect;
    camera.position.z = aspect < 1.05 ? 5.35 : 4.75;
    camera.updateProjectionMatrix();
  };

  const onThemeChange = (themeId: BuiltinThemeId) => {
    applyThemeLighting(themeId);
    invalidate();
  };

  const onDragDelta = (dx: number, dy: number) => {
    if (isUnfolding) return;
    targetYaw = Math.max(-1.15, Math.min(1.15, targetYaw + dx * 0.0085));
    targetPitch = Math.max(-0.34, Math.min(0.38, targetPitch + dy * 0.0045));
    invalidate();
  };

  const onFrame = ({ dtSeconds }: { dtSeconds: number }): boolean => {
    const dt = Math.min(0.05, Math.max(0.001, dtSeconds));
    const lerp = 1 - Math.exp(-10.5 * dt);
    let moving = false;

    if (isUnfolding) {
      unfoldProgress = Math.min(1, unfoldProgress + dt / 0.34);
      const eased = 1 - Math.pow(1 - unfoldProgress, 3);

      // Stage 1: Square up book cleanly & lift
      targetYaw = 0;
      targetPitch = 0;
      curYaw += (0 - curYaw) * Math.min(1, lerp * 1.4);
      curPitch += (0 - curPitch) * Math.min(1, lerp * 1.4);

      // Stage 2: Smooth hinged cover open (0 -> -148deg) revealing bespoke half-title page
      if (frontCoverPivot) {
        frontCoverPivot.rotation.y = -eased * 2.58;
      }

      // Stage 3: Gentle forward glide into the open page
      const zoomEase = Math.max(0, (unfoldProgress - 0.35) / 0.65);
      const zoomCube = zoomEase * zoomEase * (3 - 2 * zoomEase);
      curScale = 1.0 + zoomCube * 0.42;
      curPosZ = zoomCube * 1.35;
      curPosY = 0;
      shadowMat.opacity = Math.max(0, 0.55 * (1 - eased));

      if (unfoldProgress >= 1) {
        if (!unfoldCompleted) {
          unfoldCompleted = true;
          const cb = unfoldCallback;
          unfoldCallback = null;
          cb?.();
        }
        moving = false;
      } else {
        moving = true;
      }
    } else {
      curYaw += (targetYaw - curYaw) * lerp;
      curPitch += (targetPitch - curPitch) * lerp;
      curScale += (1.0 - curScale) * lerp;
      curPosY += (0 - curPosY) * lerp;
      curPosZ += (0 - curPosZ) * lerp;

      if (
        Math.abs(targetYaw - curYaw) > 0.002 ||
        Math.abs(targetPitch - curPitch) > 0.002 ||
        Math.abs(1.0 - curScale) > 0.002 ||
        Math.abs(curPosY) > 0.002 ||
        Math.abs(curPosZ) > 0.002
      ) {
        moving = true;
      }
    }

    bookPivot.rotation.set(curPitch, curYaw, 0);
    bookPivot.scale.setScalar(curScale);
    bookPivot.position.set(0, curPosY, curPosZ);
    shadowMesh.position.x = -curYaw * 0.14;
    shadowMesh.scale.set(0.95 + Math.abs(Math.sin(curYaw)) * 0.15, 1, 1);

    return moving;
  };

  return {
    scene,
    camera,
    update: onFrame,
    onResize,
    onThemeChange,
    onDragDelta,
    syncBook: (nextBook: BookInspect3DInput) => {
      if (
        nextBook.id === currentBook.id &&
        nextBook.coverUrl === currentBook.coverUrl &&
        nextBook.title === currentBook.title
      ) {
        return;
      }
      currentBook = nextBook;
      isUnfolding = false;
      unfoldProgress = 0;
      unfoldCompleted = false;
      unfoldCallback = null;
      curYaw = -0.74;
      targetYaw = -0.32;
      curPitch = 0.12;
      targetPitch = 0.05;
      curScale = 0.8;
      curPosY = -0.22;
      curPosZ = -0.38;
      buildBookRig(nextBook);
      invalidate();
    },
    triggerUnfold: (onComplete: () => void) => {
      if (isUnfolding) return;
      isUnfolding = true;
      unfoldProgress = 0;
      unfoldCompleted = false;
      unfoldCallback = onComplete;
      invalidate();
    },
    dispose: () => {
      disposeRig();
      coverCache.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      ribbonGeo.dispose();
    },
  };
}
