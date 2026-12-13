// Core parking logic: bookings, payment, QR scans, gate events, slot sensors, expiry.
// These handlers are shared by the real gateway (bridge) and the admin simulator,
// so the simulator exercises exactly the same code as the hardware.
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { AppError } from '../errors.js';
import { Slot } from '../models/Slot.js';
import { Booking } from '../models/Booking.js';
import { createToken, verifyToken, newNonce } from './qrToken.js';
import { computeAmount, paidUntil } from './billing.js';
import { validateBookingInput, normalizeMobile, firstName, maskVehicle } from './validate.js';
import { logEvent } from './eventLog.js';
import { emitSlots, emitBooking, emitKiosk } from './realtime.js';
import * as gateway from './gateway.js';

const ACTIVE = ['RESERVED', 'INSIDE'];
const SLOT_NUMBERS = [1, 2];

const DENY_TEXT = {
  INVALID_QR: 'Invalid QR code.',
  NOT_PAID: 'Payment pending. Please complete the payment first.',
  ALREADY_USED: 'This QR code has already been used.',
  BOOKING_EXPIRED: 'This booking has expired.',
  BOOKING_CANCELLED: 'This booking was cancelled.',
  GATE_OFFLINE: 'The gate is offline. Please wait.',
  SLOT_STILL_OCCUPIED: 'Your slot still shows a car. Please check and try again.',
};

