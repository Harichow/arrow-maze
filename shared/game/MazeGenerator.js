import { validateMaze } from './GameEngine.js';

export const DIFFICULTIES = Object.freeze({
  easy: { count: 18, minSteps: 4, maxSteps: 9, boardSize: 15, maxStraight: 4, targetOccupancy: 0.88 },
  medium: { count: 32, minSteps: 4, maxSteps: 10, boardSize: 19, maxStraight: 4, targetOccupancy: 0.90 },
  hard: { count: 75, minSteps: 4, maxSteps: 10, boardSize: 27, maxStraight: 4, targetOccupancy: 0.92 },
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

const ORTHOGONAL_DIRS = Object.freeze([
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
]);

function shuffleInPlace(items, random) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
  }
  return items;
}

function getDirKey(points) {
  const head = points.at(-1);
  const prev = points.at(-2);
  return `${Math.sign(head.x - prev.x)},${Math.sign(head.y - prev.y)}`;
}

// Fast grid-based peeling check: guarantees zero deadlocks and zero self-blocking,
// and measures interlocking depth (wave count) and initially clear arrows.
function evaluateSolvable(arrows, boardSize) {
  const min = 1;
  const max = boardSize - 2;
  const grid = Array.from({ length: boardSize }, () => new Int16Array(boardSize).fill(-1));
  for (let index = 0; index < arrows.length; index += 1) {
    for (const point of arrows[index].points) grid[point.y][point.x] = index;
  }

  const rayClear = (arrow) => {
    const head = arrow.points.at(-1);
    const prev = arrow.points.at(-2);
    const dx = Math.sign(head.x - prev.x);
    const dy = Math.sign(head.y - prev.y);
    let x = head.x + dx;
    let y = head.y + dy;
    while (x >= min && x <= max && y >= min && y <= max) {
      if (grid[y][x] !== -1) return false;
      x += dx;
      y += dy;
    }
    return true;
  };

  let remaining = arrows.map((_, index) => index);
  let waves = 0;
  let firstWave = 0;
  while (remaining.length > 0) {
    const clear = [];
    for (const index of remaining) {
      if (rayClear(arrows[index])) clear.push(index);
    }
    if (!clear.length) return { solvable: false, waves, firstWave };
    if (waves === 0) firstWave = clear.length;
    waves += 1;
    for (const index of clear) {
      for (const point of arrows[index].points) grid[point.y][point.x] = -1;
    }
    const clearSet = new Set(clear);
    remaining = remaining.filter((index) => !clearSet.has(index));
  }
  return { solvable: true, waves, firstWave };
}

// Count immediately adjacent arrow heads pointing in the exact same direction.
function countParallelAdjacentHeads(arrows, boardSize) {
  const headDirs = new Map();
  for (const arrow of arrows) {
    const head = arrow.points.at(-1);
    headDirs.set(head.y * boardSize + head.x, getDirKey(arrow.points));
  }
  let pairs = 0;
  for (const arrow of arrows) {
    const head = arrow.points.at(-1);
    const dir = getDirKey(arrow.points);
    for (const delta of ORTHOGONAL_DIRS) {
      if (headDirs.get((head.y + delta.dy) * boardSize + (head.x + delta.dx)) === dir) pairs += 1;
    }
  }
  return pairs / 2;
}

