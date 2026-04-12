import { useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { fetchState } from '../lib/api.js';

const SOCKET_URL = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

export const useSocket = () => {
  const [state, setState] = useState(null);
  const [timer, setTimer] = useState({ phase: 'idle', remaining: 0 });

  useEffect(() => {
    let mounted = true;
    fetchState().then((payload) => {
      if (mounted) {
        setState(payload);
      }
    });
    const socket = io(SOCKET_URL, { transports: ['websocket'] });

    socket.on('stateUpdate', (payload) => {
      setState(payload);
    });
    socket.on('timerTick', (payload) => {
      setTimer(payload);
    });

    return () => {
      mounted = false;
      socket.disconnect();
    };
  }, []);

  return useMemo(() => ({ state, timer }), [state, timer]);
};
