/**
 * TriRealmOrbScene (Stage 6E Upgraded) — Full 3D Tri-Realm Material Orb Turntable Sanctuary.
 *
 * Sculpted two-tier wood & brushed-brass gallery dais showcasing three beveled museum-grade PBR orbs:
 *   1. 柔雾 (paper)     — Mutton-fat warm jade PBR orb (羊脂暖玉) + fine gold halo ring
 *   2. 清朗 (clear)     — Azure sky-glaze PBR orb (天青琉璃) + silver-white orbital star ring
 *   3. 墨夜 (ink-night) — Matte obsidian PBR orb (黑曜石) + dual gilt star-track orbital rings
 *
 * Stage 6E upgrades:
 * - True circular turntable orbit: selected orb glides smoothly along the shortest arc to the
 *   front-center pedestal, micro-lifts, rotates half a turn (`+pi`), and radiates theme aura light.
 * - Supports both horizontal finger swipe (`onSwipePreview` / `onSwipeEnd`) and direct Raycasting tap.
 * - Strict demand-driven convergence (returns `false` once settled -> engine sleeps at 0% GPU).
 */

import {
  AmbientLight,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  SphereGeometry,
  TorusGeometry,
  type Intersection,
  type Object3D,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import {
  computeOrbCarouselPose,
  getTriRealmTargetAngle,
  stepCarouselAngle,
  stepTriRealmBySwipe,
  TRI_REALM_ORBS,
  TRI_REALM_ORDER,
} from '@core/theme/settingsSanctuaryLogic.js';
import type { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';
import type { SanctuaryViewportSceneHandle } from './SanctuaryViewport.js';

interface OrbRig {
  id: BuiltinThemeId;
  index: number;
  pivot: Group;
  orb: Mesh;
  ring: Mesh;
  innerRing?: Mesh;
  starBead?: Mesh;
  pedestal: Mesh;
  hoverLift: number;
  spinTarget: number;
  spinCurrent: number;
}

export function createTriRealmSanctuaryScene(options: {
  materials: SanctuaryMaterialLibrary;
  initialTheme: BuiltinThemeId;
  onSelectRealm: (id: BuiltinThemeId) => void;
}): SanctuaryViewportSceneHandle {
  const { materials, initialTheme, onSelectRealm } = options;

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 2.1, 0.1, 30);
  camera.position.set(0, 1.56, 6.2);
  camera.lookAt(0, 0.06, 0);

  const stageGroup = new Group();
  scene.add(stageGroup);

  // Museum three-point warm lighting + center thematic aura spot
  const hemi = new HemisphereLight(0xfffaf0, 0xb8a890, 0.9);
  scene.add(hemi);

  const ambient = new AmbientLight(0xf6efe4, 0.36);
  scene.add(ambient);

  const keyLight = new DirectionalLight(0xfff4df, 1.52);
  keyLight.position.set(3.2, 6.4, 4.8);
  scene.add(keyLight);

  const rimLight = new DirectionalLight(0xbad6f0, 0.78);
  rimLight.position.set(-4.6, 3.4, -3.4);
  scene.add(rimLight);

  const centerAuraLight = new PointLight(TRI_REALM_ORBS[initialTheme].auraHex, 0.85, 8.5, 1.7);
  centerAuraLight.position.set(0, 1.55, 1.9);
  scene.add(centerAuraLight);

  // Sculpted two-tier wooden gallery plinth with beveled brushed-brass inlay rails
  const plinthUpperGeo = new CylinderGeometry(2.58, 2.74, 0.14, 56);
  const plinthBaseGeo = new CylinderGeometry(2.74, 2.9, 0.08, 56);
  const plinthMat = materials.get('whiteOak');
  const plinthUpper = new Mesh(plinthUpperGeo, plinthMat);
  plinthUpper.position.set(0, -0.74, 0);
  stageGroup.add(plinthUpper);

  const plinthBase = new Mesh(plinthBaseGeo, materials.get('walnut'));
  plinthBase.position.set(0, -0.84, 0);
  stageGroup.add(plinthBase);

  const brassMat = materials.get('brushedBrass');
  const outerRailGeo = new TorusGeometry(2.6, 0.024, 16, 72);
  const outerRail = new Mesh(outerRailGeo, brassMat);
  outerRail.rotation.x = Math.PI / 2;
  outerRail.position.set(0, -0.67, 0);
  stageGroup.add(outerRail);

  const innerRailGeo = new TorusGeometry(1.78, 0.012, 12, 64);
  const innerRail = new Mesh(innerRailGeo, brassMat);
  innerRail.rotation.x = Math.PI / 2;
  innerRail.position.set(0, -0.665, 0);
  stageGroup.add(innerRail);

  // Subtle translucent aura disc beneath the front-center focus station
  const auraDiscGeo = new CircleGeometry(0.84, 48);
  const auraDiscMat = new MeshBasicMaterial({
    color: TRI_REALM_ORBS[initialTheme].auraHex,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  const auraDisc = new Mesh(auraDiscGeo, auraDiscMat);
  auraDisc.rotation.x = -Math.PI / 2;
  auraDisc.position.set(0, -0.662, 0.66);
  stageGroup.add(auraDisc);

  // Shared high-resolution geometries (smooth normals, crisp sculptural bevels)
  const orbGeo = new SphereGeometry(0.55, 48, 36);
  const ringGeo = new TorusGeometry(0.75, 0.018, 16, 72);
  const innerRingGeo = new TorusGeometry(0.67, 0.011, 12, 60);
  const starBeadGeo = new SphereGeometry(0.042, 16, 12);
  const pedGeo = new CylinderGeometry(0.36, 0.44, 0.11, 36);

  const silverRingMat = new MeshStandardMaterial({
    color: 0xe2ecf7,
    roughness: 0.2,
    metalness: 0.88,
    envMapIntensity: 1.4,
  });

  const ringMats: Record<BuiltinThemeId, MeshStandardMaterial> = {
    paper: brassMat,
    clear: silverRingMat,
    'ink-night': brassMat,
  };

  const orbMats: Record<BuiltinThemeId, ReturnType<SanctuaryMaterialLibrary['get']>> = {
    paper: materials.get('muttonFatJade'),
    clear: materials.get('skyGlaze'),
    'ink-night': materials.get('obsidian'),
  };

  let activeTheme: BuiltinThemeId = initialTheme;
  let hoveredId: BuiltinThemeId | null = null;
  let carouselCurrentAngle = getTriRealmTargetAngle(initialTheme);
  let carouselTargetAngle = carouselCurrentAngle;
  let dragOffsetRad = 0;
  let isSwiping = false;
  let currentAuraOpacity = 0.18;

  const rigs: OrbRig[] = TRI_REALM_ORDER.map((id, index) => {
    const pivot = new Group();

    const orb = new Mesh(orbGeo, orbMats[id]);
    orb.userData.realmId = id;
    pivot.add(orb);

    const ring = new Mesh(ringGeo, ringMats[id]);
    ring.rotation.x = Math.PI * 0.42;
    ring.rotation.y = index === 1 ? -0.18 : index === 0 ? 0.24 : -0.26;
    ring.userData.realmId = id;
    pivot.add(ring);

    let innerRing: Mesh | undefined;
    let starBead: Mesh | undefined;

    if (id === 'ink-night') {
      // Secondary crossed gilt star-track ring for Obsidian darkroom celestial relief
      innerRing = new Mesh(innerRingGeo, brassMat);
      innerRing.rotation.x = Math.PI * 0.56;
      innerRing.rotation.y = 0.48;
      innerRing.userData.realmId = id;
      pivot.add(innerRing);
    }

    if (id === 'clear' || id === 'ink-night') {
      starBead = new Mesh(starBeadGeo, id === 'clear' ? silverRingMat : brassMat);
      starBead.position.set(0.75, 0, 0);
      starBead.userData.realmId = id;
      ring.add(starBead);
    }

    const pedestal = new Mesh(pedGeo, brassMat);
    pedestal.userData.realmId = id;

    stageGroup.add(pedestal);
    stageGroup.add(pivot);

    const pose = computeOrbCarouselPose(index, carouselCurrentAngle);
    pivot.position.set(pose.x, pose.y, pose.z);
    pivot.scale.setScalar(pose.scale);
    pedestal.position.set(pose.x, -0.62, pose.z);
    pedestal.scale.setScalar(0.84 + pose.frontness * 0.2);

    const selected = id === activeTheme;
    return {
      id,
      index,
      pivot,
      orb,
      ring,
      innerRing,
      starBead,
      pedestal,
      hoverLift: 0,
      spinTarget: selected ? Math.PI * 0.25 : 0,
      spinCurrent: selected ? Math.PI * 0.25 : 0,
    };
  });

  const pickTargets: Object3D[] = [];
  for (const rig of rigs) {
    pickTargets.push(rig.orb, rig.ring, rig.pedestal);
    if (rig.innerRing) pickTargets.push(rig.innerRing);
  }

  const applyThemeLighting = (themeId: BuiltinThemeId) => {
    const isDark = themeId === 'ink-night';
    const isClear = themeId === 'clear';
    const auraHex = TRI_REALM_ORBS[themeId].auraHex;

    plinthUpper.material = isDark
      ? materials.get('walnut')
      : isClear
        ? materials.get('mapleWood')
        : materials.get('whiteOak');
    plinthBase.material = isDark ? materials.get('walnut') : materials.get('warmWalnut');

    hemi.color.setHex(isDark ? 0xd9d2c4 : isClear ? 0xf6fbff : 0xfffaf0);
    hemi.groundColor.setHex(isDark ? 0x131922 : isClear ? 0xb4cadf : 0xc9bc9e);
    hemi.intensity = isDark ? 0.72 : 0.94;
    ambient.intensity = isDark ? 0.38 : 0.35;

    keyLight.color.setHex(isDark ? 0xffebb8 : isClear ? 0xf8fbff : 0xfff5e0);
    keyLight.intensity = isDark ? 1.66 : 1.5;
    rimLight.color.setHex(isDark ? 0x7ed1b2 : isClear ? 0x8cc4f2 : 0xc6e2d6);
    rimLight.intensity = isDark ? 1.0 : 0.76;

    centerAuraLight.color.setHex(auraHex);
    centerAuraLight.intensity = isDark ? 1.2 : isClear ? 0.72 : 0.68;
    auraDiscMat.color.setHex(auraHex);
  };

  applyThemeLighting(activeTheme);

  const extractRealmId = (hit: Intersection | null): BuiltinThemeId | null => {
    let node: Object3D | null = hit?.object ?? null;
    while (node) {
      const id = node.userData?.realmId as BuiltinThemeId | undefined;
      if (id && TRI_REALM_ORDER.includes(id)) return id;
      node = node.parent;
    }
    return null;
  };

  const triggerRealmFocus = (nextTheme: BuiltinThemeId) => {
    activeTheme = nextTheme;
    carouselTargetAngle = getTriRealmTargetAngle(nextTheme);
    const selectedRig = rigs.find((r) => r.id === nextTheme);
    if (selectedRig) {
      // Graceful half-turn rotation when newly centered
      selectedRig.spinTarget += Math.PI;
    }
    applyThemeLighting(nextTheme);
  };

  return {
    scene,
    camera,
    getPickTargets: () => pickTargets,
    onResize: (width, height) => {
      const aspect = Math.max(0.6, width / Math.max(1, height));
      camera.aspect = aspect;
      const dist = aspect < 1.85 ? 6.8 + (1.85 - aspect) * 1.35 : 5.95;
      camera.position.set(0, 1.5, dist);
      camera.lookAt(0, 0.05, 0.14);
      camera.updateProjectionMatrix();
    },
    onThemeChange: (nextTheme) => {
      if (activeTheme !== nextTheme) {
        triggerRealmFocus(nextTheme);
      } else {
        applyThemeLighting(nextTheme);
      }
    },
    onHover: (hit) => {
      hoveredId = extractRealmId(hit);
    },
    onSwipePreview: (totalDx) => {
      isSwiping = true;
      // Dragging left (negative dx) rotates carousel clockwise toward next orb
      dragOffsetRad = Math.max(-1.45, Math.min(1.45, -totalDx * 0.0085));
    },
    onSwipeEnd: (totalDx, cancelled) => {
      isSwiping = false;
      // Fold visual drag angle into current angle so release springs cleanly from finger position
      carouselCurrentAngle += dragOffsetRad;
      dragOffsetRad = 0;
      if (!cancelled) {
        const nextTheme = stepTriRealmBySwipe(activeTheme, totalDx, 28);
        if (nextTheme !== activeTheme) {
          onSelectRealm(nextTheme);
        }
      }
    },
    onPick: (hit) => {
      const id = extractRealmId(hit);
      if (id) {
        const rig = rigs.find((r) => r.id === id);
        if (rig && id === activeTheme) {
          rig.spinTarget += Math.PI * 0.5;
        }
        onSelectRealm(id);
      }
    },
    update: ({ dtSeconds, parallaxX, parallaxY }) => {
      const ease = 1 - Math.exp(-8.8 * dtSeconds);
      const spinEase = 1 - Math.exp(-5.4 * dtSeconds);
      let needsMore = false;

      // Subtle touch/mouse parallax tilt on the gallery plinth
      stageGroup.rotation.y = parallaxX * 0.14;
      stageGroup.rotation.x = parallaxY * 0.065;

      let effectiveAngle: number;
      if (isSwiping) {
        effectiveAngle = carouselCurrentAngle + dragOffsetRad;
        needsMore = true;
      } else {
        const angleStep = stepCarouselAngle(carouselCurrentAngle, carouselTargetAngle, dtSeconds, 9.0, 0.0012);
        carouselCurrentAngle = angleStep.angle;
        effectiveAngle = carouselCurrentAngle;
        if (!angleStep.settled) {
          needsMore = true;
        }
      }

      // Gently breathe aura disc opacity toward active theme intensity
      const targetAuraOpacity = activeTheme === 'ink-night' ? 0.28 : 0.17;
      currentAuraOpacity += (targetAuraOpacity - currentAuraOpacity) * ease;
      if (Math.abs(targetAuraOpacity - currentAuraOpacity) > 0.002) {
        needsMore = true;
      } else {
        currentAuraOpacity = targetAuraOpacity;
      }
      auraDiscMat.opacity = currentAuraOpacity;

      for (const rig of rigs) {
        const pose = computeOrbCarouselPose(rig.index, effectiveAngle, 1.88, 0.66);
        const isHovered = rig.id === hoveredId && rig.id !== activeTheme;
        const targetHoverLift = isHovered ? 0.09 : 0;
        rig.hoverLift += (targetHoverLift - rig.hoverLift) * ease;
        rig.spinCurrent += (rig.spinTarget - rig.spinCurrent) * spinEase;

        if (
          Math.abs(targetHoverLift - rig.hoverLift) > 0.001 ||
          Math.abs(rig.spinTarget - rig.spinCurrent) > 0.0025
        ) {
          needsMore = true;
        } else {
          rig.hoverLift = targetHoverLift;
          rig.spinCurrent = rig.spinTarget;
        }

        rig.pivot.position.set(pose.x, pose.y + rig.hoverLift, pose.z);
        rig.pivot.scale.setScalar(pose.scale);
        rig.orb.rotation.y = rig.spinCurrent;
        rig.ring.rotation.z = rig.spinCurrent * 0.58;
        if (rig.innerRing) {
          rig.innerRing.rotation.z = -rig.spinCurrent * 0.42;
        }

        rig.pedestal.position.set(pose.x, -0.62, pose.z);
        rig.pedestal.scale.setScalar(0.84 + pose.frontness * 0.2);
      }

      return needsMore;
    },
    dispose: () => {
      plinthUpperGeo.dispose();
      plinthBaseGeo.dispose();
      outerRailGeo.dispose();
      innerRailGeo.dispose();
      auraDiscGeo.dispose();
      auraDiscMat.dispose();
      orbGeo.dispose();
      ringGeo.dispose();
      innerRingGeo.dispose();
      starBeadGeo.dispose();
      pedGeo.dispose();
      silverRingMat.dispose();
    },
  };
}
