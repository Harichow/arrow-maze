const EPSILON = 1e-9;

export function getArrowDirection(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const from = points.at(-2);
  const to = points.at(-1);
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  if ((dx === 0) === (dy === 0)) return null;
  return { dx, dy };
}

export function segmentsIntersect(a, b, c, d) {
  const aHorizontal = Math.abs(a.y - b.y) < EPSILON;
  const cHorizontal = Math.abs(c.y - d.y) < EPSILON;

  if (aHorizontal && cHorizontal) {
    if (Math.abs(a.y - c.y) >= EPSILON) return false;
    return Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <=
      Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + EPSILON;
  }

  if (!aHorizontal && !cHorizontal) {
    if (Math.abs(a.x - c.x) >= EPSILON) return false;
    return Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <=
      Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + EPSILON;
  }

  const horizontalStart = aHorizontal ? a : c;
  const horizontalEnd = aHorizontal ? b : d;
  const verticalStart = aHorizontal ? c : a;
  const verticalEnd = aHorizontal ? d : b;
  const x = verticalStart.x;
  const y = horizontalStart.y;
  return x >= Math.min(horizontalStart.x, horizontalEnd.x) - EPSILON &&
    x <= Math.max(horizontalStart.x, horizontalEnd.x) + EPSILON &&
    y >= Math.min(verticalStart.y, verticalEnd.y) - EPSILON &&
    y <= Math.max(verticalStart.y, verticalEnd.y) + EPSILON;
}

export function validateArrowPath(points, boardSize) {
  if (!Array.isArray(points) || points.length < 2) return { valid: false, reason: 'An arrow needs at least two points.' };
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x < 0 || point.y < 0 || point.x > boardSize - 1 || point.y > boardSize - 1) {
      return { valid: false, reason: 'Arrow points must stay inside the board.' };
    }
  }
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const sameX = Math.abs(previous.x - current.x) < EPSILON;
    const sameY = Math.abs(previous.y - current.y) < EPSILON;
    if (sameX === sameY) return { valid: false, reason: 'Arrow segments must be non-zero and orthogonal.' };
  }
  for (let first = 0; first < points.length - 1; first += 1) {
    for (let second = first + 2; second < points.length - 1; second += 1) {
      if (segmentsIntersect(points[first], points[first + 1], points[second], points[second + 1])) {
        return { valid: false, reason: 'An arrow cannot cross or overlap itself.' };
      }
    }
  }
  if (!getArrowDirection(points)) return { valid: false, reason: 'The arrow must end with a straight segment.' };
  return { valid: true };
}

export function getExitRay(arrow, boardSize) {
  const endpoint = arrow.points.at(-1);
  const { dx, dy } = getArrowDirection(arrow.points);
  if (dx > 0) return [endpoint, { x: boardSize - 1, y: endpoint.y }];
  if (dx < 0) return [endpoint, { x: 0, y: endpoint.y }];
  if (dy > 0) return [endpoint, { x: endpoint.x, y: boardSize - 1 }];
  return [endpoint, { x: endpoint.x, y: 0 }];
}

function pointToSegmentDistance(point, start, end) {
  if (Math.abs(start.y - end.y) < EPSILON) {
    const x = Math.max(Math.min(start.x, end.x), Math.min(Math.max(start.x, end.x), point.x));
    return Math.hypot(point.x - x, point.y - start.y);
  }
  const y = Math.max(Math.min(start.y, end.y), Math.min(Math.max(start.y, end.y), point.y));
  return Math.hypot(point.x - start.x, point.y - y);
}

export function validateArrowheadClearance(arrows, minimumGap = 0.75) {
  for (const arrow of arrows) {
    const tip = arrow.points.at(-1);
    for (let index = 0; index < arrow.points.length - 2; index += 1) {
      if (pointToSegmentDistance(tip, arrow.points[index], arrow.points[index + 1]) < minimumGap) {
        return { valid: false, reason: `Arrowhead ${arrow.id} is too close to its own path.`, arrowId: arrow.id };
      }
    }
    for (const other of arrows) {
      if (other.id === arrow.id) continue;
      for (let index = 0; index < other.points.length - 1; index += 1) {
        if (pointToSegmentDistance(tip, other.points[index], other.points[index + 1]) < minimumGap) {
          return { valid: false, reason: `Arrowhead ${arrow.id} is too close to arrow ${other.id}.`, arrowId: arrow.id };
        }
      }
      if (Math.hypot(tip.x - other.points.at(-1).x, tip.y - other.points.at(-1).y) < minimumGap) {
        return { valid: false, reason: `Arrowheads ${arrow.id} and ${other.id} overlap.`, arrowId: arrow.id };
      }
    }
  }
  return { valid: true };
}

export function findBlockingArrow(arrow, arrows, boardSize) {
  const [rayStart, rayEnd] = getExitRay(arrow, boardSize);
  for (const other of arrows) {
    if (other.id === arrow.id || !['active', 'error'].includes(other.status)) continue;
    for (let index = 0; index < other.points.length - 1; index += 1) {
      if (segmentsIntersect(rayStart, rayEnd, other.points[index], other.points[index + 1])) {
        return other;
      }
    }
  }
  return null;
}

