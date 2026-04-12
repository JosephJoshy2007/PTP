import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { User, Panel, Company, Team, Score, AppState } from './models.js';

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/pitch-product';

await mongoose.connect(MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });
console.log('Connected to MongoDB for seed');

await User.deleteMany({});
await Panel.deleteMany({});
await Company.deleteMany({});
await Team.deleteMany({});
await Score.deleteMany({});
await AppState.deleteMany({});

const admin = await User.create({ username: 'admin', role: 'admin', loggedIn: false });
const judges = await Promise.all([
  User.create({ username: 'judge1', role: 'judge', loggedIn: false }),
  User.create({ username: 'judge2', role: 'judge', loggedIn: false })
]);
const participants = await Promise.all([
  User.create({ username: 'team-alpha', role: 'participant', loggedIn: false }),
  User.create({ username: 'team-bravo', role: 'participant', loggedIn: false }),
  User.create({ username: 'team-charlie', role: 'participant', loggedIn: false }),
  User.create({ username: 'team-delta', role: 'participant', loggedIn: false })
]);

await Promise.all([
  Panel.create({ judgeUsername: 'judge1', panelName: 'Panel A – Main Hall' }),
  Panel.create({ judgeUsername: 'judge2', panelName: 'Panel B – Studio' })
]);

const sampleCompanies = [
  'PulsePay',
  'EcoNest',
  'MuseCraft',
  'HydraSync',
  'SolarShift',
  'NeuroNote',
  'FleetFlow',
  'AeroCart'
];
await Promise.all(sampleCompanies.map((name) => Company.create({ name })));

await Promise.all(participants.map((team) => Team.create({ teamName: team.username, members: [team.username] })));
await AppState.create({ key: 'global', brainstormingTime: 3, pitchTime: 3, phase: 'idle', timerEnd: null, currentBatch: [], roundNumber: 0 });

console.log('Seed complete. Default accounts: admin, judge1, judge2, team-alpha, team-bravo, team-charlie, team-delta');
process.exit(0);
