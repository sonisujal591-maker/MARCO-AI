import { useEffect, useRef, useState } from 'react';
import {
  detectSoftwareWebGL,
  disposeObjectTree,
  loadThreeFromCdn,
  scheduleNextFrameWithGlGuard,
} from '../utils/threeLoader';

/**
 * Performant 3D wireframe torus graphic for Cairn's empty state.
 * Renders a crisp Three.js wireframe torus slowly rotating 360 degrees,
 * automatically paused when prefers-reduced-motion is enabled.
 * Includes an instant inline SVG wireframe fallback so there is zero layout shift.
 */
export function WireframeTorus({ className = 'w-44 h-44' }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState(false);

  useEffect(() => {
    let disposed = false;
    let cancelNextFrame: (() => void) | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let renderer: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let scene: any = null;

    const init = async () => {
      const container = containerRef.current;
      if (!container) return;

      let THREE;
      try {
        THREE = await loadThreeFromCdn();
      } catch {
        return;
      }
      if (disposed || !containerRef.current) return;

      const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      let reducedMotion = mediaQuery.matches;
      const handleMotionChange = (e: MediaQueryListEvent) => {
        reducedMotion = e.matches;
      };
      mediaQuery.addEventListener?.('change', handleMotionChange);

      const width = container.clientWidth || 176;
      const height = container.clientHeight || 176;

      scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
      camera.position.set(0, 0, 5.2);

      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: 'low-power',
        });
      } catch {
        return;
      }

      const isSoftwareGl = detectSoftwareWebGL(renderer);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.setClearColor(0x000000, 0);

      const canvas = renderer.domElement as HTMLCanvasElement;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      container.innerHTML = '';
      container.appendChild(canvas);

      // Primary warm copper wireframe torus
      const torusGeo = new THREE.TorusGeometry(1.32, 0.48, 16, 40);
      const torusMat = new THREE.MeshBasicMaterial({
        color: 0xe07a5f,
        wireframe: true,
        transparent: true,
        opacity: 0.45,
      });
      const torus = new THREE.Mesh(torusGeo, torusMat);
      torus.rotation.x = 0.55;
      scene.add(torus);

      // Subtle outer orbital meridian ring
      const ringGeo = new THREE.TorusGeometry(1.92, 0.012, 8, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xe07a5f,
        transparent: true,
        opacity: 0.22,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = 1.1;
      ring.rotation.y = 0.3;
      scene.add(ring);

      const gl = renderer.getContext();
      let prevTime = performance.now();

      const tick = () => {
        if (disposed) return;

        if (!document.hidden && !reducedMotion) {
          const now = performance.now();
          const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
          prevTime = now;

          // Smooth 360-degree continuous rotation
          torus.rotation.y = (torus.rotation.y + dt * 0.28) % (Math.PI * 2);
          torus.rotation.z = (torus.rotation.z + dt * 0.08) % (Math.PI * 2);
          ring.rotation.z = (ring.rotation.z - dt * 0.12) % (Math.PI * 2);
        } else {
          prevTime = performance.now();
        }

        renderer.render(scene, camera);
        cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);
      };

      setWebglReady(true);
      renderer.render(scene, camera);
      cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);

      return () => {
        mediaQuery.removeEventListener?.('change', handleMotionChange);
      };
    };

    let cleanupMotion: (() => void) | undefined;
    void init().then((cleanup) => {
      cleanupMotion = cleanup;
    });

    return () => {
      disposed = true;
      cancelNextFrame?.();
      cleanupMotion?.();
      if (scene) disposeObjectTree(scene);
      if (renderer) {
        renderer.dispose();
        const canvas = renderer.domElement;
        if (canvas?.parentNode) canvas.parentNode.removeChild(canvas);
      }
    };
  }, []);

  return (
    <div className={`relative mx-auto select-none ${className}`} aria-hidden="true">
      {/* Subtle copper glow */}
      <div
        className="absolute inset-4 rounded-full blur-2xl opacity-35 pointer-events-none"
        style={{ background: 'radial-gradient(circle, #E07A5F 0%, transparent 72%)' }}
      />

      {/* Instant SVG wireframe torus fallback while WebGL initializes or if WebGL is unavailable */}
      {!webglReady && (
        <svg
          viewBox="0 0 180 180"
          fill="none"
          className="w-full h-full cairn-torus-spin text-[#E07A5F]"
        >
          <ellipse cx="90" cy="90" rx="64" ry="34" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" transform="rotate(-18 90 90)" />
          <ellipse cx="90" cy="90" rx="64" ry="34" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" transform="rotate(18 90 90)" />
          <ellipse cx="90" cy="90" rx="64" ry="34" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1" transform="rotate(54 90 90)" />
          <ellipse cx="90" cy="90" rx="64" ry="34" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1" transform="rotate(90 90 90)" />
          <circle cx="90" cy="90" r="52" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" strokeDasharray="3 4" />
          <circle cx="90" cy="90" r="24" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1" />
        </svg>
      )}

      {/* Three.js WebGL Mount */}
      <div
        ref={containerRef}
        className={`absolute inset-0 transition-opacity duration-500 ${
          webglReady ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />
    </div>
  );
}
