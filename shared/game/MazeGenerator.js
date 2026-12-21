import { getExitRay, segmentsIntersect, validateMaze } from './GameEngine.js';

export const DIFFICULTIES = Object.freeze({
  easy: { count: 18, minSteps: 5, maxSteps: 9, boardSize: 21 },
  medium: { count: 32, minSteps: 8, maxSteps: 14, boardSize: 31 },
  hard: { count: 75, minSteps: 18, maxSteps: 46, boardSize: 43 },
});

const DOT_STYLES = Object.freeze(['classic', 'soft', 'bright']);

function createRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function pathHasBlocker(points, arrows, boardSize) {
  const [rayStart, rayEnd] = getExitRay({ points }, boardSize);
  return arrows.some((other) => other.points.some((point, index) => index < other.points.length - 1 &&
    segmentsIntersect(rayStart, rayEnd, point, other.points[index + 1])));
}

function makeCandidate(random, boardSize, minSteps, maxSteps) {
  const directions = [
    { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
  ];
  const stepCount = minSteps + Math.floor(random() * (maxSteps - minSteps + 1));
  const start = {
    x: 1 + Math.floor(random() * (boardSize - 2)),
    y: 1 + Math.floor(random() * (boardSize - 2)),
  };
  const points = [start];
  let previousDirection = null;
  const occupied = new Set([`${start.x},${start.y}`]);

  for (let step = 0; step < stepCount; step += 1) {
    const choices = directions
      .filter((direction) => !previousDirection || direction.x !== -previousDirection.x || direction.y !== -previousDirection.y)
      .sort(() => random() - 0.5);
    let next = null;
    let nextDirection = null;
    for (const direction of choices) {
      const candidate = { x: points.at(-1).x + direction.x, y: points.at(-1).y + direction.y };
      const key = `${candidate.x},${candidate.y}`;
      if (candidate.x < 1 || candidate.y < 1 || candidate.x > boardSize - 2 || candidate.y > boardSize - 2 || occupied.has(key)) continue;
      next = candidate;
      nextDirection = direction;
      break;
    }
    if (!next) return null;
    points.push(next);
    occupied.add(`${next.x},${next.y}`);
    previousDirection = nextDirection;
  }
  return points;
}

function buildAttempt(random, profile, maxCandidateTries) {
  const arrows = [];
  const occupied = new Set();
  let candidateTries = 0;
  while (arrows.length < profile.count && candidateTries < maxCandidateTries) {
    candidateTries += 1;
    const points = makeCandidate(random, profile.boardSize, profile.minSteps, profile.maxSteps);
    if (!points || points.some(({ x, y }) => occupied.has(`${x},${y}`)) || pathHasBlocker(points, arrows, profile.boardSize)) continue;
    arrows.push({ id: `arrow-${arrows.length + 1}`, points, status: 'active' });
    for (const point of points) occupied.add(`${point.x},${point.y}`);
  }
  return arrows.length === profile.count ? arrows : null;
}

function buildDenseHardAttempt(random, profile) {
  const arrows = [];
  const last = profile.boardSize - 1;
  const bands = Array.from({ length: Math.floor(profile.boardSize / 2) }, (_, index) => index);
  bands.sort(() => random() - 0.5);
  const bentBands = new Set(bands.slice(0, 11));

  const add = (points) => arrows.push({ id: `arrow-${arrows.length + 1}`, points, status: 'active' });
  const straightRow = (y) => {
    const split = 19 + Math.floor(random() * 4);
    const left = Array.from({ length: split + 1 }, (_, x) => ({ x, y }));
    const right = Array.from({ length: last - split }, (_, index) => ({ x: split + 1 + index, y }));
    if (random() < 0.5) {
      add(left.reverse());
      add(right.reverse());
    } else {
      add(right);
      add(left);
    }
  };

  for (let band = 0; band < Math.floor(profile.boardSize / 2); band += 1) {
    const topY = band * 2;
    const bottomY = topY + 1;
    if (!bentBands.has(band)) {
      straightRow(topY);
      straightRow(bottomY);
      continue;
    }

    const firstSplit = 19 + Math.floor(random() * 4);
    const secondSplit = 19 + Math.floor(random() * 4);
    if (random() < 0.5) {
      add(Array.from({ length: firstSplit }, (_, x) => ({ x, y: topY })).reverse());
      add([
        ...Array.from({ length: last - firstSplit + 1 }, (_, index) => ({ x: firstSplit + index, y: topY })),
        ...Array.from({ length: last - secondSplit }, (_, index) => ({ x: last - index, y: bottomY })),
      ]);
      add(Array.from({ length: secondSplit + 1 }, (_, x) => ({ x, y: bottomY })).reverse());
    } else {
      add(Array.from({ length: last - firstSplit + 1 }, (_, index) => ({ x: firstSplit + index, y: topY })));
      add([
        ...Array.from({ length: firstSplit }, (_, index) => ({ x: firstSplit - index - 1, y: topY })),
        ...Array.from({ length: secondSplit + 1 }, (_, x) => ({ x, y: bottomY })),
      ]);
      add(Array.from({ length: last - secondSplit }, (_, index) => ({ x: secondSplit + 1 + index, y: bottomY })));
    }
  }
  straightRow(last);
  return arrows.length === profile.count ? arrows : null;
}

export function generateMaze({ difficulty = 'hard', seed = Math.floor(Math.random() * 0x100000000) } = {}) {
  const normalizedDifficulty = difficulty.toLowerCase();
  const profile = DIFFICULTIES[normalizedDifficulty];
  if (!profile) throw new Error(`Unknown difficulty: ${difficulty}`);
  if (!Number.isInteger(seed)) throw new Error('Maze seed must be an integer.');

  const random = createRandom(seed);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const arrows = normalizedDifficulty === 'hard'
      ? buildDenseHardAttempt(random, profile)
      : buildAttempt(random, profile, 4500);
    if (!arrows) continue;
    const validation = validateMaze(arrows, profile.boardSize);
    if (validation.valid) {
      return {
        seed: seed >>> 0,
        difficulty: normalizedDifficulty,
        dotStyle: DOT_STYLES[(seed >>> 0) % DOT_STYLES.length],
        boardSize: profile.boardSize,
        arrows,
        solution: validation.solution,
      };
    }
  }
  throw new Error(`Could not generate a solvable ${normalizedDifficulty} maze for seed ${seed}.`);
}
