import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { User, Panel, Company, Team, Score, AppState } from './models.js';

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/pitch-product';
const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'ptp-dev-secret-change-in-production';

// ── Global safety nets ────────────────────────────────────────────────────────
process.on('unhandledRejection', (err) => {
  console.error('[FATAL] Unhandled promise rejection:', err);
});
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
});

// ── MongoDB connection with retry ─────────────────────────────────────────────
async function connectMongo(retries = 5, delay = 3000) {
  for (let i = 0; i < retries; i++) {
    try {
      await mongoose.connect(MONGO_URI);
      console.log('Connected to MongoDB');
      return;
    } catch (err) {
      console.error(`MongoDB connection attempt ${i + 1}/${retries} failed:`, err.message);
      if (i < retries - 1) await new Promise((r) => setTimeout(r, delay));
    }
  }
  console.error('All MongoDB connection attempts failed. Exiting.');
  process.exit(1);
}
await connectMongo();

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
  },
  maxHttpBufferSize: 1e6 // 1MB max message size
});

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// ── JWT & Auth helpers ────────────────────────────────────────────────────────

function signToken(user) {
  return jwt.sign(
    { username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const token = authHeader.split(' ')[1];
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

// ── Async error wrapper ───────────────────────────────────────────────────────
// Catches any thrown / rejected error inside a route and forwards it to the
// Express error-handling middleware instead of crashing the process.

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

// ── Data helpers ──────────────────────────────────────────────────────────────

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
  // Return users without password or token-sensitive fields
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

// ── Debounced broadcast ───────────────────────────────────────────────────────
// Under rapid concurrent mutations, batch broadcasts with a 100ms trailing
// debounce to avoid a thundering herd of DB queries.

let broadcastTimeout = null;
function broadcastState() {
  if (broadcastTimeout) clearTimeout(broadcastTimeout);
  broadcastTimeout = setTimeout(async () => {
    try {
      const payload = await getClientState();
      io.emit('stateUpdate', payload);
    } catch (err) {
      console.error('broadcastState error:', err.message);
    }
  }, 100);
}

// ── Game phase logic ──────────────────────────────────────────────────────────
// Uses bulkWrite for atomic team status updates to prevent Bug #6 desyncs.

async function advanceGamePhase(state) {
  const panels = await Panel.find();
  const panelCount = panels.length || 1;
  const activeBatchIds = state.currentBatch;

  if (state.phase === 'brainstorming') {
    // Move current brainstorming batch to judging with panel assignments
    const activeTeams = await Team.find({ _id: { $in: activeBatchIds } });
    if (activeTeams.length > 0) {
      await Team.bulkWrite(
        activeTeams.map((team, i) => ({
          updateOne: {
            filter: { _id: team._id },
            update: { $set: { status: 'judging', panelAssigned: panels[i % panelCount]?._id || null } }
          }
        }))
      );
    }

    // Pull next batch of waiting teams
    const waitingTeams = await Team.find({ status: 'waiting' }).limit(panelCount);
    if (waitingTeams.length > 0) {
      await Team.updateMany(
        { _id: { $in: waitingTeams.map((t) => t._id) } },
        { status: 'brainstorming', companyVisible: true }
      );
      state.currentBatch = waitingTeams.map((t) => t._id);
    } else {
      state.currentBatch = [];
    }
    state.phase = 'judging';
    state.timerEnd = new Date(Date.now() + state.pitchTime * 60000);
  } else if (state.phase === 'judging') {
    // Move all judging teams to completed atomically
    await Team.updateMany({ status: 'judging' }, { status: 'completed' });

    // Move current brainstorming batch to judging
    const brainstormingTeams = await Team.find({ _id: { $in: activeBatchIds }, status: 'brainstorming' });
    if (brainstormingTeams.length > 0) {
      await Team.bulkWrite(
        brainstormingTeams.map((team, i) => ({
          updateOne: {
            filter: { _id: team._id },
            update: { $set: { status: 'judging', panelAssigned: panels[i % panelCount]?._id || null } }
          }
        }))
      );
    }

    // Pull next waiting batch
    const waitingTeams = await Team.find({ status: 'waiting' }).limit(panelCount);
    if (waitingTeams.length > 0) {
      await Team.updateMany(
        { _id: { $in: waitingTeams.map((t) => t._id) } },
        { status: 'brainstorming', companyVisible: true }
      );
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

// ── Timer tick (protected) ────────────────────────────────────────────────────
// Wrapped in try/catch so a transient DB error in the 1s interval cannot crash
// the entire process (root cause of the Render "Exited with status 1" alert).

async function tickTimer() {
  try {
    const state = await createDefaultState();
    if (!state.timerEnd) return;
    const now = Date.now();
    if (now >= state.timerEnd.getTime()) {
      await advanceGamePhase(state);
      broadcastState();
    } else {
      io.emit('timerTick', {
        phase: state.phase,
        remaining: Math.max(0, Math.ceil((state.timerEnd.getTime() - now) / 1000))
      });
    }
  } catch (err) {
    console.error('tickTimer error:', err.message);
  }
}

setInterval(tickTimer, 1000);

// ── Health check ──────────────────────────────────────────────────────────────

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() });
});

// ── Public state ──────────────────────────────────────────────────────────────

app.get('/api/state', asyncHandler(async (req, res) => {
  const payload = await getClientState();
  res.json(payload);
}));

// ── Auth ──────────────────────────────────────────────────────────────────────

app.post('/api/auth/login', asyncHandler(async (req, res) => {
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

  // Bug #4 fix: force-logout any existing session via socket, then allow login.
  // No more 409 lockout — the new login always wins.
  if (user.loggedIn) {
    io.to(`user:${cleanName}`).emit('forceLogout');
  }

  user.loggedIn = true;
  await user.save();
  const token = signToken(user);
  res.json({ username: user.username, role: user.role, panelId: user.panelId, token });
}));

app.post('/api/auth/register', asyncHandler(async (req, res) => {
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

  const token = signToken(user);
  res.json({ username: user.username, role: user.role, panelId: user.panelId, token });
  broadcastState();
}));

app.post('/api/auth/logout', asyncHandler(async (req, res) => {
  const { username } = req.body;
  if (!username) {
    return res.status(400).json({ error: 'Username is required' });
  }
  await User.updateOne({ username }, { loggedIn: false });
  res.json({ success: true });
}));

// ── Admin: Users ──────────────────────────────────────────────────────────────

app.get('/api/admin/users', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const users = await User.find().select('-password').lean();
  res.json(users);
}));

