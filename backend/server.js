import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import { User, Panel, Company, Team, Score, AppState } from './models.js';

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/pitch-product';
const PORT = process.env.PORT || 4000;

await mongoose.connect(MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });
console.log('Connected to MongoDB');

// ── Guarantee admin account always exists ─────────────────────────────────────
const existingAdmin = await User.findOne({ username: 'admin' });
if (!existingAdmin) {
  await User.create({ username: 'admin', password: 'admin', role: 'admin', loggedIn: false });
  console.log('Default admin account created (admin / admin)');
} else if (existingAdmin.role !== 'admin') {
  // Safety: if somehow admin got demoted, restore it
  existingAdmin.role = 'admin';
  if (!existingAdmin.password) existingAdmin.password = 'admin';
  await existingAdmin.save();
  console.log('Admin role restored');
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE']
  }
});

app.use(cors());
app.use(express.json());

async function createDefaultState() {
  let state = await AppState.findOne({ key: 'global' });
  if (!state) {
    state = await AppState.create({ key: 'global' });
  }
  return state;
}

async function computeLeaderboard() {
  const entries = await Score.aggregate([
    {
      $group: {
        _id: '$teamId',
        total: { $sum: { $add: ['$creativity', '$viability', '$presentation'] } },
        scores: { $push: '$$ROOT' }
      }
    },
    { $sort: { total: -1 } }
  ]);

  const ids = entries.map((entry) => entry._id);
  const teams = await Team.find({ _id: { $in: ids } }).populate('panelAssigned').lean();
  return entries.map((entry) => {
    const team = teams.find((t) => t._id.equals(entry._id));
    return {
      teamId: entry._id,
      teamName: team?.teamName || 'Unknown Team',
      assignedCompanies: team?.assignedCompanies || [],
      status: team?.status || 'waiting',
      panelAssigned: team?.panelAssigned,
      total: entry.total,
      average: Number((entry.total / (entry.scores.length * 3)).toFixed(2)),
      rounds: entry.scores.length,
      scores: entry.scores
    };
  });
}

async function getClientState() {
  const state = await createDefaultState();
  const panels = await Panel.find().lean();
  const teams = await Team.find().populate('panelAssigned').lean();
  const scores = await Score.find().lean();
  const leaderboard = await computeLeaderboard();
  // Return users without password field
  const users = await User.find().select('-password').lean();
  return {
    appState: state,
    panels,
    teams,
    scores,
    leaderboard,
    users
  };
}

async function broadcastState() {
  const payload = await getClientState();
  io.emit('stateUpdate', payload);
}

async function advanceGamePhase(state) {
  const panels = await Panel.find();
  const panelCount = panels.length || 1;
  const activeBatchIds = state.currentBatch;

  if (state.phase === 'brainstorming') {
    const activeTeams = await Team.find({ _id: { $in: activeBatchIds } });
    for (let i = 0; i < activeTeams.length; i++) {
      const team = activeTeams[i];
      team.status = 'judging';
      team.panelAssigned = panels[i % panelCount]?._id || null;
      await team.save();
    }
    const waitingTeams = await Team.find({ status: 'waiting' }).limit(panelCount);
    if (waitingTeams.length > 0) {
      await Team.updateMany({ _id: { $in: waitingTeams.map((t) => t._id) } }, { status: 'brainstorming', companyVisible: true });
      state.currentBatch = waitingTeams.map((t) => t._id);
    } else {
      state.currentBatch = [];
    }
    state.phase = 'judging';
    state.timerEnd = new Date(Date.now() + state.pitchTime * 60000);
  } else if (state.phase === 'judging') {
    await Team.updateMany({ status: 'judging' }, { status: 'completed' });
    const brainstormingTeams = await Team.find({ _id: { $in: activeBatchIds }, status: 'brainstorming' });
    for (let i = 0; i < brainstormingTeams.length; i++) {
      const team = brainstormingTeams[i];
      team.status = 'judging';
      team.panelAssigned = panels[i % panelCount]?._id || null;
      await team.save();
    }

    const waitingTeams = await Team.find({ status: 'waiting' }).limit(panelCount);
    if (waitingTeams.length > 0) {
      await Team.updateMany({ _id: { $in: waitingTeams.map((t) => t._id) } }, { status: 'brainstorming', companyVisible: true });
      state.currentBatch = waitingTeams.map((t) => t._id);
    } else {
      state.currentBatch = [];
    }

    if (brainstormingTeams.length > 0) {
      state.phase = 'judging';
      state.timerEnd = new Date(Date.now() + state.pitchTime * 60000);
    } else if (waitingTeams.length > 0) {
      state.phase = 'brainstorming';
      state.timerEnd = new Date(Date.now() + state.brainstormingTime * 60000);
    } else {
      state.phase = 'completed';
      state.timerEnd = null;
    }
  }

  state.roundNumber += 1;
  await state.save();
}

