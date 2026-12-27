/**
 * SanctuaryEngine (Stage 6A) — Single Shared WebGLRenderer Pool & Demand-Driven Scheduler.
 *
 * Iron Rules (from AGENTS.md & docs/STAGE6_3D_SANCTUARY_SPEC.md):
 * 1. Single shared WebGLRenderer across the entire App (never spawns leaky per-tab contexts;
 *    completely avoids iOS WKWebView 8-context black-screen exhaustion).
 * 2. Strict event-driven on-demand rendering: `invalidate()` wakes up 60fps rAF ONLY during
 *    entrance transitions, touch/mouse micro-parallax, raycasting hover/tap feedback, or theme
 *    transitions; automatically cancels rAF and enters 0%-GPU idle sleep when settled.
 * 3. DPR strictly clamped to `<= 2` on mobile GPUs (e.g. OPPO A72 Dimensity 720 WebView 91).
 * 4. Built-in Raycasting hit-testing helper, ResizeObserver sizing, context-loss graceful recovery,
 *    and observable runtime metrics (`window.__ubSanctuary3dMetrics`) for automated E2E gates.
 */

import {
  ACESFilmicToneMapping,
  Raycaster,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  type Camera,
  type Intersection,
  type Object3D,
  type Scene,
} from 'three';
import type { BuiltinThemeId } from '@core/theme/tokens.js';
import {
  clampSanctuaryDpr,
  clientPointToNdc,
  evaluateDemandRenderStep,
} from '@core/theme/sanctuary3dLogic.js';
import { SanctuaryMaterialLibrary } from './SanctuaryMaterials.js';

export interface SanctuaryFrameContext {
  dtSeconds: number;
  nowMs: number;
  themeId: BuiltinThemeId;
  width: number;
  height: number;
}

export interface SanctuarySceneBinding {
  id: string;
  scene: Scene;
  camera: Camera;
  /** Return `true` if another frame is needed (e.g. spring/parallax still moving), `false` once settled. */
  onFrame: (ctx: SanctuaryFrameContext) => boolean;
  onResize?: (width: number, height: number) => void;
  onThemeChange?: (themeId: BuiltinThemeId) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onIdleChange?: (idle: boolean) => void;
}

export interface Sanctuary3DMetrics {
  rendererCreatedCount: number;
  activeRendererCount: number;
  isIdle: boolean;
  activeSceneId: string | null;
  totalFramesRendered: number;
  dpr: number;
  webglSupported: boolean;
}

let cachedWebGLSupport: boolean | null = null;

/**
 * Probes WebGL availability safely without leaking an active context.
 */
