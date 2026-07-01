import mongoose from 'mongoose';

const { Schema } = mongoose;

export const User = mongoose.model('User', new Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, default: '' },
  role: { type: String, enum: ['admin', 'judge', 'participant'], default: 'participant' },
  panelId: { type: Schema.Types.ObjectId, ref: 'Panel', default: null },
  loggedIn: { type: Boolean, default: false }
}, { timestamps: true }));

export const Panel = mongoose.model('Panel', new Schema({
  panelName: { type: String, required: true },
  judgeUsername: { type: String, required: true, unique: true }
}, { timestamps: true }));

export const Company = mongoose.model('Company', new Schema({
  name: { type: String, required: true, unique: true }
}, { timestamps: true }));

export const Team = mongoose.model('Team', new Schema({
  teamName: { type: String, required: true, unique: true },
  members: { type: [String], default: [] },
  assignedCompanies: { type: [String], default: [] },
  status: { type: String, enum: ['waiting', 'brainstorming', 'judging', 'completed'], default: 'waiting' },
  panelAssigned: { type: Schema.Types.ObjectId, ref: 'Panel', default: null },
  companyVisible: { type: Boolean, default: false }
}, { timestamps: true }));

export const Score = mongoose.model('Score', new Schema({
  teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
  judgeUsername: { type: String, required: true },
  creativity: { type: Number, min: 1, max: 10, required: true },
  viability: { type: Number, min: 1, max: 10, required: true },
  presentation: { type: Number, min: 1, max: 10, required: true },
  notes: { type: String, default: '' },
  roundNumber: { type: Number, default: 1 }
}, { timestamps: true }));

export const AppState = mongoose.model('AppState', new Schema({
  key: { type: String, required: true, unique: true },
  brainstormingTime: { type: Number, default: 3 },
  pitchTime: { type: Number, default: 3 },
  phase: { type: String, enum: ['idle', 'brainstorming', 'judging', 'completed'], default: 'idle' },
  timerEnd: { type: Date, default: null },
  currentBatch: { type: [Schema.Types.ObjectId], default: [] },
  roundNumber: { type: Number, default: 0 }
}, { timestamps: true }));