// Bug #3 fix: role only toggles participant ↔ judge. Admin is never reachable
// via the button — it's a fixed designation only assignable via the database.
app.patch('/api/admin/users/:username/role', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const { username } = req.params;
  if (username === 'admin') {
    return res.status(400).json({ error: 'Cannot change the admin role' });
  }
  const user = await User.findOne({ username });
  if (!user) return res.status(404).json({ error: 'User not found' });

  user.role = user.role === 'participant' ? 'judge' : 'participant';
  await user.save();
  broadcastState();
  res.json({ username: user.username, role: user.role });
}));

app.delete('/api/admin/users/:username', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const { username } = req.params;
  if (username === 'admin') {
    return res.status(400).json({ error: 'Cannot delete the admin account' });
  }
  await User.deleteOne({ username });
  await Team.deleteOne({ teamName: username });
  broadcastState();
  res.json({ success: true });
}));

app.post('/api/admin/kick/:username', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const { username } = req.params;
  await User.updateOne({ username }, { loggedIn: false });
  // Force-logout their socket sessions
  io.to(`user:${username}`).emit('forceLogout');
  broadcastState();
  res.json({ success: true });
}));

// ── Admin: Panels ─────────────────────────────────────────────────────────────

app.post('/api/admin/panels', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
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
  broadcastState();
  res.json(panel);
}));

app.delete('/api/admin/panels/:id', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: 'Invalid panel ID' });
  }
  const panel = await Panel.findById(id);
  if (!panel) return res.status(404).json({ error: 'Panel not found' });

  // Unassign panelId from the judge user
  await User.updateOne({ username: panel.judgeUsername }, { panelId: null });
  await Panel.deleteOne({ _id: id });
  broadcastState();
  res.json({ success: true });
}));

// ── Admin: Companies ──────────────────────────────────────────────────────────

app.post('/api/admin/companies', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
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
  broadcastState();
  res.json({ success: true, companies: companyDocs.map((item) => item.name) });
}));

// ── Admin: Timer & Game Controls ──────────────────────────────────────────────

