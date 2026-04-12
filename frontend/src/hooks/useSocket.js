import { useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { fetchState } from '../lib/api.js';

const SOCKET_URL = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

function calculateTimer(appState) {
  if (!appState?.timerEnd) {
    return { phase: appState?.phase || 'idle', remaining: 0 };
  }
  const end = new Date(appState.timerEnd).getTime();
  const remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
  return { phase: appState.phase, remaining };
}

export const useSocket = () => {
  const [state, setState] = useState(null);
  const [timer, setTimer] = useState({ phase: 'idle', remaining: 0 });

  useEffect(() => {
    let mounted = true;
    fetchState().then((payload) => {
      if (mounted) {
        setState(payload);
        setTimer(calculateTimer(payload.appState));
      }
    });
    const socket = io(SOCKET_URL, { transports: ['websocket'] });

    socket.on('stateUpdate', (payload) => {
      setState(payload);
      setTimer(calculateTimer(payload.appState));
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