export function getClearArrowIds(arrows, boardSize) {
  return arrows
    .filter((arrow) => arrow.status === 'active' && !findBlockingArrow(arrow, arrows, boardSize))
    .map((arrow) => arrow.id);
}

export function validateMaze(arrows, boardSize) {
  if (!Number.isInteger(boardSize) || boardSize < 2) return { valid: false, reason: 'Board size must be an integer of at least two.' };
  if (!Array.isArray(arrows) || arrows.length === 0) return { valid: false, reason: 'Maze needs at least one arrow.' };
  const ids = new Set();
  for (const arrow of arrows) {
    if (!arrow.id || ids.has(arrow.id)) return { valid: false, reason: 'Arrow IDs must be unique.' };
    ids.add(arrow.id);
    const pathResult = validateArrowPath(arrow.points, boardSize);
    if (!pathResult.valid) return { ...pathResult, arrowId: arrow.id };
  }

  for (let firstArrow = 0; firstArrow < arrows.length; firstArrow += 1) {
    for (let secondArrow = firstArrow + 1; secondArrow < arrows.length; secondArrow += 1) {
      const first = arrows[firstArrow];
      const second = arrows[secondArrow];
      for (let firstSegment = 0; firstSegment < first.points.length - 1; firstSegment += 1) {
        for (let secondSegment = 0; secondSegment < second.points.length - 1; secondSegment += 1) {
          const firstStart = first.points[firstSegment];
          const firstEnd = first.points[firstSegment + 1];
          const secondStart = second.points[secondSegment];
          const secondEnd = second.points[secondSegment + 1];
          if (segmentsIntersect(firstStart, firstEnd, secondStart, secondEnd)) {
            return { valid: false, reason: `Arrows ${first.id} and ${second.id} intersect.` };
          }
          const gap = Math.min(
            pointToSegmentDistance(firstStart, secondStart, secondEnd),
            pointToSegmentDistance(firstEnd, secondStart, secondEnd),
            pointToSegmentDistance(secondStart, firstStart, firstEnd),
            pointToSegmentDistance(secondEnd, firstStart, firstEnd),
          );
          if (gap < 0.75) return { valid: false, reason: `Arrows ${first.id} and ${second.id} are too close.` };
        }
      }
    }
  }

  const headClearance = validateArrowheadClearance(arrows);
  if (!headClearance.valid) return headClearance;

  const remaining = arrows.map((arrow) => ({ ...arrow, status: 'active' }));
  const solution = [];
  while (remaining.length > 0) {
    const clearId = getClearArrowIds(remaining, boardSize)[0];
    if (!clearId) return { valid: false, reason: 'The maze contains a deadlock.', solution: null };
    solution.push(clearId);
    remaining.splice(remaining.findIndex((arrow) => arrow.id === clearId), 1);
  }
  return { valid: true, solution };
}

export function createGameState(arrows, boardSize) {
  const validation = validateMaze(arrows, boardSize);
  if (!validation.valid) throw new Error(`Cannot start an invalid maze: ${validation.reason}`);
  return {
    boardSize,
    arrows: arrows.map((arrow) => ({ ...arrow, points: arrow.points.map((point) => ({ ...point })), status: 'active' })),
    total: arrows.length,
    cleared: 0,
    lives: 3,
    phase: 'playing',
    errorArrowId: null,
  };
}

export function getGameStats(state) {
  const remaining = state.total - state.cleared;
  return {
    total: state.total,
    cleared: state.cleared,
    remaining,
    percentage: state.total === 0 ? 100 : (state.cleared / state.total) * 100,
    lives: state.lives,
  };
}

export function attemptArrow(state, arrowId) {
  if (state.phase !== 'playing') return { state, outcome: 'finished' };
  const selected = state.arrows.find((arrow) => arrow.id === arrowId);
  if (!selected || selected.status !== 'active') return { state, outcome: 'ignored' };
  const blocker = findBlockingArrow(selected, state.arrows, state.boardSize);
  if (blocker) {
    const lives = Math.max(0, state.lives - 1);
    return {
      state: {
        ...state,
        lives,
        phase: lives === 0 ? 'lost' : state.phase,
        errorArrowId: arrowId,
        arrows: state.arrows.map((arrow) => arrow.id === arrowId ? { ...arrow, status: 'error' } : arrow),
      },
      outcome: 'blocked',
      blockerId: blocker.id,
    };
  }

  const cleared = state.cleared + 1;
  return {
    state: {
      ...state,
      cleared,
      phase: cleared === state.total ? 'won' : state.phase,
      errorArrowId: null,
      arrows: state.arrows.map((arrow) => arrow.id === arrowId ? { ...arrow, status: 'clearing' } : arrow),
    },
    outcome: 'cleared',
  };
}

export function restoreArrowAfterError(state, arrowId) {
  return {
    ...state,
    errorArrowId: state.errorArrowId === arrowId ? null : state.errorArrowId,
    arrows: state.arrows.map((arrow) => arrow.id === arrowId && arrow.status === 'error'
      ? { ...arrow, status: 'active' }
      : arrow),
  };
}

export function finishArrowExit(state, arrowId) {
  return {
    ...state,
    arrows: state.arrows.map((arrow) => arrow.id === arrowId && arrow.status === 'clearing'
      ? { ...arrow, status: 'removed' }
      : arrow),
  };
}
