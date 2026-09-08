import { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import {
  clearGame,
  savePanel,
  deletePanel,
  saveCompanies,
  saveTimers,
  startGame,
  submitScore,
  fetchLeaderboard,
  forceNextPhase,
  adjustTimer,
  changeUserRole,
  deleteUser,
  kickUser
} from '../lib/api.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatTimer(seconds) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${secs}`;
}

function playAlertSound() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const playChime = (time, freq, duration) => {
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, time);
      gainNode.gain.setValueAtTime(0, time);
      gainNode.gain.linearRampToValueAtTime(0.2, time + 0.05);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      osc.start(time);
      osc.stop(time + duration);
    };
    const now = audioCtx.currentTime;
    playChime(now, 523.25, 0.35);
    playChime(now + 0.12, 659.25, 0.35);
    playChime(now + 0.24, 783.99, 0.5);
  } catch (err) {
    console.error('Failed to play alert sound:', err);
  }
}

// ── Toast System ─────────────────────────────────────────────────────────────

function ToastContainer({ toasts, onDismiss }) {
  return (
    <div className="fixed top-5 right-5 z-[100] flex flex-col gap-3 pointer-events-none" style={{ maxWidth: '360px' }}>
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function Toast({ toast, onDismiss }) {
  const [exiting, setExiting] = useState(false);

  const dismiss = useCallback(() => {
    setExiting(true);
    setTimeout(() => onDismiss(toast.id), 280);
  }, [toast.id, onDismiss]);

  useEffect(() => {
    const timer = setTimeout(dismiss, 4000);
    return () => clearTimeout(timer);
  }, [dismiss]);

  const typeStyles = {
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    error:   'border-rose-500/30    bg-rose-500/10    text-rose-200',
    info:    'border-cyan-500/30    bg-cyan-500/10    text-cyan-200',
  };
  const icons = {
    success: '✔',
    error:   '✕',
    info:    'ℹ',
  };

  return (
    <div
      className={`pointer-events-auto flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm shadow-xl backdrop-blur-md ${typeStyles[toast.type] || typeStyles.info} ${exiting ? 'animate-fadeOutToast' : 'animate-slideInToast'}`}
    >
      <span className="mt-0.5 text-base font-bold flex-shrink-0">{icons[toast.type] || icons.info}</span>
      <span className="flex-1 leading-relaxed">{toast.message}</span>
      <button onClick={dismiss} className="ml-1 flex-shrink-0 opacity-60 hover:opacity-100 font-bold text-lg leading-none">×</button>
    </div>
  );
}

function useToasts() {
  const [toasts, setToasts] = useState([]);
  const add = useCallback((message, type = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
  }, []);
  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  return { toasts, toast: add, dismissToast: dismiss };
}

// ── Main Shell ────────────────────────────────────────────────────────────────

function DashboardShell({ view, onNavigate }) {
  const { user, signOut } = useAuth();
  const { state, timer, loading } = useSocket();
  const { toasts, toast, dismissToast } = useToasts();

  const [panelForm, setPanelForm] = useState({ judgeUsername: '', panelName: '' });
  const [companyText, setCompanyText] = useState('PulsePay\nEcoNest\nMuseCraft\nHydraSync\nSolarShift\nNeuroNote');
  const [timers, setTimers] = useState({ brainstormingTime: 3, pitchTime: 3 });
  const [scoreDrafts, setScoreDrafts] = useState({});
  const [leaderboard, setLeaderboard] = useState([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Track which scored teams have re-open edit toggled
  const [editScoreTeams, setEditScoreTeams] = useState(new Set());

  // Sound
  const currentPhase = state?.appState?.phase;
  const prevPhase = useRef(currentPhase);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try { return localStorage.getItem('ptpSound') !== 'false'; } catch { return true; }
  });
  useEffect(() => {
    if (soundEnabled && prevPhase.current && prevPhase.current !== currentPhase && currentPhase !== 'idle') {
      playAlertSound();
    }
    prevPhase.current = currentPhase;
  }, [currentPhase, soundEnabled]);
  const toggleSound = () => setSoundEnabled((prev) => {
    const next = !prev;
    localStorage.setItem('ptpSound', String(next));
    return next;
  });

  // Score drafts
  const getDraft = (teamId) => scoreDrafts[teamId] || { creativity: 7, viability: 7, presentation: 7, notes: '' };
  const setDraftField = (teamId, field, value) => {
    setScoreDrafts((prev) => ({ ...prev, [teamId]: { ...getDraft(teamId), [field]: value } }));
  };

  const scoredTeamIds = useMemo(() => {
    if (!state?.scores || !user?.username) return new Set();
    return new Set(state.scores.filter((s) => s.judgeUsername === user.username).map((s) => s.teamId.toString()));
  }, [state?.scores, user?.username]);

  const filteredTeams = useMemo(() => state?.teams || [], [state]);
  const userTeam = useMemo(() => filteredTeams.find((t) => t.teamName === user?.username), [filteredTeams, user]);
  const assignedPanel = useMemo(() => {
    if (!userTeam?.panelAssigned) return null;
    return typeof userTeam.panelAssigned === 'string' ? userTeam.panelAssigned : userTeam.panelAssigned?.panelName;
  }, [userTeam]);

  const activeJudgingTeams = useMemo(() => {
    if (!state?.teams || user.role !== 'judge') return [];
    const userPanelId = user.panelId ? user.panelId.toString() : null;
    return state.teams.filter((team) => {
      if (team.status !== 'judging') return false;
      const ap = team.panelAssigned;
      if (!ap) return false;
      if (ap.judgeUsername === user.username) return true;
      const apId = ap._id ? ap._id.toString() : ap.toString();
      return userPanelId && apId === userPanelId;
    });
  }, [state, user]);

  // Handlers
  const handlePanelSubmit = async (e) => {
    e.preventDefault();
    try {
      await savePanel(panelForm);
      toast('Panel saved successfully', 'success');
      setPanelForm({ judgeUsername: '', panelName: '' });
    } catch (err) { toast(err.message, 'error'); }
  };

  const handleDeletePanel = async (panelId) => {
    if (!window.confirm('Delete this panel?')) return;
    try {
      await deletePanel(panelId);
      toast('Panel deleted', 'success');
    } catch (err) { toast(err.message, 'error'); }
  };

  const handleCompaniesSubmit = async (e) => {
    e.preventDefault();
    const companies = companyText.split('\n').map((l) => l.trim()).filter(Boolean);
    try {
      await saveCompanies({ companies });
      toast('Companies added successfully', 'success');
    } catch (err) { toast(err.message, 'error'); }
  };

  const handleTimerSubmit = async (e) => {
    e.preventDefault();
    try {
      await saveTimers(timers);
      toast('Timer configuration saved', 'success');
    } catch (err) { toast(err.message, 'error'); }
  };

  const handleStartGame = async () => {
    try { await startGame(); toast('Game started!', 'success'); }
    catch (err) { toast(err.message, 'error'); }
  };

  const handleScoreSubmit = async (teamId) => {
    try {
      const draft = getDraft(teamId);
      await submitScore({
        judgeUsername: user.username,
        teamId,
        creativity: Number(draft.creativity),
        viability: Number(draft.viability),
        presentation: Number(draft.presentation),
        notes: draft.notes
      });
      setScoreDrafts((prev) => { const next = { ...prev }; delete next[teamId]; return next; });
      // Close edit mode after re-submit
      setEditScoreTeams((prev) => { const next = new Set(prev); next.delete(teamId.toString()); return next; });
      toast('Score submitted!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  };

  const toggleEditScore = (teamId) => {
    setEditScoreTeams((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const handleClearGame = async () => {
    if (!window.confirm('Reset the entire board? This cannot be undone.')) return;
    try { await clearGame(); toast('Board reset. Admin remains logged in.', 'info'); }
    catch (err) { toast(err.message, 'error'); }
  };

  const handleForceNext = async () => {
    try { await forceNextPhase(); toast('Advanced to next phase.', 'info'); }
    catch (err) { toast(err.message, 'error'); }
  };

  const handleAdjustTimer = async (seconds) => {
    try { await adjustTimer(seconds); toast(`Timer adjusted by ${seconds > 0 ? '+' : ''}${seconds}s`, 'info'); }
    catch (err) { toast(err.message, 'error'); }
  };

  const handleChangeRole = async (username) => {
    try {
      const res = await changeUserRole(username);
      toast(`${username} is now ${res.role}`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  };

  const handleDeleteUser = async (username) => {
    if (!window.confirm(`Delete user "${username}" and their team?`)) return;
    try { await deleteUser(username); toast(`${username} deleted`, 'success'); }
    catch (err) { toast(err.message, 'error'); }
  };

  const handleKickUser = async (username) => {
    try { await kickUser(username); toast(`${username} kicked`, 'info'); }
    catch (err) { toast(err.message, 'error'); }
  };

  const handleLoadLeaderboard = async () => {
    try { const data = await fetchLeaderboard(); setLeaderboard(data); }
    catch (err) { toast(err.message, 'error'); }
  };

  useEffect(() => { handleLoadLeaderboard(); }, [state?.scores]);

  // Bug #5 fix: show a loading spinner while initial state loads instead of
  // flashing empty-state messages like "No users found"
  if (!state) {
    return (
      <>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <div className="min-h-[60vh] flex items-center justify-center">
          <div className="text-center space-y-4">
            <div className="h-12 w-12 mx-auto rounded-full border-4 border-cyan-400/30 border-t-cyan-400 animate-spin" />
            <p className="text-sm text-slate-400 font-medium">Loading arena data…</p>
          </div>
        </div>
      </>
    );
  }

  // ── Nav ──────────────────────────────────────────────────────────────────────

  const navLinks = [
    { key: 'dashboard', label: 'Overview', icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4zM14 16a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2v-4z" /></svg>
    )},
    { key: 'leaderboard', label: 'Leaderboard', hideForParticipant: true, icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
    )},
    { key: 'projector', label: 'Projector Mode', adminOnly: true, icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
    )}
  ];

  const displayView = () => {
    if (view === 'leaderboard' && user.role !== 'participant') return <LeaderboardView leaderboard={leaderboard} state={state} onRefresh={handleLoadLeaderboard} />;
    if (view === 'projector') return <ProjectorView state={state} timer={timer} />;
    if (user.role === 'admin') return (
      <AdminView
        state={state}
        panelForm={panelForm} setPanelForm={setPanelForm}
        handlePanelSubmit={handlePanelSubmit} handleDeletePanel={handleDeletePanel}
        companyText={companyText} setCompanyText={setCompanyText}
        handleCompaniesSubmit={handleCompaniesSubmit}
        timers={timers} setTimers={setTimers} handleTimerSubmit={handleTimerSubmit}
        handleStartGame={handleStartGame} handleClearGame={handleClearGame}
        handleForceNext={handleForceNext} handleAdjustTimer={handleAdjustTimer}
        handleChangeRole={handleChangeRole} handleDeleteUser={handleDeleteUser} handleKickUser={handleKickUser}
      />
    );
    if (user.role === 'judge') return (
      <JudgeView
        user={user} teams={activeJudgingTeams}
        onSubmit={handleScoreSubmit} getDraft={getDraft} setDraftField={setDraftField}
        scoredTeamIds={scoredTeamIds} editScoreTeams={editScoreTeams} toggleEditScore={toggleEditScore}
      />
    );
    return <ParticipantView userTeam={userTeam} timer={timer} assignedPanel={assignedPanel} />;
  };

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between">
      <div className="space-y-8">
        {/* Brand */}
        <div className="flex items-center gap-3 px-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-500/10 border border-cyan-400/25">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="h-6 w-6 text-cyan-400">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
            </svg>
          </div>
          <div>
            <h1 className="font-extrabold text-white text-lg tracking-tight">PTP Arena</h1>
            <p className="text-[10px] uppercase tracking-[0.25em] text-slate-400">Competition Management</p>
          </div>
        </div>

        {/* User Card */}
        <div className="rounded-2xl bg-slate-950/80 border border-white/5 p-4 text-white shadow-xl relative overflow-hidden">
          <div className="absolute top-0 right-0 h-16 w-16 bg-cyan-400/5 rounded-full blur-xl" />
          <p className="text-[10px] uppercase tracking-widest text-slate-400 font-bold">Session Profile</p>
          <h2 className="text-xl font-extrabold text-white mt-1 truncate">{user.username}</h2>
          <div className="mt-3 flex items-center justify-between">
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400 font-semibold border border-cyan-500/15 capitalize">{user.role}</span>
            {user.panelId && <span className="text-[10px] text-slate-400">Panel Enabled</span>}
          </div>
        </div>

        {/* Nav */}
        <nav className="space-y-1.5">
          {navLinks.map((item) => {
            if (item.adminOnly && user.role !== 'admin') return null;
            if (item.hideForParticipant && user.role === 'participant') return null;
            const isActive = view === item.key;
            return (
              <button key={item.key} type="button" onClick={() => { onNavigate(item.key); setMobileMenuOpen(false); }}
                className={`flex items-center gap-3 w-full rounded-2xl px-4 py-3.5 text-sm font-semibold transition-all duration-200 ${
                  isActive ? 'bg-gradient-to-r from-cyan-500/15 to-violet-500/15 text-white ring-1 ring-cyan-500/25 border-l-4 border-cyan-400'
                           : 'bg-transparent text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className={isActive ? 'text-cyan-400' : 'text-slate-500'}>{item.icon}</span>
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-4 pt-6">
        <button type="button" onClick={signOut}
          className="flex items-center justify-center gap-2 w-full rounded-2xl border border-white/5 bg-white/5 px-4 py-3.5 text-sm font-bold text-slate-300 transition-all hover:bg-rose-500/10 hover:text-rose-400 hover:border-rose-500/25"
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
          Logout Session
        </button>
      </div>
    </div>
  );

  return (
    <>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <div className="min-h-screen grid lg:grid-cols-[280px_1fr] gap-6 relative">
        {/* Mobile header */}
        <header className="lg:hidden flex items-center justify-between p-4 rounded-3xl glass-card z-30">
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} type="button" className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-white/5">
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={mobileMenuOpen ? 'M6 18L18 6M6 6l12 12' : 'M4 6h16M4 12h16M4 18h16'} />
            </svg>
          </button>
          <span className="font-extrabold text-white text-base bg-gradient-to-r from-cyan-400 to-violet-400 bg-clip-text text-transparent">Pitch the Product</span>
          <button onClick={toggleSound} type="button" className={`p-2 rounded-xl border transition-all ${soundEnabled ? 'text-cyan-400 border-cyan-400/20 bg-cyan-400/10' : 'text-slate-400 border-white/5'}`}>
            {soundEnabled ? '🔊' : '🔇'}
          </button>
        </header>

        {mobileMenuOpen && <div className="lg:hidden fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-40" onClick={() => setMobileMenuOpen(false)} />}

        <aside className={`fixed lg:static top-20 bottom-4 left-4 right-4 lg:inset-auto z-40 lg:z-auto transition-all duration-300 transform lg:transform-none ${
          mobileMenuOpen ? 'translate-x-0 opacity-100' : '-translate-x-full lg:translate-x-0 opacity-0 lg:opacity-100'
        } rounded-[32px] border border-white/10 bg-slate-950/95 lg:bg-slate-900/60 p-6 shadow-2xl backdrop-blur-2xl lg:backdrop-blur-none`}>
          {sidebarContent}
        </aside>

        <div className="flex flex-col gap-6 w-full min-w-0">
          {/* Status bar */}
          <section className="glass-card rounded-[32px] p-6 shadow-xl flex flex-wrap items-center justify-between gap-4 relative overflow-hidden">
            <div className="absolute top-0 right-0 h-16 w-16 bg-cyan-400/5 rounded-full blur-xl" />
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <p className="text-[10px] uppercase tracking-widest text-slate-400 font-bold">Event Phase</p>
                <div className="flex items-center gap-2 mt-1">
                  <span className={`inline-block h-2 w-2 rounded-full ${
                    state?.appState?.phase === 'brainstorming' ? 'bg-amber-400 glow-pulse-cyan' :
                    state?.appState?.phase === 'judging'       ? 'bg-cyan-400 glow-pulse-cyan' :
                    state?.appState?.phase === 'completed'     ? 'bg-emerald-400 glow-pulse-cyan' : 'bg-slate-500'
                  }`} />
                  <span className="text-sm font-extrabold text-white capitalize">{state?.appState?.phase || 'idle'}</span>
                </div>
              </div>
              <div className="h-8 w-[1px] bg-slate-800 hidden sm:block" />
              <div>
                <p className="text-[10px] uppercase tracking-widest text-slate-400 font-bold">Game Round</p>
                <p className="text-sm font-extrabold text-white mt-1">Round {state?.appState?.roundNumber || 0}</p>
              </div>
              <div className="h-8 w-[1px] bg-slate-800 hidden sm:block" />
              <div>
                <p className="text-[10px] uppercase tracking-widest text-slate-400 font-bold">Active Timer</p>
                <span className="font-mono text-xl font-extrabold tracking-wider text-cyan-400 drop-shadow-[0_0_8px_rgba(34,211,238,0.25)]">
                  {formatTimer(timer.remaining)}
                </span>
              </div>
            </div>
            <div className="hidden lg:flex items-center gap-2">
              <button onClick={toggleSound} type="button"
                className={`p-2.5 rounded-xl border transition-all ${soundEnabled ? 'text-cyan-400 border-cyan-400/20 bg-cyan-400/10' : 'text-slate-400 border-white/5 hover:text-white hover:bg-white/5'}`}
              >
                {soundEnabled ? '🔊 Sound Enabled' : '🔇 Audio Muted'}
              </button>
            </div>
          </section>

          <main className="flex-1 space-y-6">
            {displayView()}
          </main>
        </div>
      </div>
    </>
  );
}

// ── AdminView ─────────────────────────────────────────────────────────────────

function AdminView({
  state, panelForm, setPanelForm, handlePanelSubmit, handleDeletePanel,
  companyText, setCompanyText, handleCompaniesSubmit,
  timers, setTimers, handleTimerSubmit,
  handleStartGame, handleClearGame, handleForceNext, handleAdjustTimer,
  handleChangeRole, handleDeleteUser, handleKickUser
}) {
  const allTeams = state?.teams || [];
  const allUsers = state?.users || [];

  const roleColors = {
    admin:       'bg-violet-500/10 border-violet-500/25 text-violet-400',
    judge:       'bg-amber-500/10  border-amber-500/25  text-amber-400',
    participant: 'bg-cyan-500/10   border-cyan-500/25   text-cyan-400'
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2">
        {/* Panel Setup */}
        <section className="glass-card rounded-[32px] p-6 shadow-xl relative overflow-hidden">
          <h3 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
            <span className="text-cyan-400">⚖️</span> Judging Panels
          </h3>
          <p className="mt-1.5 text-xs text-slate-400">Configure judges and judging rooms.</p>
          <form onSubmit={handlePanelSubmit} className="mt-5 space-y-4">
            <input required value={panelForm.judgeUsername} onChange={(e) => setPanelForm({ ...panelForm, judgeUsername: e.target.value })}
              placeholder="Judge Username" className="glow-input w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder-slate-500 outline-none" />
            <input required value={panelForm.panelName} onChange={(e) => setPanelForm({ ...panelForm, panelName: e.target.value })}
              placeholder="Panel Name (e.g. Main Hall)" className="glow-input w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder-slate-500 outline-none" />
            <button type="submit" className="w-full rounded-2xl bg-gradient-to-r from-cyan-400 to-sky-400 py-3 text-slate-950 font-bold text-sm shadow-md transition-all hover:brightness-105">Add Panel</button>
          </form>
          <div className="mt-5 border-t border-slate-800/80 pt-4 space-y-2">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Configured Panels</h4>
            {(state?.panels || []).length === 0 ? (
              <p className="text-xs text-slate-500 italic">No panels added yet</p>
            ) : (
              <div className="grid gap-2 max-h-52 overflow-y-auto pr-1">
                {(state?.panels || []).map((panel) => (
                  <div key={panel._id} className="flex justify-between items-center bg-slate-950/60 border border-white/5 rounded-xl p-3 text-xs gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">{panel.panelName}</p>
                      <p className="text-slate-400 mt-0.5">Judge: {panel.judgeUsername}</p>
                    </div>
                    <button onClick={() => handleDeletePanel(panel._id)}
                      className="flex-shrink-0 p-1.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20 transition-all"
                      title="Delete panel"
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Timer & Round Controls */}
        <section className="glass-card rounded-[32px] p-6 shadow-xl flex flex-col justify-between">
          <div>
            <h3 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
              Timer & Round Controls
            </h3>
            <p className="mt-1.5 text-xs text-slate-400">Adjust active brainstorming and pitching clocks.</p>
            <form onSubmit={handleTimerSubmit} className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-bold text-slate-400 uppercase tracking-wider">
                Brainstorm Time (Min)
                <input type="number" min="1" value={timers.brainstormingTime}
                  onChange={(e) => setTimers({ ...timers, brainstormingTime: Number(e.target.value) })}
                  className="glow-input w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white outline-none" />
              </label>
              <label className="space-y-1.5 text-xs font-bold text-slate-400 uppercase tracking-wider">
                Pitch Time (Min)
                <input type="number" min="1" value={timers.pitchTime}
                  onChange={(e) => setTimers({ ...timers, pitchTime: Number(e.target.value) })}
                  className="glow-input w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white outline-none" />
              </label>
              <button type="submit" className="sm:col-span-2 rounded-2xl bg-slate-800 border border-white/5 py-3 text-white font-bold text-sm shadow-md transition-all hover:bg-slate-700/80">Save Timer Constants</button>
            </form>
          </div>
          <div className="border-t border-slate-800/80 pt-4 mt-5 space-y-3">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Admin Override Controls</h4>
            <div className="grid grid-cols-3 gap-2">
              <button onClick={handleForceNext} className="bg-purple-500/20 border border-purple-500/30 text-purple-300 rounded-xl py-2.5 text-xs font-bold hover:bg-purple-500/30 transition-all" title="Force next phase">Next Phase</button>
              <button onClick={() => handleAdjustTimer(60)} className="bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 rounded-xl py-2.5 text-xs font-bold hover:bg-cyan-500/20 transition-all">+1 Min</button>
              <button onClick={() => handleAdjustTimer(-60)} className="bg-rose-500/10 border border-rose-500/20 text-rose-300 rounded-xl py-2.5 text-xs font-bold hover:bg-rose-500/20 transition-all">-1 Min</button>
            </div>
          </div>
        </section>
      </div>

      {/* Company Pool & Execution */}
      <section className="glass-card rounded-[32px] p-6 shadow-xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
              Company Seed Pool
            </h3>
            <p className="mt-1.5 text-xs text-slate-400">List companies, one per line, to randomly draw from.</p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button onClick={handleStartGame} className="rounded-2xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-6 py-3 text-white font-extrabold text-sm shadow-lg shadow-violet-500/20 transition-all hover:brightness-105 active:scale-[0.98]">Start Game Session</button>
            <button onClick={handleClearGame} className="rounded-2xl bg-rose-500/15 border border-rose-500/25 px-6 py-3 text-rose-400 font-bold text-sm transition-all hover:bg-rose-500/25">Reset Board</button>
          </div>
        </div>
        <form onSubmit={handleCompaniesSubmit} className="mt-5">
          <textarea value={companyText} onChange={(e) => setCompanyText(e.target.value)} rows={5}
            className="glow-input w-full rounded-2xl border border-white/10 bg-slate-950/80 p-4 text-sm text-white outline-none font-mono" />
          <button type="submit" className="mt-3 rounded-2xl bg-cyan-500 px-5 py-2.5 text-slate-950 font-bold text-xs shadow-md transition-all hover:brightness-105">Add Companies</button>
        </form>
      </section>

      {/* Registered Users */}
      <section className="glass-card rounded-[32px] p-6 shadow-xl">
        <h3 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
          Registered Users
        </h3>
        <p className="mt-1.5 text-xs text-slate-400">Manage roles, kick sessions, or remove accounts.</p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-bold uppercase tracking-wider">
                <th className="pb-3 pr-4">Username</th>
                <th className="pb-3 pr-4">Role</th>
                <th className="pb-3 pr-4">Status</th>
                <th className="pb-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {allUsers.length === 0 ? (
                <tr><td colSpan="4" className="py-6 text-center text-slate-500 italic">No users found.</td></tr>
              ) : (
                allUsers.map((u) => (
                  <tr key={u._id} className="border-b border-slate-800/50 hover:bg-white/[0.02]">
                    <td className="py-3.5 pr-4 font-bold text-white">{u.username}</td>
                    <td className="py-3.5 pr-4">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${roleColors[u.role] || ''}`}>{u.role}</span>
                    </td>
                    <td className="py-3.5 pr-4">
                      <span className={`flex items-center gap-1.5 text-[10px] font-semibold ${u.loggedIn ? 'text-emerald-400' : 'text-slate-500'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${u.loggedIn ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                        {u.loggedIn ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td className="py-3.5">
                      {u.username !== 'admin' ? (
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => handleChangeRole(u.username)}
                            className="px-2.5 py-1 rounded-lg bg-violet-500/10 border border-violet-500/20 text-violet-300 text-[10px] font-bold hover:bg-violet-500/20 transition-all"
                            title="Cycle role"
                          >Role</button>
                          <button onClick={() => handleKickUser(u.username)}
                            className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[10px] font-bold hover:bg-amber-500/20 transition-all"
                            title="Force logout"
                          >Kick</button>
                          <button onClick={() => handleDeleteUser(u.username)}
                            className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-[10px] font-bold hover:bg-rose-500/20 transition-all"
                            title="Delete user"
                          >Del</button>
                        </div>
                      ) : (
                        <span className="text-[10px] text-slate-500 italic">Protected</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Teams Pipeline */}
      <section className="glass-card rounded-[32px] p-6 shadow-xl">
        <h3 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
          Live Teams Pipeline
        </h3>
        <p className="mt-1.5 text-xs text-slate-400">Real-time status overview of all teams.</p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-bold uppercase tracking-wider">
                <th className="pb-3 pr-4">Team / User</th>
                <th className="pb-3 pr-4">Pipeline Status</th>
                <th className="pb-3 pr-4">Companies Assigned</th>
                <th className="pb-3">Assigned Panel</th>
              </tr>
            </thead>
            <tbody>
              {allTeams.length === 0 ? (
                <tr><td colSpan="4" className="py-6 text-center text-slate-500 italic">No registered teams found.</td></tr>
              ) : (
                allTeams.map((team) => (
                  <tr key={team._id} className="border-b border-slate-800/50 hover:bg-white/[0.02]">
                    <td className="py-3.5 pr-4 font-bold text-white">{team.teamName}</td>
                    <td className="py-3.5 pr-4">
                      <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                        team.status === 'brainstorming' ? 'bg-amber-500/10 border-amber-500/25 text-amber-400' :
                        team.status === 'judging'       ? 'bg-cyan-500/10  border-cyan-500/25  text-cyan-400' :
                        team.status === 'completed'     ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400' :
                        'bg-slate-800/40 border-slate-700/50 text-slate-400'
                      }`}>{team.status}</span>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="flex flex-wrap gap-1.5">
                        {team.assignedCompanies.length === 0 ? (
                          <span className="text-slate-500 italic">Not drawn</span>
                        ) : (
                          team.assignedCompanies.map((c) => (
                            <span key={c} className={`px-2 py-0.5 rounded-lg border text-[10px] font-medium ${team.companyVisible ? 'bg-slate-900 border-white/10 text-white' : 'bg-slate-950/40 border-white/5 text-slate-500'}`}>
                              {team.companyVisible ? c : 'Hidden'}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 text-slate-400">
                      {team.panelAssigned?.panelName || (typeof team.panelAssigned === 'string' ? team.panelAssigned : '—')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

// ── JudgeView ─────────────────────────────────────────────────────────────────

function JudgeView({ user, teams, onSubmit, getDraft, setDraftField, scoredTeamIds, editScoreTeams, toggleEditScore }) {
  const criteria = ['creativity', 'viability', 'presentation'];

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-[32px] p-6 shadow-xl">
        <h3 className="text-xl font-bold text-white tracking-tight">Grade Assigned Teams</h3>
        <p className="mt-1 text-sm text-slate-400">Select grade metrics 1–10. All grades sync instantly.</p>
      </div>

      {teams.length === 0 ? (
        <div className="glass-card rounded-[32px] p-10 text-center text-slate-400">
          <svg className="h-10 w-10 mx-auto text-slate-600 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <p className="font-semibold text-slate-300">No teams assigned for judging</p>
          <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">Teams will appear here automatically when the brainstorm timer concludes.</p>
        </div>
      ) : (
        <div className="grid gap-6">
          {teams.map((team) => {
            const teamIdStr = team._id?.toString();
            const hasScored = scoredTeamIds.has(teamIdStr);
            const isEditing = editScoreTeams.has(teamIdStr);
            const draft = getDraft(teamIdStr);

            return (
              <div key={team._id} className="glass-card rounded-[32px] p-6 shadow-xl space-y-6 relative overflow-hidden">
                <div className="absolute top-0 right-0 h-24 w-24 bg-gradient-to-bl from-cyan-400/5 to-transparent rounded-bl-full pointer-events-none" />
                <div className="flex flex-wrap gap-4 items-start justify-between">
                  <div>
                    <span className="text-[10px] uppercase font-bold tracking-widest text-cyan-400">Pitch Team</span>
                    <h4 className="text-2xl font-extrabold text-white tracking-tight mt-0.5">{team.teamName}</h4>
                    {team.assignedCompanies?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2.5">
                        {team.assignedCompanies.map((company) => (
                          <span key={company} className="px-2.5 py-1 rounded-full bg-slate-900 border border-white/10 text-xs text-white">{company}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] uppercase tracking-wider font-bold bg-slate-950/80 border border-white/5 text-slate-400 px-3 py-1 rounded-full">
                    Status: {team.status}
                  </span>
                </div>

                {hasScored && !isEditing ? (
                  <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-5 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-emerald-400 flex items-center gap-2">Scores Submitted</p>
                      <p className="text-xs text-slate-300 mt-1">You've evaluated this team. Grades visible on leaderboard.</p>
                    </div>
                    <button onClick={() => toggleEditScore(teamIdStr)}
                      className="flex-shrink-0 ml-4 px-4 py-2 rounded-xl bg-slate-800 border border-white/5 text-slate-300 text-xs font-bold hover:bg-slate-700 transition-all"
                    >✏️ Edit</button>
                  </div>
                ) : (
                  <div className="space-y-6 pt-4 border-t border-slate-800/80">
                    {isEditing && (
                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-300 font-semibold">
                        ✏️ Editing previous submission — changes will overwrite existing scores.
                      </div>
                    )}
                    <div className="space-y-5">
                      {criteria.map((field) => (
                        <div key={field} className="space-y-2">
                          <div className="flex justify-between items-center">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 capitalize">{field}</span>
                            <span className="text-xs font-extrabold text-cyan-400 bg-cyan-400/5 px-2 py-0.5 rounded border border-cyan-400/15">{draft[field]}/10</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {[1,2,3,4,5,6,7,8,9,10].map((num) => (
                              <button key={num} type="button"
                                onClick={() => setDraftField(teamIdStr, field, num)}
                                className={`flex-1 min-w-[34px] h-10 rounded-xl text-xs font-bold transition-all duration-150 ${
                                  Number(draft[field]) === num
                                    ? 'bg-gradient-to-tr from-cyan-400 to-violet-500 text-slate-950 shadow-md shadow-cyan-500/20'
                                    : 'bg-slate-950/60 border border-white/5 text-slate-400 hover:text-white hover:bg-slate-900'
                                }`}
                              >{num}</button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 space-y-2">
                      Grader Notes
                      <textarea value={draft.notes} onChange={(e) => setDraftField(teamIdStr, 'notes', e.target.value)}
                        rows={3} placeholder="Add constructive feedback here..."
                        className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-950/80 p-4 text-sm text-white placeholder-slate-500 outline-none" />
                    </label>
                    <div className="flex gap-3">
                      {isEditing && (
                        <button onClick={() => toggleEditScore(teamIdStr)}
                          className="flex-1 rounded-2xl bg-slate-800 border border-white/5 py-3.5 text-slate-300 font-bold text-sm transition-all hover:bg-slate-700"
                        >Cancel</button>
                      )}
                      <button onClick={() => onSubmit(team._id)}
                        className="flex-1 rounded-2xl bg-gradient-to-r from-cyan-400 to-sky-400 py-3.5 text-slate-950 font-extrabold text-sm shadow-lg shadow-cyan-500/10 transition-all hover:brightness-105 active:scale-[0.98]"
                      >{isEditing ? 'Update Grades' : 'Submit Grades & Feedback'}</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── ParticipantView ───────────────────────────────────────────────────────────

function ParticipantView({ userTeam, timer, assignedPanel }) {
  const steps = [
    { key: 'waiting',      label: 'Registered' },
    { key: 'brainstorming', label: 'Brainstorm' },
    { key: 'judging',      label: 'Pitching' },
    { key: 'completed',    label: 'Completed' }
  ];

  const currentStepIndex = useMemo(() => {
    if (!userTeam) return 0;
    return steps.findIndex((s) => s.key === userTeam.status);
  }, [userTeam]);

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-[32px] p-6 shadow-xl relative overflow-hidden">
        <h3 className="text-xl font-bold text-white tracking-tight">Participant Portal</h3>
        <p className="mt-1 text-sm text-slate-400">Keep this portal open. Real-time changes sync without refresh.</p>
      </div>

      {/* Progress */}
      <div className="glass-card rounded-[32px] p-6 md:p-8 shadow-xl">
        <div className="relative flex justify-between items-center max-w-xl mx-auto">
          <div className="absolute top-[18px] left-[18px] right-[18px] h-0.5 bg-slate-800 -z-10">
            <div className="h-full bg-gradient-to-r from-cyan-400 to-violet-500 transition-all duration-500"
              style={{ width: `${(currentStepIndex / (steps.length - 1)) * 100}%` }} />
          </div>
          {steps.map((step, index) => {
            const isActive = index <= currentStepIndex;
            const isCurrent = index === currentStepIndex;
            return (
              <div key={step.key} className="flex flex-col items-center space-y-2">
                <div className={`h-9 w-9 rounded-full flex items-center justify-center font-bold text-xs transition-all duration-300 ${
                  isCurrent ? 'bg-cyan-400 text-slate-950 ring-4 ring-cyan-400/25 glow-pulse-cyan' :
                  isActive   ? 'bg-violet-500 text-white' : 'bg-slate-900 border border-white/5 text-slate-500'
                }`}>{index + 1}</div>
                <span className={`text-[10px] uppercase font-bold tracking-wider ${isActive ? 'text-white' : 'text-slate-500'}`}>{step.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main card */}
      <div className="glass-card rounded-[32px] p-6 md:p-8 shadow-xl space-y-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 h-32 w-32 bg-gradient-to-bl from-purple-400/5 to-transparent rounded-bl-full pointer-events-none" />
        <div className="flex flex-wrap gap-4 items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold tracking-widest text-cyan-400">Team Username</span>
            <h4 className="text-3xl font-extrabold text-white tracking-tight mt-0.5">{userTeam?.teamName || 'Connecting...'}</h4>
            <p className="text-xs text-slate-400 mt-1">Status: <span className="font-semibold text-slate-200 capitalize">{userTeam?.status || 'Waiting'}</span></p>
          </div>
          <div className="bg-slate-950/80 border border-white/5 px-6 py-4 rounded-2xl text-center shadow-lg">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 block mb-0.5">Round Clock</span>
            <span className="font-mono text-3xl font-extrabold text-cyan-400 drop-shadow-[0_0_6px_rgba(34,211,238,0.25)]">{formatTimer(timer.remaining)}</span>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2 pt-6 border-t border-slate-800/80">
          {/* Status info */}
          <div className="rounded-2xl bg-slate-950/60 border border-white/5 p-6 flex flex-col justify-between min-h-[160px]">
            <div>
              <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500">Judging Station</p>
              <h5 className="text-xl font-extrabold text-white mt-1">{assignedPanel || 'Awaiting assignment'}</h5>
            </div>
            <div className="mt-4 text-xs text-slate-400 leading-relaxed">
              {userTeam?.status === 'waiting'       && 'Welcome to PTP! When the admin starts the round, your companies will draw automatically.'}
              {userTeam?.status === 'brainstorming' && 'Brainstorm a product idea using your two assigned companies. Prepare a 3-minute pitch!'}
              {userTeam?.status === 'judging'       && `Proceed immediately to: ${assignedPanel || 'your assigned panel'} to deliver your pitch.`}
              {userTeam?.status === 'completed'     && 'Congratulations! Pitch completed. Monitor the leaderboard for scores.'}
            </div>
          </div>

          {/* Companies */}
          <div className="rounded-2xl bg-slate-950/60 border border-white/5 p-6 flex flex-col justify-between min-h-[160px]">
            <div>
              <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500">Assigned Companies</p>
              <div className="mt-3.5 space-y-2">
                {userTeam?.companyVisible ? (
                  userTeam.assignedCompanies.map((company, index) => (
                    <div key={company} className="flex items-center gap-3 bg-slate-900 border border-white/10 rounded-xl px-4 py-3 font-semibold text-white animate-fadeIn">
                      <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-cyan-400/10 text-xs text-cyan-400 font-bold">{index + 1}</span>
                      {company}
                    </div>
                  ))
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 text-center text-slate-500 space-y-2">
                    <svg className="h-8 w-8 text-slate-700 animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                    <p className="text-xs italic">Companies will be unlocked at game start.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── LeaderboardView ───────────────────────────────────────────────────────────

function LeaderboardView({ leaderboard, state, onRefresh }) {
  const [selectedPanel, setSelectedPanel] = useState('all');
  const [selectedRound, setSelectedRound] = useState('all');
  const [expandedTeams, setExpandedTeams] = useState(new Set());

  const roundsList = useMemo(() => {
    const rounds = new Set();
    leaderboard.forEach((t) => t.scores?.forEach((s) => { if (s.roundNumber) rounds.add(s.roundNumber); }));
    return Array.from(rounds).sort((a, b) => a - b);
  }, [leaderboard]);

  const toggleExpand = (teamId) => {
    setExpandedTeams((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const filteredLeaderboard = useMemo(() => {
    let result = leaderboard.map((team) => {
      let scoresToInclude = team.scores || [];
      if (selectedRound !== 'all') {
        scoresToInclude = scoresToInclude.filter((s) => s.roundNumber === Number(selectedRound));
      }
      if (selectedPanel !== 'all') {
        const targetPanel = state?.panels?.find((p) => p._id.toString() === selectedPanel);
        if (targetPanel) scoresToInclude = scoresToInclude.filter((s) => s.judgeUsername === targetPanel.judgeUsername);
      }
      if (scoresToInclude.length === 0) return { ...team, total: 0, average: 0, rounds: 0, matchingScores: [] };
      const total = scoresToInclude.reduce((sum, s) => sum + s.creativity + s.viability + s.presentation, 0);
      return { ...team, total, average: Number((total / (scoresToInclude.length * 3)).toFixed(2)), rounds: scoresToInclude.length, matchingScores: scoresToInclude };
    });
    if (selectedRound !== 'all' || selectedPanel !== 'all') result = result.filter((t) => t.rounds > 0);
    return result.sort((a, b) => b.total - a.total);
  }, [leaderboard, selectedRound, selectedPanel, state?.panels]);

  const exportToCSV = () => {
    const headers = ['Rank', 'Team Name', 'Panel Assigned', 'Status', 'Total Score', 'Average Score', 'Rounds Scored'];
    const rows = filteredLeaderboard.map((item, index) => [
      index + 1, item.teamName, item.panelAssigned?.panelName || 'Unassigned',
      item.status, item.total, item.average, item.rounds
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.map((val) => `"${val}"`).join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `ptp_leaderboard_round_${selectedRound}_panel_${selectedPanel}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Podium data (top 3)
  const top3 = filteredLeaderboard.slice(0, 3);
  const maxScore = Math.max(...top3.map((t) => t.total), 1);
  const podiumOrder = [top3[1], top3[0], top3[2]].filter(Boolean); // 2nd, 1st, 3rd visual order
  const podiumHeights = { 0: '60%', 1: '85%', 2: '45%' }; // 2nd, 1st, 3rd
  const podiumColors = [
    'from-slate-300/80 to-slate-400/50',
    'from-amber-400/90 to-amber-500/60',
    'from-amber-600/80 to-amber-700/50'
  ];
  const podiumMedals = ['2nd', '1st', '3rd'];
  const podiumRanks  = [2, 1, 3];

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="glass-card rounded-[32px] p-6 shadow-xl flex flex-wrap gap-4 justify-between items-center">
        <div>
          <h3 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">Leaderboard Rankings</h3>
          <p className="mt-1 text-sm text-slate-400">Live rankings by total score. Click a row to see detailed grades.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={exportToCSV} disabled={filteredLeaderboard.length === 0}
            className="rounded-2xl border border-white/10 bg-slate-950/60 text-slate-300 hover:text-white px-5 py-3 text-sm font-semibold transition-all hover:bg-slate-900 disabled:opacity-50">
            Export CSV
          </button>
          <button onClick={onRefresh} className="rounded-2xl bg-cyan-500 px-5 py-3 text-slate-950 font-extrabold text-sm shadow-md transition-all hover:brightness-105">
            Refresh
          </button>
        </div>
      </div>

      {/* Podium */}
      {top3.length >= 2 && (
        <div className="glass-card rounded-[32px] p-6 shadow-xl">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-6 text-center">Top Performers</p>
          <div className="flex items-end justify-center gap-4 h-44">
            {podiumOrder.map((team, i) => {
              if (!team) return null;
              const barH = podiumHeights[i];
              const delay = i === 1 ? '0ms' : i === 0 ? '100ms' : '200ms';
              return (
                <div key={team.teamId} className="flex flex-col items-center gap-2 flex-1 max-w-[140px]">
                  <span className="text-lg">{podiumMedals[i]}</span>
                  <p className="text-xs font-extrabold text-white text-center truncate w-full px-1">{team.teamName}</p>
                  <p className="text-[10px] text-slate-400">{team.total} pts</p>
                  <div
                    className={`w-full rounded-t-2xl bg-gradient-to-t ${podiumColors[i]} animate-podiumGrow`}
                    style={{ height: barH, animationDelay: delay }}
                  >
                    <div className="text-center pt-2 text-xs font-bold text-slate-950/70">#{podiumRanks[i]}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="glass-card rounded-[32px] p-5 shadow-xl grid gap-4 sm:grid-cols-2">
        <label className="text-xs font-bold uppercase tracking-wider text-slate-400 space-y-1.5">
          Filter by Panel
          <select value={selectedPanel} onChange={(e) => setSelectedPanel(e.target.value)}
            className="w-full mt-1.5 rounded-xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-xs text-white outline-none">
            <option value="all">All Panels</option>
            {(state?.panels || []).map((panel) => (
              <option key={panel._id} value={panel._id}>{panel.panelName} ({panel.judgeUsername})</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold uppercase tracking-wider text-slate-400 space-y-1.5">
          Filter by Round
          <select value={selectedRound} onChange={(e) => setSelectedRound(e.target.value)}
            className="w-full mt-1.5 rounded-xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-xs text-white outline-none">
            <option value="all">All Rounds</option>
            {roundsList.map((r) => <option key={r} value={r}>Round {r}</option>)}
          </select>
        </label>
      </div>

      {/* Table */}
      <div className="glass-card rounded-[32px] p-6 shadow-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-300">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-bold uppercase tracking-wider text-xs">
                <th className="pb-4">Rank</th>
                <th className="pb-4">Team</th>
                <th className="pb-4">Companies</th>
                <th className="pb-4 text-right">Avg</th>
                <th className="pb-4 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {filteredLeaderboard.length === 0 ? (
                <tr><td colSpan="5" className="py-8 text-center text-slate-500 italic">No scores matched active filters.</td></tr>
              ) : (
                filteredLeaderboard.map((item, index) => {
                  const isExpanded = expandedTeams.has(item.teamId);
                  return (
                    <>
                      <tr key={item.teamId} onClick={() => toggleExpand(item.teamId)}
                        className="border-b border-slate-800/60 hover:bg-white/[0.02] transition-colors cursor-pointer">
                        <td className="py-4 font-bold">
                          <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-xs ${
                            index === 0 ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-400/20' :
                            index === 1 ? 'bg-slate-300 text-slate-950' :
                            index === 2 ? 'bg-amber-600/90 text-slate-950' : 'bg-slate-800/40 text-slate-400'
                          }`}>
                            {`#${index + 1}`}
                          </span>
                        </td>
                        <td className="py-4 font-extrabold text-white">
                          <div className="flex items-center gap-2">
                            {item.teamName}
                            <span className="text-[10px] font-normal text-slate-500">({item.panelAssigned?.panelName || 'Unassigned'})</span>
                          </div>
                        </td>
                        <td className="py-4">
                          <div className="flex flex-wrap gap-1">
                            {item.assignedCompanies.map((c) => (
                              <span key={c} className="text-[10px] bg-slate-950/60 border border-white/5 px-2 py-0.5 rounded text-slate-300">{c}</span>
                            ))}
                          </div>
                        </td>
                        <td className="py-4 text-right font-semibold text-slate-300">{item.average}</td>
                        <td className="py-4 text-right">
                          <span className="font-extrabold text-white bg-slate-900 border border-white/10 px-3 py-1 rounded-xl shadow-inner">{item.total} pts</span>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-950/50">
                          <td colSpan="5" className="px-6 py-4 border-b border-slate-800/80">
                            <div className="space-y-3.5">
                              <h5 className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">Score Breakdown</h5>
                              <div className="grid gap-3.5 md:grid-cols-2">
                                {(item.matchingScores || item.scores || []).map((score, sIdx) => (
                                  <div key={sIdx} className="p-4 rounded-2xl bg-slate-900/60 border border-white/5 space-y-3">
                                    <div className="flex justify-between items-center text-xs text-slate-400">
                                      <span className="font-extrabold text-white">Judge: {score.judgeUsername}</span>
                                      <span className="bg-slate-950/80 px-2.5 py-0.5 rounded-full border border-white/5">Round {score.roundNumber || 1}</span>
                                    </div>
                                    <div className="grid grid-cols-3 gap-2 text-center text-[10px]">
                                      <div className="p-2 rounded-xl bg-slate-950/80 border border-white/5 space-y-1">
                                        <p className="text-slate-500 font-bold uppercase tracking-wider">Creativity</p>
                                        <p className="text-sm font-extrabold text-cyan-400">{score.creativity}/10</p>
                                      </div>
                                      <div className="p-2 rounded-xl bg-slate-950/80 border border-white/5 space-y-1">
                                        <p className="text-slate-500 font-bold uppercase tracking-wider">Viability</p>
                                        <p className="text-sm font-extrabold text-violet-400">{score.viability}/10</p>
                                      </div>
                                      <div className="p-2 rounded-xl bg-slate-950/80 border border-white/5 space-y-1">
                                        <p className="text-slate-500 font-bold uppercase tracking-wider">Delivery</p>
                                        <p className="text-sm font-extrabold text-pink-400">{score.presentation}/10</p>
                                      </div>
                                    </div>
                                    {score.notes && (
                                      <div className="text-xs text-slate-300 bg-slate-950/50 p-3 rounded-xl border border-white/5 leading-relaxed">
                                        <span className="font-bold text-slate-400 block mb-0.5 uppercase tracking-wider text-[9px]">Judge Notes:</span>
                                        {score.notes}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── ProjectorView ─────────────────────────────────────────────────────────────

function ProjectorView({ state, timer }) {
  const activeTeams    = state?.teams?.filter((t) => t.status === 'brainstorming') || [];
  const judgingTeams   = state?.teams?.filter((t) => t.status === 'judging')       || [];
  const nextTeams      = state?.teams?.filter((t) => t.status === 'waiting').slice(0, 3) || [];

  return (
    <div className="glass-card rounded-[36px] p-8 md:p-12 shadow-2xl relative overflow-hidden flex flex-col justify-between min-h-[80vh]">
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,#80808007_1px,transparent_1px),linear-gradient(to_bottom,#80808007_1px,transparent_1px)] bg-[size:24px_24px]" />
      <div className="absolute top-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-400 to-violet-500" />

      <div className="grid gap-10 lg:grid-cols-[1.5fr_0.9fr] items-start">
        {/* Left — brainstorming + judging rooms */}
        <div className="space-y-8">
          {/* Active Brainstorm */}
          <div className="space-y-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.4em] bg-gradient-to-r from-cyan-400 to-violet-400 bg-clip-text text-transparent">Live Event Arena</p>
              <h2 className="mt-2 text-4xl font-extrabold text-white tracking-tight md:text-5xl">
                {state?.appState?.phase === 'completed' ? 'Event Concluded' : 'Active Brainstorming'}
              </h2>
              <p className="text-sm text-slate-400 mt-2">Teams currently designing their products.</p>
            </div>
            <div className="space-y-4">
              {activeTeams.length === 0 ? (
                <div className="rounded-3xl border border-white/5 bg-slate-950/40 p-8 text-center text-slate-500 italic">
                  {state?.appState?.phase === 'completed' ? 'Competition finished. Check the leaderboard!' : 'No teams brainstorming. Awaiting start command...'}
                </div>
              ) : (
                activeTeams.map((team) => (
                  <div key={team._id} className="rounded-[28px] border border-cyan-400/20 bg-slate-950/90 p-6 text-white shadow-xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 h-[2px] w-24 bg-gradient-to-l from-cyan-400 to-transparent" />
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500">Team</p>
                        <h4 className="mt-0.5 text-2xl font-black text-white">{team.teamName}</h4>
                      </div>
                      <span className="rounded-full bg-cyan-400/10 border border-cyan-400/20 px-3.5 py-1.5 text-xs text-cyan-400 font-extrabold uppercase tracking-wider glow-pulse-cyan">Brainstorming</span>
                    </div>
                    <div className="mt-5 grid gap-3 sm:grid-cols-2">
                      {team.assignedCompanies.map((company, index) => (
                        <div key={company} className="flex items-center gap-3 rounded-2xl bg-slate-900/90 border border-white/5 px-4 py-3 font-semibold text-sm text-slate-100 shadow-inner">
                          <span className="flex h-5 w-5 items-center justify-center rounded bg-cyan-400/10 text-cyan-400 text-xs font-bold">{index + 1}</span>
                          {company}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Judging Rooms */}
          {judgingTeams.length > 0 && (
            <div className="space-y-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.4em] bg-gradient-to-r from-violet-400 to-pink-400 bg-clip-text text-transparent">Judging Rooms</p>
                <h3 className="mt-1 text-2xl font-extrabold text-white">Now Pitching</h3>
              </div>
              <div className="space-y-3">
                {judgingTeams.map((team) => (
                  <div key={team._id} className="rounded-[24px] border border-violet-400/20 bg-slate-950/90 p-5 text-white flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[10px] uppercase font-bold tracking-widest text-violet-400">Presenting</p>
                      <h4 className="text-xl font-black text-white mt-0.5">{team.teamName}</h4>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500">Room</p>
                      <p className="text-sm font-extrabold text-violet-300 mt-0.5">
                        {team.panelAssigned?.panelName || (typeof team.panelAssigned === 'string' ? team.panelAssigned : '—')}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right — Clock + upcoming */}
        <div className="space-y-6">
          <div className="rounded-[36px] bg-slate-950/90 border border-white/5 p-8 text-white shadow-2xl relative">
            <div className="absolute inset-0 rounded-[36px] bg-cyan-400/[0.01] blur-md" />
            <p className="text-[10px] uppercase tracking-[0.3em] text-cyan-400 font-bold text-center">Remaining Time</p>
            <div className="mt-5 rounded-2xl bg-slate-900/50 border border-white/5 py-8 text-center">
              <span className="font-mono text-6xl font-black text-cyan-400 tracking-wider drop-shadow-[0_0_12px_rgba(34,211,238,0.35)]">
                {formatTimer(timer.remaining)}
              </span>
            </div>
            <div className="mt-8 grid grid-cols-2 gap-4">
              <div className="rounded-2xl bg-slate-900/30 border border-white/5 p-4 text-center">
                <p className="text-[9px] uppercase font-bold text-slate-500">Current Phase</p>
                <p className="mt-1 text-sm font-extrabold text-white capitalize">{state?.appState?.phase || 'idle'}</p>
              </div>
              <div className="rounded-2xl bg-slate-900/30 border border-white/5 p-4 text-center">
                <p className="text-[9px] uppercase font-bold text-slate-500">Active Round</p>
                <p className="mt-1 text-sm font-extrabold text-white">Round {state?.appState?.roundNumber || 0}</p>
              </div>
            </div>
          </div>

          {/* Up Next */}
          <div className="rounded-[30px] bg-slate-950/60 border border-white/5 p-6 text-white shadow-xl">
            <p className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Upcoming Teams</p>
            <div className="mt-4 space-y-2">
              {nextTeams.length > 0 ? (
                nextTeams.map((team, idx) => (
                  <div key={team._id} className="flex items-center gap-3 bg-slate-900/40 border border-white/5 rounded-xl px-4 py-3 text-xs text-white">
                    <span className="text-slate-500 font-bold">#{idx + 1}</span>
                    <span className="font-semibold">{team.teamName}</span>
                    <span className="ml-auto text-[9px] uppercase tracking-widest text-slate-500 font-bold">Waiting</span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-500 italic text-center py-2">No remaining teams in queue</p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-12 flex justify-between items-center text-xs text-slate-500 border-t border-slate-900 pt-6">
        <span>Pitch the Product • Projector Arena View</span>
        <span>Auto-sync active</span>
      </div>
    </div>
  );
}

export default DashboardShell;
