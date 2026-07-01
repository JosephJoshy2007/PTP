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

// Default admin account with password
await User.create({ username: 'admin', password: 'admin', role: 'admin', loggedIn: false });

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

await AppState.create({ key: 'global', brainstormingTime: 3, pitchTime: 3, phase: 'idle', timerEnd: null, currentBatch: [], roundNumber: 0 });

console.log('Seed complete. Default account: admin / admin');
process.exit(0);
