// Dynamic CDN loader and WebGL helpers for Three.js (keeps local bundle tiny)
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function disposeObjectTree(root: any): void {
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
