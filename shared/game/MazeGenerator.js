import { getExitRay, segmentsIntersect, validateMaze } from './GameEngine.js';

export const DIFFICULTIES = Object.freeze({
  easy: { count: 18, minSteps: 5, maxSteps: 9, boardSize: 21 },
  medium: { count: 32, minSteps: 8, maxSteps: 14, boardSize: 31 },
  hard: { count: 75, minSteps: 12, maxSteps: 22, boardSize: 43 },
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

function buildHardAttempt(random, profile) {
  const makeRegions = () => {
    const regions = [{ x: 1, y: 1, width: profile.boardSize - 2, height: profile.boardSize - 2 }];
    const minimumRegionArea = 14;
    while (regions.length < profile.count) {
      const options = regions.flatMap((region, index) => {
        const splits = [];
        if (region.width >= 6) {
          for (let cut = 3; cut <= region.width - 3; cut += 1) {
            if (cut * region.height >= minimumRegionArea && (region.width - cut) * region.height >= minimumRegionArea) {
              splits.push({ index, axis: 'x', cut, area: region.width * region.height });
            }
          }
        }
        if (region.height >= 6) {
          for (let cut = 3; cut <= region.height - 3; cut += 1) {
            if (cut * region.width >= minimumRegionArea && (region.height - cut) * region.width >= minimumRegionArea) {
              splits.push({ index, axis: 'y', cut, area: region.width * region.height });
            }
          }
        }
        return splits;
      }).sort((first, second) => second.area - first.area);
      if (!options.length) return null;
      const largestArea = options[0].area;
      const nearLargest = options.filter((option) => option.area >= largestArea * 0.68);
      const selected = nearLargest[Math.floor(random() * nearLargest.length)];
      const region = regions[selected.index];
      const first = selected.axis === 'x'
        ? { ...region, width: selected.cut }
        : { ...region, height: selected.cut };
      const second = selected.axis === 'x'
        ? { ...region, x: region.x + selected.cut, width: region.width - selected.cut }
        : { ...region, y: region.y + selected.cut, height: region.height - selected.cut };
      regions.splice(selected.index, 1, first, second);
    }
    return regions.sort(() => random() - 0.5);
  };
  const makeLocalPath = (region) => {
    const center = (profile.boardSize - 1) / 2;
    const horizontal = region.width >= 4 && region.height >= 4
      ? random() < 0.5
      : region.height >= 4;
    const dx = region.x + region.width / 2 - center;
    const dy = region.y + region.height / 2 - center;
    const sign = horizontal ? Math.sign(dx) || (random() < 0.5 ? -1 : 1) : Math.sign(dy) || (random() < 0.5 ? -1 : 1);
    const directions = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    const capacity = region.width * region.height;
    const maxSteps = capacity - 2;
    const isUnvisitedConnected = (blocked) => {
      const cells = new Set();
      for (let y = region.y; y < region.y + region.height; y += 1) {
        for (let x = region.x; x < region.x + region.width; x += 1) {
          const key = `${x},${y}`;
          if (!blocked.has(key)) cells.add(key);
        }
      }
      if (cells.size < 2) return true;
      const firstKey = cells.values().next().value;
      const [firstX, firstY] = firstKey.split(',').map(Number);
      const pending = [{ x: firstX, y: firstY }];
      cells.delete(firstKey);
      while (pending.length) {
        const current = pending.pop();
        for (const delta of directions) {
          const key = `${current.x + delta.x},${current.y + delta.y}`;
          if (cells.delete(key)) {
            pending.push({ x: current.x + delta.x, y: current.y + delta.y });
          }
        }
      }
      return cells.size === 0;
    };
    for (let attempt = 0; attempt < 1400; attempt += 1) {
      // Vary route lengths inside each region while keeping enough occupancy
      // for a dense board. Small split regions stay fully packed so they do
      // not turn into tiny detached arrows.
      const target = capacity <= 10
        ? maxSteps
        : Math.max(14, Math.floor(capacity * (0.82 + random() * 0.16)) - 1);
      const start = { x: region.x + Math.floor(random() * region.width), y: region.y + Math.floor(random() * region.height) };
      const points = [start];
      const visited = new Set([`${start.x},${start.y}`]);
      let prior = null;
      let turns = 0;
      let failed = false;
      for (let step = 0; step < target; step += 1) {
        let choices = directions.filter((direction) => {
          if (prior && direction.x === -prior.x && direction.y === -prior.y) return false;
          const next = { x: points.at(-1).x + direction.x, y: points.at(-1).y + direction.y };
          if (next.x < region.x || next.y < region.y || next.x >= region.x + region.width || next.y >= region.y + region.height || visited.has(`${next.x},${next.y}`)) return false;
          const trial = new Set(visited);
          trial.add(`${next.x},${next.y}`);
          return isUnvisitedConnected(trial);
        });
        if (step === target - 1) {
          choices = choices.filter((direction) => {
            if (horizontal) return direction.x === sign && (sign > 0
              ? points.at(-1).x + 1 === region.x + region.width - 1
              : points.at(-1).x - 1 === region.x);
            return direction.y === sign && (sign > 0
              ? points.at(-1).y + 1 === region.y + region.height - 1
              : points.at(-1).y - 1 === region.y);
          });
        }
        if (!choices.length) { failed = true; break; }
        const turnChoices = choices.filter((direction) => prior && (direction.x !== prior.x || direction.y !== prior.y));
        const options = turnChoices.length && random() < 0.64 ? turnChoices : choices;
        const direction = options[Math.floor(random() * options.length)];
        if (prior && (direction.x !== prior.x || direction.y !== prior.y)) turns += 1;
        const next = { x: points.at(-1).x + direction.x, y: points.at(-1).y + direction.y };
        points.push(next);
        visited.add(`${next.x},${next.y}`);
        prior = direction;
      }
      if (!failed && turns >= 2) return points;
    }
    return null;
  };

  // Each dense regional route exits toward its nearest board edge. Dependencies
  // point outward, preserving a clear, verifiable order for the solver.
  const regions = makeRegions();
  if (!regions) return null;
  const arrows = [];
  for (const region of regions) {
    const points = makeLocalPath(region);
    if (!points) return null;
    arrows.push({ id: `arrow-${arrows.length + 1}`, points, status: 'active' });
  }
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
      ? buildHardAttempt(random, profile)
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
