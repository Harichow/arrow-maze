import test from 'node:test';
import assert from 'node:assert/strict';
import { findBlockingArrow, getClearArrowIds } from '../../../shared/game/GameEngine.js';
import { RoomError, RoomManager } from './RoomManager.js';
import { generateMaze } from '../../../shared/game/MazeGenerator.js';

function fixture(overrides = {}) {
  let clock = 1000;
  const manager = new RoomManager({
    ttlMs: 500,
    now: () => clock,
    codeFactory: () => 'MAZE729',
    seedFactory: () => 42,
    matchIdFactory: () => 'match-test-1',
    mazeFactory: generateMaze,
    ...overrides,
  });
  return { manager, advance: (amount) => { clock += amount; } };
}

test('creates a seven-character private room with a host and two slots', () => {
  const { manager } = fixture();
  const room = manager.createRoom('socket-host', 'Hari');
  assert.equal(room.code, 'MAZE729');
  assert.equal(room.playerCount, 1);
  assert.equal(room.capacity, 2);
  assert.equal(room.difficulty, 'medium');
  assert.deepEqual(room.players, [{ username: 'Hari', role: 'host', connected: true }]);
});

test('joins a guest, normalizes the room code, and rejects duplicate names', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  assert.throws(() => manager.joinRoom('duplicate-guest', 'MAZE729', ' hari '), (error) => {
    assert.ok(error instanceof RoomError);
    assert.equal(error.code, 'DUPLICATE_USERNAME');
    return true;
  });
  const room = manager.joinRoom('socket-guest', 'maze729', 'Mina');
  assert.equal(room.playerCount, 2);
  assert.equal(room.players[1].role, 'guest');
});

test('rejects invalid codes, full rooms, and a socket attempting two rooms', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  assert.throws(() => manager.joinRoom('socket-other', 'NOPE999', 'Mina'), { code: 'ROOM_NOT_FOUND' });
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  assert.throws(() => manager.joinRoom('socket-third', 'MAZE729', 'Lee'), { code: 'ROOM_FULL' });
  assert.throws(() => manager.createRoom('socket-host', 'Second room'), { code: 'ALREADY_IN_ROOM' });
});

test('guest departure frees the slot and host departure closes the room', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  assert.equal(manager.leaveRoom('socket-guest').kind, 'guest-left');
  assert.equal(manager.getRoomForSocket('socket-host').playerCount, 1);
  assert.equal(manager.leaveRoom('socket-host').kind, 'host-left');
  assert.equal(manager.size, 0);
});

test('expires a waiting room and releases all room membership', () => {
  const { manager, advance } = fixture();
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  advance(501);
  assert.equal(manager.expireRooms()[0].code, 'MAZE729');
  assert.equal(manager.size, 0);
  assert.equal(manager.getRoomForSocket('socket-host'), null);
  assert.equal(manager.getRoomForSocket('socket-guest'), null);
});

test('validates usernames and keeps private socket IDs out of public room state', () => {
  const { manager } = fixture();
  assert.throws(() => manager.createRoom('bad', '   '), { code: 'INVALID_USERNAME' });
  manager.createRoom('socket-host', 'Hari');
  const publicRoom = manager.getRoomForSocket('socket-host');
  assert.equal(Object.hasOwn(publicRoom.players[0], 'socketId'), false);
});

test('only a joined guest can request a start and duplicate requests are rejected', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  assert.throws(() => manager.requestStart('socket-host'), { code: 'GUEST_ONLY_REQUEST' });
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');

  const room = manager.requestStart('socket-guest');
  assert.deepEqual(room.startRequest, { guestUsername: 'Mina', requestedAt: 1000 });
  assert.throws(() => manager.requestStart('socket-guest'), { code: 'START_REQUEST_PENDING' });
  assert.equal(manager.getRoomForSocket('socket-host').startRequest.guestUsername, 'Mina');
});

test('only the host can choose easy, medium, or hard difficulty before the match', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  assert.throws(() => manager.setDifficulty('socket-guest', 'hard'), { code: 'HOST_ONLY_DIFFICULTY' });
  assert.throws(() => manager.setDifficulty('socket-host', 'insane'), { code: 'INVALID_DIFFICULTY' });
  const room = manager.setDifficulty('socket-host', 'hard');
  assert.equal(room.difficulty, 'hard');
});

test('only the host can authorize a pending request and start one validated seeded maze', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  manager.setDifficulty('socket-host', 'hard');
  manager.requestStart('socket-guest');
  assert.throws(() => manager.authorizeStart('socket-guest'), { code: 'HOST_ONLY_START' });

  const { room, match } = manager.authorizeStart('socket-host');
  assert.equal(room.status, 'starting');
  assert.equal(room.startRequest.guestUsername, 'Mina');
  assert.equal(match.matchId, 'match-test-1');
  assert.equal(match.startAt, 4000);
  assert.equal(match.maze.seed, 42);
  assert.equal(match.maze.difficulty, 'hard');
  assert.equal(typeof match.maze.dotStyle, 'string');
  assert.equal(match.maze.arrows.length, 75);
  assert.equal(Object.hasOwn(match.maze, 'solution'), false);
  assert.throws(() => manager.authorizeStart('socket-host'), { code: 'MATCH_ALREADY_STARTED' });
});

