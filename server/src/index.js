import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { RoomError, RoomManager } from './rooms/RoomManager.js';

const PORT = Number(process.env.PORT) || 3001;
const CLIENT_ORIGINS = (process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS) || 30 * 60 * 1000;

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: CLIENT_ORIGINS }));
app.use(express.json({ limit: '16kb' }));

const roomManager = new RoomManager({ ttlMs: ROOM_TTL_MS });
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: CLIENT_ORIGINS, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 16 * 1024,
});

app.get('/health', (_request, response) => {
  response.json({ status: 'ok', service: 'arrow-maze-server', activeRooms: roomManager.size });
});

function ackFailure(error) {
  if (error instanceof RoomError) return { ok: false, error: { code: error.code, message: error.message } };
  console.error('Socket room operation failed:', error);
  return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The room request could not be completed.' } };
}

function createRateLimiter({ limit = 12, windowMs = 10_000 } = {}) {
  const requests = [];
  return () => {
    const now = Date.now();
    while (requests.length && requests[0] <= now - windowMs) requests.shift();
    if (requests.length >= limit) return false;
    requests.push(now);
    return true;
  };
}

function publishMatchStats() {
  for (const snapshot of roomManager.getLiveMatchStats()) {
    io.to(snapshot.socketId).emit('match:stats', {
      matchId: snapshot.matchId,
      own: snapshot.own,
      opponent: snapshot.opponent,
    });
  }
}

io.on('connection', (socket) => {
  const allowRoomAction = createRateLimiter();
  const allowMove = createRateLimiter({ limit: 40, windowMs: 10_000 });
  const rejectRateLimited = (ack) => {
    if (allowRoomAction()) return false;
    ack?.({ ok: false, error: { code: 'RATE_LIMITED', message: 'Please wait a moment before trying again.' } });
    return true;
  };

  socket.on('room:create', async (payload, acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (rejectRateLimited(ack)) return;
    try {
      const room = roomManager.createRoom(socket.id, payload?.username);
      await socket.join(room.code);
      ack({ ok: true, room, role: 'host' });
      io.to(room.code).emit('room:update', room);
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('room:join', async (payload, acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (rejectRateLimited(ack)) return;
    try {
      const room = roomManager.joinRoom(socket.id, payload?.code, payload?.username);
      await socket.join(room.code);
      ack({ ok: true, room, role: 'guest' });
      io.to(room.code).emit('room:update', room);
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('room:start-request', (acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (rejectRateLimited(ack)) return;
    try {
      const room = roomManager.requestStart(socket.id);
      ack({ ok: true, room });
      io.to(room.code).emit('room:update', room);
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('room:set-difficulty', (payload, acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (rejectRateLimited(ack)) return;
    try {
      const room = roomManager.setDifficulty(socket.id, payload?.difficulty);
      ack({ ok: true, room });
      io.to(room.code).emit('room:update', room);
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('room:rematch', (acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (rejectRateLimited(ack)) return;
    try {
      const room = roomManager.prepareRematch(socket.id);
      ack({ ok: true, room });
      io.to(room.code).emit('room:update', room);
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('room:start', (acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (rejectRateLimited(ack)) return;
    try {
      const { room, match } = roomManager.authorizeStart(socket.id);
      ack({ ok: true, matchId: match.matchId });
      io.to(room.code).emit('room:update', room);
      io.to(room.code).emit('match:start', match);
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('match:move', (payload, acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    if (!allowMove()) {
      ack({ ok: false, error: { code: 'RATE_LIMITED', message: 'Moves are arriving too quickly. Try again in a moment.' } });
      return;
    }
    try {
      const { result, finished } = roomManager.submitMove(socket.id, payload);
      ack({ ok: true, result });
      publishMatchStats();
      for (const [playerSocketId, playerResult] of finished) {
        io.to(playerSocketId).emit('match:finished', playerResult);
      }
    } catch (error) {
      ack(ackFailure(error));
    }
  });

  socket.on('room:leave', (acknowledge) => {
    const ack = typeof acknowledge === 'function' ? acknowledge : () => {};
    const departure = roomManager.leaveRoom(socket.id);
    if (departure.kind === 'host-left') {
      io.to(departure.code).emit('room:closed', { reason: 'host-left' });
      io.in(departure.code).socketsLeave(departure.code);
    } else if (departure.kind === 'guest-left') {
      io.to(departure.code).emit('room:update', departure.room);
      socket.leave(departure.code);
    }
    ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const departure = roomManager.leaveRoom(socket.id);
    if (departure.kind === 'host-left') {
      io.to(departure.code).emit('room:closed', { reason: 'host-left' });
      io.in(departure.code).socketsLeave(departure.code);
    } else if (departure.kind === 'guest-left') {
      io.to(departure.code).emit('room:update', departure.room);
    }
  });
});

const expirationTimer = setInterval(() => {
  for (const room of roomManager.expireRooms()) {
    io.to(room.code).emit('room:closed', { reason: 'expired' });
    io.in(room.code).socketsLeave(room.code);
  }
}, Math.min(60_000, Math.max(1_000, Math.floor(ROOM_TTL_MS / 4))));
expirationTimer.unref();

const statsTimer = setInterval(publishMatchStats, 1_000);
statsTimer.unref();

httpServer.listen(PORT, () => {
  console.log(`Arrow Maze server listening on http://localhost:${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    clearInterval(expirationTimer);
    clearInterval(statsTimer);
    io.close(() => httpServer.close(() => process.exit(0)));
  });
}
