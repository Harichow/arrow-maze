import { getExitRay, segmentsIntersect, validateMaze } from './GameEngine.js';

export const DIFFICULTIES = Object.freeze({
  hard: { count: 14, minSteps: 3, maxSteps: 6, boardSize: 15 },
  'very hard': { count: 18, minSteps: 4, maxSteps: 7, boardSize: 17 },
  expert: { count: 20, minSteps: 4, maxSteps: 8, boardSize: 19 },
  insane: { count: 22, minSteps: 5, maxSteps: 9, boardSize: 21 },
});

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

function intersectsExisting(points, arrows) {
  for (let candidateIndex = 0; candidateIndex < points.length - 1; candidateIndex += 1) {
    const a = points[candidateIndex];
    const b = points[candidateIndex + 1];
    for (const arrow of arrows) {
      for (let index = 0; index < arrow.points.length - 1; index += 1) {
        if (segmentsIntersect(a, b, arrow.points[index], arrow.points[index + 1])) return true;
      }
    }
  }
  return false;
}

function pathHasBlocker(points, arrows, boardSize) {
  const arrow = { id: 'candidate', points };
  const [rayStart, rayEnd] = getExitRay(arrow, boardSize);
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
  let candidateTries = 0;
  while (arrows.length < profile.count && candidateTries < maxCandidateTries) {
    candidateTries += 1;
    const points = makeCandidate(random, profile.boardSize, profile.minSteps, profile.maxSteps);
    if (!points || intersectsExisting(points, arrows) || pathHasBlocker(points, arrows, profile.boardSize)) continue;
    arrows.push({ id: `arrow-${arrows.length + 1}`, points, status: 'active' });
  }
  return arrows.length === profile.count ? arrows : null;
}

export function generateMaze({ difficulty = 'expert', seed = Math.floor(Math.random() * 0x100000000) } = {}) {
  const normalizedDifficulty = difficulty.toLowerCase();
  const profile = DIFFICULTIES[normalizedDifficulty];
  if (!profile) throw new Error(`Unknown difficulty: ${difficulty}`);
  if (!Number.isInteger(seed)) throw new Error('Maze seed must be an integer.');

  const random = createRandom(seed);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const arrows = buildAttempt(random, profile, 4500);
    if (!arrows) continue;
    const validation = validateMaze(arrows, profile.boardSize);
    if (validation.valid) {
      return {
        seed: seed >>> 0,
        difficulty: normalizedDifficulty,
        boardSize: profile.boardSize,
        arrows,
        solution: validation.solution,
      };
    }
  }
  throw new Error(`Could not generate a solvable ${normalizedDifficulty} maze for seed ${seed}.`);
}
