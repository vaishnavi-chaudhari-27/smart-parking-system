// Shared test setup: connect to parking_test, wipe it before each test, fast timings.
import { beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { connectDb, disconnectDb } from '../src/db.js';
import { Slot } from '../src/models/Slot.js';
import { Booking } from '../src/models/Booking.js';
import { EventLog } from '../src/models/EventLog.js';
import { ensureSlots, resetScanMemory } from '../src/services/parking.js';
import { resetGatewayState } from '../src/services/gateway.js';
import * as clock from '../src/services/clock.js';

export const STEP_MS = 15 * 60 * 1000;

const defaults = { ...config };

export function useTestDb() {
  beforeAll(async () => {
    await connectDb();
    if (mongoose.connection.name !== 'parking_test') {
      throw new Error(`Refusing to run tests against "${mongoose.connection.name}"`);
    }
  });

  afterAll(async () => {
    await disconnectDb();
  });

  beforeEach(async () => {
    Object.assign(config, defaults, { scanDebounceSec: 0, minStaySec: 0, simulatorEnabled: true });
    await Promise.all([Slot.deleteMany({}), Booking.deleteMany({}), EventLog.deleteMany({})]);
    await ensureSlots();
    resetScanMemory();
    resetGatewayState();
    // Pin "now" to 1 minute after a 15-minute step, so a test never straddles a step
    // boundary and the times below are predictable.
    clock.reset();
    const target = Math.floor(Date.now() / STEP_MS) * STEP_MS + 60 * 1000;
    clock.advance((target - Date.now()) / 60000);
  });
}

// Start of the current 15-minute step (server clock).
export function stepNow() {
  return Math.floor(clock.nowMs() / STEP_MS) * STEP_MS;
}

// A booking window starting `stepsFromNow` steps from the current step, lasting `minutes`.
// win(0, 60) starts in the current step, so the car may enter right away.
export function win(stepsFromNow = 0, minutes = 60) {
  const start = stepNow() + stepsFromNow * STEP_MS;
  return { startAt: new Date(start).toISOString(), endAt: new Date(start + minutes * 60 * 1000).toISOString() };
}

// Move the server clock by some minutes (positive = forward).
export function travel(minutes) {
  clock.advance(minutes);
}

let counter = 0;
export function bookingInput(overrides = {}) {
  counter += 1;
  return {
    name: 'Rahul Sharma',
    mobile: '9876543210',
    email: 'rahul@example.com',
    vehicleNo: `MH12AB${String(1000 + counter).slice(-4)}`,
    slot: 1,
    payMethod: 'UPI',
    ...win(0, 60),
    ...overrides,
  };
}
