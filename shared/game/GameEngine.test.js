import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attemptArrow,
  createGameState,
  findBlockingArrow,
  getArrowDirection,
  getClearArrowIds,
  getExitRay,
  getGameStats,
  restoreArrowAfterError,
  segmentsIntersect,
  validateArrowheadClearance,
  validateMaze,
} from './GameEngine.js';
import { DIFFICULTIES, generateMaze } from './MazeGenerator.js';

const makeArrow = (id, points) => ({ id, points, status: 'active' });

test('detects orthogonal segment intersections and separated segments', () => {
  assert.equal(segmentsIntersect({ x: 0, y: 2 }, { x: 4, y: 2 }, { x: 2, y: 0 }, { x: 2, y: 4 }), true);
  assert.equal(segmentsIntersect({ x: 0, y: 2 }, { x: 4, y: 2 }, { x: 2, y: 3 }, { x: 2, y: 5 }), false);
  assert.equal(segmentsIntersect({ x: 1, y: 3 }, { x: 4, y: 3 }, { x: 3, y: 3 }, { x: 5, y: 3 }), true);
});

test('gets direction from the final path segment', () => {
  assert.deepEqual(getArrowDirection([{ x: 1, y: 1 }, { x: 1, y: 4 }]), { dx: 0, dy: 1 });
  assert.deepEqual(getArrowDirection([{ x: 3, y: 1 }, { x: 1, y: 1 }]), { dx: -1, dy: 0 });
});

test('blocks an arrow when another path lies in its exit ray', () => {
  const arrow = makeArrow('outbound', [{ x: 1, y: 2 }, { x: 2, y: 2 }]);
  const blocker = makeArrow('wall', [{ x: 4, y: 1 }, { x: 4, y: 3 }]);
  assert.equal(findBlockingArrow(arrow, [arrow, blocker], 6)?.id, 'wall');
  assert.equal(findBlockingArrow(arrow, [arrow], 6), null);
});

test('rejects intersecting paths and invalid maze geometry', () => {
  const crossing = [
    makeArrow('horizontal', [{ x: 0, y: 2 }, { x: 4, y: 2 }]),
    makeArrow('vertical', [{ x: 2, y: 0 }, { x: 2, y: 4 }]),
  ];
  assert.equal(validateMaze(crossing, 5).valid, false);
  assert.equal(validateMaze([makeArrow('bad', [{ x: 0, y: 0 }, { x: 2, y: 2 }])], 5).valid, false);
});

test('rejects arrowheads that touch another path or their own earlier segments', () => {
  const arrows = [
    makeArrow('head', [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }]),
    makeArrow('nearby', [{ x: 2, y: 2.5 }, { x: 4, y: 2.5 }]),
  ];
  assert.equal(validateArrowheadClearance(arrows).valid, false);
  const selfNear = [makeArrow('u-turn', [{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 1.5 }, { x: 2.5, y: 1.5 }])];
  assert.equal(validateArrowheadClearance(selfNear).valid, false);
});

test('blocked move removes one heart, keeps the arrow, then restores its color state', () => {
  const state = createGameState([
    makeArrow('outbound', [{ x: 1, y: 2 }, { x: 2, y: 2 }]),
    makeArrow('wall', [{ x: 4, y: 1 }, { x: 4, y: 3 }]),
  ], 6);
  const result = attemptArrow(state, 'outbound');
  assert.equal(result.outcome, 'blocked');
  assert.equal(result.blockerId, 'wall');
  assert.equal(result.state.lives, 2);
  assert.equal(result.state.arrows[0].status, 'error');
  const restored = restoreArrowAfterError(result.state, 'outbound');
  assert.equal(restored.arrows[0].status, 'active');
  assert.equal(getGameStats(restored).remaining, 2);
});

test('clears an available arrow and updates progress; rejects moves after a win', () => {
  const state = createGameState([
    makeArrow('first', [{ x: 1, y: 1 }, { x: 0, y: 1 }]),
    makeArrow('last', [{ x: 3, y: 3 }, { x: 4, y: 3 }]),
  ], 5);
  const first = attemptArrow(state, 'first');
  assert.equal(first.outcome, 'cleared');
  assert.equal(first.state.arrows[0].status, 'clearing');
  assert.deepEqual(getGameStats(first.state), { total: 2, cleared: 1, remaining: 1, percentage: 50, lives: 3 });
  const won = attemptArrow(first.state, 'last');
  assert.equal(won.state.phase, 'won');
  assert.equal(attemptArrow(won.state, 'first').outcome, 'finished');
});

test('third blocked move eliminates the player and prevents additional moves', () => {
  const state = createGameState([
    makeArrow('outbound', [{ x: 1, y: 2 }, { x: 2, y: 2 }]),
    makeArrow('wall', [{ x: 4, y: 1 }, { x: 4, y: 3 }]),
  ], 6);
  const first = attemptArrow(state, 'outbound').state;
  const second = attemptArrow(restoreArrowAfterError(first, 'outbound'), 'outbound').state;
  const third = attemptArrow(restoreArrowAfterError(second, 'outbound'), 'outbound');
  assert.equal(third.state.lives, 0);
  assert.equal(third.state.phase, 'lost');
  assert.equal(attemptArrow(third.state, 'wall').outcome, 'finished');
});

