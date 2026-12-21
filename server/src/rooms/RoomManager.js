import { randomInt } from 'node:crypto';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 7;
const MAX_USERNAME_LENGTH = 18;

export class RoomError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RoomError';
    this.code = code;
  }
}

function cleanUsername(value) {
  if (typeof value !== 'string') throw new RoomError('INVALID_USERNAME', 'Enter a username to continue.');
  const username = value.trim().replace(/\s+/g, ' ');
  if (username.length < 1 || username.length > MAX_USERNAME_LENGTH) {
    throw new RoomError('INVALID_USERNAME', `Username must be between 1 and ${MAX_USERNAME_LENGTH} characters.`);
  }
  if (/[\u0000-\u001f\u007f]/u.test(username)) throw new RoomError('INVALID_USERNAME', 'Username contains unsupported characters.');
  return username;
}

function createRoomCode() {
  return Array.from({ length: ROOM_CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

export class RoomManager {
  constructor({ ttlMs = 30 * 60 * 1000, now = Date.now, codeFactory = createRoomCode } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.codeFactory = codeFactory;
    this.rooms = new Map();
    this.socketRooms = new Map();
  }

  createRoom(socketId, usernameInput) {
    this.#assertNotInRoom(socketId);
    const username = cleanUsername(usernameInput);
    let code;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      code = this.codeFactory();
      if (typeof code === 'string' && !this.rooms.has(code)) break;
      code = undefined;
    }
    if (!code) throw new RoomError('ROOM_CODE_UNAVAILABLE', 'Could not create a room right now. Try again.');
    const createdAt = this.now();
    const room = {
      code,
      status: 'waiting',
      hostId: socketId,
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      players: [{ socketId, username, role: 'host', connected: true }],
    };
    this.rooms.set(code, room);
    this.socketRooms.set(socketId, code);
    return this.#publicRoom(room);
  }

  joinRoom(socketId, codeInput, usernameInput) {
    this.#assertNotInRoom(socketId);
    const code = typeof codeInput === 'string' ? codeInput.trim().toUpperCase() : '';
    const room = this.rooms.get(code);
    if (!room || room.expiresAt <= this.now()) throw new RoomError('ROOM_NOT_FOUND', 'That room code is invalid or has expired.');
    if (room.players.length >= 2) throw new RoomError('ROOM_FULL', 'This room already has two players.');
    const username = cleanUsername(usernameInput);
    if (room.players.some((player) => player.username.toLocaleLowerCase() === username.toLocaleLowerCase())) {
      throw new RoomError('DUPLICATE_USERNAME', 'Choose a different username for this room.');
    }
    const player = { socketId, username, role: 'guest', connected: true };
    room.players.push(player);
    this.socketRooms.set(socketId, code);
    return this.#publicRoom(room);
  }

  leaveRoom(socketId) {
    const code = this.socketRooms.get(socketId);
    if (!code) return { kind: 'not-in-room', room: null };
    const room = this.rooms.get(code);
    this.socketRooms.delete(socketId);
    if (!room) return { kind: 'room-missing', room: null, code };
    const player = room.players.find((item) => item.socketId === socketId);
    if (player?.role === 'host') {
      this.rooms.delete(code);
      for (const member of room.players) this.socketRooms.delete(member.socketId);
      return { kind: 'host-left', room: this.#publicRoom(room), code };
    }
    room.players = room.players.filter((item) => item.socketId !== socketId);
    return { kind: 'guest-left', room: this.#publicRoom(room), code };
  }

  getRoomForSocket(socketId) {
    const code = this.socketRooms.get(socketId);
    const room = code ? this.rooms.get(code) : null;
    return room ? this.#publicRoom(room) : null;
  }

  getRawRoomForSocket(socketId) {
    const code = this.socketRooms.get(socketId);
    return code ? this.rooms.get(code) ?? null : null;
  }

  expireRooms() {
    const expired = [];
    const now = this.now();
    for (const [code, room] of this.rooms) {
      if (room.expiresAt > now) continue;
      expired.push(this.#publicRoom(room));
      this.rooms.delete(code);
      for (const player of room.players) this.socketRooms.delete(player.socketId);
    }
    return expired;
  }

  get size() {
    return this.rooms.size;
  }

  #assertNotInRoom(socketId) {
    if (this.socketRooms.has(socketId)) throw new RoomError('ALREADY_IN_ROOM', 'Leave your current room before joining another.');
  }

  #publicRoom(room) {
    return {
      code: room.code,
      status: room.status,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      players: room.players.map(({ username, role, connected }) => ({ username, role, connected })),
      playerCount: room.players.length,
      capacity: 2,
    };
  }
}
