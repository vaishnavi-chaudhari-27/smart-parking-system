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

  // Billing
  ratePerHour: num('RATE_PER_HOUR', 100),
  minutesPerBilledHour: num('MINUTES_PER_BILLED_HOUR', 60),
  maxHours: num('MAX_HOURS', 24),

  // Booking rules
  reservationHoldMin: num('RESERVATION_HOLD_MIN', 30),
  strictExitCheck: process.env.STRICT_EXIT_CHECK === 'true',
  scanDebounceSec: num('SCAN_DEBOUNCE_SEC', 4),
  // An exit scan within this many seconds of entry is ignored, so a QR that is still
  // in front of the camera after entry cannot accidentally trigger an exit.
  minStaySec: num('MIN_STAY_SEC', 15),
  expiryCheckSec: num('EXPIRY_CHECK_SEC', 30),

  // Gateway liveness: bridge / ESP32 are "offline" if no heartbeat within this window.
  heartbeatTimeoutSec: num('HEARTBEAT_TIMEOUT_SEC', 6),

  // Simulator endpoints: on outside production, or when explicitly enabled.
  simulatorEnabled: nodeEnv !== 'production' || process.env.ENABLE_SIMULATOR === 'true',

  // CORS: comma-separated allowed origins. Empty = allow all (development only).
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
};
