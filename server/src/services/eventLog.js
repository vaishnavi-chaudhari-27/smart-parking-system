// Writes an EventLog entry and streams it to admin dashboards.
// Never throws: logging must not break the parking flow. Never log QR tokens or secrets.
import { EventLog } from '../models/EventLog.js';
import { emitAdminLog } from './realtime.js';

export async function logEvent(source, type, payload = {}) {
  const entry = { ts: new Date(), source, type, payload };
  if (process.env.NODE_ENV !== 'test') {
    console.log(`[event] ${source} ${type} ${JSON.stringify(payload)}`);
  }
  try {
    const doc = await EventLog.create(entry);
    emitAdminLog({ id: doc._id, ...entry });
  } catch (err) {
    console.error('[event] failed to write log:', err.message);
  }
}
