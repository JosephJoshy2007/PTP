const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

function getToken() {
  try {
    const data = JSON.parse(localStorage.getItem('ptpUser'));
    return data?.token || null;
  } catch {
    return null;
  }
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    throw new Error('Network error — check your connection');
  }

  // Handle non-JSON responses (Render 502/503 HTML error pages)
  const contentType = res.headers.get('content-type');
  if (!contentType || !contentType.includes('application/json')) {
    if (!res.ok) throw new Error(`Server error (${res.status})`);
    return {};
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Server error (${res.status})`);
  }

  if (!res.ok) {
    // Auto-logout on 401 (expired/invalid token)
    if (res.status === 401) {
      localStorage.removeItem('ptpUser');
      window.location.reload();
      return;
    }
    const message = data?.error || data?.message || 'Request failed';
    throw new Error(message);
  }
  return data;
}

// Auth
export const loginUser    = (payload) => request('/api/auth/login',    { method: 'POST', body: JSON.stringify(payload) });
export const registerUser = (payload) => request('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) });
export const logoutUser   = (username) => request('/api/auth/logout',  { method: 'POST', body: JSON.stringify({ username }) });

// State
export const fetchState = () => request('/api/state');

// Admin — users
export const fetchUsers      = ()         => request('/api/admin/users');
export const changeUserRole  = (username) => request(`/api/admin/users/${username}/role`, { method: 'PATCH' });
export const deleteUser      = (username) => request(`/api/admin/users/${username}`,      { method: 'DELETE' });
export const kickUser        = (username) => request(`/api/admin/kick/${username}`,       { method: 'POST' });

// Admin — panels
export const savePanel   = (payload) => request('/api/admin/panels',    { method: 'POST',   body: JSON.stringify(payload) });
export const deletePanel = (id)      => request(`/api/admin/panels/${id}`, { method: 'DELETE' });

// Admin — game
export const saveCompanies = (payload) => request('/api/admin/companies',   { method: 'POST', body: JSON.stringify(payload) });
export const saveTimers    = (payload) => request('/api/admin/timer',        { method: 'POST', body: JSON.stringify(payload) });
export const startGame     = ()        => request('/api/admin/start',        { method: 'POST' });
export const clearGame     = ()        => request('/api/admin/clear',        { method: 'POST' });
export const forceNextPhase = ()       => request('/api/admin/next-phase',   { method: 'POST' });
export const adjustTimer   = (seconds) => request('/api/admin/adjust-timer', { method: 'POST', body: JSON.stringify({ seconds }) });

// Judge
export const submitScore = (payload) => request('/api/judge/score', { method: 'POST', body: JSON.stringify(payload) });

// Leaderboard
export const fetchLeaderboard = () => request('/api/leaderboard');
