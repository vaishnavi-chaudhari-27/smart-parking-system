// Core parking logic. The whole algorithm is five rules (docs/booking_rules.md):
//
//  1. A booking is a paid time window [start, end] on one slot (15-minute steps).
//     Price = minutes / 60 x rate. Paying creates the booking.
//  2. Each booking blocks its slot from (start - 5 min) to (end + 5 min). Two blocked
//     windows on one slot may not overlap:  aStart < bEnd  AND  bStart < aEnd.
//     A car that is still inside keeps its slot until it leaves.
//  3. The gate lets a car in from (start - 5 min) until end, and out at any time.
//     Not entered by end -> EXPIRED. Cancelled before start -> refunded.
//  4. Leaving after (end + 5 min) costs one block price per started 15 minutes after end.
//  5. A slot's status = sensor + clock: OCCUPIED / WRONG_SLOT if the sensor sees a car,
//     RESERVED while a booking window is active (from start - 5 min), else AVAILABLE.
//
// "5 min" is config.bufferMin. All times come from clock.now() (demo clock aware).
// The same handlers serve the real gateway (bridge) and the admin simulator.
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { AppError } from '../errors.js';
import { Slot } from '../models/Slot.js';
import { Booking } from '../models/Booking.js';
import { createToken, verifyToken, newNonce } from './qrToken.js';
import { bookingPrice, overstayCharge, overstayMinutes } from './billing.js';
import { validateBookingInput, normalizeMobile, firstName } from './validate.js';
import { logEvent } from './eventLog.js';
import { emitSlots, emitBooking, emitKiosk, emitClock } from './realtime.js';
import * as gateway from './gateway.js';
import * as clock from './clock.js';

const ACTIVE = ['BOOKED', 'INSIDE'];
const SLOT_NUMBERS = [1, 2];
const MIN = 60 * 1000;
const bufferMs = () => config.bufferMin * MIN;

const DENY_TEXT = {
  INVALID_QR: 'Invalid QR code.',
  ALREADY_USED: 'This QR code has already been used.',
  BOOKING_EXPIRED: 'This booking has expired.',
  BOOKING_CANCELLED: 'This booking was cancelled.',
  TOO_EARLY: 'Too early. Entry opens 5 minutes before your booking starts.',
  SLOT_NOT_FREE: 'Your slot is not free yet. Please wait a moment.',
  GATE_OFFLINE: 'The gate is offline. Please wait.',
  GATE_BUSY: 'Please wait. The gate is busy with another car.',
  SLOT_STILL_OCCUPIED: 'Your slot still shows a car. Please check and try again.',
};

export function formatTime(d) {
  return new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: config.timeZone });
}