test('seeded maze generation is repeatable, non-intersecting, and solvable at every difficulty', () => {
  for (const difficulty of Object.keys(DIFFICULTIES)) {
    const first = generateMaze({ difficulty, seed: 70921 });
    const second = generateMaze({ difficulty, seed: 70921 });
    assert.deepEqual(first, second);
    assert.equal(first.arrows.length, DIFFICULTIES[difficulty].count);
    assert.ok(['classic', 'soft', 'bright'].includes(first.dotStyle));
    assert.equal(validateMaze(first.arrows, first.boardSize).valid, true);
    assert.equal(first.solution.length, first.arrows.length);
  }
});

test('all difficulties use balanced dense peeling paths without self-blocking exits', () => {
  const expectations = {
    easy: { minLen: 5, maxLen: 10, minOcc: 0.80, minWaves: 5 },
    medium: { minLen: 5, maxLen: 11, minOcc: 0.82, minWaves: 8 },
    hard: { minLen: 5, maxLen: 11, minOcc: 0.85, minWaves: 16 },
  };
  for (const [difficulty, rules] of Object.entries(expectations)) {
    const maze = generateMaze({ difficulty, seed: 42 });
    assert.equal(maze.arrows.length, DIFFICULTIES[difficulty].count);
    assert.equal(maze.boardSize, DIFFICULTIES[difficulty].boardSize);
    assert.ok(maze.arrows.every((arrow) => arrow.points.length >= rules.minLen && arrow.points.length <= rules.maxLen));
    const occupiedCells = new Set(maze.arrows.flatMap((arrow) => arrow.points.map(({ x, y }) => `${x},${y}`))).size;
    const playableCells = (maze.boardSize - 2) ** 2;
    assert.ok(occupiedCells / playableCells >= rules.minOcc, `${difficulty} occupancy too low: ${occupiedCells}/${playableCells}`);
    for (const arrow of maze.arrows) {
      const [rayStart, rayEnd] = getExitRay(arrow, maze.boardSize);
      for (let index = 0; index < arrow.points.length - 2; index += 1) {
        assert.equal(
          segmentsIntersect(rayStart, rayEnd, arrow.points[index], arrow.points[index + 1]),
          false,
          `${difficulty} arrow ${arrow.id} exit ray must not hit its own body`,
        );
      }
    }
    let remaining = maze.arrows.map((arrow) => ({ ...arrow, status: 'active' }));
    let waves = 0;
    while (remaining.length > 0) {
      const clearIds = new Set(getClearArrowIds(remaining, maze.boardSize));
      assert.ok(clearIds.size > 0, `expected peeling progress for ${difficulty}`);
      remaining = remaining.filter((arrow) => !clearIds.has(arrow.id));
      waves += 1;
    }
    assert.ok(waves >= rules.minWaves, `${difficulty} expected at least ${rules.minWaves} waves, got ${waves}`);
  }
});

test('hard puzzles use dense mingled paths in all four directions and vary dot appearance from the seed', () => {
  const styles = new Set();
  for (const seed of [1, 2, 3, 42, 70921, 918277]) {
    const maze = generateMaze({ difficulty: 'hard', seed });
    assert.equal(maze.arrows.length, DIFFICULTIES.hard.count);
    assert.equal(maze.boardSize, 27);
    assert.ok(maze.arrows.every((arrow) => arrow.points.length >= 5 && arrow.points.length <= 11));
    const directions = new Set(maze.arrows.map((arrow) => {
      const direction = arrow.points.at(-1);
      const previous = arrow.points.at(-2);
      return `${Math.sign(direction.x - previous.x)},${Math.sign(direction.y - previous.y)}`;
    }));
    assert.equal(directions.size, 4);
    assert.equal(validateMaze(maze.arrows, maze.boardSize).valid, true);
    const occupiedCells = new Set(maze.arrows.flatMap((arrow) => arrow.points.map(({ x, y }) => `${x},${y}`))).size;
    const playableCells = (maze.boardSize - 2) ** 2;
    assert.ok(occupiedCells / playableCells >= 0.85, `expected dense board, got ${occupiedCells}/${playableCells}`);
    assert.ok(occupiedCells / playableCells <= 0.96, `expected safe gaps, got ${occupiedCells}/${playableCells}`);
    const avgLength = maze.arrows.reduce((sum, arrow) => sum + arrow.points.length, 0) / maze.arrows.length;
    assert.ok(avgLength >= 6.5 && avgLength <= 9.5, `expected balanced arrow length, got ${avgLength}`);
    const routeLengths = maze.arrows.map((arrow) => arrow.points.length);
    assert.ok(Math.max(...routeLengths) - Math.min(...routeLengths) >= 4, 'expected a balanced mix of lengths');
    for (const arrow of maze.arrows) {
      const [rayStart, rayEnd] = getExitRay(arrow, maze.boardSize);
      for (let index = 0; index < arrow.points.length - 2; index += 1) {
        assert.equal(
          segmentsIntersect(rayStart, rayEnd, arrow.points[index], arrow.points[index + 1]),
          false,
          `arrow ${arrow.id} exit ray must not hit its own body`,
        );
      }
    }
    let remaining = maze.arrows.map((arrow) => ({ ...arrow, status: 'active' }));
    let waves = 0;
    while (remaining.length > 0) {
      const clearIds = new Set(getClearArrowIds(remaining, maze.boardSize));
      assert.ok(clearIds.size > 0, 'expected peeling progress');
      remaining = remaining.filter((arrow) => !clearIds.has(arrow.id));
      waves += 1;
    }
    assert.ok(waves >= 15, `expected deeply mingled waves, got ${waves}`);
    styles.add(maze.dotStyle);
  }
  assert.equal(styles.size, 3);
});