async function tickTimer() {
  const state = await createDefaultState();
  if (!state.timerEnd) return;
  const now = Date.now();
  if (now >= state.timerEnd.getTime()) {
    await advanceGamePhase(state);
    await broadcastState();
  } else {
    io.emit('timerTick', {
      phase: state.phase,
      remaining: Math.max(0, Math.ceil((state.timerEnd.getTime() - now) / 1000))
    });
  }
}

setInterval(tickTimer, 1000);

app.get('/api/state', async (req, res) => {
  const payload = await getClientState();
  res.json(payload);
});

// ── Auth ──────────────────────────────────────────────────────────────────────

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || typeof username !== 'string') {
    return res.status(400).json({ error: 'Username is required' });
  }
  const cleanName = username.trim();
  if (!cleanName) {
    return res.status(400).json({ error: 'Username cannot be blank' });
  }

  const user = await User.findOne({ username: cleanName });
  if (!user) {
    return res.status(404).json({ error: 'Account not found. Use "New Player" to register.' });
  }

  // Password check (allow empty password field for legacy accounts without passwords)
  if (user.password && user.password !== (password || '')) {
    return res.status(401).json({ error: 'Incorrect password' });
  }

  if (user.loggedIn) {
    return res.status(409).json({ error: 'User already logged in on another device' });
  }

  user.loggedIn = true;
  await user.save();
  res.json({ username: user.username, role: user.role, panelId: user.panelId });
});

app.post('/api/auth/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || typeof username !== 'string') {
    return res.status(400).json({ error: 'Username is required' });
  }
  const cleanName = username.trim();
  if (!cleanName) {
    return res.status(400).json({ error: 'Username cannot be blank' });
  }
  if (!password || typeof password !== 'string' || !password.trim()) {
    return res.status(400).json({ error: 'Password is required' });
  }

  const existing = await User.findOne({ username: cleanName });
  if (existing) {
    return res.status(409).json({ error: 'Username already taken. Try a different name.' });
  }

  const user = await User.create({
    username: cleanName,
    password: password.trim(),
    role: 'participant',
    loggedIn: true
  });

  // Auto-create matching team for participant
  await Team.create({ teamName: cleanName, members: [cleanName] });

  res.json({ username: user.username, role: user.role, panelId: user.panelId });
  await broadcastState();
});

app.post('/api/auth/logout', async (req, res) => {
  const { username } = req.body;
  if (!username) {
    return res.status(400).json({ error: 'Username is required' });
  }
  await User.updateOne({ username }, { loggedIn: false });
  res.json({ success: true });
});

// ── Admin: Users ──────────────────────────────────────────────────────────────

app.get('/api/admin/users', async (req, res) => {
  const users = await User.find().select('-password').lean();
  res.json(users);
});

app.patch('/api/admin/users/:username/role', async (req, res) => {
  const { username } = req.params;
  if (username === 'admin') {
    return res.status(400).json({ error: 'Cannot change the admin role' });
  }
  const roleOrder = ['participant', 'judge', 'admin'];
  const user = await User.findOne({ username });
  if (!user) return res.status(404).json({ error: 'User not found' });

  const currentIndex = roleOrder.indexOf(user.role);
  user.role = roleOrder[(currentIndex + 1) % roleOrder.length];
  await user.save();
  await broadcastState();
  res.json({ username: user.username, role: user.role });
});

