'use strict';
/**
 * Mongoose schemas (MongoDB Atlas).
 * These mirror the in-memory store 1:1. When MONGODB_URI is set the store
 * persists through these models and reloads users/predictions/chat on boot.
 * When it is not set, the app runs purely in memory (tests / offline demo).
 */
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  name: { type: String, required: true },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan' },
  createdAt: { type: Date, default: Date.now },
});

const ballSchema = new mongoose.Schema({
  seq: { type: Number, required: true, unique: true },
  matchId: { type: String, default: 'demo' },
  innings: Number, over: Number, ball: Number, legal: Boolean,
  runs: Number, totalRuns: Number, extra: { type: String, default: null },
  wicket: Boolean, wicketType: { type: String, default: null },
  outBatsman: { type: String, default: null },
  batsman: String, bowler: String, battingTeam: String, bowlingTeam: String,
  // Score snapshot at this ball (persisted so restored balls keep their display)
  score: { runs: Number, wickets: Number, overs: String, legalBalls: Number, runRate: Number },
  commentary: String, createdAt: String,
});

const predictionSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  matchId: String, userId: String, userName: String,
  innings: Number, over: Number, bucket: String, bucketIndex: Number,
  points: { type: Number, default: null }, actualBucket: { type: String, default: null },
  exact: { type: Boolean, default: false }, status: { type: String, default: 'pending' },
  createdAt: String,
});

const chatSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  matchId: String, userId: String, userName: String, userRole: String,
  text: String, createdAt: String,
});

function safeModel(name, schema) {
  return mongoose.models[name] || mongoose.model(name, schema);
}

module.exports = {
  User: safeModel('User', userSchema),
  Ball: safeModel('Ball', ballSchema),
  Prediction: safeModel('Prediction', predictionSchema),
  ChatMessage: safeModel('ChatMessage', chatSchema),
};
