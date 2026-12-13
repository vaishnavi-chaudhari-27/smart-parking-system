// Entry point: connect to MongoDB, make sure slots 1 and 2 exist, then listen.
import mongoose from 'mongoose';
import { config } from './config.js';
import { connectDb } from './db.js';
import { createServer } from './server.js';
import { ensureSlots, tick } from './services/parking.js';

async function start() {
  await connectDb();
  console.log(`[db] connected to MongoDB database "${mongoose.connection.name}"`);
  await ensureSlots();
  await tick(); // bring slot status and expired bookings up to date after a restart

  const { httpServer } = createServer();
  httpServer.listen(config.port, () => {
    console.log(`[http] listening on http://localhost:${config.port} (${config.nodeEnv}, simulator ${config.simulatorEnabled ? 'on' : 'off'})`);
  });
}

start().catch((err) => {
  console.error('[startup] failed:', err.message);
  process.exit(1);
});
