// Loads server/.env and exposes typed settings. Secrets are never logged.
import 'dotenv/config';

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name} (see server/.env.example)`);
  }
  return value;
}

const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== '' && process.env[name] !== undefined ? v : fallback;
};

const nodeEnv = process.env.NODE_ENV || 'development';

export const config = {
  port: num('PORT', 3000),
  nodeEnv,
  mongoUri: required('MONGODB_URI'),
  qrSecret: required('QR_SECRET'),
  gatewayToken: required('GATEWAY_TOKEN'),
  adminKey: required('ADMIN_KEY'),

  // Booking rules (see docs/booking_rules.md). A booking is a paid time window [start, end].
  ratePerHour: num('RATE_PER_HOUR', 100),
  stepMin: num('BOOKING_STEP_MIN', 15),          // start/end times are on 15-minute steps
  minBookingMin: num('MIN_BOOKING_MIN', 30),
  maxBookingHours: num('MAX_BOOKING_HOURS', 12),
  maxDaysAhead: num('MAX_DAYS_AHEAD', 7),
  // ONE buffer for everything: entry opens bufferMin before start, leaving is free until
  // bufferMin after end, and each booking blocks its slot from start-buffer to end+buffer.
  bufferMin: num('BUFFER_MIN', 5),
  // A gate action not finished by the gate in this time is cleared (the ESP32 itself times out after 10 s).
  pendingTimeoutSec: num('PENDING_TIMEOUT_SEC', 60),
  overstayBlockMin: num('OVERSTAY_BLOCK_MIN', 15), // overstay is charged per started block
  // Time zone used for times written in kiosk/driver messages (e.g. "entry opens at 9:55 am").
  timeZone: process.env.TIME_ZONE || 'Asia/Kolkata',

  strictExitCheck: process.env.STRICT_EXIT_CHECK === 'true',
  scanDebounceSec: num('SCAN_DEBOUNCE_SEC', 4),
  // An exit scan within this many seconds of entry is ignored, so a QR that is still
  // in front of the camera after entry cannot accidentally trigger an exit.
  minStaySec: num('MIN_STAY_SEC', 15),
  // How often the server re-checks the clock (expire missed bookings, slot RESERVED/AVAILABLE).
  tickSec: num('TICK_SEC', 15),

  // Gateway liveness: bridge / ESP32 are "offline" if no heartbeat within this window.
  heartbeatTimeoutSec: num('HEARTBEAT_TIMEOUT_SEC', 6),

  // Simulator endpoints and the demo clock: on outside production, or when explicitly enabled.
  simulatorEnabled: nodeEnv !== 'production' || process.env.ENABLE_SIMULATOR === 'true',

  // CORS: comma-separated allowed origins. Empty = allow all (development only).
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
};