// ---------------------------------------------------------------------------
// Serial execution: bookings, scans, gate/slot events and the clock tick run one at a
// time, so the overlap check and the insert of a booking can never interleave with
// another request (no double booking).
let queue = Promise.resolve();
function serialized(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------------------
// Rule 2: blocked windows and the overlap test

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function blockedFrom(b) {
  return new Date(b.startAt).getTime() - bufferMs();
}

function blockedUntil(b, nowMs) {
  const end = new Date(b.endAt).getTime();
  if (b.status !== 'INSIDE') return end + bufferMs();
  // A car still inside keeps its slot until it actually leaves. Once it is past its end time we
  // assume it stays at least one more overstay block (15 min), so nobody books the slot for "now".
  const staysUntil = nowMs < end ? end : nowMs + config.overstayBlockMin * 60000;
  return staysUntil + bufferMs();
}

async function findConflict(slot, startAt, endAt, nowMs) {
  const from = startAt.getTime() - bufferMs();
  const until = endAt.getTime() + bufferMs();
  const candidates = await Booking.find({ slot, status: { $in: ACTIVE }, startAt: { $lt: new Date(until + bufferMs()) } });
  return candidates.find((b) => overlaps(from, until, blockedFrom(b), blockedUntil(b, nowMs))) || null;
}

// ---------------------------------------------------------------------------
// Slots (rule 5)

export async function ensureSlots() {
  for (const number of SLOT_NUMBERS) {
    await Slot.updateOne({ number }, { $setOnInsert: { number, status: 'AVAILABLE' } }, { upsert: true });
  }
}

const windowOf = (b) => (b ? { startAt: b.startAt, endAt: b.endAt } : null);

// Public view of the slots: status plus the current and the next booked window (no names).
export async function getSlots() {
  const nowMs = clock.nowMs();
  const [slots, active] = await Promise.all([
    Slot.find().sort({ number: 1 }),
    Booking.find({ status: { $in: ACTIVE } }).sort({ startAt: 1 }),
  ]);
  return slots.map((s) => {
    const mine = active.filter((b) => b.slot === s.number);
    const current = mine.find((b) => String(b._id) === String(s.currentBooking)) || null;
    // Next = the earliest booking not yet used (its start may have passed while another car overstays).
    const next = mine.find((b) => b.status === 'BOOKED' && b !== current && new Date(b.endAt).getTime() > nowMs) || null;
    return { number: s.number, status: s.status, updatedAt: s.updatedAt, current: windowOf(current), next: windowOf(next) };
  });
}

async function broadcastSlots() {
  emitSlots(await getSlots());
}

// Buzzer silenced by an admin stays off until every wrong-slot condition has cleared.
let buzzerSilenced = false;

// Recomputes every slot from the sensor and the clock, then drives the buzzer, kiosk
// and driver alerts for wrong-slot changes. Runs inside the serial queue.
async function refreshSlots(source, { broadcast = false } = {}) {
  const nowMs = clock.nowMs();
  const slots = await Slot.find().sort({ number: 1 });
  const active = await Booking.find({ status: { $in: ACTIVE } });
  const inside = active.filter((b) => b.status === 'INSIDE');
  // Cars that came in through the gate but are not in their own slot (their slot's sensor is free).
  // Only such a car can be "in the wrong slot". A car seen while nobody is missing is not a
  // wrong slot: it is a sensor still clearing after an exit, or a car without a booking (admin log).
  const unparked = inside.filter(
    (b) => b.pendingAction !== 'EXIT' && !slots.find((s) => s.number === b.slot)?.sensorOccupied
  );
  const transitions = [];

  for (const slot of slots) {
    const insideHere = inside.find((b) => b.slot === slot.number);
    const windowNow = active.find(
      (b) => b.slot === slot.number && b.status === 'BOOKED' && blockedFrom(b) <= nowMs && nowMs < new Date(b.endAt).getTime()
    );
    const current = insideHere || windowNow || null;
    let status;
    // A slot can only become WRONG_SLOT at the moment a car arrives in it (or stay WRONG_SLOT).
    // A car that was already sitting there (unknown car, sensor still clearing) stays OCCUPIED,
    // even when another car drives in or out meanwhile.
    const canTurnWrong = slot.status !== 'OCCUPIED';
    if (slot.sensorOccupied) status = insideHere || unparked.length === 0 || !canTurnWrong ? 'OCCUPIED' : 'WRONG_SLOT';
    else status = current ? 'RESERVED' : 'AVAILABLE';

    const currentBooking = current ? current._id : null;
    if (status !== slot.status || String(currentBooking) !== String(slot.currentBooking)) {
      await Slot.updateOne({ _id: slot._id }, { $set: { status, currentBooking } });
      if (status !== slot.status) {
        transitions.push({ number: slot.number, from: slot.status, to: status, unknownCar: status === 'OCCUPIED' && !insideHere });
      }
    }
  }

  const fresh = await Slot.find().sort({ number: 1 });
  const wrongSlots = fresh.filter((s) => s.status === 'WRONG_SLOT');

  for (const t of transitions) {
    if (t.to === 'WRONG_SLOT') {
      // The car that is not in its own slot. With two such cars we cannot tell which one it is.
      const target = unparked.length === 1 ? unparked[0] : null;
      const text = target
        ? `Wrong slot. Please move to slot ${target.slot}.`
        : 'Wrong slot. Please park in the slot shown on your pass.';
      await logEvent(source, 'WRONG_SLOT', { slot: t.number, correctSlot: target?.slot ?? null, bookingId: target ? String(target._id) : null });
      emitKiosk({ type: 'WRONG_SLOT', slot: t.number, correctSlot: target?.slot ?? null, name: target ? firstName(target.name) : undefined, text });
      if (target) await pushBooking(target, { alert: { type: 'WRONG_SLOT', slot: t.number, correctSlot: target.slot } });
    } else if (t.from === 'WRONG_SLOT') {
      await logEvent(source, 'WRONG_SLOT_CLEARED', { slot: t.number });
      if (wrongSlots.length === 0) {
        // Said only when the driver moved the car; not when the alarm ended because the car drove out.
        const moved = t.to !== 'OCCUPIED' || !t.unknownCar;
        emitKiosk({ type: 'WRONG_SLOT_CLEARED', slot: t.number, text: moved ? 'Thank you.' : '', silent: !moved });
        for (const b of inside) await pushBooking(b, { alert: null });
      }
    } else {
      await logEvent(source, 'SLOT_STATUS', { slot: t.number, from: t.from, to: t.to });
    }
    if (t.unknownCar) await logEvent(source, 'UNKNOWN_CAR', { slot: t.number }); // seen, but no booking is inside
  }

  // Buzzer follows the wrong-slot condition.
  if (wrongSlots.length === 0) buzzerSilenced = false;
  const wantBuzzer = wrongSlots.length > 0 && !buzzerSilenced;
  if (wantBuzzer !== gateway.getStatus().buzzer || gateway.buzzerNeedsResend()) {
    gateway.sendCommand(wantBuzzer ? 'BUZZ:ON' : 'BUZZ:OFF');
  }

  if (transitions.length || broadcast) await broadcastSlots();
}

// ---------------------------------------------------------------------------
// Bookings (rules 1 and 3)

export function tokenFor(b) {
  return createToken(String(b._id), b.qrNonce, config.qrSecret);
}

// The QR picture of a token never changes, so render each one once (rendering takes a few ms).
const qrImages = new Map();
async function qrImage(token) {
  let url = qrImages.get(token);
  if (!url) {
    url = await QRCode.toDataURL(token, { width: 320, margin: 2, errorCorrectionLevel: 'M' });
    if (qrImages.size >= 200) qrImages.delete(qrImages.keys().next().value); // forget the oldest
    qrImages.set(token, url);
  }
  return url;
}

export async function bookingView(b, { withQr = true } = {}) {
  const start = new Date(b.startAt).getTime();
  const end = new Date(b.endAt).getTime();
  const view = {
    id: String(b._id),
    name: b.name,
    mobile: b.mobile,
    email: b.email,
    vehicleNo: b.vehicleNo,
    slot: b.slot,
    startAt: b.startAt,
    endAt: b.endAt,
    minutes: b.minutes,
    entryOpensAt: new Date(start - bufferMs()),
    freeExitUntil: new Date(end + bufferMs()),
    amount: b.amount,
    payMethod: b.payMethod,
    paidAt: b.paidAt,
    status: b.status,
    pendingAction: b.pendingAction,
    entryAt: b.entryAt,
    exitAt: b.exitAt,
    overstayMin: b.overstayMin,
    extraAmount: b.extraAmount,
    refundAmount: b.refundAmount,
    totalPaid: b.amount + b.extraAmount - b.refundAmount,
    cancelledAt: b.cancelledAt,
    createdAt: b.createdAt,
    qrToken: null,
    qrDataUrl: null,
  };
  if (withQr && ACTIVE.includes(b.status)) {
    view.qrToken = tokenFor(b);
    view.qrDataUrl = await qrImage(view.qrToken);
  }
  return view;
}

async function pushBooking(b, extra = {}) {
  emitBooking(String(b._id), { ...(await bookingView(b)), ...extra });
}

function assertObjectId(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
}

// Pay + book in one step: the booking only exists once it is paid (payment is simulated).
export function createBooking(body) {
  return serialized(async () => {
    // Same request sent again (the first reply was lost): return the booking it already made.
    const requestId = typeof body?.requestId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(body.requestId) ? body.requestId : undefined;
    if (requestId) {
      const existing = await Booking.findOne({ requestId });
      if (existing) return bookingView(existing);
    }
    const now = clock.now();
    const input = validateBookingInput(body, config, now);
    const clash = await findConflict(input.slot, input.startAt, input.endAt, now.getTime());
    if (clash) {
      throw new AppError(
        409,
        'SLOT_TAKEN',
        `Slot ${input.slot} is already booked from ${formatTime(clash.startAt)} to ${formatTime(clash.endAt)}. Please choose another time or slot.`,
        { slot: input.slot, startAt: clash.startAt, endAt: clash.endAt }
      );
    }
    const booking = await Booking.create({
      name: input.name,
      mobile: input.mobile,
      email: input.email,
      vehicleNo: input.vehicleNo,
      slot: input.slot,
      startAt: input.startAt,
      endAt: input.endAt,
      minutes: input.minutes,
      amount: bookingPrice(input.minutes, config.ratePerHour),
      payMethod: input.payMethod,
      paidAt: now,
      qrNonce: newNonce(),
      requestId,
    });
    const id = String(booking._id);
    await logEvent('api', 'BOOKING_CREATED', {
      bookingId: id, slot: booking.slot, startAt: booking.startAt, endAt: booking.endAt, amount: booking.amount,
    });
    await logEvent('api', 'PAYMENT_RECEIVED', { bookingId: id, amount: booking.amount, method: booking.payMethod, mock: true });
    await refreshSlots('api', { broadcast: true });
    return bookingView(booking);
  });
}

// Cancel before the start time: full refund (simulated). The window becomes free again.
export function cancelBooking(id) {
  return serialized(async () => {
    assertObjectId(id);
    const now = clock.now();
    const booking = await Booking.findById(id);
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (booking.status === 'CANCELLED') return bookingView(booking); // cancelling twice is harmless
    if (booking.status !== 'BOOKED' || booking.pendingAction) {
      throw new AppError(409, 'CANNOT_CANCEL', 'Only a booking that has not been used yet can be cancelled.');
    }
    if (now >= booking.startAt) {
      throw new AppError(409, 'CANNOT_CANCEL', 'The booking has already started and can no longer be cancelled.');
    }
    booking.status = 'CANCELLED';
    booking.cancelledAt = now;
    booking.refundAmount = booking.amount;
    await booking.save();
    await logEvent('api', 'BOOKING_CANCELLED', { bookingId: id, slot: booking.slot, refund: booking.refundAmount, mock: true });
    await pushBooking(booking);
    await refreshSlots('api', { broadcast: true });
    return bookingView(booking);
  });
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

// Booked windows between two times, for the booking page timeline. No personal data.
export async function getSchedule(fromIso, toIso) {
  const nowMs = clock.nowMs();
  const from = new Date(fromIso || nowMs);
  const to = new Date(toIso || from.getTime() + 24 * 3600 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from || to - from > 9 * 24 * 3600 * 1000) {
    throw new AppError(400, 'BAD_RANGE', 'from/to must be a valid range of at most 9 days.');
  }
  const list = await Booking.find({
    status: { $in: ACTIVE },
    startAt: { $lt: new Date(to.getTime() + bufferMs()) },
  }).sort({ startAt: 1 });
  return list
    .filter((b) => blockedUntil(b, nowMs) > from.getTime() - bufferMs())
    .map((b) => ({
      slot: b.slot,
      status: b.status,
      startAt: b.startAt,
      endAt: b.endAt,
      blockedFrom: new Date(blockedFrom(b)),
      blockedUntil: new Date(blockedUntil(b, nowMs)),
    }));
}

export async function listBookings(limit = 50) {
  const bookings = await Booking.find().sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 50, 200));
  return Promise.all(bookings.map((b) => bookingView(b, { withQr: false })));
}

