export interface OrbEntity {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  speed: number;
  phase: number;
}

export type OrbCatcherStatus = 'playing' | 'gameover';
export type OrbCatcherEvent = 'none' | 'caught' | 'missed' | 'gameover';

export interface OrbCatcherState {
  status: OrbCatcherStatus;
  score: number;
  bestScore: number;
  misses: number;
  maxMisses: number;
  paddleX: number;
  targetPaddleX: number;
  speedMultiplier: number;
  elapsedSeconds: number;
  spawnTimer: number;
  nextOrbId: number;
  orbs: OrbEntity[];
  lastEvent: OrbCatcherEvent;
  lastCaughtPos: { x: number; y: number } | null;
}

export const PLAYFIELD_HALF_WIDTH = 4.6;
export const PADDLE_LIMIT_X = 4.0;
export const PADDLE_Y = -3.2;
export const PADDLE_HALF_WIDTH = 1.15;
export const ORB_SPAWN_Y = 5.4;
export const ORB_MISS_Y = -4.6;
export const MAX_MISSES = 3;

export function clampPaddleX(x: number): number {
  return Math.max(-PADDLE_LIMIT_X, Math.min(PADDLE_LIMIT_X, x));
}

export function computeSpeedMultiplier(score: number): number {
  return Number(Math.min(3.4, 1 + score * 0.08).toFixed(2));
}

export function computeSpawnInterval(score: number): number {
  return Math.max(0.42, 1.32 - score * 0.032);
}

export function createOrbEntity(
  id: number,
  speedMultiplier: number,
  randomFn: () => number = Math.random,
  initialY = ORB_SPAWN_Y
): OrbEntity {
  const x = (randomFn() * 2 - 1) * (PLAYFIELD_HALF_WIDTH - 0.5);
  const speed = (2.6 + randomFn() * 1.1) * speedMultiplier;
  return {
    id,
    x: Number(x.toFixed(3)),
    y: initialY,
    z: 0,
    radius: 0.36,
    speed: Number(speed.toFixed(3)),
    phase: randomFn() * Math.PI * 2,
  };
}

export function createInitialOrbCatcherState(
  bestScore = 0,
  randomFn: () => number = Math.random
): OrbCatcherState {
  const firstOrb = createOrbEntity(1, 1, randomFn, 4.4);
  return {
    status: 'playing',
    score: 0,
    bestScore,
    misses: 0,
    maxMisses: MAX_MISSES,
    paddleX: 0,
    targetPaddleX: 0,
    speedMultiplier: 1,
    elapsedSeconds: 0,
    spawnTimer: 0.85,
    nextOrbId: 2,
    orbs: [firstOrb],
    lastEvent: 'none',
    lastCaughtPos: null,
  };
}

export function stepOrbCatcher(
  state: OrbCatcherState,
  dt: number,
  input: {
    keyboardDir?: -1 | 0 | 1;
    pointerNormalizedX?: number | null;
    randomFn?: () => number;
  } = {}
): OrbCatcherState {
  if (state.status !== 'playing') {
    return { ...state, lastEvent: 'none', lastCaughtPos: null };
  }

  const clampedDt = Math.min(0.08, Math.max(0, dt));
  const randomFn = input.randomFn ?? Math.random;

  let nextTargetX = state.targetPaddleX;
  if (typeof input.pointerNormalizedX === 'number' && Number.isFinite(input.pointerNormalizedX)) {
    nextTargetX = clampPaddleX(input.pointerNormalizedX * PADDLE_LIMIT_X);
  } else if (input.keyboardDir) {
    nextTargetX = clampPaddleX(state.paddleX + input.keyboardDir * 8.2 * clampedDt);
  }

  const lerpFactor = Math.min(1, clampedDt * 18);
  const nextPaddleX = clampPaddleX(state.paddleX + (nextTargetX - state.paddleX) * lerpFactor);

  let score = state.score;
  let bestScore = state.bestScore;
  let misses = state.misses;
  let lastEvent: OrbCatcherEvent = 'none';
  let lastCaughtPos: { x: number; y: number } | null = null;
  let speedMultiplier = computeSpeedMultiplier(score);

  const survivingOrbs: OrbEntity[] = [];
  for (const orb of state.orbs) {
    const nextY = orb.y - orb.speed * clampedDt;

    const withinHorizontalCatch = Math.abs(orb.x - nextPaddleX) <= PADDLE_HALF_WIDTH + orb.radius;
    const withinVerticalCatch = nextY <= PADDLE_Y + 0.45 && nextY >= PADDLE_Y - 0.65;

    if (withinHorizontalCatch && withinVerticalCatch) {
      score += 1;
      if (score > bestScore) bestScore = score;
      speedMultiplier = computeSpeedMultiplier(score);
      lastEvent = 'caught';
      lastCaughtPos = { x: orb.x, y: PADDLE_Y + 0.15 };
      continue;
    }

    if (nextY < ORB_MISS_Y) {
      misses += 1;
      lastEvent = misses >= state.maxMisses ? 'gameover' : 'missed';
      continue;
    }

    survivingOrbs.push({ ...orb, y: nextY });
  }

  let nextOrbId = state.nextOrbId;
  let spawnTimer = state.spawnTimer - clampedDt;

  if (misses < state.maxMisses && (spawnTimer <= 0 || survivingOrbs.length === 0)) {
    survivingOrbs.push(createOrbEntity(nextOrbId, speedMultiplier, randomFn));
    nextOrbId += 1;
    spawnTimer = computeSpawnInterval(score);
  }

  const nextStatus: OrbCatcherStatus = misses >= state.maxMisses ? 'gameover' : 'playing';

  return {
    ...state,
    status: nextStatus,
    score,
    bestScore,
    misses: Math.min(state.maxMisses, misses),
    paddleX: nextPaddleX,
    targetPaddleX: nextTargetX,
    speedMultiplier,
    elapsedSeconds: state.elapsedSeconds + clampedDt,
    spawnTimer,
    nextOrbId,
    orbs: survivingOrbs,
    lastEvent,
    lastCaughtPos,
  };
}
