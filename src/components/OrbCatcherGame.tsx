import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Trophy, X } from 'lucide-react';
import {
  createInitialOrbCatcherState,
  PLAYFIELD_HALF_WIDTH,
  PADDLE_Y,
  stepOrbCatcher,
  type OrbCatcherState,
} from '../game/orbCatcherLogic';
import {
  createRadialGlowTexture,
  detectSoftwareWebGL,
  disposeObjectTree,
  loadThreeFromCdn,
  scheduleNextFrameWithGlGuard,
} from '../utils/threeLoader';

interface OrbCatcherGameProps {
  onClose: () => void;
}

class ProceduralAudio {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        this.ctx = new AudioCtor();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playCatch(score: number) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const baseFreq = Math.min(880, 420 + (score % 8) * 48);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, now + 0.11);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } catch {
      // ignore blocked audio context
    }
  }

  playMiss() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.16);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    } catch {
      // ignore blocked audio context
    }
  }

  dispose() {
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}

export function OrbCatcherGame({ onClose }: OrbCatcherGameProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<OrbCatcherState>(createInitialOrbCatcherState(0));
  const bestScoreRef = useRef<number>(0);
  const audioRef = useRef<ProceduralAudio | null>(null);

  const [hud, setHud] = useState({
    score: 0,
    bestScore: 0,
    misses: 0,
    maxMisses: 3,
    speedMultiplier: 1,
    status: 'playing' as 'playing' | 'gameover',
  });
  const [loadFailed, setLoadFailed] = useState(false);

  const handleRestart = () => {
    const fresh = createInitialOrbCatcherState(bestScoreRef.current);
    stateRef.current = fresh;
    setHud({
      score: fresh.score,
      bestScore: fresh.bestScore,
      misses: fresh.misses,
      maxMisses: fresh.maxMisses,
      speedMultiplier: fresh.speedMultiplier,
      status: fresh.status,
    });
  };

  useEffect(() => {
    const onKeyDownGlobal = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDownGlobal);
    return () => window.removeEventListener('keydown', onKeyDownGlobal);
  }, [onClose]);

  useEffect(() => {
    let disposed = false;
    let cancelNextFrame: (() => void) | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let renderer: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let scene: any = null;
    const audio = new ProceduralAudio();
    audioRef.current = audio;

    const init = async () => {
      const container = mountRef.current;
      if (!container) return;

      let THREE;
      try {
        THREE = await loadThreeFromCdn();
      } catch {
        setLoadFailed(true);
        return;
      }
      if (disposed || !mountRef.current) return;

      scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2(0x0c0b0a, 0.032);

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;
      const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 100);
      camera.position.set(0, 0.4, 12.6);
      camera.lookAt(0, 0.2, 0);

      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        });
      } catch {
        setLoadFailed(true);
        return;
      }

      const isSoftwareGl = detectSoftwareWebGL(renderer);
      const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height);
      renderer.setClearColor(0x0c0b0a, 1);

      const canvas = renderer.domElement as HTMLCanvasElement;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      container.innerHTML = '';
      container.appendChild(canvas);

      // Subtle perspective lane rails & horizon glow
      const railMat = new THREE.MeshBasicMaterial({
        color: 0xc25b3a,
        transparent: true,
        opacity: 0.26,
      });
      const railGeo = new THREE.BoxGeometry(0.05, 11, 0.05);
      const leftRail = new THREE.Mesh(railGeo, railMat);
      leftRail.position.set(-PLAYFIELD_HALF_WIDTH - 0.35, 0.4, 0);
      const rightRail = new THREE.Mesh(railGeo, railMat);
      rightRail.position.set(PLAYFIELD_HALF_WIDTH + 0.35, 0.4, 0);
      scene.add(leftRail, rightRail);

      const bottomLineGeo = new THREE.BoxGeometry(PLAYFIELD_HALF_WIDTH * 2 + 0.7, 0.04, 0.04);
      const bottomLine = new THREE.Mesh(bottomLineGeo, railMat);
      bottomLine.position.set(0, PADDLE_Y - 0.85, 0);
      scene.add(bottomLine);

      // Ambient background stars
      const starCount = isSoftwareGl ? 75 : 140;
      const starPositions = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        starPositions[i * 3] = (Math.random() - 0.5) * 22;
        starPositions[i * 3 + 1] = (Math.random() - 0.5) * 14;
        starPositions[i * 3 + 2] = -2 - Math.random() * 14;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
      const glowTex = createRadialGlowTexture(
        THREE,
        'rgba(255, 165, 110, 1)',
        'rgba(217, 119, 87, 0.45)',
        'rgba(217, 119, 87, 0)'
      );
      const starMat = new THREE.PointsMaterial({
        size: 0.14,
        map: glowTex,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const stars = new THREE.Points(starGeo, starMat);
      scene.add(stars);

      // Composite 3D Catcher Ship
      const catcherGroup = new THREE.Group();
      catcherGroup.position.set(0, PADDLE_Y, 0);
      scene.add(catcherGroup);

      const hullMat = new THREE.MeshBasicMaterial({
        color: 0x2a2724,
      });
      const hullGeo = new THREE.BoxGeometry(1.75, 0.28, 0.72);
      const hullMesh = new THREE.Mesh(hullGeo, hullMat);
      catcherGroup.add(hullMesh);

      const rimMat = new THREE.MeshBasicMaterial({
        color: 0xd97757,
        wireframe: false,
      });
      const rimGeo = new THREE.TorusGeometry(0.92, 0.08, 12, 36);
      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.rotation.x = Math.PI * 0.5;
      rimMesh.scale.set(1.18, 0.48, 1);
      rimMesh.position.y = 0.14;
      catcherGroup.add(rimMesh);

      const wingGeo = new THREE.ConeGeometry(0.24, 0.72, 4);
      const leftWing = new THREE.Mesh(wingGeo, rimMat);
      leftWing.rotation.z = Math.PI * 0.5;
      leftWing.position.set(-1.12, 0.02, 0);
      const rightWing = new THREE.Mesh(wingGeo, rimMat);
      rightWing.rotation.z = -Math.PI * 0.5;
      rightWing.position.set(1.12, 0.02, 0);
      catcherGroup.add(leftWing, rightWing);

      const shipGlowMat = new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const shipGlow = new THREE.Sprite(shipGlowMat);
      shipGlow.scale.set(3.2, 1.4, 1);
      shipGlow.position.set(0, 0.15, -0.1);
      catcherGroup.add(shipGlow);

      // Dynamic orb mesh pool mapped by orb ID
      const orbGeo = new THREE.SphereGeometry(0.34, 20, 16);
      const orbCoreMat = new THREE.MeshBasicMaterial({ color: 0xffa06b });
      const orbWireGeo = new THREE.IcosahedronGeometry(0.42, 1);
      const orbWireMat = new THREE.MeshBasicMaterial({
        color: 0xd97757,
        wireframe: true,
        transparent: true,
        opacity: 0.7,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const orbGroups = new Map<number, any>();

      // Catch burst sparks pool
      const sparkGeo = new THREE.SphereGeometry(0.08, 8, 8);
      const sparks: Array<{
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        mesh: any;
        vx: number;
        vy: number;
        life: number;
      }> = [];

      const spawnCatchBurst = (x: number, y: number) => {
        for (let i = 0; i < 10; i++) {
          const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.3;
          const spd = 2.4 + Math.random() * 2.5;
          const m = new THREE.MeshBasicMaterial({
            color: 0xffb180,
            transparent: true,
            opacity: 1,
          });
          const mesh = new THREE.Mesh(sparkGeo, m);
          mesh.position.set(x, y, 0.2);
          scene.add(mesh);
          sparks.push({
            mesh,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd,
            life: 0.42,
          });
        }
      };

      // Controls state
      let keyLeft = false;
      let keyRight = false;
      let pointerNormalizedX: number | null = null;
      let catchFlash = 0;

      const updatePointerFromClientX = (clientX: number) => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0) return;
        const norm = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNormalizedX = Math.max(-1, Math.min(1, norm));
      };

      const onPointerMove = (e: PointerEvent) => {
        updatePointerFromClientX(e.clientX);
      };

      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length > 0) {
          updatePointerFromClientX(e.touches[0].clientX);
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          keyLeft = true;
          pointerNormalizedX = null;
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          keyRight = true;
          pointerNormalizedX = null;
        }
      };

      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keyLeft = false;
        if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keyRight = false;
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

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('touchmove', onTouchMove, { passive: true });
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('resize', onResize);

      let prevTime = performance.now();
      const gl = renderer.getContext();

      const tick = () => {
        if (disposed) return;

        if (document.hidden) {
          prevTime = performance.now();
          cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);
          return;
        }

        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
        prevTime = now;

        const keyboardDir: -1 | 0 | 1 =
          keyLeft && !keyRight ? -1 : keyRight && !keyLeft ? 1 : 0;

        const prevState = stateRef.current;
        const nextState = stepOrbCatcher(prevState, dt, {
          keyboardDir,
          pointerNormalizedX,
        });
        stateRef.current = nextState;

        if (nextState.bestScore > bestScoreRef.current) {
          bestScoreRef.current = nextState.bestScore;
        }

        if (nextState.lastEvent === 'caught') {
          catchFlash = 1;
          audio.playCatch(nextState.score);
          if (nextState.lastCaughtPos) {
            spawnCatchBurst(nextState.lastCaughtPos.x, nextState.lastCaughtPos.y);
          }
        } else if (nextState.lastEvent === 'missed' || nextState.lastEvent === 'gameover') {
          audio.playMiss();
        }

        if (
          nextState.score !== prevState.score ||
          nextState.misses !== prevState.misses ||
          nextState.status !== prevState.status ||
          nextState.bestScore !== prevState.bestScore
        ) {
          setHud({
            score: nextState.score,
            bestScore: nextState.bestScore,
            misses: nextState.misses,
            maxMisses: nextState.maxMisses,
            speedMultiplier: nextState.speedMultiplier,
            status: nextState.status,
          });
        }

        // Sync catcher 3D mesh position & tilt
        const prevPaddleX = catcherGroup.position.x;
        catcherGroup.position.x = nextState.paddleX;
        const vxTilt = (nextState.paddleX - prevPaddleX) * -1.4;
        catcherGroup.rotation.z += (Math.max(-0.26, Math.min(0.26, vxTilt)) - catcherGroup.rotation.z) * 0.25;

        if (catchFlash > 0) {
          catchFlash = Math.max(0, catchFlash - dt * 4);
          shipGlow.scale.set(3.2 + catchFlash * 1.1, 1.4 + catchFlash * 0.6, 1);
          shipGlowMat.opacity = 0.55 + catchFlash * 0.45;
        }

        // Sync falling orbs
        const activeIds = new Set(nextState.orbs.map((o) => o.id));
        for (const [id, group] of orbGroups.entries()) {
          if (!activeIds.has(id)) {
            scene.remove(group);
            orbGroups.delete(id);
          }
        }

        for (const orb of nextState.orbs) {
          let group = orbGroups.get(orb.id);
          if (!group) {
            group = new THREE.Group();
            const core = new THREE.Mesh(orbGeo, orbCoreMat);
            const wire = new THREE.Mesh(orbWireGeo, orbWireMat);
            const haloMat = new THREE.SpriteMaterial({
              map: glowTex,
              transparent: true,
              opacity: 0.72,
              depthWrite: false,
              blending: THREE.AdditiveBlending,
            });
            const halo = new THREE.Sprite(haloMat);
            halo.scale.set(1.6, 1.6, 1);
            group.add(core, wire, halo);
            scene.add(group);
            orbGroups.set(orb.id, group);
          }
          group.position.set(orb.x, orb.y, orb.z);
          group.rotation.y = nextState.elapsedSeconds * 2.4 + orb.phase;
          group.rotation.x = nextState.elapsedSeconds * 1.4 + orb.phase;
        }

        // Update burst sparks
        for (let i = sparks.length - 1; i >= 0; i--) {
          const sp = sparks[i];
          sp.life -= dt;
          if (sp.life <= 0) {
            scene.remove(sp.mesh);
            sp.mesh.material.dispose();
            sparks.splice(i, 1);
          } else {
            sp.mesh.position.x += sp.vx * dt;
            sp.mesh.position.y += sp.vy * dt;
            sp.mesh.material.opacity = Math.max(0, sp.life / 0.42);
          }
        }

        stars.rotation.z = nextState.elapsedSeconds * 0.02;

        renderer.render(scene, camera);
        cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);
      };

      renderer.render(scene, camera);
      cancelNextFrame = scheduleNextFrameWithGlGuard(gl, isSoftwareGl, tick);

      return () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('touchmove', onTouchMove);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('resize', onResize);
      };
    };

    let detach: (() => void) | undefined;
    void init().then((fn) => {
      detach = fn;
    });

    return () => {
      disposed = true;
      cancelNextFrame?.();
      detach?.();
      audioRef.current?.dispose();
      if (scene) disposeObjectTree(scene);
      if (renderer) {
        renderer.dispose();
        const canvas = renderer.domElement;
        if (canvas && canvas.parentNode) {
          canvas.parentNode.removeChild(canvas);
        }
      }
    };
  }, []);

  const remainingLives = Math.max(0, hud.maxMisses - hud.misses);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Orb Catcher 3D Mini Game"
      className="fixed inset-0 z-50 bg-[#0C0B0A] text-[#F3F1EA] flex flex-col overflow-hidden select-none"
    >
      {/* Top Edge-Pinned HUD */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-[#2D2B27] bg-[#141413]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#C25B3A]/20 border border-[#D97757]/50 flex items-center justify-center text-[#D97757]">
            <Play className="w-4 h-4 fill-current" />
          </div>
          <div>
            <h2 className="font-display text-sm font-semibold tracking-wide uppercase">
              Orb Catcher 3D
            </h2>
            <p className="text-[11px] text-[#9F9A90]">
              Move with Mouse, Touch, or Arrow Keys / A & D
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:gap-6 text-xs">
          <div className="text-center">
            <span className="block text-[10px] uppercase tracking-wider text-[#9F9A90]">Score</span>
            <span
              data-testid="orb-game-score"
              className="font-mono text-base font-semibold tabular-nums text-[#F3F1EA]"
            >
              {hud.score}
            </span>
          </div>

          <div className="text-center">
            <span className="block text-[10px] uppercase tracking-wider text-[#9F9A90]">Best</span>
            <span
              data-testid="orb-game-best"
              className="inline-flex items-center gap-1 font-mono text-base font-semibold tabular-nums text-[#D97757]"
            >
              <Trophy className="w-3.5 h-3.5" />
              {hud.bestScore}
            </span>
          </div>

          <div className="text-center">
            <span className="block text-[10px] uppercase tracking-wider text-[#9F9A90]">Speed</span>
            <span className="font-mono text-sm font-medium tabular-nums text-[#F3F1EA]">
              {hud.speedMultiplier.toFixed(1)}x
            </span>
          </div>

          <div className="flex items-center gap-1.5" aria-label={`Lives remaining: ${remainingLives}`}>
            {Array.from({ length: hud.maxMisses }).map((_, idx) => (
              <span
                key={idx}
                className={`w-3 h-3 rounded-full transition-colors ${
                  idx < remainingLives
                    ? 'bg-[#D97757] shadow-[0_0_8px_rgba(217,119,87,0.8)]'
                    : 'bg-[#2D2B27]'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Orb Catcher game"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2D2B27] bg-[#1F1E1C] hover:border-[#D97757] text-xs font-medium text-[#F3F1EA] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </header>

      {/* 3D Canvas Viewport */}
      <div className="relative flex-1 min-h-0">
        <div ref={mountRef} data-testid="orb-game-canvas" className="w-full h-full" />

        {loadFailed && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="bg-[#1F1E1C] border border-[#2D2B27] rounded-2xl p-6 max-w-sm text-center space-y-3">
              <p className="text-sm font-medium">3D WebGL viewport could not initialize.</p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#D97757] text-white text-xs font-medium"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {/* Game Over Modal (No backdrop-blur over WebGL) */}
        {hud.status === 'gameover' && (
          <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-black/75">
            <div
              role="alertdialog"
              aria-labelledby="orb-gameover-title"
              className="w-full max-w-sm rounded-2xl bg-[#1F1E1C] border border-[#D97757]/50 p-6 text-center space-y-5 shadow-2xl"
            >
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-[#D97757]">
                  3 Orbs Missed
                </p>
                <h3 id="orb-gameover-title" className="font-serif text-3xl font-medium">
                  Game Over
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#141413] border border-[#2D2B27]">
                <div>
                  <span className="text-[11px] text-[#9F9A90] block">Final Score</span>
                  <span className="font-mono text-2xl font-semibold tabular-nums">
                    {hud.score}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-[#9F9A90] block">Best Score</span>
                  <span className="font-mono text-2xl font-semibold tabular-nums text-[#D97757]">
                    {hud.bestScore}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#C25B3A] hover:bg-[#D97757] text-white text-sm font-medium transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  Restart
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#2D2B27] bg-[#141413] hover:border-[#D97757]/60 text-sm font-medium transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