test('guest departure clears a pending start request', () => {
  const { manager } = fixture();
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  manager.requestStart('socket-guest');
  const departure = manager.leaveRoom('socket-guest');
  assert.equal(departure.kind, 'guest-left');
  assert.equal(departure.room.startRequest, null);
  assert.equal(departure.room.status, 'waiting');
});

test('validates moves on the server and returns only each player’s own and opponent statistics', () => {
  const { manager, advance } = fixture({
    mazeFactory: () => ({
      seed: 42,
      difficulty: 'hard',
      boardSize: 5,
      arrows: [
        { id: 'arrow-blocked', points: [{ x: 1, y: 2 }, { x: 2, y: 2 }] },
        { id: 'arrow-clear', points: [{ x: 3, y: 1 }, { x: 3, y: 2 }] },
      ],
    }),
  });
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  manager.setDifficulty('socket-host', 'hard');
  manager.requestStart('socket-guest');
  const { match } = manager.authorizeStart('socket-host');
  const activeMazeArrows = match.maze.arrows.map((arrow) => ({ ...arrow, status: 'active' }));
  const blockedArrow = activeMazeArrows.find((arrow) => findBlockingArrow(arrow, activeMazeArrows, match.maze.boardSize));
  const clearArrowId = getClearArrowIds(activeMazeArrows, match.maze.boardSize)[0];
  assert.ok(blockedArrow);
  assert.throws(() => manager.submitMove('socket-host', { matchId: match.matchId, arrowId: clearArrowId, sequence: 1 }), { code: 'MATCH_NOT_STARTED' });

  advance(3001);
  const blocked = manager.submitMove('socket-host', { matchId: match.matchId, arrowId: blockedArrow.id, sequence: 1 });
  assert.equal(blocked.result.outcome, 'blocked');
  assert.equal(blocked.result.stats.lives, 2);
  assert.equal(blocked.result.stats.cleared, 0);
  assert.equal(blocked.opponent.lives, 3);
  assert.equal(blocked.opponentSocketId, 'socket-guest');

  const cleared = manager.submitMove('socket-host', { matchId: match.matchId, arrowId: clearArrowId, sequence: 2 });
  assert.equal(cleared.result.outcome, 'cleared');
  assert.equal(cleared.result.stats.cleared, 1);
  assert.equal(cleared.result.stats.remaining, match.maze.arrows.length - 1);
  assert.equal(cleared.result.stats.percentage, Number((100 / match.maze.arrows.length).toFixed(1)));
  assert.throws(() => manager.submitMove('socket-host', { matchId: match.matchId, arrowId: clearArrowId, sequence: 2 }), { code: 'INVALID_SEQUENCE' });

  const snapshots = manager.getLiveMatchStats();
  const hostSnapshot = snapshots.find((snapshot) => snapshot.socketId === 'socket-host');
  const guestSnapshot = snapshots.find((snapshot) => snapshot.socketId === 'socket-guest');
  assert.equal(hostSnapshot.own.cleared, 1);
  assert.equal(hostSnapshot.opponent.username, 'Mina');
  assert.equal(guestSnapshot.own.cleared, 0);
  assert.equal(guestSnapshot.opponent.lives, 2);
  assert.equal(Object.hasOwn(guestSnapshot.opponent, 'arrows'), false);
});

test('first player to finish wins and the opponent receives a timed-out result', () => {
  const { manager, advance } = fixture({
    mazeFactory: ({ difficulty, seed }) => ({
      seed,
      difficulty,
      dotStyle: 'classic',
      boardSize: 5,
      arrows: [{ id: 'arrow-finish', points: [{ x: 1, y: 1 }, { x: 2, y: 1 }] }],
    }),
  });
  manager.createRoom('socket-host', 'Hari');
  manager.joinRoom('socket-guest', 'MAZE729', 'Mina');
  manager.requestStart('socket-guest');
  const { match } = manager.authorizeStart('socket-host');
  advance(3001);

  const completion = manager.submitMove('socket-host', { matchId: match.matchId, arrowId: 'arrow-finish', sequence: 1 });
  assert.equal(completion.result.stats.phase, 'won');
  assert.equal(completion.finished.length, 2);
  const hostResult = completion.finished.find(([socketId]) => socketId === 'socket-host')[1];
  const guestResult = completion.finished.find(([socketId]) => socketId === 'socket-guest')[1];
  assert.equal(hostResult.outcome, 'won');
  assert.equal(hostResult.winnerUsername, 'Hari');
  assert.equal(guestResult.outcome, 'timeout');
  assert.equal(guestResult.winnerUsername, 'Hari');
  assert.equal(guestResult.own.phase, 'timeout');
  assert.equal(manager.getRoomForSocket('socket-host').status, 'finished');
  assert.throws(() => manager.submitMove('socket-guest', { matchId: match.matchId, arrowId: 'arrow-finish', sequence: 1 }), { code: 'MATCH_FINISHED' });
  const rematchRoom = manager.prepareRematch('socket-guest');
  assert.equal(rematchRoom.status, 'waiting');
  assert.equal(rematchRoom.difficulty, 'medium');
  assert.equal(manager.getRoomForSocket('socket-host').status, 'waiting');
});