app.delete('/api/admin/users/:username', async (req, res) => {
  const { username } = req.params;
  if (username === 'admin') {
    return res.status(400).json({ error: 'Cannot delete the admin account' });
  }
  await User.deleteOne({ username });
  await Team.deleteOne({ teamName: username });
  await broadcastState();
  res.json({ success: true });
});

app.post('/api/admin/kick/:username', async (req, res) => {
  const { username } = req.params;
  await User.updateOne({ username }, { loggedIn: false });
  await broadcastState();
  res.json({ success: true });
});

// ── Admin: Panels ─────────────────────────────────────────────────────────────

app.post('/api/admin/panels', async (req, res) => {
  const { judgeUsername, panelName } = req.body;
  if (!judgeUsername || !panelName) {
    return res.status(400).json({ error: 'Panel name and judge username are required' });
  }
  const user = await User.findOne({ username: judgeUsername });
  if (!user) {
    return res.status(404).json({ error: 'Judge account not found' });
  }
  user.role = 'judge';
  await user.save();

  const panel = await Panel.findOneAndUpdate(
    { judgeUsername },
    { judgeUsername, panelName },
    { upsert: true, new: true }
  );

  await User.updateOne({ username: judgeUsername }, { panelId: panel._id });
  await broadcastState();
  res.json(panel);
});

app.delete('/api/admin/panels/:id', async (req, res) => {
  const { id } = req.params;
  const panel = await Panel.findById(id);
  if (!panel) return res.status(404).json({ error: 'Panel not found' });

  // Unassign panelId from the judge user
  await User.updateOne({ username: panel.judgeUsername }, { panelId: null });
  await Panel.deleteOne({ _id: id });
  await broadcastState();
  res.json({ success: true });
});

// ── Admin: Companies ──────────────────────────────────────────────────────────

app.post('/api/admin/companies', async (req, res) => {
  const { companies } = req.body;
  if (!companies || !Array.isArray(companies) || companies.length === 0) {
    return res.status(400).json({ error: 'Companies must be an array of names' });
  }
  const companyDocs = companies
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name }));
  await Company.bulkWrite(
    companyDocs.map((company) => ({
      updateOne: {
        filter: { name: company.name },
        update: { $setOnInsert: company },
        upsert: true
      }
    }))
  );
  await broadcastState();
  res.json({ success: true, companies: companyDocs.map((item) => item.name) });
});

// ── Admin: Timer & Game Controls ──────────────────────────────────────────────

app.post('/api/admin/timer', async (req, res) => {
  const { brainstormingTime, pitchTime } = req.body;
  const state = await createDefaultState();
  if (typeof brainstormingTime !== 'number' || typeof pitchTime !== 'number') {
    return res.status(400).json({ error: 'Timer values must be numeric minutes' });
  }
  state.brainstormingTime = brainstormingTime;
  state.pitchTime = pitchTime;
  await state.save();
  await broadcastState();
  res.json(state);
});

app.post('/api/admin/clear', async (req, res) => {
  await User.deleteMany({ username: { $ne: 'admin' } });
  await Panel.deleteMany({});
  await Company.deleteMany({});
  await Team.deleteMany({});
  await Score.deleteMany({});
  await AppState.deleteMany({});
  await AppState.create({ key: 'global', brainstormingTime: 3, pitchTime: 3, phase: 'idle', timerEnd: null, currentBatch: [], roundNumber: 0 });
  await broadcastState();
  res.json({ success: true });
});

app.post('/api/admin/next-phase', async (req, res) => {
  const state = await createDefaultState();
  if (state.phase === 'idle') {
    return res.status(400).json({ error: 'Game has not started yet' });
  }
  await advanceGamePhase(state);
  await broadcastState();
  res.json({ success: true, state });
});