// Money received: booking amounts + overstay charges - refunds.
export async function revenueTotal() {
  const [row] = await Booking.aggregate([
    { $group: { _id: null, total: { $sum: { $subtract: [{ $add: ['$amount', '$extraAmount'] }, '$refundAmount'] } } } },
  ]);
  return row?.total ?? 0;
}

// ---------------------------------------------------------------------------
// QR scans at the gate (rule 3)

const lastScanAt = new Map();
export function resetScanMemory() {
  lastScanAt.clear();
  buzzerSilenced = false;
}

// Speed rule for scans: tell the gate and the kiosk first, write the log afterwards.
async function deny(source, reason, booking = null, text = DENY_TEXT[reason]) {
  const bookingId = booking ? String(booking._id) : null;
  emitKiosk({ type: 'DENIED', reason, text, name: booking ? firstName(booking.name) : undefined });
  await logEvent(source, 'SCAN_DENIED', { reason, bookingId });
  return { result: 'DENIED', reason, bookingId };
}

async function startGateAction(booking, action, source) {
  if (source !== 'sim' && !gateway.isGateOnline()) return deny(source, 'GATE_OFFLINE', booking);
  // One car at a time: while the gate is busy with another car, a second "Welcome" would be a lie.
  if (await Booking.exists({ pendingAction: { $ne: null }, _id: { $ne: booking._id } })) {
    return deny(source, 'GATE_BUSY', booking);
  }

  const fromStatus = action === 'ENTRY' ? 'BOOKED' : 'INSIDE';
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: fromStatus, pendingAction: null },
    { $set: { pendingAction: action, pendingAt: new Date(), ...(action === 'EXIT' ? { exitScanAt: clock.now() } : {}) } },
    { returnDocument: 'after' }
  );
  const bookingId = String(booking._id);
  if (!updated) return { result: 'IGNORED', reason: 'ACTION_PENDING', bookingId };

  const cmd = gateway.sendCommand('GATE:OPEN');
  const name = firstName(booking.name);
  if (action === 'ENTRY') {
    emitKiosk({
      type: 'WELCOME', name, slot: booking.slot, endAt: booking.endAt,
      text: `Welcome, ${name}! Please proceed to slot ${booking.slot}.`,
    });
  } else {
    const extra = overstayCharge(booking.endAt, clock.now(), {
      ratePerHour: config.ratePerHour, bufferMin: config.bufferMin, blockMin: config.overstayBlockMin,
    });
    emitKiosk({
      type: 'GOODBYE', name, slot: booking.slot, extraAmount: extra,
      text: extra > 0 ? `Thank you, ${name}. Overstay charge ${extra} rupees. Drive safe.` : `Thank you, ${name}. Drive safe.`,
    });
  }
  await pushBooking(updated);
  await logEvent(source, action === 'ENTRY' ? 'SCAN_ENTRY' : 'SCAN_EXIT', { bookingId, slot: booking.slot, commandDelivered: cmd.delivered });
  return { result: action, bookingId, slot: booking.slot };
}

