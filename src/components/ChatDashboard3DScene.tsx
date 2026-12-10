import { useEffect, useRef, useState } from 'react';
import {
  createRadialGlowTexture,
  detectSoftwareWebGL,
  disposeObjectTree,
  loadThreeFromCdn,
  scheduleNextFrameWithGlGuard,
} from '../utils/threeLoader';

interface ChatDashboard3DSceneProps {
  visible: boolean;
}

export function ChatDashboard3DScene({ visible }: ChatDashboard3DSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const visibleRef = useRef(visible);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    let disposed = false;
    let cancelNextFrame: (() => void) | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let renderer: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let scene: any = null;

    const init = async () => {
      const container = mountRef.current;
      if (!container) return;

      let THREE;
      try {
        THREE = await loadThreeFromCdn();
      } catch {
        return;
      }
      if (disposed || !mountRef.current) return;

      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      scene = new THREE.Scene();

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;
      const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 100);
      let zoomDistance = 6.2;
      camera.position.set(0, 0, zoomDistance);

      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: 'high-performance',
        });
      } catch {
        return;
      }

      const isSoftwareGl = detectSoftwareWebGL(renderer);
      const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height);
      renderer.setClearColor(0x000000, 0);

      const canvas = renderer.domElement as HTMLCanvasElement;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      container.innerHTML = '';
      container.appendChild(canvas);

      // Central interactive sculpture group
      const sculptureGroup = new THREE.Group();
      scene.add(sculptureGroup);

      // Glowing orange wireframe torus-knot
      const torusGeo = new THREE.TorusKnotGeometry(1.38, 0.34, 108, 18, 2, 3);
      const torusMat = new THREE.MeshBasicMaterial({
        color: 0xd97757,
        wireframe: true,
        transparent: true,
        opacity: 0.27,
      });
      const torusMesh = new THREE.Mesh(torusGeo, torusMat);
      sculptureGroup.add(torusMesh);

      // Inner contrasting icosahedron wireframe core
      const coreGeo = new THREE.IcosahedronGeometry(0.74, 1);
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffa072,
        wireframe: true,
        transparent: true,
        opacity: 0.38,
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      sculptureGroup.add(coreMesh);

      // Outer faint halo ring
      const ringGeo = new THREE.TorusGeometry(2.12, 0.014, 12, 96);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xc25b3a,
        transparent: true,
        opacity: 0.24,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = Math.PI * 0.36;
      sculptureGroup.add(ringMesh);

      // Soft radial orange glow behind center hero text
      const backdropGlowTex = createRadialGlowTexture(
        THREE,
        'rgba(217, 119, 87, 0.28)',
        'rgba(194, 91, 58, 0.1)',
        'rgba(20, 20, 19, 0)'
      );
      const backdropMat = new THREE.SpriteMaterial({
        map: backdropGlowTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const backdropSprite = new THREE.Sprite(backdropMat);
      backdropSprite.scale.set(6.8, 4.6, 1);
      backdropSprite.position.set(0, 0.15, -1.6);
      scene.add(backdropSprite);

      // Floating orange particle field
      const particleCount = isSoftwareGl ? 90 : 160;
      const positions = new Float32Array(particleCount * 3);
      const basePositions = new Float32Array(particleCount * 3);
      const phases = new Float32Array(particleCount);
      for (let i = 0; i < particleCount; i++) {
        const radius = 2.0 + Math.random() * 4.4;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const px = radius * Math.sin(phi) * Math.cos(theta);
        const py = radius * Math.sin(phi) * Math.sin(theta) * 0.72;
        const pz = (Math.random() - 0.5) * 4.6;
        positions[i * 3] = px;
        positions[i * 3 + 1] = py;
        positions[i * 3 + 2] = pz;
        basePositions[i * 3] = px;
        basePositions[i * 3 + 1] = py;
        basePositions[i * 3 + 2] = pz;
        phases[i] = Math.random() * Math.PI * 2;
      }

      const particleGeo = new THREE.BufferGeometry();
      particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const dotTex = createRadialGlowTexture(
        THREE,
        'rgba(255, 166, 117, 1)',
        'rgba(217, 119, 87, 0.45)',
        'rgba(217, 119, 87, 0)'
      );
      const particleMat = new THREE.PointsMaterial({
        size: 0.15,
        map: dotTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const particles = new THREE.Points(particleGeo, particleMat);
      scene.add(particles);

      // Interaction state: drag rotation with inertia + zoom + subtle parallax
      let isDragging = false;
      let activePointerId: number | null = null;
      let lastX = 0;
      let lastY = 0;
      let rotX = 0.22;
      let rotY = 0.35;
      let velX = 0;
      let velY = 0;
      let parallaxX = 0;
      let parallaxY = 0;
      let targetParallaxX = 0;
      let targetParallaxY = 0;
      let pinchDist: number | null = null;

      const isBlockedUiTarget = (target: EventTarget | null) => {
        if (!(target instanceof Element)) return false;
        return Boolean(
          target.closest(
            'button, a, input, textarea, select, [role="button"], form, aside, header, [data-ui-interactive="true"]'
          )
        );
      };

      const onPointerDown = (e: PointerEvent) => {
        if (!visibleRef.current || e.button > 1) return;
        if (isBlockedUiTarget(e.target)) return;
        window.getSelection()?.removeAllRanges();
        isDragging = true;
        activePointerId = e.pointerId;
        lastX = e.clientX;
        lastY = e.clientY;
        velX = 0;
        velY = 0;
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!visibleRef.current) return;
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        targetParallaxX = ((e.clientX / w) - 0.5) * 0.55;
        targetParallaxY = -((e.clientY / h) - 0.5) * 0.38;

        if (!isDragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
        window.getSelection()?.removeAllRanges();
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;

        velY = dx * 0.008;
        velX = dy * 0.008;
        rotY += velY;
        rotX += velX;
      };

      const onPointerUp = (e: PointerEvent) => {
        if (activePointerId !== null && e.pointerId !== activePointerId) return;
        isDragging = false;
        activePointerId = null;
      };

      const onWheel = (e: WheelEvent) => {
        if (!visibleRef.current) return;
        if (isBlockedUiTarget(e.target)) return;
        const nextZoom = zoomDistance + e.deltaY * 0.004;
        zoomDistance = Math.min(10.5, Math.max(3.8, nextZoom));
      };

      const onTouchMove = (e: TouchEvent) => {
        if (!visibleRef.current) return;
        if (e.touches.length === 2 && !isBlockedUiTarget(e.target)) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          if (pinchDist !== null) {
            const delta = pinchDist - dist;
            zoomDistance = Math.min(10.5, Math.max(3.8, zoomDistance + delta * 0.015));
          }
          pinchDist = dist;
        }
      };

      const onTouchEnd = () => {
        pinchDist = null;
      };

      const onResize = () => {
        const el = mountRef.current;
        if (!el || !renderer) return;
        const w = el.clientWidth || window.innerWidth;
        const h = el.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };

      window.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
      window.addEventListener('wheel', onWheel, { passive: true });
      window.addEventListener('touchmove', onTouchMove, { passive: true });
      window.addEventListener('touchend', onTouchEnd);
      window.addEventListener('resize', onResize);

      let prevTime = performance.now();
      let elapsed = 0;
      const gl = renderer.getContext();

      const tick = () => {
        if (disposed) return;

        if (document.hidden || !visibleRef.current) {
          prevTime = performance.now();
          cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);
          return;
        }

        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
        prevTime = now;
        elapsed += dt;

        if (!isDragging) {
          if (!reducedMotion) {
            rotY += dt * 0.16;
            rotX += dt * 0.06;
          }
          rotY += velY;
          rotX += velX;
          velX *= 0.92;
          velY *= 0.92;
          if (Math.abs(velX) < 0.0001) velX = 0;
          if (Math.abs(velY) < 0.0001) velY = 0;
        }

        sculptureGroup.rotation.x = rotX;
        sculptureGroup.rotation.y = rotY;

        if (!reducedMotion) {
          coreMesh.rotation.y = -elapsed * 0.35;
          coreMesh.rotation.z = elapsed * 0.22;
          ringMesh.rotation.z = elapsed * 0.14;

          const posAttr = particleGeo.getAttribute('position');
          const arr = posAttr.array as Float32Array;
          for (let i = 0; i < particleCount; i++) {
            const p = phases[i];
            arr[i * 3 + 1] = basePositions[i * 3 + 1] + Math.sin(elapsed * 0.7 + p) * 0.14;
            arr[i * 3] = basePositions[i * 3] + Math.cos(elapsed * 0.45 + p) * 0.08;
          }
          posAttr.needsUpdate = true;
          particles.rotation.y = elapsed * 0.04;
        }

        parallaxX += (targetParallaxX - parallaxX) * 0.08;
        parallaxY += (targetParallaxY - parallaxY) * 0.08;
        camera.position.x += ((isDragging ? 0 : parallaxX) - camera.position.x) * 0.1;
        camera.position.y += ((isDragging ? 0 : parallaxY) - camera.position.y) * 0.1;
        camera.position.z += (zoomDistance - camera.position.z) * 0.12;
        camera.lookAt(0, 0, 0);

        renderer.render(scene, camera);
        cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);
      };

      setReady(true);
      renderer.render(scene, camera);
      cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);

      return () => {
        window.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        window.removeEventListener('wheel', onWheel);
        window.removeEventListener('touchmove', onTouchMove);
        window.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('resize', onResize);
      };
    };

    let detachListeners: (() => void) | undefined;
    void init().then((cleanup) => {
      detachListeners = cleanup;
    });

    return () => {
      disposed = true;
      cancelNextFrame?.();
      detachListeners?.();
      if (scene) {
        disposeObjectTree(scene);
      }
      if (renderer) {
        renderer.dispose();
        const canvas = renderer.domElement;
        if (canvas && canvas.parentNode) {
          canvas.parentNode.removeChild(canvas);
        }
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="chat-3d-dashboard"
      aria-hidden="true"
      className={`absolute inset-0 z-0 overflow-hidden select-none transition-opacity duration-500 ${
        visible && ready ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    />
  );
}