app.post('/api/admin/adjust-timer', async (req, res) => {
  const { seconds } = req.body;
  if (typeof seconds !== 'number') {
    return res.status(400).json({ error: 'Seconds must be a number' });
  }
  const state = await createDefaultState();
  if (!state.timerEnd) {
    return res.status(400).json({ error: 'Timer is not active' });
  }
  state.timerEnd = new Date(state.timerEnd.getTime() + seconds * 1000);
  await state.save();
  await broadcastState();
  res.json({ success: true, state });
});

app.post('/api/admin/start', async (req, res) => {
  const state = await createDefaultState();
  const participants = await User.find({ role: 'participant' });
  const participantNames = participants.map((u) => u.username);
  const teams = await Team.find({ teamName: { $in: participantNames } });
  const companies = await Company.find();
  const panels = await Panel.find();

  if (participants.length === 0) {
    return res.status(400).json({ error: 'No participants are registered yet' });
  }
  if (companies.length === 0) {
    return res.status(400).json({ error: 'Please add companies before starting' });
  }
  if (panels.length === 0) {
    return res.status(400).json({ error: 'Create at least one judging panel' });
  }

  // Remove any orphan teams belonging to judges or admins so they don't appear in the pipeline
  const nonParticipants = await User.find({ role: { $ne: 'participant' }, username: { $ne: 'admin' } });
  const nonParticipantNames = nonParticipants.map((u) => u.username);
  if (nonParticipantNames.length > 0) {
    await Team.deleteMany({ teamName: { $in: nonParticipantNames } });
  }

  const sortedTeams = [...teams];
  const shuffledCompanies = [...companies].sort(() => Math.random() - 0.5);
  for (let i = 0; i < sortedTeams.length; i++) {
    const first = shuffledCompanies[(i * 2) % shuffledCompanies.length];
    const second = shuffledCompanies[(i * 2 + 1) % shuffledCompanies.length];
    sortedTeams[i].assignedCompanies = [first.name, second.name];
    sortedTeams[i].status = 'waiting';
    sortedTeams[i].panelAssigned = null;
    sortedTeams[i].companyVisible = false;
    await sortedTeams[i].save();
  }

  const initialBatch = sortedTeams.slice(0, panels.length);
  await Team.updateMany({ _id: { $in: initialBatch.map((t) => t._id) } }, { status: 'brainstorming', companyVisible: true });
  state.phase = 'brainstorming';
  state.currentBatch = initialBatch.map((team) => team._id);
  state.timerEnd = new Date(Date.now() + state.brainstormingTime * 60000);
  state.roundNumber = 1;
  await state.save();

  await broadcastState();
  res.json({ success: true, state });
});

// ── Judge ──────────────────────────────────────────────────────────────────────

app.post('/api/judge/score', async (req, res) => {
  const { judgeUsername, teamId, creativity, viability, presentation, notes } = req.body;
  if (!judgeUsername || !teamId || !creativity || !viability || !presentation) {
    return res.status(400).json({ error: 'Missing score fields' });
  }
  const judge = await User.findOne({ username: judgeUsername, role: 'judge' });
  if (!judge) {
    return res.status(404).json({ error: 'Judge not found' });
  }
  const team = await Team.findById(teamId);
  if (!team) {
    return res.status(404).json({ error: 'Team not found' });
  }

  const appState = await createDefaultState();
  const roundNumber = appState?.roundNumber || 1;

  const existingScore = await Score.findOne({ judgeUsername, teamId });
  if (existingScore) {
    existingScore.creativity = creativity;
    existingScore.viability = viability;
    existingScore.presentation = presentation;
    existingScore.notes = notes;
    existingScore.roundNumber = roundNumber;
    await existingScore.save();
  } else {
    await Score.create({ judgeUsername, teamId, creativity, viability, presentation, notes, roundNumber });
  }
  await broadcastState();
  res.json({ success: true });
});

// ── Leaderboard ────────────────────────────────────────────────────────────────

app.get('/api/leaderboard', async (req, res) => {
  const leaderboard = await computeLeaderboard();
  res.json(leaderboard);
});

// ── Socket ────────────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log('Socket connected', socket.id);
  socket.on('disconnect', () => {
    console.log('Socket disconnected', socket.id);
  });
});

server.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT}`);
});
