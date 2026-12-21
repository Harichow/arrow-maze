import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomError, RoomManager } from './RoomManager.js';

function fixture() {
  let clock = 1000;
  const manager = new RoomManager({
    ttlMs: 500,
    now: () => clock,
    codeFactory: () => 'MAZE729',
  });
  return { manager, advance: (amount) => { clock += amount; } };
}

test('creates a seven-character private room with a host and two slots', () => {
  const { manager } = fixture();
  const room = manager.createRoom('socket-host', 'Hari');
  assert.equal(room.code, 'MAZE729');
  assert.equal(room.playerCount, 1);
  assert.equal(room.capacity, 2);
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
