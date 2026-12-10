import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { detectSoftwareWebGL, disposeObjectTree, loadThreeFromCdn } from '../utils/threeLoader';

interface WireframeTorusProps {
  size?: number;
}

/**
 * Lightweight 3D wireframe torus (<60 KB local JS) rotating smoothly 360°,
 * auto-paused on prefers-reduced-motion or hidden browser tabs, with SVG fallback.
 */
export const WireframeTorus: React.FC<WireframeTorusProps> = ({ size = 168 }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const pausedRef = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      setPrefersReducedMotion(mq.matches);
    };
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);

  useEffect(() => {
    pausedRef.current = prefersReducedMotion || userPaused;
  }, [prefersReducedMotion, userPaused]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let renderer: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let scene: any = null;

    const init = async () => {
      try {
        const THREE = await loadThreeFromCdn();
        if (disposed || !container) return;

        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(size, size);
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
        camera.position.z = 4.2;

        const torusGeo = new THREE.TorusGeometry(1.15, 0.42, 18, 40);
        const wireMat = new THREE.MeshBasicMaterial({
          color: 0xe07a5f,
          wireframe: true,
          transparent: true,
          opacity: 0.72,
        });
        const torus = new THREE.Mesh(torusGeo, wireMat);
        torus.rotation.x = 0.55;
        scene.add(torus);

        const isSoftware = detectSoftwareWebGL(renderer);
        let lastTime = performance.now();

        const renderFrame = (now: number) => {
          if (disposed) return;
          const dt = Math.min(0.05, (now - lastTime) / 1000);
          lastTime = now;

          if (!pausedRef.current && document.visibilityState === 'visible') {
            torus.rotation.y += dt * (Math.PI * 2) * 0.08;
            torus.rotation.z += dt * 0.14;
          }

          renderer.render(scene, camera);

          if (isSoftware && prefersReducedMotion) return;
          rafId = requestAnimationFrame(renderFrame);
        };

        renderer.render(scene, camera);
        rafId = requestAnimationFrame(renderFrame);
      } catch {
        if (!disposed) setWebglFailed(true);
      }
    };

    init();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (scene) disposeObjectTree(scene);
      if (renderer) {
        renderer.dispose?.();
        renderer.domElement?.remove?.();
      }
    };
  }, [size, prefersReducedMotion]);

  const isPaused = prefersReducedMotion || userPaused;

  return (
    <div className="relative inline-flex flex-col items-center">
      {webglFailed ? (
        <svg
          width={size}
          height={size}
          viewBox="0 0 160 160"
          className={isPaused ? '' : 'animate-[spin_18s_linear_infinite]'}
          aria-label="MARCO AI wireframe torus"
        >
          <circle
            cx="80"
            cy="80"
            r="52"
            fill="none"
            stroke="#E07A5F"
            strokeWidth="1.3"
            strokeDasharray="4 4"
            opacity="0.7"
          />
          <ellipse
            cx="80"
            cy="80"
            rx="52"
            ry="24"
            fill="none"
            stroke="#E07A5F"
            strokeWidth="1.2"
            opacity="0.65"
          />
          <ellipse
            cx="80"
            cy="80"
            rx="24"
            ry="52"
            fill="none"
            stroke="#E07A5F"
            strokeWidth="1.2"
            opacity="0.5"
          />
        </svg>
      ) : (
        <div
          ref={containerRef}
          style={{ width: size, height: size }}
          className="flex items-center justify-center"
          aria-label="MARCO AI 3D wireframe torus"
        />
      )}

      {!prefersReducedMotion && (
        <button
          type="button"
          onClick={() => setUserPaused((v) => !v)}
          title={userPaused ? 'Play torus animation' : 'Pause torus animation'}
          aria-label={userPaused ? 'Play torus animation' : 'Pause torus animation'}
          className="mt-1 inline-flex items-center gap-1 rounded-md border border-stone-300/70 dark:border-stone-700/70 bg-white/60 dark:bg-stone-900/60 px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:border-[#E07A5F]/60 transition-colors focus-visible:outline-2 focus-visible:outline-[#E07A5F]"
        >
          {userPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
          <span>{userPaused ? 'Play' : 'Pause'}</span>
        </button>
      )}
    </div>
  );
};
