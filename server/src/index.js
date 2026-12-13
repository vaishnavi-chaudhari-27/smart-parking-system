// Entry point: connects to MongoDB, then starts Express + Socket.io.
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { Server as SocketServer } from 'socket.io';
import { config } from './config.js';

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    dbName: mongoose.connection.name || null,
    uptimeSec: Math.round(process.uptime()),
  });
});

const server = http.createServer(app);
const io = new SocketServer(server, { cors: { origin: '*' } });

async function start() {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 10000 });
  console.log(`[db] connected to MongoDB database "${mongoose.connection.name}"`);
  server.listen(config.port, () => {
    console.log(`[http] listening on http://localhost:${config.port}`);
  });
}

start().catch((err) => {
  console.error('[startup] failed:', err.message);
  process.exit(1);
});

export { app, io };
