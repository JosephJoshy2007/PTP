import { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { clearGame, savePanel, saveCompanies, saveTimers, startGame, submitScore, fetchLeaderboard } from '../lib/api.js';

function formatTimer(seconds) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${secs}`;
}

const navOptions = [
  { key: 'dashboard', label: 'Overview' },
  { key: 'leaderboard', label: 'Leaderboard' },
  { key: 'projector', label: 'Projector' }
];

function DashboardShell({ view, onNavigate }) {
  const { user, signOut } = useAuth();
  const { state, timer } = useSocket();
  const [panelForm, setPanelForm] = useState({ judgeUsername: '', panelName: '' });
  const [companyText, setCompanyText] = useState('PulsePay\nEcoNest\nMuseCraft');
  const [timers, setTimers] = useState({ brainstormingTime: 3, pitchTime: 3 });
  const [scoreDrafts, setScoreDrafts] = useState({});
  const [leaderboard, setLeaderboard] = useState([]);
  const [message, setMessage] = useState('');

  const getDraft = (teamId) => scoreDrafts[teamId] || { creativity: 7, viability: 7, presentation: 7, notes: '' };
  const setDraftField = (teamId, field, value) => {
    setScoreDrafts((prev) => ({
      ...prev,
      [teamId]: {
        ...getDraft(teamId),
        [field]: value
      }
    }));
  };

  const scoredTeamIds = useMemo(() => {
    if (!state?.scores || !user?.username) return new Set();
    return new Set(state.scores.filter((score) => score.judgeUsername === user.username).map((score) => score.teamId.toString()));
  }, [state?.scores, user?.username]);

  const filteredTeams = useMemo(() => state?.teams || [], [state]);
  const userTeam = useMemo(() => filteredTeams.find((team) => team.teamName === user?.username), [filteredTeams, user]);
  const assignedPanel = useMemo(() => {
    if (!userTeam || !userTeam.panelAssigned) return null;
    return typeof userTeam.panelAssigned === 'string' ? userTeam.panelAssigned : userTeam.panelAssigned?.panelName;
  }, [userTeam]);

  const activeJudgingTeams = useMemo(() => {
    if (!state?.teams || user.role !== 'judge') return [];
    const userPanelId = user.panelId ? user.panelId.toString() : null;
    return state.teams.filter((team) => {
      if (team.status !== 'judging') return false;
      const assignedPanel = team.panelAssigned;
      if (!assignedPanel) return false;
      if (assignedPanel.judgeUsername === user.username) return true;
      const assignedPanelId = assignedPanel._id ? assignedPanel._id.toString() : assignedPanel.toString();
      return userPanelId && assignedPanelId === userPanelId;
    });
  }, [state, user]);

  const handlePanelSubmit = async (event) => {
    event.preventDefault();
    try {
      await savePanel(panelForm);
      setMessage('Panel saved successfully');
      setPanelForm({ judgeUsername: '', panelName: '' });
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleCompaniesSubmit = async (event) => {
    event.preventDefault();
    const companies = companyText.split('\n').map((line) => line.trim()).filter(Boolean);
    try {
      await saveCompanies({ companies });
      setMessage('Companies added successfully');
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleTimerSubmit = async (event) => {
    event.preventDefault();
    try {
      await saveTimers(timers);
      setMessage('Timer configuration saved');
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleStartGame = async () => {
    try {
      await startGame();
      setMessage('Game started and teams are live');
    } catch (err) {
      setMessage(err.message);
    }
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
      setScoreDrafts((prev) => {
        const next = { ...prev };
        delete next[teamId];
        return next;
      });
      setMessage('Score submitted successfully');
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleClearGame = async () => {
    try {
      await clearGame();
      setMessage('Game cleared. Admin remains logged in.');
    } catch (err) {
      setMessage(err.message);
    }
  };

  const handleLoadLeaderboard = async () => {
    try {
      const data = await fetchLeaderboard();
      setLeaderboard(data);
    } catch (err) {
      setMessage(err.message);
    }
  };

  const displayView = () => {
    if (view === 'leaderboard') {
      return <LeaderboardView leaderboard={leaderboard} onRefresh={handleLoadLeaderboard} />;
    }
    if (view === 'projector') {
      return <ProjectorView state={state} timer={timer} />;
    }
    if (user.role === 'admin') {
      return (
        <AdminView
          state={state}
          panelForm={panelForm}
          setPanelForm={setPanelForm}
          handlePanelSubmit={handlePanelSubmit}
          companyText={companyText}
          setCompanyText={setCompanyText}
          handleCompaniesSubmit={handleCompaniesSubmit}
          timers={timers}
          setTimers={setTimers}
          handleTimerSubmit={handleTimerSubmit}
          handleStartGame={handleStartGame}
          handleClearGame={handleClearGame}
        />
      );
    }
    if (user.role === 'judge') {
      return <JudgeView user={user} teams={activeJudgingTeams} onSubmit={handleScoreSubmit} getDraft={getDraft} setDraftField={setDraftField} scoredTeamIds={scoredTeamIds} />;
    }
    return <ParticipantView userTeam={userTeam} timer={timer} assignedPanel={assignedPanel} />;
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
      <aside className="space-y-6 rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-glow">
        <div className="space-y-3">
          <div className="rounded-3xl bg-slate-950/90 p-4 text-white shadow-lg shadow-cyan-500/10">
            <p className="text-xs uppercase tracking-[0.3em] text-cyan-300/80">Welcome back</p>
            <h2 className="text-2xl font-semibold">{user.username}</h2>
            <p className="text-sm text-slate-400">Role: {user.role}</p>
          </div>
          <div className="space-y-2">
            {navOptions.map((item) => {
              if (item.key === 'projector' && user.role !== 'admin') return null;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onNavigate(item.key)}
                  className={`w-full rounded-3xl px-4 py-3 text-left transition ${view === item.key ? 'bg-cyan-500/15 text-white ring-1 ring-cyan-400/40' : 'bg-slate-950/70 text-slate-300 hover:bg-slate-900/90'}`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="rounded-3xl bg-slate-950/60 p-4 text-sm text-slate-300">
          <p className="mb-2 uppercase tracking-[0.3em] text-cyan-300/80">Live status</p>
          <p>Phase: <span className="font-semibold text-white">{state?.appState?.phase || 'idle'}</span></p>
          <p>Round: <span className="font-semibold text-white">{state?.appState?.roundNumber || 0}</span></p>
          <p>Timer: <span className="font-semibold text-white">{formatTimer(timer.remaining)}</span></p>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="w-full rounded-3xl bg-white/10 px-4 py-3 text-sm font-semibold text-white transition hover:bg-white/15"
        >
          Logout
        </button>
      </aside>

      <main className="space-y-6">
        {message && <div className="rounded-3xl border border-cyan-400/20 bg-cyan-500/10 px-5 py-4 text-sm text-cyan-100">{message}</div>}
        {displayView()}
      </main>
    </div>
  );
}

function AdminView({ state, panelForm, setPanelForm, handlePanelSubmit, companyText, setCompanyText, handleCompaniesSubmit, timers, setTimers, handleTimerSubmit, handleStartGame, handleClearGame }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="glass-card rounded-[32px] p-6 shadow-glow">
          <h3 className="text-xl font-semibold text-white">Judging panels</h3>
          <p className="mt-2 text-sm text-slate-400">Create judge portals for live scoring.</p>
          <form onSubmit={handlePanelSubmit} className="mt-6 space-y-4">
            <input value={panelForm.judgeUsername} onChange={(e) => setPanelForm({ ...panelForm, judgeUsername: e.target.value })} placeholder="Judge username" className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-white outline-none" />
            <input value={panelForm.panelName} onChange={(e) => setPanelForm({ ...panelForm, panelName: e.target.value })} placeholder="Panel name" className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-white outline-none" />
            <button type="submit" className="rounded-3xl bg-gradient-to-r from-cyan-500 to-violet-500 px-5 py-3 text-white shadow-lg shadow-cyan-500/20">Add panel</button>
          </form>
          <div className="mt-6 space-y-3 text-sm text-slate-300">
            {(state?.panels || []).map((panel) => (
              <div key={panel._id} className="rounded-3xl bg-slate-950/80 p-3">
                <p className="font-semibold text-white">{panel.panelName}</p>
                <p>Judge: {panel.judgeUsername}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="glass-card rounded-[32px] p-6 shadow-glow">
          <h3 className="text-xl font-semibold text-white">Timer controls</h3>
          <p className="mt-2 text-sm text-slate-400">Configure the brainstorm and pitch windows.</p>
          <form onSubmit={handleTimerSubmit} className="mt-6 grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm text-slate-300">
              Brainstorm time
              <input type="number" value={timers.brainstormingTime} onChange={(e) => setTimers({ ...timers, brainstormingTime: Number(e.target.value) })} className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-white outline-none" />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Pitch time
              <input type="number" value={timers.pitchTime} onChange={(e) => setTimers({ ...timers, pitchTime: Number(e.target.value) })} className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-white outline-none" />
            </label>
            <button type="submit" className="rounded-3xl bg-cyan-500 px-5 py-3 text-white shadow-lg shadow-cyan-500/20 sm:col-span-2">Save timer</button>
          </form>
        </section>
      </div>

      <section className="glass-card rounded-[32px] p-6 shadow-glow">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-xl font-semibold text-white">Company pool</h3>
            <p className="mt-1 text-sm text-slate-400">Enter one company per line.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button onClick={handleStartGame} className="rounded-3xl bg-gradient-to-r from-violet-500 to-cyan-500 px-5 py-3 text-white shadow-lg shadow-cyan-500/20">Start Game</button>
            <button onClick={handleClearGame} className="rounded-3xl bg-slate-700 px-5 py-3 text-white shadow-lg shadow-slate-900/20">Clear Game</button>
          </div>
        </div>
        <form onSubmit={handleCompaniesSubmit} className="mt-6">
          <textarea value={companyText} onChange={(e) => setCompanyText(e.target.value)} rows={6} className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 p-4 text-white outline-none" />
          <button type="submit" className="mt-4 rounded-3xl bg-cyan-500 px-5 py-3 text-white shadow-lg shadow-cyan-500/20">Add companies</button>
        </form>
      </section>

      <section className="glass-card rounded-[32px] p-6 shadow-glow">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-xl font-semibold text-white">Live status</h3>
            <p className="mt-1 text-sm text-slate-400">Track the current event pipeline.</p>
          </div>
          <div className="rounded-3xl bg-slate-950/80 px-4 py-3 text-sm text-slate-200">
            {state?.appState?.phase || 'idle'} • Round {state?.appState?.roundNumber || 0}
          </div>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <StatusTile title="Timer" value={state?.appState?.timerEnd ? formatTimer(Math.max(0, Math.ceil((new Date(state.appState.timerEnd).getTime() - Date.now()) / 1000))) : '00:00'} />
          <StatusTile title="Active teams" value={state?.teams?.filter((team) => team.status === 'brainstorming').length || 0} />
          <StatusTile title="In judging" value={state?.teams?.filter((team) => team.status === 'judging').length || 0} />
          <StatusTile title="Completed" value={state?.teams?.filter((team) => team.status === 'completed').length || 0} />
        </div>
      </section>
    </div>
  );
}

function StatusTile({ title, value }) {
  return (
    <div className="rounded-3xl bg-slate-950/80 p-5 text-white shadow-xl shadow-slate-900/20">
      <p className="text-sm uppercase tracking-[0.25em] text-slate-400">{title}</p>
      <p className="mt-3 text-3xl font-semibold">{value}</p>
    </div>
  );
}

function JudgeView({ user, teams, onSubmit, getDraft, setDraftField, scoredTeamIds }) {
  return (
    <div className="space-y-6">
      <div className="glass-card rounded-[32px] p-6 shadow-glow">
        <h3 className="text-xl font-semibold text-white">Judge dashboard</h3>
        <p className="mt-2 text-slate-400">Review teams assigned to your panel and submit scores instantly.</p>
      </div>
      {teams.length === 0 ? (
        <div className="glass-card rounded-[32px] p-6 text-slate-300">No teams assigned yet. Check back when rounds move into judging.</div>
      ) : (
        <div className="grid gap-6">
          {teams.map((team) => {
            const hasScored = scoredTeamIds.has(team._id?.toString());
            const draft = getDraft(team._id?.toString());
            return (
              <div key={team._id} className="glass-card rounded-[32px] p-6 shadow-glow">
                <div className="flex flex-col gap-2 sm:flex-row sm:justify-between sm:items-start">
                  <div>
                    <p className="text-sm uppercase tracking-[0.25em] text-cyan-300/80">Team</p>
                    <h4 className="text-2xl font-semibold text-white">{team.teamName}</h4>
                    <p className="text-sm text-slate-400">Panel: {team.panelAssigned?.panelName || team.panelAssigned}</p>
                  </div>
                  <span className="rounded-full bg-slate-950/80 px-3 py-2 text-sm text-slate-300">Status: {team.status}</span>
                </div>
                {hasScored ? (
                  <div className="mt-6 rounded-3xl bg-slate-900/80 p-5 text-slate-200">
                    <p className="text-sm text-cyan-300">Score submitted</p>
                    <p className="mt-3 text-sm text-slate-300">This team has already been evaluated by you.</p>
                  </div>
                ) : (
                  <>
                    <div className="mt-5 grid gap-4 md:grid-cols-3">
                      {['creativity', 'viability', 'presentation'].map((field) => (
                        <label key={field} className="space-y-2 text-sm text-slate-300">
                          {field.charAt(0).toUpperCase() + field.slice(1)}
                          <input
                            type="number"
                            min="1"
                            max="10"
                            value={draft[field]}
                            onChange={(e) => setDraftField(team._id?.toString(), field, e.target.value)}
                            className="w-full rounded-3xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-white outline-none"
                          />
                        </label>
                      ))}
                    </div>
                    <label className="mt-4 block text-sm text-slate-300">
                      Notes
                      <textarea value={draft.notes} onChange={(e) => setDraftField(team._id?.toString(), 'notes', e.target.value)} rows={3} className="mt-2 w-full rounded-3xl border border-slate-700 bg-slate-950/80 p-4 text-white outline-none" />
                    </label>
                    <button onClick={() => onSubmit(team._id)} className="mt-4 rounded-3xl bg-cyan-500 px-5 py-3 text-white shadow-lg shadow-cyan-500/20">Submit score</button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ParticipantView({ userTeam, timer, assignedPanel }) {
  return (
    <div className="space-y-6">
      <div className="glass-card rounded-[32px] p-6 shadow-glow">
        <h3 className="text-xl font-semibold text-white">Participant dashboard</h3>
        <p className="mt-2 text-slate-400">Your team portal updates automatically as the game moves forward.</p>
      </div>
      <div className="glass-card rounded-[32px] p-6 shadow-glow">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-cyan-300/80">Team</p>
            <h4 className="text-3xl font-semibold text-white">{userTeam?.teamName || userTeam?.teamName || 'Waiting...'}</h4>
          </div>
          <div className="rounded-3xl bg-slate-950/80 px-4 py-3 text-white">
            Timer<br />
            <span className="text-3xl font-semibold">{formatTimer(timer.remaining)}</span>
          </div>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-3xl bg-slate-950/80 p-5">
            <p className="text-sm text-slate-400">Status</p>
            <p className="mt-2 text-xl font-semibold text-white">{userTeam?.status || 'waiting'}</p>
            <p className="mt-3 text-sm text-slate-400">Panel: {assignedPanel || 'Unassigned'}</p>
          </div>
          <div className="rounded-3xl bg-slate-950/80 p-5">
            <p className="text-sm text-slate-400">Companies</p>
            <div className="mt-3 space-y-2 text-white">
              {userTeam?.companyVisible ? (
                userTeam.assignedCompanies.map((company, index) => (
                  <p key={company} className="rounded-3xl bg-slate-900/90 px-4 py-3">{index + 1}. {company}</p>
                ))
              ) : (
                <p className="text-slate-400">Your companies will appear when your round begins.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function LeaderboardView({ leaderboard, onRefresh }) {
  return (
    <div className="space-y-6">
      <div className="glass-card rounded-[32px] p-6 shadow-glow flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-xl font-semibold text-white">Leaderboard</h3>
          <p className="mt-2 text-slate-400">Live rankings by total score and round performance.</p>
        </div>
        <button onClick={onRefresh} className="rounded-3xl bg-cyan-500 px-5 py-3 text-white shadow-lg shadow-cyan-500/20">Refresh</button>
      </div>
      <div className="glass-card rounded-[32px] p-6 shadow-glow overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-300">
          <thead>
            <tr className="border-b border-slate-700/80 text-slate-400">
              <th className="py-4">Rank</th>
              <th>Team</th>
              <th>Total</th>
              <th>Average</th>
              <th>Round scores</th>
            </tr>
          </thead>
          <tbody>
            {leaderboard.length === 0 && (
              <tr>
                <td colSpan="5" className="py-6 text-center text-slate-400">No scores registered yet.</td>
              </tr>
            )}
            {leaderboard.map((item, index) => (
              <tr key={item.teamId} className="border-b border-slate-800/80">
                <td className="py-4 font-semibold text-white">#{index + 1}</td>
                <td className="py-4 text-white">{item.teamName}</td>
                <td className="py-4">{item.total}</td>
                <td className="py-4">{item.average}</td>
                <td className="py-4">{item.rounds}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProjectorView({ state, timer }) {
  const activeTeams = state?.teams?.filter((team) => team.status === 'brainstorming') || [];
  const nextTeams = state?.teams?.filter((team) => team.status === 'waiting').slice(0, 3) || [];
  return (
    <div className="glass-card rounded-[32px] p-8 shadow-glow">
      <div className="grid gap-6 lg:grid-cols-[1.6fr_0.9fr]">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-cyan-300/80">Projector mode</p>
          <h2 className="mt-3 text-5xl font-semibold text-white">{state?.appState?.phase === 'completed' ? 'Event Complete' : 'Live Pitch Flow'}</h2>
          <p className="mt-4 text-slate-300">Active teams in the current brainstorm round.</p>
          <div className="mt-8 space-y-4">
            {activeTeams.map((team) => (
              <div key={team._id} className="rounded-[28px] bg-slate-950/90 p-5 text-white shadow-xl shadow-cyan-500/10">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm uppercase tracking-[0.25em] text-slate-400">Team</p>
                    <p className="mt-2 text-2xl font-semibold">{team.teamName}</p>
                  </div>
                  <span className="rounded-full bg-cyan-500/15 px-4 py-2 text-sm text-cyan-100">Brainstorming</span>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {team.assignedCompanies.map((company) => (
                    <div key={company} className="rounded-3xl bg-slate-900/90 px-4 py-3 text-slate-100">{company}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-[32px] bg-slate-950/90 p-6 text-white shadow-xl shadow-slate-950/30">
          <p className="text-sm uppercase tracking-[0.3em] text-cyan-300/80">Timer</p>
          <div className="mt-6 rounded-[32px] bg-slate-900/90 p-8 text-center text-6xl font-semibold">{formatTimer(timer.remaining)}</div>
          <div className="mt-8 space-y-4">
            <div className="rounded-3xl bg-slate-900/90 p-4">
              <p className="text-sm text-slate-400">Next teams</p>
              <div className="mt-3 space-y-2">
                {nextTeams.length > 0 ? nextTeams.map((team) => <p key={team._id} className="text-white">{team.teamName}</p>) : <p className="text-slate-400">No queued teams</p>}
              </div>
            </div>
            <div className="rounded-3xl bg-slate-900/90 p-4">
              <p className="text-sm text-slate-400">Round</p>
              <p className="mt-2 text-2xl font-semibold">{state?.appState?.roundNumber || 0}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default DashboardShell;