export function detectSanctuaryWebGLSupport(): boolean {
  if (cachedWebGLSupport !== null) return cachedWebGLSupport;
  if (typeof document === 'undefined') {
    cachedWebGLSupport = false;
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    const gl =
      probe.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      probe.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      probe.getContext('experimental-webgl');
    if (!gl) {
      cachedWebGLSupport = false;
      return false;
    }
    try {
      const loseExt = (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context');
      loseExt?.loseContext();
    } catch {
      // Ignore cleanup error on probe canvas
    }
    cachedWebGLSupport = true;
    return true;
  } catch {
    cachedWebGLSupport = false;
    return false;
  }
}

export class SanctuaryEngine {
  private renderer: WebGLRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private hostEl: HTMLElement | null = null;
  private viewportEl: HTMLElement | null = null;
  private binding: SanctuarySceneBinding | null = null;
  private themeId: BuiltinThemeId = 'paper';

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private quietFrames = 0;
  private isIdle = true;
  private contextLost = false;
  private width = 1;
  private height = 1;
  private resizeObserver: ResizeObserver | null = null;

  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly materials = new SanctuaryMaterialLibrary();

  private rendererCreatedCount = 0;
  private totalFramesRendered = 0;

  private readonly onContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.contextLost = true;
    this.stopLoop();
    this.binding?.onContextLost?.();
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.applyEnvironmentToActiveScene();
    this.binding?.onContextRestored?.();
    this.invalidate();
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState !== 'visible') {
      this.stopLoop();
    } else if (this.binding && !this.contextLost) {
      this.invalidate();
    }
  };

  private ensureRenderer(): WebGLRenderer {
    if (this.renderer && this.canvas) {
      return this.renderer;
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'ub-sanctuary3d-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';

    const renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      throw new Error('SanctuaryEngine: WebGL context creation failed');
    }

    const dpr = clampSanctuaryDpr(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.canvas = canvas;
    this.renderer = renderer;
    this.rendererCreatedCount += 1;
    this.publishMetrics();
    return renderer;
  }

  getMaterials(): SanctuaryMaterialLibrary {
    return this.materials;
  }

  getMetrics(): Sanctuary3DMetrics {
    return {
      rendererCreatedCount: this.rendererCreatedCount,
      activeRendererCount: this.renderer ? 1 : 0,
      isIdle: this.isIdle,
      activeSceneId: this.binding?.id ?? null,
      totalFramesRendered: this.totalFramesRendered,
      dpr: this.renderer ? this.renderer.getPixelRatio() : 0,
      webglSupported: detectSanctuaryWebGLSupport(),
    };
  }

  private publishMetrics(): void {
    if (typeof window !== 'undefined') {
      (window as unknown as { __ubSanctuary3dMetrics?: Sanctuary3DMetrics }).__ubSanctuary3dMetrics =
        this.getMetrics();
    }
  }

  private setIdleState(nextIdle: boolean): void {
    if (this.isIdle === nextIdle) return;
    this.isIdle = nextIdle;
    const val = nextIdle ? 'true' : 'false';
    if (this.hostEl) {
      this.hostEl.dataset['3dIdle'] = val;
    }
    if (this.viewportEl) {
      this.viewportEl.dataset['3dIdle'] = val;
    }
    this.binding?.onIdleChange?.(nextIdle);
    this.publishMetrics();
  }

  private applyEnvironmentToActiveScene(): void {
    if (!this.renderer || !this.binding || this.contextLost) return;
    const isDark = this.themeId === 'ink-night';
    this.renderer.toneMappingExposure = isDark ? 1.18 : 1.06;
    this.binding.scene.environment = this.materials.getEnvironment(this.renderer, this.themeId);
  }

  private syncSize(): void {
    if (!this.renderer || !this.hostEl) return;
    const rect = this.hostEl.getBoundingClientRect();
    const rawW = Math.round(rect.width || this.hostEl.clientWidth || 0);
    const rawH = Math.round(rect.height || this.hostEl.clientHeight || 0);
    if (rawW <= 0 || rawH <= 0) return;
    const w = Math.max(1, rawW);
    const h = Math.max(1, rawH);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    const dpr = clampSanctuaryDpr(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.binding?.onResize?.(w, h);
    this.invalidate();
  }

  /**
   * Attaches the single shared WebGL canvas to `hostEl` and binds the active 3D scene.
   * Reuses the existing WebGLRenderer cleanly across tabs/viewports with 0 context leaks.
   */
  mount(
    hostEl: HTMLElement,
    binding: SanctuarySceneBinding,
    themeId: BuiltinThemeId,
    viewportEl?: HTMLElement | null,
  ): void {
    this.stopLoop();
    const renderer = this.ensureRenderer();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.hostEl && this.hostEl !== hostEl && this.canvas?.parentElement === this.hostEl) {
      this.hostEl.removeChild(this.canvas);
    }

    this.hostEl = hostEl;
    this.viewportEl = viewportEl ?? null;
    this.binding = binding;
    this.themeId = themeId;

    if (this.canvas && this.canvas.parentElement !== hostEl) {
      hostEl.appendChild(this.canvas);
    }

    // Force fresh sizing against the newly attached container
    this.width = 0;
    this.height = 0;
    const rect = hostEl.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width || hostEl.clientWidth || 1));
    this.height = Math.max(1, Math.round(rect.height || hostEl.clientHeight || 1));
    const dpr = clampSanctuaryDpr(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(this.width, this.height, false);

    this.applyEnvironmentToActiveScene();
    binding.onResize?.(this.width, this.height);
    binding.onThemeChange?.(themeId);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncSize());
      this.resizeObserver.observe(hostEl);
    }

    hostEl.dataset['3dIdle'] = 'false';
    if (this.viewportEl) {
      this.viewportEl.dataset['3dIdle'] = 'false';
    }
    this.isIdle = false;
    binding.onIdleChange?.(false);
    this.publishMetrics();
    this.invalidate();
  }

  /**
   * Detaches the active scene if `sceneId` matches (does NOT destroy the shared WebGLRenderer,
   * preserving instant zero-blackscreen tab switching while sleeping at 0% GPU).
   */
  unmount(sceneId: string): void {
    if (this.binding?.id !== sceneId) return;
    this.stopLoop();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.canvas && this.hostEl && this.canvas.parentElement === this.hostEl) {
      this.hostEl.removeChild(this.canvas);
    }
    this.binding = null;
    this.hostEl = null;
    this.viewportEl = null;
    this.setIdleState(true);
    this.publishMetrics();
  }

  setTheme(themeId: BuiltinThemeId): void {
    if (this.themeId === themeId) return;
    this.themeId = themeId;
    this.applyEnvironmentToActiveScene();
    this.binding?.onThemeChange?.(themeId);
    this.invalidate();
  }

  /**
   * Wakes the on-demand render loop. Safe to call repeatedly from pointer/scroll/state events.
   */
  invalidate(): void {
    if (!this.renderer || !this.binding || this.contextLost) return;
    this.quietFrames = 0;
    this.setIdleState(false);
    if (this.rafId !== null) return;
    this.lastFrameMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.setIdleState(true);
  }

  private readonly tick = (nowMs: number): void => {
    this.rafId = null;
    if (!this.renderer || !this.binding || this.contextLost) {
      this.setIdleState(true);
      return;
    }

    const dtSeconds = Math.max(0.001, Math.min(0.08, (nowMs - this.lastFrameMs) / 1000 || 0.016));
    this.lastFrameMs = nowMs;

    const sceneNeedsMore = this.binding.onFrame({
      dtSeconds,
      nowMs,
      themeId: this.themeId,
      width: this.width,
      height: this.height,
    });

    this.renderer.render(this.binding.scene, this.binding.camera);
    this.totalFramesRendered += 1;

    const decision = evaluateDemandRenderStep(sceneNeedsMore, this.quietFrames, 2);
    this.quietFrames = decision.nextIdleFrames;

    if (decision.shouldContinue) {
      this.rafId = window.requestAnimationFrame(this.tick);
    } else {
      this.setIdleState(true);
    }
  };

  /**
   * Raycasts from client pointer coordinates against the given pickable 3D targets.
   */
  pickAtClientPoint(clientX: number, clientY: number, targets: Object3D[]): Intersection[] {
    if (!this.hostEl || !this.binding || targets.length === 0) return [];
    const rect = this.hostEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return [];
    const { x, y } = clientPointToNdc(clientX, clientY, rect);
    this.ndc.set(x, y);
    this.raycaster.setFromCamera(this.ndc, this.binding.camera);
    return this.raycaster.intersectObjects(targets, true);
  }

  /**
   * Full teardown (used when switching to `lite` mode or in tests).
   */
  dispose(): void {
    this.stopLoop();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
      if (this.canvas.parentElement) {
        this.canvas.parentElement.removeChild(this.canvas);
      }
    }
    this.materials.dispose();
    if (this.renderer) {
      const gl = this.renderer.getContext();
      this.renderer.dispose();
      try {
        const loseExt = gl?.getExtension('WEBGL_lose_context');
        loseExt?.loseContext();
      } catch {
        // Ignore if context already lost
      }
    }
    this.renderer = null;
    this.canvas = null;
    this.binding = null;
    this.hostEl = null;
    this.viewportEl = null;
    this.setIdleState(true);
    this.publishMetrics();
  }
}

let sharedEngine: SanctuaryEngine | null = null;

/**
 * Returns the single App-wide SanctuaryEngine instance.
 */
export function getSharedSanctuaryEngine(): SanctuaryEngine {
  if (!sharedEngine) {
    sharedEngine = new SanctuaryEngine();
  }
  return sharedEngine;
}

/**
 * Releases the shared engine (e.g. when user explicitly switches to `lite` 0-WebGL mode).
 */
export function disposeSharedSanctuaryEngine(): void {
  if (sharedEngine) {
    sharedEngine.dispose();
    sharedEngine = null;
  }
}