// ---------------------------------------------------------------------------
// Serial execution: gateway events, scans and expiry run one at a time, so two
// events can never interleave their database reads and writes.
let queue = Promise.resolve();
function serialized(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------------------
// Slots

export async function ensureSlots() {
  for (const number of SLOT_NUMBERS) {
    await Slot.updateOne({ number }, { $setOnInsert: { number, status: 'AVAILABLE' } }, { upsert: true });
  }
}

export function publicSlot(s) {
  return { number: s.number, status: s.status, updatedAt: s.updatedAt };
}

export async function getSlots() {
  const slots = await Slot.find().sort({ number: 1 });
  return slots.map(publicSlot);
}

async function broadcastSlots() {
  emitSlots(await getSlots());
}

// Buzzer silenced by an admin stays off until every wrong-slot condition has cleared.
let buzzerSilenced = false;

// Recomputes the status of every slot from the sensor state and the bookings,
// then drives the buzzer, kiosk and driver alerts for wrong-slot changes.
//   sensor occupied + an INSIDE booking for this slot   -> OCCUPIED
//   sensor occupied + no INSIDE booking for this slot   -> WRONG_SLOT
//   sensor free + an active booking holds the slot      -> RESERVED
//   sensor free + no active booking                     -> AVAILABLE
async function refreshSlots(source) {
  const slots = await Slot.find().sort({ number: 1 });
  const inside = await Booking.find({ status: 'INSIDE' });
  const transitions = [];

  for (const slot of slots) {
    let currentBooking = slot.currentBooking;
    if (currentBooking && !(await Booking.exists({ _id: currentBooking, status: { $in: ACTIVE } }))) {
      currentBooking = null;
    }
    let status;
    if (slot.sensorOccupied) {
      status = inside.some((b) => b.slot === slot.number) ? 'OCCUPIED' : 'WRONG_SLOT';
    } else {
      status = currentBooking ? 'RESERVED' : 'AVAILABLE';
    }
    const cbChanged = String(currentBooking) !== String(slot.currentBooking);
    if (status !== slot.status || cbChanged) {
      // Conditional update so a booking created in the meantime is never overwritten.
      const res = await Slot.updateOne(
        { _id: slot._id, status: slot.status, currentBooking: slot.currentBooking },
        { $set: { status, currentBooking } }
      );
      if (res.modifiedCount === 1 && status !== slot.status) {
        transitions.push({ number: slot.number, from: slot.status, to: status });
      }
    }
  }

  const fresh = await Slot.find().sort({ number: 1 });
  const wrongSlots = fresh.filter((s) => s.status === 'WRONG_SLOT');

  for (const t of transitions) {
    if (t.to === 'WRONG_SLOT') {
      // The car that is not in its own slot: an INSIDE booking whose slot sensor is free.
      const candidates = inside.filter((b) => !fresh.find((s) => s.number === b.slot)?.sensorOccupied);
      const target = candidates.length === 1 ? candidates[0] : inside.length === 1 ? inside[0] : null;
      const text = target
        ? `Wrong slot. Please move to slot ${target.slot}.`
        : `Wrong slot. Slot ${t.number} is not booked for this car.`;
      await logEvent(source, 'WRONG_SLOT', { slot: t.number, correctSlot: target?.slot ?? null, bookingId: target ? String(target._id) : null });
      emitKiosk({ type: 'WRONG_SLOT', slot: t.number, correctSlot: target?.slot ?? null, name: target ? firstName(target.name) : undefined, text });
      if (target) await pushBooking(target, { alert: { type: 'WRONG_SLOT', slot: t.number, correctSlot: target.slot } });
    } else if (t.from === 'WRONG_SLOT') {
      await logEvent(source, 'WRONG_SLOT_CLEARED', { slot: t.number });
      if (wrongSlots.length === 0) {
        emitKiosk({ type: 'WRONG_SLOT_CLEARED', slot: t.number, text: 'Thank you.' });
        for (const b of inside) await pushBooking(b, { alert: null });
      }
    } else {
      await logEvent(source, 'SLOT_STATUS', { slot: t.number, from: t.from, to: t.to });
    }
  }

  // Buzzer follows the wrong-slot condition.
  if (wrongSlots.length === 0) buzzerSilenced = false;
  const wantBuzzer = wrongSlots.length > 0 && !buzzerSilenced;
  if (wantBuzzer !== gateway.getStatus().buzzer) {
    gateway.sendCommand(wantBuzzer ? 'BUZZ:ON' : 'BUZZ:OFF');
  }

  if (transitions.length) await broadcastSlots();
  return fresh.map(publicSlot);
}

// ---------------------------------------------------------------------------
// Bookings

export function tokenFor(b) {
  return createToken(String(b._id), b.qrNonce, config.qrSecret);
}

export async function bookingView(b, { withQr = true } = {}) {
  const view = {
    id: String(b._id),
    name: b.name,
    mobile: b.mobile,
    email: b.email,
    vehicleNo: b.vehicleNo,
    slot: b.slot,
    hours: b.hours,
    amount: b.amount,
    paid: b.paid,
    paidAt: b.paidAt,
    status: b.status,
    pendingAction: b.pendingAction,
    entryAt: b.entryAt,
    exitAt: b.exitAt,
    createdAt: b.createdAt,
    validUntil: b.validUntil,
    paidUntil: paidUntil(b.entryAt, b.hours, config.minutesPerBilledHour),
    minutesPerBilledHour: config.minutesPerBilledHour,
    qrToken: null,
    qrDataUrl: null,
  };
  if (withQr && b.paid && ACTIVE.includes(b.status)) {
    view.qrToken = tokenFor(b);
    view.qrDataUrl = await QRCode.toDataURL(view.qrToken, { width: 320, margin: 2, errorCorrectionLevel: 'M' });
  }
  return view;
}

async function pushBooking(b, extra = {}) {
  emitBooking(String(b._id), { ...(await bookingView(b)), ...extra });
}

function assertObjectId(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
}

export async function createBooking(body) {
  const input = validateBookingInput(body, { maxHours: config.maxHours });
  const bookingId = new mongoose.Types.ObjectId();

  // Atomically claim the slot: only succeeds if it is AVAILABLE right now.
  const slot = await Slot.findOneAndUpdate(
    { number: input.slot, status: 'AVAILABLE' },
    { $set: { status: 'RESERVED', currentBooking: bookingId } },
    { returnDocument: 'after' }
  );
  if (!slot) throw new AppError(409, 'SLOT_UNAVAILABLE', `Slot ${input.slot} is not available.`);

  let booking;
  try {
    booking = await Booking.create({
      _id: bookingId,
      ...input,
      amount: computeAmount(input.hours, config.ratePerHour),
      qrNonce: newNonce(),
      validUntil: new Date(Date.now() + config.reservationHoldMin * 60 * 1000),
    });
  } catch (err) {
    await Slot.updateOne({ number: input.slot, currentBooking: bookingId }, { $set: { status: 'AVAILABLE', currentBooking: null } });
    throw err;
  }

  await logEvent('api', 'BOOKING_CREATED', { bookingId: String(booking._id), slot: booking.slot, hours: booking.hours, amount: booking.amount });
  await broadcastSlots();
  return bookingView(booking);
}

export async function payBooking(id) {
  assertObjectId(id);
  const now = new Date();
  const booking = await Booking.findOneAndUpdate(
    { _id: id, status: 'RESERVED', paid: false, validUntil: { $gt: now } },
    { $set: { paid: true, paidAt: now } },
    { returnDocument: 'after' }
  );
  if (!booking) {
    const existing = await Booking.findById(id);
    if (!existing) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (existing.paid) return bookingView(existing); // paying twice is harmless
    if (existing.status === 'EXPIRED' || existing.validUntil <= now) {
      throw new AppError(410, 'BOOKING_EXPIRED', 'This booking has expired. Please book again.');
    }
    throw new AppError(409, 'CANNOT_PAY', `A booking in status ${existing.status} cannot be paid.`);
  }
  await logEvent('api', 'PAYMENT_RECEIVED', { bookingId: String(booking._id), amount: booking.amount, mock: true });
  await pushBooking(booking);
  return bookingView(booking);
}

export async function getBooking(id) {
  assertObjectId(id);
  const booking = await Booking.findById(id);
  if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  return bookingView(booking);
}

export async function lookupBooking(mobile, id) {
  assertObjectId(id);
  const booking = await Booking.findOne({ _id: id, mobile: normalizeMobile(mobile) });
  if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No booking matches this mobile number and booking ID.');
  return bookingView(booking);
}

export async function listBookings(limit = 50) {
  const bookings = await Booking.find().sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 50, 200));
  return Promise.all(bookings.map((b) => bookingView(b, { withQr: false })));
}

