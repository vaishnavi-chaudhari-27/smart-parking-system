// Loads server/.env and exposes typed settings. Secrets are never logged.
import 'dotenv/config';

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name} (see server/.env.example)`);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: required('MONGODB_URI'),
  qrSecret: required('QR_SECRET'),
  gatewayToken: required('GATEWAY_TOKEN'),
  adminKey: required('ADMIN_KEY'),
  ratePerHour: Number(process.env.RATE_PER_HOUR || 100),
  minutesPerBilledHour: Number(process.env.MINUTES_PER_BILLED_HOUR || 60),
  reservationHoldMin: Number(process.env.RESERVATION_HOLD_MIN || 30),
  strictExitCheck: process.env.STRICT_EXIT_CHECK === 'true',
};
