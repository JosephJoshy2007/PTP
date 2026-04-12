const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json'
    },
    ...options
  });
  const data = await res.json();
  if (!res.ok) {
    const message = data?.error || data?.message || 'Request failed';
    throw new Error(message);
  }
  return data;
}

export const loginUser = (payload) => request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
export const logoutUser = (username) => request('/api/auth/logout', { method: 'POST', body: JSON.stringify({ username }) });
export const fetchState = () => request('/api/state');
export const savePanel = (payload) => request('/api/admin/panels', { method: 'POST', body: JSON.stringify(payload) });
export const saveCompanies = (payload) => request('/api/admin/companies', { method: 'POST', body: JSON.stringify(payload) });
export const saveTimers = (payload) => request('/api/admin/timer', { method: 'POST', body: JSON.stringify(payload) });
export const startGame = () => request('/api/admin/start', { method: 'POST' });
export const clearGame = () => request('/api/admin/clear', { method: 'POST' });
export const submitScore = (payload) => request('/api/judge/score', { method: 'POST', body: JSON.stringify(payload) });
export const fetchLeaderboard = () => request('/api/leaderboard');
