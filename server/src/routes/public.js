// Public REST API used by the driver and kiosk pages.
import { Router } from 'express';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import * as parking from '../services/parking.js';

export const publicRouter = Router();

// Limits form submissions per IP (skipped in tests).
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => config.nodeEnv === 'test',
  message: { error: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please wait a minute.' },
});

publicRouter.get('/health', (req, res) => {
  res.json({
    ok: true,
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    dbName: mongoose.connection.name || null,
    uptimeSec: Math.round(process.uptime()),
  });
});

// Settings the UI needs to show prices and timers.
publicRouter.get('/config', (req, res) => {
  res.json({
    ratePerHour: config.ratePerHour,
    minutesPerBilledHour: config.minutesPerBilledHour,
    reservationHoldMin: config.reservationHoldMin,
    maxHours: config.maxHours,
  });
});

publicRouter.get('/slots', async (req, res) => {
  res.json(await parking.getSlots());
});

publicRouter.post('/bookings', writeLimiter, async (req, res) => {
  res.status(201).json(await parking.createBooking(req.body));
});

publicRouter.post('/bookings/:id/pay', writeLimiter, async (req, res) => {
  res.json(await parking.payBooking(req.params.id));
});

// Must come before /bookings/:id
publicRouter.get('/bookings/lookup', async (req, res) => {
  res.json(await parking.lookupBooking(req.query.mobile, req.query.id));
});

publicRouter.get('/bookings/:id', async (req, res) => {
  res.json(await parking.getBooking(req.params.id));
});
