import { randomInt, randomUUID } from 'node:crypto';
import {
  attemptArrow,
  createGameState,
  getGameStats,
  restoreArrowAfterError,
  validateMaze,
} from '../../../shared/game/GameEngine.js';
import { DIFFICULTIES, generateMaze } from '../../../shared/game/MazeGenerator.js';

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
  constructor({
    ttlMs = 30 * 60 * 1000,
    now = Date.now,
    codeFactory = createRoomCode,
    seedFactory = () => randomInt(0x100000000),
    matchIdFactory = randomUUID,
    mazeFactory = generateMaze,
  } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.codeFactory = codeFactory;
    this.seedFactory = seedFactory;
    this.matchIdFactory = matchIdFactory;
    this.mazeFactory = mazeFactory;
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
      difficulty: 'medium',
      hostId: socketId,
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      players: [{ socketId, username, role: 'host', connected: true }],
      startRequest: null,
      match: null,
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
    room.startRequest = null;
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
    if (room.status === 'starting') {
      room.status = 'waiting';
      room.match = null;
    }
    room.startRequest = null;
    return { kind: 'guest-left', room: this.#publicRoom(room), code };
  }

  requestStart(socketId) {
    const room = this.#roomForSocket(socketId);
    const player = room.players.find((item) => item.socketId === socketId);
    if (player.role !== 'guest') throw new RoomError('GUEST_ONLY_REQUEST', 'Only the guest can request a match start.');
    if (room.status !== 'waiting') throw new RoomError('MATCH_ALREADY_STARTED', 'This room has already started a match.');
    this.#assertBothConnected(room);
    if (room.startRequest) throw new RoomError('START_REQUEST_PENDING', 'Your start request is already waiting for the host.');
    room.startRequest = { guestUsername: player.username, requestedAt: this.now() };
    return this.#publicRoom(room);
  }

  setDifficulty(socketId, difficultyInput) {
    const room = this.#roomForSocket(socketId);
    const player = room.players.find((item) => item.socketId === socketId);
    if (player.role !== 'host') throw new RoomError('HOST_ONLY_DIFFICULTY', 'Only the host can choose the puzzle difficulty.');
    if (room.status !== 'waiting') throw new RoomError('MATCH_ALREADY_STARTED', 'The difficulty cannot change after the match starts.');
    const difficulty = typeof difficultyInput === 'string' ? difficultyInput.trim().toLowerCase() : '';
    if (!Object.hasOwn(DIFFICULTIES, difficulty)) throw new RoomError('INVALID_DIFFICULTY', 'Choose Easy, Medium, or Hard.');
    room.difficulty = difficulty;
    return this.#publicRoom(room);
  }

  prepareRematch(socketId) {
    const room = this.#roomForSocket(socketId);
    if (room.status === 'waiting') return this.#publicRoom(room);
    if (room.status !== 'finished') throw new RoomError('MATCH_NOT_FINISHED', 'Finish the current match before requesting a rematch.');
    room.status = 'waiting';
    room.startRequest = null;
    room.match = null;
    room.result = null;
    return this.#publicRoom(room);
  }

  authorizeStart(socketId) {
    const room = this.#roomForSocket(socketId);
    const player = room.players.find((item) => item.socketId === socketId);
    if (player.role !== 'host') throw new RoomError('HOST_ONLY_START', 'Only the host can start the match.');
    if (room.status !== 'waiting') throw new RoomError('MATCH_ALREADY_STARTED', 'This room has already started a match.');
    if (!room.startRequest) throw new RoomError('START_NOT_REQUESTED', 'Wait for the guest to request a start first.');
    this.#assertBothConnected(room);

    const difficulty = room.difficulty;
    const seed = this.seedFactory();
    const maze = this.mazeFactory({ difficulty, seed });
    if (maze?.difficulty !== difficulty || !Array.isArray(maze.arrows)) {
      throw new RoomError('MAZE_GENERATION_FAILED', 'The server could not generate the selected puzzle level. Try starting again.');
    }
    const validation = validateMaze(maze.arrows, maze.boardSize);
    if (!validation.valid) throw new RoomError('MAZE_GENERATION_FAILED', 'The server could not validate the new maze. Try starting again.');

    const serverNow = this.now();
    const startAt = serverNow + 3_000;
    const match = {
      matchId: this.matchIdFactory(),
      serverNow,
      startAt,
      maze: {
        seed: maze.seed,
        difficulty: maze.difficulty,
        dotStyle: maze.dotStyle,
        boardSize: maze.boardSize,
        arrows: maze.arrows.map(({ id, points }) => ({ id, points })),
      },
    };
    room.status = 'starting';
    room.match = {
      ...match,
      players: new Map(room.players.map((roomPlayer) => [roomPlayer.socketId, {
        username: roomPlayer.username,
        game: createGameState(match.maze.arrows, match.maze.boardSize),
        sequence: 0,
        endedAt: null,
        outcome: null,
      }])),
    };
    return { room: this.#publicRoom(room), match };
  }

  submitMove(socketId, { matchId, arrowId, sequence } = {}) {
    const room = this.#roomForSocket(socketId);
    const match = room.match;
    if (!match || room.status === 'waiting') throw new RoomError('NO_ACTIVE_MATCH', 'There is no active match in this room.');
    if (room.status === 'finished') throw new RoomError('MATCH_FINISHED', 'This match has finished.');
    if (matchId !== match.matchId) throw new RoomError('STALE_MATCH', 'This move belongs to an old match.');
    const player = match.players.get(socketId);
    if (!player) throw new RoomError('NOT_IN_MATCH', 'You are not part of this match.');
    if (!Number.isSafeInteger(sequence) || sequence !== player.sequence + 1) {
      throw new RoomError('INVALID_SEQUENCE', 'The move sequence is invalid. Please wait for the last move to finish.');
    }
    if (this.now() < match.startAt) throw new RoomError('MATCH_NOT_STARTED', 'Wait for the countdown to finish before moving.');
    if (player.game.phase !== 'playing') throw new RoomError('PLAYER_FINISHED', 'Your puzzle is already finished.');
    if (typeof arrowId !== 'string' || arrowId.length > 64) throw new RoomError('INVALID_MOVE', 'Select an arrow from your board.');

    const result = attemptArrow(player.game, arrowId);
    if (result.outcome === 'ignored' || result.outcome === 'finished') {
      throw new RoomError('INVALID_MOVE', 'That arrow cannot be moved.');
    }
    player.sequence = sequence;
    player.game = result.outcome === 'blocked'
      ? restoreArrowAfterError(result.state, arrowId)
      : result.state;
    if (player.game.phase !== 'playing') player.endedAt = this.now();
    room.status = 'playing';

    const finished = player.game.phase === 'playing' ? [] : this.#finishMatch(room, socketId);

    const opponentEntry = [...match.players.entries()].find(([id]) => id !== socketId);
    return {
      result: {
        matchId: match.matchId,
        arrowId,
        outcome: result.outcome,
        sequence,
        stats: this.#stats(player, match),
      },
      opponentSocketId: opponentEntry?.[0] ?? null,
      opponent: opponentEntry ? this.#stats(opponentEntry[1], match) : null,
      finished,
    };
  }

  getLiveMatchStats() {
    const snapshots = [];
    for (const room of this.rooms.values()) {
      const match = room.match;
      if (!match || room.status === 'waiting') continue;
      const players = [...match.players.entries()];
      for (const [socketId, player] of players) {
        const opponent = players.find(([otherSocketId]) => otherSocketId !== socketId)?.[1];
        snapshots.push({
          socketId,
          matchId: match.matchId,
          own: this.#stats(player, match),
          opponent: opponent ? this.#stats(opponent, match) : null,
        });
      }
    }
    return snapshots;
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

  #roomForSocket(socketId) {
    const room = this.getRawRoomForSocket(socketId);
    if (!room) throw new RoomError('NOT_IN_ROOM', 'Join a room before requesting a match start.');
    return room;
  }

  #assertBothConnected(room) {
    if (room.players.length !== 2 || room.players.some((player) => !player.connected)) {
      throw new RoomError('PLAYERS_NOT_READY', 'Both players must be connected before the match can start.');
    }
  }

  #stats(player, match) {
    const gameStats = getGameStats(player.game);
    const endedAt = player.endedAt ?? this.now();
    return {
      username: player.username,
      ...gameStats,
      percentage: Number(gameStats.percentage.toFixed(1)),
      elapsedSeconds: Math.max(0, Math.floor((endedAt - match.startAt) / 1000)),
      phase: player.outcome || player.game.phase,
    };
  }

  #finishMatch(room, lastMoverId) {
    const match = room.match;
    const entries = [...match.players.entries()];
    const lastMover = match.players.get(lastMoverId);
    const opponentEntry = entries.find(([socketId]) => socketId !== lastMoverId);
    const opponent = opponentEntry?.[1];
    const completedAt = this.now();
    let winner = null;
    let reason;

    if (lastMover.game.phase === 'won') {
      winner = lastMover;
      reason = 'completed';
    } else if (lastMover.game.phase === 'lost' && opponent?.game.phase === 'lost') {
      reason = 'draw';
    } else if (lastMover.game.phase === 'lost') {
      winner = opponent;
      reason = 'eliminated';
    }

    if (winner) winner.outcome = 'won';
    for (const [, player] of entries) {
      player.endedAt ??= completedAt;
      if (reason === 'draw') player.outcome = 'draw';
      else if (player !== winner) player.outcome = reason === 'completed' ? 'timeout' : 'eliminated';
    }
    room.status = 'finished';
    room.result = { winnerUsername: winner?.username ?? null, reason, completedAt };

    return entries.map(([socketId, player]) => {
      const otherPlayer = entries.find(([otherSocketId]) => otherSocketId !== socketId)?.[1];
      return [socketId, {
        matchId: match.matchId,
        outcome: player.outcome,
        winnerUsername: winner?.username ?? null,
        difficulty: match.maze.difficulty,
        reason,
        completedAt,
        own: this.#stats(player, match),
        opponent: otherPlayer ? this.#stats(otherPlayer, match) : null,
      }];
    });
  }

  #publicRoom(room) {
    return {
      code: room.code,
      status: room.status,
      difficulty: room.difficulty,
      startRequest: room.startRequest ? { ...room.startRequest } : null,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      players: room.players.map(({ username, role, connected }) => ({ username, role, connected })),
      playerCount: room.players.length,
      capacity: 2,
    };
  }
}