app.post('/api/admin/timer', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const { brainstormingTime, pitchTime } = req.body;
  const state = await createDefaultState();
  if (typeof brainstormingTime !== 'number' || typeof pitchTime !== 'number') {
    return res.status(400).json({ error: 'Timer values must be numeric minutes' });
  }
  state.brainstormingTime = brainstormingTime;
  state.pitchTime = pitchTime;
  await state.save();
  broadcastState();
  res.json(state);
}));

app.post('/api/admin/clear', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  await User.deleteMany({ username: { $ne: 'admin' } });
  await Panel.deleteMany({});
  await Company.deleteMany({});
  await Team.deleteMany({});
  await Score.deleteMany({});
  await AppState.deleteMany({});
  await AppState.create({ key: 'global', brainstormingTime: 3, pitchTime: 3, phase: 'idle', timerEnd: null, currentBatch: [], roundNumber: 0 });
  broadcastState();
  res.json({ success: true });
}));

app.post('/api/admin/next-phase', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
  const state = await createDefaultState();
  if (state.phase === 'idle') {
    return res.status(400).json({ error: 'Game has not started yet' });
  }
  await advanceGamePhase(state);
  broadcastState();
  res.json({ success: true, state });
}));

app.post('/api/admin/adjust-timer', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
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
  broadcastState();
  res.json({ success: true, state });
}));

app.post('/api/admin/start', authMiddleware, requireRole('admin'), asyncHandler(async (req, res) => {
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

  broadcastState();
  res.json({ success: true, state });
}));

// ── Judge ──────────────────────────────────────────────────────────────────────
// Bug #1 fix: strict score validation (integer 1–10) before any DB write.
// Uses authenticated username from JWT instead of request body.

app.post('/api/judge/score', authMiddleware, requireRole('judge', 'admin'), asyncHandler(async (req, res) => {
  const { teamId, creativity, viability, presentation, notes } = req.body;

  if (!teamId) {
    return res.status(400).json({ error: 'Team ID is required' });
  }

  // Validate score ranges — must be integers between 1 and 10
  for (const [field, value] of Object.entries({ creativity, viability, presentation })) {
    if (value === undefined || value === null) {
      return res.status(400).json({ error: `${field} is required` });
    }
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || num > 10) {
      return res.status(400).json({ error: `${field} must be an integer between 1 and 10` });
    }
  }

  if (!mongoose.Types.ObjectId.isValid(teamId)) {
    return res.status(400).json({ error: 'Invalid team ID' });
  }

  const judgeUsername = req.user.username;
  const team = await Team.findById(teamId);
  if (!team) {
    return res.status(404).json({ error: 'Team not found' });
  }

  const appState = await createDefaultState();
  const roundNumber = appState?.roundNumber || 1;

  const existingScore = await Score.findOne({ judgeUsername, teamId });
  if (existingScore) {
    existingScore.creativity = Number(creativity);
    existingScore.viability = Number(viability);
    existingScore.presentation = Number(presentation);
    existingScore.notes = notes || '';
    existingScore.roundNumber = roundNumber;
    await existingScore.save();
  } else {
    await Score.create({
      judgeUsername,
      teamId,
      creativity: Number(creativity),
      viability: Number(viability),
      presentation: Number(presentation),
      notes: notes || '',
      roundNumber
    });
  }
  broadcastState();
  res.json({ success: true });
}));

// ── Leaderboard ────────────────────────────────────────────────────────────────

app.get('/api/leaderboard', asyncHandler(async (req, res) => {
  const leaderboard = await computeLeaderboard();
  res.json(leaderboard);
}));

// ── Express error-handling middleware (must be registered last) ────────────────
// Catches anything forwarded by asyncHandler so the process never crashes from
// an unhandled route error.

app.use((err, req, res, _next) => {
  console.error('[ERROR]', req.method, req.path, err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// ── Socket ────────────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log('Socket connected', socket.id);

  // Identify user from auth token and join their personal room.
  // This enables targeted events like forceLogout (Bug #4).
  const token = socket.handshake.auth?.token;
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      socket.username = decoded.username;
      socket.join(`user:${decoded.username}`);
    } catch {
      // Invalid token — allow connection for public data but no room join
    }
  }

  socket.on('disconnect', () => {
    console.log('Socket disconnected', socket.id);
  });
});

server.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT}`);
});
