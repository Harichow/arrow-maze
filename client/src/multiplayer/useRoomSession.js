import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

export function useRoomSession() {
  const socketRef = useRef(null);
  const [room, setRoom] = useState(null);
  const [role, setRole] = useState(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const getSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;
    const socket = io(SERVER_URL, { autoConnect: false, reconnection: true, timeout: 5000 });
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setError('Could not reach the game server. Check that it is running and try again.'));
    socket.on('room:update', (nextRoom) => setRoom(nextRoom));
    socket.on('room:closed', ({ reason }) => {
      setRoom(null);
      setRole(null);
      setMessage(reason === 'expired' ? 'This room expired.' : 'The host closed the room.');
    });
    socketRef.current = socket;
    return socket;
  }, []);

  const connect = useCallback((socket) => new Promise((resolve, reject) => {
    if (socket.connected) {
      resolve();
      return;
    }
    const onConnect = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Could not connect to the game server.'));
    };
    const cleanup = () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
    socket.connect();
  }), []);

  const sendRoomRequest = useCallback(async (eventName, payload, nextRole) => {
    setError('');
    setMessage('');
    const socket = getSocket();
    try {
      await connect(socket);
      const response = await new Promise((resolve, reject) => {
        socket.timeout(5000).emit(eventName, payload, (timeoutError, result) => {
          if (timeoutError) reject(new Error('The server did not answer. Try again.'));
          else resolve(result);
        });
      });
      if (!response?.ok) throw new Error(response?.error?.message || 'The room request could not be completed.');
      setRoom(response.room);
      setRole(nextRole);
      return response.room;
    } catch (requestError) {
      setError(requestError.message || 'The room request could not be completed.');
      throw requestError;
    }
  }, [connect, getSocket]);

  const createRoom = useCallback((username) => sendRoomRequest('room:create', { username }, 'host'), [sendRoomRequest]);
  const joinRoom = useCallback((code, username) => sendRoomRequest('room:join', { code, username }, 'guest'), [sendRoomRequest]);

  const leaveRoom = useCallback(async () => {
    const socket = socketRef.current;
    if (socket?.connected) {
      await new Promise((resolve) => socket.timeout(2000).emit('room:leave', () => resolve()));
      socket.disconnect();
    }
    setRoom(null);
    setRole(null);
    setError('');
  }, []);

  useEffect(() => () => socketRef.current?.disconnect(), []);

  return { room, role, connected, error, message, setError, setMessage, createRoom, joinRoom, leaveRoom };
}
