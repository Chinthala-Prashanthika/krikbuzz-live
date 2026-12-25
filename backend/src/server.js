'use strict';
require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const store = require('./store');
const { connectDb } = require('./db');
const routes = require('./routes');
const { attachWebSocket } = require('./websocket');
const simulator = require('./simulator');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Request logging (dev-friendly, one line per request)
app.use((req, res, next) => { console.log(`${req.method} ${req.originalUrl}`); next(); });

app.get('/', (req, res) => res.json({ name: 'Krikbuzz Live API', health: '/api/health', demoMatch: '/api/matches/demo' }));
app.use('/api', routes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found: ' + req.originalUrl }));

const httpServer = http.createServer(app);
attachWebSocket(httpServer);

async function boot() {
  // Demo match always exists with id "demo" (contract).
  if (!store.getMatch('demo')) store.createMatch('demo');
  await connectDb();
  await store.loadFromMongo();
  simulator.rebuildFromBalls(store.getMatch('demo')); // no-op fresh start when no balls were restored
  simulator.startSimulator();

  const PORT = process.env.PORT || 5000;
  httpServer.listen(PORT, () => {
    console.log(`\n🚀 Krikbuzz Live API on http://localhost:${PORT}`);
    console.log(`   Health:  http://localhost:${PORT}/api/health`);
    console.log(`   Matches: http://localhost:${PORT}/api/matches`);
    console.log(`   WS:      ws://localhost:${PORT}/ws?matchId=demo&since=0\n`);
  });
}

boot().catch(err => { console.error('Boot failed', err); process.exit(1); });

module.exports = { app, httpServer };
