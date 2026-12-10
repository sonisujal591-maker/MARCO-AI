// Dynamic CDN loader and WebGL helpers for Three.js (no local npm bundle)
export const THREE_CDN_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ThreeModule = any;

let cachedThreePromise: Promise<ThreeModule> | null = null;

export function loadThreeFromCdn(): Promise<ThreeModule> {
  if (!cachedThreePromise) {
    cachedThreePromise = import(/* @vite-ignore */ THREE_CDN_URL).catch((err) => {
      cachedThreePromise = null;
      throw err;
    });
  }
  return cachedThreePromise;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function detectSoftwareWebGL(renderer: any): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    if (!dbg) return false;
    const unmasked = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|Software/i.test(unmasked);
  } catch {
    return false;
  }
}

/**
 * Software WebGL pacing guard so headless SwiftShader stays responsive while queuing frames.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function scheduleNextFrameWithGlGuard(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null,
  isSoftwareGl: boolean,
  nextTick: () => void
): () => void {
  let cancelled = false;
  let rafId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const done = () => {
    if (cancelled) return;
    rafId = requestAnimationFrame(nextTick);
  };

  if (!isSoftwareGl || !gl || !('fenceSync' in gl)) {
    rafId = requestAnimationFrame(nextTick);
  } else {
    const gl2 = gl as WebGL2RenderingContext;
    const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      rafId = requestAnimationFrame(nextTick);
    } else {
      const deadline = performance.now() + 80;
      const poll = () => {
        if (cancelled) {
          gl2.deleteSync(sync);
          return;
        }
        const status = gl2.clientWaitSync(sync, 0, 0);
        if (
          status === gl2.ALREADY_SIGNALED ||
          status === gl2.CONDITION_SATISFIED ||
          performance.now() >= deadline
        ) {
          gl2.deleteSync(sync);
          done();
        } else {
          timerId = setTimeout(poll, 4);
        }
      };
      timerId = setTimeout(poll, 1);
    }
  }

  return () => {
    cancelled = true;
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (timerId !== null) clearTimeout(timerId);
  };
}

export function createRadialGlowTexture(
  THREE: ThreeModule,
  innerColor = 'rgba(255, 138, 80, 0.92)',
  midColor = 'rgba(217, 119, 87, 0.34)',
  outerColor = 'rgba(217, 119, 87, 0)'
) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 128);
    grad.addColorStop(0, innerColor);
    grad.addColorStop(0.4, midColor);
    grad.addColorStop(1, outerColor);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function disposeObjectTree(root: any) {
  if (!root || typeof root.traverse !== 'function') return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  root.traverse((obj: any) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (mat && typeof mat === 'object') {
        if (mat.map && typeof mat.map.dispose === 'function') {
          mat.map.dispose();
        }
        if (typeof mat.dispose === 'function') {
          mat.dispose();
        }
      }
    }
  });
}
