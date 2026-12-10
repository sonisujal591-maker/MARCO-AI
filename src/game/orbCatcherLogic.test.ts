import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialOrbCatcherState,
  PADDLE_LIMIT_X,
  PADDLE_Y,
  stepOrbCatcher,
} from './orbCatcherLogic';

test('Orb Catcher starts playing with 1 orb, 0 score, 0 misses', () => {
  const state = createInitialOrbCatcherState(5, () => 0.5);
  assert.equal(state.status, 'playing');
  assert.equal(state.score, 0);
  assert.equal(state.bestScore, 5);
  assert.equal(state.misses, 0);
  assert.equal(state.orbs.length, 1);
});

test('Catching an orb increments score, bestScore, and speedMultiplier', () => {
  const initial = createInitialOrbCatcherState(0, () => 0.5);
  const alignedState = {
    ...initial,
    paddleX: 1.2,
    targetPaddleX: 1.2,
    orbs: [
      {
        id: 1,
        x: 1.2,
        y: PADDLE_Y + 0.1,
        z: 0,
        radius: 0.36,
        speed: 3,
        phase: 0,
      },
    ],
  };

  const next = stepOrbCatcher(alignedState, 0.05, { randomFn: () => 0.5 });
  assert.equal(next.score, 1);
  assert.equal(next.bestScore, 1);
  assert.equal(next.lastEvent, 'caught');
  assert.ok(next.speedMultiplier > 1);
});

test('Missing 3 orbs transitions game to gameover while preserving bestScore', () => {
  let state = createInitialOrbCatcherState(4, () => 0.5);
  for (let i = 0; i < 3; i++) {
    state = {
      ...state,
      paddleX: -PADDLE_LIMIT_X,
      targetPaddleX: -PADDLE_LIMIT_X,
      orbs: [
        {
          id: 10 + i,
          x: PADDLE_LIMIT_X,
          y: -4.55,
          z: 0,
          radius: 0.36,
          speed: 3,
          phase: 0,
        },
      ],
    };
    state = stepOrbCatcher(state, 0.05, { randomFn: () => 0.5 });
  }

  assert.equal(state.misses, 3);
  assert.equal(state.status, 'gameover');
  assert.equal(state.lastEvent, 'gameover');
  assert.equal(state.bestScore, 4);
});

test('Paddle movement clamps cleanly within playfield limits via keyboard and pointer', () => {
  let state = createInitialOrbCatcherState(0, () => 0.5);
  state = stepOrbCatcher(state, 0.05, { pointerNormalizedX: 3.5, randomFn: () => 0.5 });
  assert.ok(state.paddleX <= PADDLE_LIMIT_X);
  assert.equal(state.targetPaddleX, PADDLE_LIMIT_X);

  state = stepOrbCatcher(state, 0.05, { keyboardDir: -1, randomFn: () => 0.5 });
  assert.ok(state.paddleX >= -PADDLE_LIMIT_X && state.paddleX <= PADDLE_LIMIT_X);
});
