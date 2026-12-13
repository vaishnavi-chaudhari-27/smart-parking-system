// Seed script.
//   npm run seed            -> make sure slots 1 and 2 exist (safe, changes nothing else)
//   npm run seed -- --reset -> DELETE all bookings and event logs, set both slots AVAILABLE
//                              (use before a demo; affects only the database in MONGODB_URI)
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from './db.js';
import { Slot } from './models/Slot.js';
import { Booking } from './models/Booking.js';
import { EventLog } from './models/EventLog.js';
import { ensureSlots } from './services/parking.js';

const reset = process.argv.includes('--reset');

await connectDb();
const dbName = mongoose.connection.name;

if (reset) {
  const b = await Booking.deleteMany({});
  const e = await EventLog.deleteMany({});
  await Slot.deleteMany({});
  console.log(`[seed] reset "${dbName}": deleted ${b.deletedCount} bookings, ${e.deletedCount} events`);
}

await ensureSlots();
const slots = await Slot.find().sort({ number: 1 });
console.log(`[seed] "${dbName}" slots:`, slots.map((s) => `${s.number}=${s.status}`).join(', '));
await disconnectDb();
