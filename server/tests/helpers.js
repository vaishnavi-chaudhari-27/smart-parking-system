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
  });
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
    hours: 2,
    ...overrides,
  };
}