// Balanced, mingled, full-board reverse-peeling generator:
// 1. Places arrows symmetrically across all four quadrants using balanced exit
//    directions, short-to-medium lengths, capped straight runs, and a penalty
//    against adjacent same-direction arrow heads.
// 2. Runs a randomized orientation-flip mingling pass that flips arrows
//    whenever the board remains 100% solvable and becomes more deeply tangled
//    (more peeling waves, fewer immediately clear arrows, fewer parallel pairs).
function buildPeelingAttempt(random, {
  count,
  boardSize,
  minLen,
  maxLen,
  maxStraight = 4,
  targetOccupancy = 0.90,
}) {
  const min = 1;
  const max = boardSize - 2;
  const occupied = Array.from({ length: boardSize }, () => new Uint8Array(boardSize));
  const headGrid = Array.from({ length: boardSize }, () => Array(boardSize).fill(null));
  const arrows = [];
  const center = (boardSize - 1) / 2;
  const playableCells = (boardSize - 2) ** 2;
  const targetTotalCells = Math.round(playableCells * targetOccupancy);
  const dirCounts = new Map([['1,0', 0], ['-1,0', 0], ['0,1', 0], ['0,-1', 0]]);
  const quadCounts = [0, 0, 0, 0];
  let usedCells = 0;

  const quadOf = (x, y) => (y >= center ? 2 : 0) + (x >= center ? 1 : 0);
  const isFree = (x, y) => x >= min && x <= max && y >= min && y <= max && !occupied[y][x];

  const isRayClear = (x, y, dir) => {
    let cx = x + dir.dx;
    let cy = y + dir.dy;
    while (cx >= min && cx <= max && cy >= min && cy <= max) {
      if (occupied[cy][cx]) return false;
      cx += dir.dx;
      cy += dir.dy;
    }
    return true;
  };

  const isOnRay = (px, py, hx, hy, dir) => (
    dir.dx > 0 ? py === hy && px > hx
      : dir.dx < 0 ? py === hy && px < hx
        : dir.dy > 0 ? px === hx && py > hy
          : px === hx && py < hy
  );

  const countAdjacentBlocked = (x, y, visited) => {
    let blocked = 0;
    for (const dir of ORTHOGONAL_DIRS) {
      const nx = x + dir.dx;
      const ny = y + dir.dy;
      if (nx < min || nx > max || ny < min || ny > max || occupied[ny][nx] || visited.has(ny * boardSize + nx)) {
        blocked += 1;
      }
    }
    return blocked;
  };

  const allCells = [];
  for (let y = min; y <= max; y += 1) {
    for (let x = min; x <= max; x += 1) {
      const dx = Math.abs(x - center);
      const dy = Math.abs(y - center);
      allCells.push({ x, y, quad: quadOf(x, y), dist: Math.max(dx, dy) + 0.12 * Math.hypot(dx, dy) });
    }
  }
  allCells.sort((first, second) => first.dist - second.dist);

  for (let arrowIndex = 0; arrowIndex < count; arrowIndex += 1) {
    const remainingArrows = count - arrowIndex;
    const idealAvg = Math.max(minLen, Math.min(maxLen, Math.round((targetTotalCells - usedCells) / remainingArrows)));

    const candidates = [];
    for (const cell of allCells) {
      if (occupied[cell.y][cell.x]) continue;
      for (const dir of ORTHOGONAL_DIRS) {
        const backX = cell.x - dir.dx;
        const backY = cell.y - dir.dy;
        if (!isFree(backX, backY) || !isRayClear(cell.x, cell.y, dir)) continue;
        const dirKey = `${dir.dx},${dir.dy}`;
        let adjSameHead = 0;
        for (const delta of ORTHOGONAL_DIRS) {
          const nx = cell.x + delta.dx;
          const ny = cell.y + delta.dy;
          if (nx >= min && nx <= max && ny >= min && ny <= max && headGrid[ny][nx] === dirKey) {
            adjSameHead += 1;
          }
        }
        const minQuad = Math.min(...quadCounts);
        const quadLag = quadCounts[cell.quad] - minQuad;
        const score = -cell.dist * 1.15 - quadLag * 0.12 - dirCounts.get(dirKey) * 0.12 - adjSameHead * 2.5 + random() * 2.4;
        candidates.push({ x: cell.x, y: cell.y, dir, score });
      }
      if (candidates.length >= 220 && remainingArrows > 20) break;
    }
    if (!candidates.length) return null;
    candidates.sort((first, second) => second.score - first.score);

    const spread = remainingArrows > 10 ? 2 : 1;
    const targetLen = Math.max(
      minLen,
      Math.min(maxLen, idealAvg + Math.floor((random() - 0.5) * (spread * 2 + 1))),
    );

    let bestPath = null;
    let bestScore = -Infinity;
    const maxStarts = Math.min(candidates.length, remainingArrows <= 20 ? 220 : 45);

    for (let startIndex = 0; startIndex < maxStarts; startIndex += 1) {
      const start = candidates[startIndex];
      const backX = start.x - start.dir.dx;
      const backY = start.y - start.dir.dy;
      const path = [{ x: start.x, y: start.y }, { x: backX, y: backY }];
      const visited = new Set([start.y * boardSize + start.x, backY * boardSize + backX]);
      let currentDir = { dx: -start.dir.dx, dy: -start.dir.dy };
      let runLen = 1;
      let x = backX;
      let y = backY;
      let turns = 0;

      while (path.length < targetLen) {
        const nextDirs = ORTHOGONAL_DIRS.filter((dir) => {
          const nx = x + dir.dx;
          const ny = y + dir.dy;
          return isFree(nx, ny)
            && !isOnRay(nx, ny, start.x, start.y, start.dir)
            && !visited.has(ny * boardSize + nx);
        });
        if (!nextDirs.length) break;

        let chosen = null;
        let bestMoveScore = -Infinity;
        for (const dir of nextDirs) {
          const nx = x + dir.dx;
          const ny = y + dir.dy;
          const isTurn = dir.dx !== currentDir.dx || dir.dy !== currentDir.dy;
          if (!isTurn && runLen >= maxStraight && nextDirs.length > 1) continue;

          const dist = Math.max(Math.abs(nx - center), Math.abs(ny - center));
          let score = -dist * 0.65 + countAdjacentBlocked(nx, ny, visited) * 2.4;
          if (turns < 1 && isTurn) score += 2.6;
          else if (!isTurn && runLen < 2) score += 1.0;
          else if (isTurn && runLen >= 2) score += 1.8;
          else if (isTurn && random() < 0.52) score += 1.0;
          score += random() * 1.1;
          if (score > bestMoveScore) {
            bestMoveScore = score;
            chosen = dir;
          }
        }
        if (!chosen) chosen = nextDirs[0];

        if (chosen.dx !== currentDir.dx || chosen.dy !== currentDir.dy) {
          turns += 1;
          runLen = 1;
        } else {
          runLen += 1;
        }
        x += chosen.dx;
        y += chosen.dy;
        currentDir = chosen;
        path.push({ x, y });
        visited.add(y * boardSize + x);
      }

      const requiredTurns = remainingArrows <= 15 ? 0 : 1;
      if (path.length >= minLen && turns >= requiredTurns) {
        const score = -Math.abs(path.length - targetLen) * 1.4
          + (path.length === targetLen ? 4 : 0)
          + Math.min(turns, 3) * 0.4;
        if (score > bestScore) {
          bestScore = score;
          bestPath = path;
          if (path.length === targetLen && turns >= 2) break;
        }
      }
    }

    if (!bestPath) return null;
    bestPath.reverse();
    for (const point of bestPath) {
      occupied[point.y][point.x] = 1;
      quadCounts[quadOf(point.x, point.y)] += 1;
    }
    const head = bestPath.at(-1);
    const dirKey = getDirKey(bestPath);
    headGrid[head.y][head.x] = dirKey;
    dirCounts.set(dirKey, dirCounts.get(dirKey) + 1);
    usedCells += bestPath.length;
    arrows.push({ id: `arrow-${arrows.length + 1}`, points: bestPath, status: 'active' });
  }

  // Randomize & mingle orientations while keeping the board 100% solvable.
  let current = evaluateSolvable(arrows, boardSize);
  let adjacentSamePairs = countParallelAdjacentHeads(arrows, boardSize);
  if (!current.solvable) return null;

  const order = shuffleInPlace(arrows.map((_, index) => index), random);
  for (let pass = 0; pass < 3; pass += 1) {
    for (const index of order) {
      const arrow = arrows[index];
      arrow.points.reverse();
      const trial = evaluateSolvable(arrows, boardSize);
      if (!trial.solvable) {
        arrow.points.reverse();
        continue;
      }
      const trialPairs = countParallelAdjacentHeads(arrows, boardSize);
      const before = current.waves * 3.0 - current.firstWave * 1.6 - adjacentSamePairs * 2.5;
      const after = trial.waves * 3.0 - trial.firstWave * 1.6 - trialPairs * 2.5;
      if (after > before || (after === before && random() < 0.5)) {
        current = trial;
        adjacentSamePairs = trialPairs;
      } else {
        arrow.points.reverse();
      }
    }
  }

  return arrows;
}

function buildProfileAttempt(random, profile) {
  return buildPeelingAttempt(random, {
    count: profile.count,
    boardSize: profile.boardSize,
    minLen: profile.minSteps + 1,
    maxLen: profile.maxSteps + 1,
    maxStraight: profile.maxStraight,
    targetOccupancy: profile.targetOccupancy,
  });
}

export function generateMaze({ difficulty = 'hard', seed = Math.floor(Math.random() * 0x100000000) } = {}) {
  const normalizedDifficulty = difficulty.toLowerCase();
  const profile = DIFFICULTIES[normalizedDifficulty];
  if (!profile) throw new Error(`Unknown difficulty: ${difficulty}`);
  if (!Number.isInteger(seed)) throw new Error('Maze seed must be an integer.');

  const random = createRandom(seed);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const arrows = buildProfileAttempt(random, profile);
    if (!arrows) continue;
    const directions = new Set(arrows.map((arrow) => getDirKey(arrow.points)));
    if (directions.size < 4) continue;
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