export function handleScan(token, { source = 'gateway' } = {}) {
  return serialized(async () => {
    const parsed = verifyToken(token, config.qrSecret);
    if (!parsed || !mongoose.isValidObjectId(parsed.bookingId)) return deny(source, 'INVALID_QR');

    // Debounce uses real time: it is about the camera seeing the same QR twice.
    const realNow = Date.now();
    const last = lastScanAt.get(parsed.bookingId);
    if (last && realNow - last < config.scanDebounceSec * 1000) {
      return { result: 'IGNORED', reason: 'DEBOUNCED', bookingId: parsed.bookingId };
    }
    lastScanAt.set(parsed.bookingId, realNow);

    const booking = await Booking.findById(parsed.bookingId);
    if (!booking || booking.qrNonce !== parsed.nonce) return deny(source, 'INVALID_QR');
    const bookingId = String(booking._id);
    if (booking.pendingAction) return { result: 'IGNORED', reason: 'ACTION_PENDING', bookingId };

    const nowMs = clock.nowMs();
    switch (booking.status) {
      case 'COMPLETED':
        return deny(source, 'ALREADY_USED', booking);
      case 'EXPIRED':
        return deny(source, 'BOOKING_EXPIRED', booking);
      case 'CANCELLED':
        return deny(source, 'BOOKING_CANCELLED', booking);
      case 'BOOKED': {
        const opensAt = blockedFrom(booking);
        if (nowMs < opensAt) {
          return deny(source, 'TOO_EARLY', booking,
            `Too early. Your booking starts at ${formatTime(booking.startAt)}. Entry opens at ${formatTime(opensAt)}.`);
        }
        if (nowMs >= new Date(booking.endAt).getTime()) return deny(source, 'BOOKING_EXPIRED', booking);
        // The previous car may still be in the slot (overstay): never let two cars into one slot.
        const [slot, otherInside] = await Promise.all([
          Slot.findOne({ number: booking.slot }),
          Booking.exists({ slot: booking.slot, status: 'INSIDE', _id: { $ne: booking._id } }),
        ]);
        if (slot?.sensorOccupied || otherInside) {
          if (!booking.slotBlocked) await Booking.updateOne({ _id: booking._id }, { $set: { slotBlocked: true } });
          return deny(source, 'SLOT_NOT_FREE', booking, `Slot ${booking.slot} is not free yet. Please wait a moment.`);
        }
        return startGateAction(booking, 'ENTRY', source);
      }
      case 'INSIDE': {
        const enteredReal = new Date(booking.entryRealAt || booking.entryAt).getTime();
        if (booking.entryAt && Date.now() - enteredReal < config.minStaySec * 1000) {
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
// Gate events from the ESP32 (via the bridge) or the simulator (rule 4 at exit)

async function completeGateAction(action, source) {
  const now = clock.now();
  const pending = await Booking.findOne({ pendingAction: action }).sort({ updatedAt: 1 });

  if (!pending) {
    const opposite = await Booking.findOne({ pendingAction: action === 'ENTRY' ? 'EXIT' : 'ENTRY' });
    if (opposite) {
      const expected = opposite.pendingAction;
      opposite.pendingAction = null;
      opposite.pendingAt = null;
      await opposite.save();
      await logEvent(source, 'GATE_DIRECTION_MISMATCH', { expected, got: action, bookingId: String(opposite._id) });
      await pushBooking(opposite);
      return { ok: false, reason: 'DIRECTION_MISMATCH' };
    }
    // A car crossed without a valid scan: manual admin open, or a tailgating attempt.
    await logEvent(source, `UNEXPECTED_${action}`, {});
    return { ok: false, reason: 'NO_PENDING_ACTION' };
  }

  if (action === 'ENTRY') {
    Object.assign(pending, { status: 'INSIDE', entryAt: now, entryRealAt: new Date(), pendingAction: null, pendingAt: null });
  } else {
    const billedTo = pending.exitScanAt || now; // same amount the kiosk announced at the scan
    const extra = overstayCharge(pending.endAt, billedTo, {
      ratePerHour: config.ratePerHour, bufferMin: config.bufferMin, blockMin: config.overstayBlockMin,
    });
    Object.assign(pending, {
      status: 'COMPLETED', exitAt: now, pendingAction: null, pendingAt: null,
      overstayMin: overstayMinutes(pending.endAt, billedTo), extraAmount: extra,
    });
  }
  await pending.save();

  // Driver page first (status changes at once), then the log, then slots.
  await pushBooking(pending);
  const bookingId = String(pending._id);
  await logEvent(source, action === 'ENTRY' ? 'ENTRY_DONE' : 'EXIT_DONE', {
    bookingId, slot: pending.slot, ...(action === 'EXIT' ? { overstayMin: pending.overstayMin, extraAmount: pending.extraAmount } : {}),
  });
  if (action === 'EXIT' && pending.extraAmount > 0) {
    await logEvent(source, 'OVERSTAY_CHARGED', { bookingId, minutes: pending.overstayMin, amount: pending.extraAmount, mock: true });
  }
  await refreshSlots(source, { broadcast: true });
  return { ok: true, bookingId, status: pending.status };
}

// The gate did not let the car through: clear the pending action so the QR works again.
async function clearPendingActions(source, logType, title, sub, text) {
  const pending = await Booking.find({ pendingAction: { $ne: null } });
  await Booking.updateMany({ _id: { $in: pending.map((b) => b._id) } }, { $set: { pendingAction: null, pendingAt: null } });
  await logEvent(source, logType, { bookingIds: pending.map((b) => String(b._id)) });
  emitKiosk({ type: 'TIMEOUT', title, sub, text });
  for (const b of pending) {
    b.pendingAction = null;
    await pushBooking(b);
  }
  return { ok: true, cleared: pending.length };
}

// Admin: the car left without an exit scan (e.g. dead phone, gate opened by hand).
// Completes the booking and bills overstay exactly like a normal exit.
export function adminCompleteBooking(id) {
  return serialized(async () => {
    assertObjectId(id);
    const booking = await Booking.findById(id);
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (booking.status !== 'INSIDE') {
      throw new AppError(409, 'NOT_INSIDE', 'Only a booking whose car is inside can be marked as exited.');
    }
    const now = clock.now();
    const extra = overstayCharge(booking.endAt, now, {
      ratePerHour: config.ratePerHour, bufferMin: config.bufferMin, blockMin: config.overstayBlockMin,
    });
    Object.assign(booking, {
      status: 'COMPLETED', exitAt: now, pendingAction: null, pendingAt: null,
      overstayMin: overstayMinutes(booking.endAt, now), extraAmount: extra,
    });
    await booking.save();
    await pushBooking(booking);
    await logEvent('admin', 'ADMIN_MARKED_EXITED', { bookingId: id, slot: booking.slot, extraAmount: extra });
    await refreshSlots('admin', { broadcast: true });
    return bookingView(booking, { withQr: false });
  });
}

// Bridge (re)connected or ESP32 rebooted: the buzzer state is unknown, so send it again.
export function resyncHardware() {
  gateway.markBuzzerUnknown();
  return serialized(() => refreshSlots('system'));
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
      case 'TIMEOUT':
        return clearPendingActions(source, 'GATE_TIMEOUT', 'No vehicle detected', 'The gate has closed. Please scan your QR again.',
          'No vehicle detected. The gate has closed. Please scan again.');
      // The ESP32 refused GATE:OPEN (its host watchdog tripped): the car is still outside.
      case 'REFUSED':
        return clearPendingActions(source, 'GATE_REFUSED', 'Gate could not open', 'Please scan your QR again.',
          'The gate could not open. Please scan your QR again.');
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
    await refreshSlots(source); // status, buzzer, kiosk and phone alerts
    return getSlots();
  });
}

// ---------------------------------------------------------------------------
// Clock tick (runs every few seconds): expire missed bookings, update RESERVED/AVAILABLE.

export function tick() {
  return serialized(async () => {
    const now = clock.now();
    // A gate action the gate never finished (bridge or ESP32 lost mid-way) is cleared, so the
    // QR works again and the booking can still expire. Real time: this is about the hardware.
    const stale = await Booking.find({
      pendingAction: { $ne: null },
      pendingAt: { $lte: new Date(Date.now() - config.pendingTimeoutSec * 1000) },
    });
    for (const b of stale) {
      await logEvent('system', 'GATE_ACTION_EXPIRED', { bookingId: String(b._id), action: b.pendingAction });
      b.pendingAction = null;
      b.pendingAt = null;
      await b.save();
      await pushBooking(b);
    }
    const missed = await Booking.find({ status: 'BOOKED', pendingAction: null, endAt: { $lte: now } });
    for (const b of missed) {
      b.status = 'EXPIRED';
      // Not the driver's fault if the previous car never left: full refund.
      const blocked = b.slotBlocked || (await Booking.exists({ slot: b.slot, status: 'INSIDE', _id: { $ne: b._id } }));
      if (blocked) b.refundAmount = b.amount;
      await b.save();
      await logEvent('system', 'BOOKING_EXPIRED', { bookingId: String(b._id), slot: b.slot, refund: b.refundAmount, slotBlocked: Boolean(blocked) });
      await pushBooking(b);
    }
    await refreshSlots('system', { broadcast: missed.length > 0 });
    return missed.length;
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

export function clockInfo() {
  return { now: clock.now(), offsetMs: clock.getOffsetMs() };
}

// Demo clock: jump forward by `minutes`, or back to real time with reset.
export async function adminClock({ advanceMin, reset } = {}) {
  if (reset) clock.reset();
  else {
    const m = Number(advanceMin);
    if (!Number.isFinite(m) || m <= 0 || m > 7 * 24 * 60) {
      throw new AppError(400, 'BAD_CLOCK_STEP', 'advanceMin must be between 1 and 10080 minutes.');
    }
    clock.advance(m);
  }
  await logEvent('admin', 'DEMO_CLOCK', { offsetMin: Math.round(clock.getOffsetMs() / MIN), reset: Boolean(reset) });
  emitClock(clockInfo());
  await tick();
  await broadcastSlots();
  return clockInfo();
}

// Simulator helper: build the QR token of a booking so the admin can "scan" it without a camera.
export async function tokenForBookingId(id) {
  assertObjectId(id);
  const booking = await Booking.findById(id);
  if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  return tokenFor(booking);
}