export async function revenueTotal() {
  const [row] = await Booking.aggregate([{ $match: { paid: true } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
  return row?.total ?? 0;
}

// ---------------------------------------------------------------------------
// QR scans at the gate

const lastScanAt = new Map();
export function resetScanMemory() {
  lastScanAt.clear();
  buzzerSilenced = false;
}

async function deny(source, reason, booking = null) {
  const bookingId = booking ? String(booking._id) : null;
  await logEvent(source, 'SCAN_DENIED', { reason, bookingId });
  emitKiosk({ type: 'DENIED', reason, text: DENY_TEXT[reason], name: booking ? firstName(booking.name) : undefined });
  return { result: 'DENIED', reason, bookingId };
}

async function startGateAction(booking, action, source) {
  if (source !== 'sim' && !gateway.isGateOnline()) return deny(source, 'GATE_OFFLINE', booking);

  const fromStatus = action === 'ENTRY' ? 'RESERVED' : 'INSIDE';
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: fromStatus, pendingAction: null },
    { $set: { pendingAction: action } },
    { returnDocument: 'after' }
  );
  const bookingId = String(booking._id);
  if (!updated) return { result: 'IGNORED', reason: 'ACTION_PENDING', bookingId };

  const cmd = gateway.sendCommand('GATE:OPEN');
  const name = firstName(booking.name);
  await logEvent(source, action === 'ENTRY' ? 'SCAN_ENTRY' : 'SCAN_EXIT', { bookingId, slot: booking.slot, commandDelivered: cmd.delivered });
  emitKiosk({
    type: action === 'ENTRY' ? 'WELCOME' : 'GOODBYE',
    name,
    slot: booking.slot,
    vehicle: maskVehicle(booking.vehicleNo),
    text: action === 'ENTRY' ? `Welcome, ${name}! Please proceed to slot ${booking.slot}.` : `Thank you, ${name}. Drive safe.`,
  });
  await pushBooking(updated);
  return { result: action, bookingId, slot: booking.slot };
}

export function handleScan(token, { source = 'gateway' } = {}) {
  return serialized(async () => {
    const parsed = verifyToken(token, config.qrSecret);
    if (!parsed || !mongoose.isValidObjectId(parsed.bookingId)) return deny(source, 'INVALID_QR');

    const now = Date.now();
    const last = lastScanAt.get(parsed.bookingId);
    if (last && now - last < config.scanDebounceSec * 1000) {
      return { result: 'IGNORED', reason: 'DEBOUNCED', bookingId: parsed.bookingId };
    }
    lastScanAt.set(parsed.bookingId, now);

    const booking = await Booking.findById(parsed.bookingId);
    if (!booking || booking.qrNonce !== parsed.nonce) return deny(source, 'INVALID_QR');
    const bookingId = String(booking._id);

    if (booking.pendingAction) return { result: 'IGNORED', reason: 'ACTION_PENDING', bookingId };

    switch (booking.status) {
      case 'COMPLETED':
        return deny(source, 'ALREADY_USED', booking);
      case 'EXPIRED':
        return deny(source, 'BOOKING_EXPIRED', booking);
      case 'CANCELLED':
        return deny(source, 'BOOKING_CANCELLED', booking);
      case 'RESERVED':
        if (!booking.paid) return deny(source, 'NOT_PAID', booking);
        if (booking.validUntil.getTime() <= now) return deny(source, 'BOOKING_EXPIRED', booking);
        return startGateAction(booking, 'ENTRY', source);
      case 'INSIDE': {
        if (booking.entryAt && now - booking.entryAt.getTime() < config.minStaySec * 1000) {
          return { result: 'IGNORED', reason: 'TOO_SOON_AFTER_ENTRY', bookingId };
        }
        if (config.strictExitCheck) {
          const slot = await Slot.findOne({ number: booking.slot });
          if (slot?.sensorOccupied) return deny(source, 'SLOT_STILL_OCCUPIED', booking);
        }
        return startGateAction(booking, 'EXIT', source);
      }
      default:
        return deny(source, 'INVALID_QR', booking);
    }
  });
}

// ---------------------------------------------------------------------------
// Gate events from the ESP32 (via the bridge) or the simulator

async function completeGateAction(action, source) {
  const now = new Date();
  const update = action === 'ENTRY'
    ? { status: 'INSIDE', entryAt: now, pendingAction: null }
    : { status: 'COMPLETED', exitAt: now, pendingAction: null };
  const booking = await Booking.findOneAndUpdate(
    { pendingAction: action },
    { $set: update },
    { sort: { updatedAt: 1 }, returnDocument: 'after' }
  );

  if (!booking) {
    const opposite = await Booking.findOne({ pendingAction: action === 'ENTRY' ? 'EXIT' : 'ENTRY' });
    if (opposite) {
      const expected = opposite.pendingAction;
      opposite.pendingAction = null;
      await opposite.save();
      await logEvent(source, 'GATE_DIRECTION_MISMATCH', { expected, got: action, bookingId: String(opposite._id) });
      await pushBooking(opposite);
      return { ok: false, reason: 'DIRECTION_MISMATCH' };
    }
    // A car crossed without a valid scan: manual admin open, or a tailgating attempt.
    await logEvent(source, `UNEXPECTED_${action}`, {});
    return { ok: false, reason: 'NO_PENDING_ACTION' };
  }

  const bookingId = String(booking._id);
  await logEvent(source, action === 'ENTRY' ? 'ENTRY_DONE' : 'EXIT_DONE', { bookingId, slot: booking.slot });
  await pushBooking(booking);
  await refreshSlots(source);
  return { ok: true, bookingId, status: booking.status };
}

export function handleGateEvent(event, { source = 'gateway' } = {}) {
  return serialized(async () => {
    switch (event) {
      case 'OPENED':
        gateway.setGateState('OPEN');
        await logEvent(source, 'GATE_OPENED');
        return { ok: true };
      case 'CLOSED':
        gateway.setGateState('CLOSED');
        await logEvent(source, 'GATE_CLOSED');
        return { ok: true };
      case 'ENTRY_DONE':
        return completeGateAction('ENTRY', source);
      case 'EXIT_DONE':
        return completeGateAction('EXIT', source);
      case 'TIMEOUT': {
        const pending = await Booking.find({ pendingAction: { $ne: null } });
        await Booking.updateMany({ _id: { $in: pending.map((b) => b._id) } }, { $set: { pendingAction: null } });
        await logEvent(source, 'GATE_TIMEOUT', { bookingIds: pending.map((b) => String(b._id)) });
        emitKiosk({ type: 'TIMEOUT', text: 'No vehicle detected. The gate has closed. Please scan again.' });
        for (const b of pending) {
          b.pendingAction = null;
          await pushBooking(b);
        }
        return { ok: true, cleared: pending.length };
      }
      default:
        throw new AppError(400, 'UNKNOWN_GATE_EVENT', `Unknown gate event: ${event}`);
    }
  });
}

// ---------------------------------------------------------------------------
// Slot sensor events

export function handleSlotEvent(slotNumber, occupied, distCm = null, { source = 'gateway' } = {}) {
  return serialized(async () => {
    const number = Number(slotNumber);
    if (!SLOT_NUMBERS.includes(number)) throw new AppError(400, 'INVALID_SLOT', 'Slot must be 1 or 2.');
    const dist = Number.isFinite(Number(distCm)) && distCm !== null ? Number(distCm) : null;
    await Slot.updateOne({ number }, { $set: { sensorOccupied: Boolean(occupied), lastDistanceCm: dist } });
    await logEvent(source, 'SLOT_SENSOR', { slot: number, occupied: Boolean(occupied), distCm: dist });
    return refreshSlots(source);
  });
}

// ---------------------------------------------------------------------------
// Reservation expiry (runs periodically)

export function expireReservations(now = new Date()) {
  return serialized(async () => {
    const stale = await Booking.find({ status: 'RESERVED', pendingAction: null, validUntil: { $lte: now } });
    if (!stale.length) return 0;
    await Booking.updateMany(
      { _id: { $in: stale.map((b) => b._id) }, status: 'RESERVED', pendingAction: null },
      { $set: { status: 'EXPIRED' } }
    );
    for (const b of stale) {
      b.status = 'EXPIRED';
      await logEvent('system', 'BOOKING_EXPIRED', { bookingId: String(b._id), slot: b.slot, paid: b.paid });
      await pushBooking(b);
    }
    await refreshSlots('system');
    return stale.length;
  });
}

// ---------------------------------------------------------------------------
// Admin controls

export async function adminGate(action) {
  const cmd = gateway.sendCommand(action === 'open' ? 'GATE:OPEN' : 'GATE:CLOSE');
  await logEvent('admin', action === 'open' ? 'ADMIN_GATE_OPEN' : 'ADMIN_GATE_CLOSE', { delivered: cmd.delivered });
  return cmd;
}

export async function adminBuzzerOff() {
  buzzerSilenced = true;
  const cmd = gateway.sendCommand('BUZZ:OFF');
  await logEvent('admin', 'ADMIN_BUZZER_OFF', { delivered: cmd.delivered });
  return cmd;
}

// Simulator helper: build the QR token of a booking so the admin can "scan" it without a camera.
export async function tokenForBookingId(id) {
  assertObjectId(id);
  const booking = await Booking.findById(id);
  if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  return tokenFor(booking);
}
