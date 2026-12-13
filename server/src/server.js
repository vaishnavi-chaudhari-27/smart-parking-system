// Creates the HTTP server + Socket.io around the Express app. Used by index.js and tests.
import http from 'node:http';
import { Server as SocketServer } from 'socket.io';
import { config } from './config.js';
import { createApp, corsOptions } from './app.js';
import { setupSockets } from './sockets/index.js';
import * as gateway from './services/gateway.js';
import * as parking from './services/parking.js';

export function createServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = new SocketServer(httpServer, { cors: corsOptions() });
  setupSockets(io);

  const timers = [
    setInterval(() => gateway.checkLiveness(), 1000),
    setInterval(() => {
      parking.expireReservations().catch((err) => console.error('[expiry] failed:', err.message));
    }, config.expiryCheckSec * 1000),
  ];

  async function close() {
    timers.forEach(clearInterval);
    io.close();
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { app, httpServer, io, close };
}
