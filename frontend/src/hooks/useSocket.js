import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { fetchState } from '../lib/api.js';

const SOCKET_URL = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

function getToken() {
  try {
    const data = JSON.parse(localStorage.getItem('ptpUser'));
    return data?.token || null;
  } catch {
    return null;
  }
}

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
  const [loading, setLoading] = useState(true);
  const hasLoaded = useRef(false);

  useEffect(() => {
    let mounted = true;

    // Initial state fetch with error handling (Bug #5 fix — no silent swallow)
    fetchState()
      .then((payload) => {
        if (mounted) {
          setState(payload);
          setTimer(calculateTimer(payload.appState));
          setLoading(false);
          hasLoaded.current = true;
        }
      })
      .catch((err) => {
        console.error('Initial state fetch failed:', err.message);
        if (mounted) setLoading(false);
      });

    // Connect socket with auth token for user identification (Bug #4 — room join)
    const token = getToken();
    const socket = io(SOCKET_URL, {
      transports: ['websocket'],
      auth: { token }
    });

    socket.on('stateUpdate', (payload) => {
      if (mounted) {
        setState(payload);
        setTimer(calculateTimer(payload.appState));
      }
    });

    socket.on('timerTick', (payload) => {
      if (mounted) setTimer(payload);
    });

    // Bug #4: force-logout — another session logged in with the same credentials.
    // Clear local state and reload to show the login screen.
    socket.on('forceLogout', () => {
      localStorage.removeItem('ptpUser');
      window.location.reload();
    });

    // Re-fetch full state on reconnection to catch any updates missed while disconnected
    socket.io.on('reconnect', () => {
      if (!mounted || !hasLoaded.current) return;
      fetchState()
        .then((payload) => {
          if (mounted) {
            setState(payload);
            setTimer(calculateTimer(payload.appState));
          }
        })
        .catch((err) => console.error('Reconnect state fetch failed:', err.message));
    });

    return () => {
      mounted = false;
      socket.disconnect();
    };
  }, []);

  return useMemo(() => ({ state, timer, loading }), [state, timer, loading]);
};
