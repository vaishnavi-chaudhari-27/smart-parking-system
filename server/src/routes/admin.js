// Admin REST API (header x-admin-key) including the hardware simulator.
import { Router } from 'express';
import { config } from '../config.js';
import { AppError } from '../errors.js';
import { adminAuth } from '../middleware/adminAuth.js';
import { EventLog } from '../models/EventLog.js';
import { Slot } from '../models/Slot.js';
import * as parking from '../services/parking.js';
import * as gateway from '../services/gateway.js';

export const adminRouter = Router();
adminRouter.use(adminAuth);

adminRouter.get('/bookings', async (req, res) => {
  res.json(await parking.listBookings(req.query.limit));
});

adminRouter.get('/events', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  res.json(await EventLog.find().sort({ ts: -1 }).limit(limit));
});

adminRouter.get('/status', async (req, res) => {
  const [slots, windows] = await Promise.all([Slot.find().sort({ number: 1 }), parking.getSlots()]);
  const windowOf = (n) => windows.find((w) => w.number === n) || {};
  res.json({
    gateway: gateway.getStatus(),
    // Admin view includes raw sensor data (public /api/slots does not).
    slots: slots.map((s) => ({
      number: s.number,
      status: s.status,
      sensorOccupied: s.sensorOccupied,
      lastDistanceCm: s.lastDistanceCm,
      updatedAt: s.updatedAt,
      current: windowOf(s.number).current ?? null,
      next: windowOf(s.number).next ?? null,
    })),
    revenue: await parking.revenueTotal(),
    simulatorEnabled: config.simulatorEnabled,
    clock: parking.clockInfo(),
  });
});

adminRouter.post('/gate/open', async (req, res) => {
  res.json(await parking.adminGate('open'));
});

adminRouter.post('/gate/close', async (req, res) => {
  res.json(await parking.adminGate('close'));
});

adminRouter.post('/buzzer/off', async (req, res) => {
  res.json(await parking.adminBuzzerOff());
});

// The car left without an exit scan (dead phone, gate opened by hand): complete it and bill overstay.
adminRouter.post('/bookings/:id/complete', async (req, res) => {
  res.json(await parking.adminCompleteBooking(req.params.id));
});

// --- Simulator: calls the exact same handlers as the real gateway events. ---

function requireSimulator(req, res, next) {
  if (!config.simulatorEnabled) return next(new AppError(403, 'SIMULATOR_DISABLED', 'The simulator is disabled in production.'));
  next();
}

// Body: { token } (raw QR token) or { bookingId } (server builds the token).
adminRouter.post('/sim/scan', requireSimulator, async (req, res) => {
  const token = req.body?.token || (req.body?.bookingId ? await parking.tokenForBookingId(req.body.bookingId) : null);
  if (!token) throw new AppError(400, 'TOKEN_REQUIRED', 'Provide token or bookingId.');
  res.json(await parking.handleScan(token, { source: 'sim' }));
});

// Demo clock. Body: { advanceMin: 15 } to jump forward, or { reset: true } for real time.
adminRouter.post('/clock', requireSimulator, async (req, res) => {
  res.json(await parking.adminClock(req.body || {}));
});

// Body: { slot: 1|2, occupied: true|false, distCm? }
adminRouter.post('/sim/slot', requireSimulator, async (req, res) => {
  const { slot, occupied, distCm } = req.body || {};
  if (typeof occupied !== 'boolean') throw new AppError(400, 'OCCUPIED_REQUIRED', 'occupied must be true or false.');
  res.json(await parking.handleSlotEvent(slot, occupied, distCm ?? (occupied ? 5 : 15), { source: 'sim' }));
});

// Body: { event: "ENTRY_DONE" | "EXIT_DONE" | "TIMEOUT" }
adminRouter.post('/sim/gate-done', requireSimulator, async (req, res) => {
  const event = req.body?.event;
  if (!['ENTRY_DONE', 'EXIT_DONE', 'TIMEOUT'].includes(event)) {
    throw new AppError(400, 'INVALID_EVENT', 'event must be ENTRY_DONE, EXIT_DONE or TIMEOUT.');
  }
  res.json(await parking.handleGateEvent(event, { source: 'sim' }));
});
