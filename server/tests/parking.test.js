// Booking / slot state machine, called directly (same functions the gateway and simulator use).
// "Now" is pinned to 1 minute after a 15-minute step (see helpers.js), and travel() moves it.
import { describe, it, expect } from 'vitest';
import { useTestDb, bookingInput, win, travel } from './helpers.js';
import { config } from '../src/config.js';
import { Booking } from '../src/models/Booking.js';
import { Slot } from '../src/models/Slot.js';
import { EventLog } from '../src/models/EventLog.js';
import * as parking from '../src/services/parking.js';
import * as gateway from '../src/services/gateway.js';

useTestDb();

const SIM = { source: 'sim' };

const book = (overrides) => parking.createBooking(bookingInput(overrides));

async function slotStatus(n) {
  return (await Slot.findOne({ number: n })).status;
}

async function enter(b) {
  expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
  expect((await parking.handleGateEvent('ENTRY_DONE', SIM)).ok).toBe(true);
}

async function leave(b) {
  expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('EXIT');
  expect((await parking.handleGateEvent('EXIT_DONE', SIM)).ok).toBe(true);
  return Booking.findById(b.id);
}

describe('rule 1: a booking is a paid time window', () => {
  it('creates a paid booking with a QR and prices it by length', async () => {
    const b = await book({ slot: 2, ...win(0, 90) });
    expect(b.status).toBe('BOOKED');
    expect(b.amount).toBe(150);
    expect(b.minutes).toBe(90);
    expect(b.paidAt).toBeTruthy();
    expect(b.qrToken).toMatch(/^[a-f0-9]{24}\.[\w-]+\.[\w-]+$/);
    expect(b.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(await EventLog.countDocuments({ type: 'PAYMENT_RECEIVED' })).toBe(1);
  });

  it('shows the entry and free-exit times (5-minute buffer)', async () => {
    const b = await book(win(4, 60));
    expect(new Date(b.startAt) - new Date(b.entryOpensAt)).toBe(5 * 60000);
    expect(new Date(b.freeExitUntil) - new Date(b.endAt)).toBe(5 * 60000);
  });
});

describe('rule 2: windows on a slot never overlap (5-minute buffer each side)', () => {
  it('rejects an overlapping window and says which window clashes', async () => {
    await book({ slot: 1, ...win(4, 60) }); // steps 4..8
    await expect(book({ slot: 1, ...win(6, 60) })).rejects.toMatchObject({ status: 409, code: 'SLOT_TAKEN' });
    // The other slot is independent.
    expect((await book({ slot: 2, ...win(6, 60) })).status).toBe('BOOKED');
  });

  it('keeps bookings at least 10 minutes apart: touching windows clash, one step later is fine', async () => {
    await book({ slot: 1, ...win(4, 60) }); // ends at step 8
    await expect(book({ slot: 1, ...win(8, 60) })).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
    await expect(book({ slot: 1, ...win(0, 60) })).rejects.toMatchObject({ code: 'SLOT_TAKEN' }); // ends at step 4
    expect((await book({ slot: 1, ...win(9, 60) })).status).toBe('BOOKED');
  });

  it('only one of two simultaneous requests for the same window wins', async () => {
    const results = await Promise.allSettled([book({ slot: 1, ...win(2, 60) }), book({ slot: 1, ...win(2, 60) })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await Booking.countDocuments()).toBe(1);
  });

  it('a cancelled or finished booking no longer blocks its window', async () => {
    const a = await book({ slot: 1, ...win(4, 60) });
    await parking.cancelBooking(a.id);
    expect((await book({ slot: 1, ...win(4, 60) })).status).toBe('BOOKED');
  });

  it('a car that overstays keeps its slot until it leaves', async () => {
    const a = await book({ slot: 1, ...win(0, 30) });
    await enter(a);
    travel(45); // now past the end, car still inside
    await expect(book({ slot: 1, ...win(0, 30) })).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
    await leave(a);
    expect((await book({ slot: 1, ...win(1, 30) })).status).toBe('BOOKED');
  });

  it('lists booked windows for the timeline without personal data', async () => {
    await book({ slot: 1, ...win(4, 60) });
    const list = await parking.getSchedule();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slot: 1, status: 'BOOKED' });
    expect(list[0].name).toBeUndefined();
    expect(new Date(list[0].startAt) - new Date(list[0].blockedFrom)).toBe(5 * 60000);
  });
});

describe('rule 3: the gate checks the clock', () => {
  it('denies entry before start - 5 min, lets the car in after that', async () => {
    const b = await book(win(2, 60)); // starts 29 min from now
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'TOO_EARLY' });
    travel(23); // 6 min before start
    expect((await parking.handleScan(b.qrToken, SIM)).reason).toBe('TOO_EARLY');
    travel(2); // 4 min before start
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
  });

  it('runs the full entry -> exit cycle and rejects a replay', async () => {
    const b = await book({ slot: 1 });
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
    expect((await Booking.findById(b.id)).pendingAction).toBe('ENTRY');
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'IGNORED', reason: 'ACTION_PENDING' });

    await parking.handleGateEvent('ENTRY_DONE', SIM);
    let doc = await Booking.findById(b.id);
    expect(doc.status).toBe('INSIDE');
    expect(doc.entryAt).toBeInstanceOf(Date);

    await parking.handleSlotEvent(1, true, 5, SIM);
    expect(await slotStatus(1)).toBe('OCCUPIED');
    await parking.handleSlotEvent(1, false, 15, SIM);

    doc = await leave(b);
    expect(doc.status).toBe('COMPLETED');
    expect(doc.extraAmount).toBe(0);
    expect(await slotStatus(1)).toBe('AVAILABLE');
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'ALREADY_USED' });
  });

  it('expires a booking that was never used by its end time', async () => {
    const b = await book({ slot: 2, ...win(0, 30) });
    expect(await parking.tick()).toBe(0);
    travel(30);
    expect(await parking.tick()).toBe(1);
    expect((await Booking.findById(b.id)).status).toBe('EXPIRED');
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'BOOKING_EXPIRED' });
    expect(await slotStatus(2)).toBe('AVAILABLE');
  });

  it('does not expire a booking that is mid-gate or inside', async () => {
    const b = await book(win(0, 30));
    await parking.handleScan(b.qrToken, SIM);
    travel(40);
    expect(await parking.tick()).toBe(0);
    await parking.handleGateEvent('ENTRY_DONE', SIM);
    expect(await parking.tick()).toBe(0);
    expect((await Booking.findById(b.id)).status).toBe('INSIDE');
  });

  it('denies entry while the previous car is still in the slot', async () => {
    const a = await book({ slot: 1, ...win(0, 30), mobile: '9000000001' });
    await enter(a);
    await parking.handleSlotEvent(1, true, 5, SIM);
    const b = await book({ slot: 2, ...win(0, 30), mobile: '9000000002' });
    // Force b onto slot 1 at the same time, as if a was overstaying into b's window.
    await Booking.updateOne({ _id: b.id }, { slot: 1 });
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'SLOT_NOT_FREE' });
  });

  it('cancel before the start refunds; after the start it is refused', async () => {
    const b = await book(win(2, 60));
    const c = await parking.cancelBooking(b.id);
    expect(c).toMatchObject({ status: 'CANCELLED', refundAmount: 100, totalPaid: 0 });
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ reason: 'BOOKING_CANCELLED' });

    const d = await book({ ...win(0, 60), mobile: '9000000003' }); // already started
    await expect(parking.cancelBooking(d.id)).rejects.toMatchObject({ status: 409, code: 'CANNOT_CANCEL' });
  });

  it('a gate action the gate never finishes is cleared after PENDING_TIMEOUT_SEC', async () => {
    const b = await book();
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
    await parking.tick();
    expect((await Booking.findById(b.id)).pendingAction).toBe('ENTRY'); // not yet
    await Booking.updateOne({ _id: b.id }, { $set: { pendingAt: new Date(Date.now() - (config.pendingTimeoutSec + 1) * 1000) } });
    await parking.tick();
    expect(await Booking.findById(b.id)).toMatchObject({ status: 'BOOKED', pendingAction: null });
    expect(await EventLog.countDocuments({ type: 'GATE_ACTION_EXPIRED' })).toBe(1);
  });

  it('gate TIMEOUT clears the pending action so the QR works again', async () => {
    const b = await book();
    await parking.handleScan(b.qrToken, SIM);
    expect((await parking.handleGateEvent('TIMEOUT', SIM)).cleared).toBe(1);
    const doc = await Booking.findById(b.id);
    expect(doc).toMatchObject({ status: 'BOOKED', pendingAction: null });
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
  });

  it('denies a tampered token and logs it', async () => {
    const b = await book();
    expect(await parking.handleScan(`${b.qrToken.slice(0, -4)}AAAA`, SIM)).toMatchObject({ result: 'DENIED', reason: 'INVALID_QR' });
    expect(await EventLog.countDocuments({ type: 'SCAN_DENIED', 'payload.reason': 'INVALID_QR' })).toBe(1);
  });

  it('ignores the same QR within SCAN_DEBOUNCE_SEC', async () => {
    config.scanDebounceSec = 4;
    const b = await book(win(2, 60));
    expect((await parking.handleScan(b.qrToken, SIM)).reason).toBe('TOO_EARLY');
    expect((await parking.handleScan(b.qrToken, SIM)).reason).toBe('DEBOUNCED');
  });

  it('ignores an exit scan right after entry (MIN_STAY_SEC)', async () => {
    config.minStaySec = 15;
    const b = await book();
    await enter(b);
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'IGNORED', reason: 'TOO_SOON_AFTER_ENTRY' });
  });

  it('STRICT_EXIT_CHECK denies exit while the booked slot still reads occupied', async () => {
    config.strictExitCheck = true;
    const b = await book({ slot: 1 });
    await enter(b);
    await parking.handleSlotEvent(1, true, 5, SIM);
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'SLOT_STILL_OCCUPIED' });
    await parking.handleSlotEvent(1, false, 15, SIM);
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('EXIT');
  });

  it('denies real (non-simulator) scans while the gate hardware is offline', async () => {
    const b = await book();
    expect(await parking.handleScan(b.qrToken, { source: 'gateway' })).toMatchObject({ result: 'DENIED', reason: 'GATE_OFFLINE' });
    expect((await Booking.findById(b.id)).pendingAction).toBeNull();
  });

  it('logs a direction mismatch and a crossing without a scan', async () => {
    const b = await book();
    await parking.handleScan(b.qrToken, SIM); // pending ENTRY
    expect(await parking.handleGateEvent('EXIT_DONE', SIM)).toMatchObject({ ok: false, reason: 'DIRECTION_MISMATCH' });
    expect((await Booking.findById(b.id)).pendingAction).toBeNull();
    expect(await parking.handleGateEvent('ENTRY_DONE', SIM)).toMatchObject({ ok: false, reason: 'NO_PENDING_ACTION' });
    expect(await EventLog.countDocuments({ type: 'UNEXPECTED_ENTRY' })).toBe(1);
  });
});

describe('rule 4: overstay', () => {
  it('is free within 5 minutes after the end', async () => {
    const b = await book(win(0, 30)); // now = start + 1 min, end = start + 30
    await enter(b);
    travel(33); // end + 4 min
    expect((await leave(b)).extraAmount).toBe(0);
  });

  it('charges Rs 25 per started 15 minutes after the end', async () => {
    const b = await book(win(0, 30));
    await enter(b);
    travel(36); // end + 7 min -> 1 block
    const doc = await leave(b);
    expect(doc).toMatchObject({ extraAmount: 25, overstayMin: 7 });
    expect((await parking.getBooking(b.id)).totalPaid).toBe(75);
    expect(await parking.revenueTotal()).toBe(75);
    expect(await EventLog.countDocuments({ type: 'OVERSTAY_CHARGED' })).toBe(1);
  });

  it('two blocks after 16 minutes', async () => {
    const b = await book(win(0, 30));
    await enter(b);
    travel(45); // end + 16 min
    expect((await leave(b)).extraAmount).toBe(50);
  });
});

describe('rule 5: slot status = sensor + clock', () => {
  it('AVAILABLE before the window, RESERVED from start - 5 min, OCCUPIED with the car in it', async () => {
    const b = await book({ slot: 2, ...win(2, 60) });
    expect(await slotStatus(2)).toBe('AVAILABLE');
    const slots = await parking.getSlots();
    expect(slots[1].next.startAt).toEqual(new Date(b.startAt));

    travel(25); // 4 min before start
    await parking.tick();
    expect(await slotStatus(2)).toBe('RESERVED');
    await enter(b);
    await parking.handleSlotEvent(2, true, 5, SIM);
    expect(await slotStatus(2)).toBe('OCCUPIED');
  });

  it('flags a car in the wrong slot, sounds the buzzer, and recovers', async () => {
    const b = await book({ slot: 1 });
    await enter(b);
    await parking.handleSlotEvent(2, true, 6, SIM);
    expect(await slotStatus(2)).toBe('WRONG_SLOT');
    expect(gateway.getStatus().buzzer).toBe(true);
    expect(await EventLog.countDocuments({ type: 'WRONG_SLOT', 'payload.correctSlot': 1 })).toBe(1);

    await parking.handleSlotEvent(2, false, 15, SIM);
    expect(await slotStatus(2)).toBe('AVAILABLE');
    expect(gateway.getStatus().buzzer).toBe(false);
    await parking.handleSlotEvent(1, true, 6, SIM);
    expect(await slotStatus(1)).toBe('OCCUPIED');
  });

  it('a wrong-slot car on a reserved slot returns it to RESERVED when it leaves', async () => {
    const other = await book({ slot: 2, mobile: '9000000002' });
    const b = await book({ slot: 1 });
    await enter(b);
    await parking.handleSlotEvent(2, true, 6, SIM);
    expect(await slotStatus(2)).toBe('WRONG_SLOT');
    await parking.handleSlotEvent(2, false, 15, SIM);
    expect(await slotStatus(2)).toBe('RESERVED');
    expect(String((await Slot.findOne({ number: 2 })).currentBooking)).toBe(other.id);
  });

  it('a car seen while nobody is inside is OCCUPIED (admin log), not a wrong slot', async () => {
    await parking.handleSlotEvent(1, true, 6, SIM);
    expect(await slotStatus(1)).toBe('OCCUPIED');
    expect(gateway.getStatus().buzzer).toBe(false);
    expect(await EventLog.countDocuments({ type: 'WRONG_SLOT' })).toBe(0);
    expect(await EventLog.countDocuments({ type: 'UNKNOWN_CAR', 'payload.slot': 1 })).toBe(1);
  });

  it('no wrong-slot alarm after an exit while the sensor still reads the car', async () => {
    const b = await book({ slot: 2 });
    await enter(b);
    await parking.handleSlotEvent(1, true, 6, SIM); // parked in the wrong slot
    expect(await slotStatus(1)).toBe('WRONG_SLOT');
    travel(1);
    const done = await leave(b); // drives out without the slot sensor clearing first
    expect(done.status).toBe('COMPLETED');
    expect(await slotStatus(1)).toBe('OCCUPIED');
    expect(gateway.getStatus().buzzer).toBe(false);
    await parking.handleSlotEvent(1, false, 80, SIM);
    expect(await slotStatus(1)).toBe('AVAILABLE');
  });

  it('a car that scanned to exit is not counted as missing from its slot', async () => {
    const b = await book({ slot: 1 });
    await enter(b);
    travel(1);
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('EXIT');
    await parking.handleSlotEvent(2, true, 6, SIM); // e.g. a sensor glitch on slot 2 while it leaves
    expect(await slotStatus(2)).toBe('OCCUPIED');
  });

  it('admin buzzer silence holds until the wrong slot clears', async () => {
    await enter(await book({ slot: 2 }));
    await parking.handleSlotEvent(1, true, 6, SIM);
    expect(gateway.getStatus().buzzer).toBe(true);
    await parking.adminBuzzerOff();
    expect(gateway.getStatus().buzzer).toBe(false);
    await parking.handleSlotEvent(2, false, 15, SIM); // unrelated event must not re-arm it
    expect(gateway.getStatus().buzzer).toBe(false);
    await parking.handleSlotEvent(1, false, 15, SIM);
    await parking.handleSlotEvent(1, true, 6, SIM); // a new wrong-slot condition sounds again
    expect(gateway.getStatus().buzzer).toBe(true);
  });

  it('rejects an invalid slot number', async () => {
    await expect(parking.handleSlotEvent(3, true, 5, SIM)).rejects.toMatchObject({ status: 400 });
  });
});

describe('demo clock', () => {
  it('jumping forward expires bookings and refreshes slots', async () => {
    const b = await book({ slot: 1, ...win(0, 30) });
    expect(await slotStatus(1)).toBe('RESERVED');
    const info = await parking.adminClock({ advanceMin: 60 });
    expect(info.offsetMs).toBeGreaterThan(45 * 60000); // 60 min on top of the test pin offset
    expect((await Booking.findById(b.id)).status).toBe('EXPIRED');
    expect(await slotStatus(1)).toBe('AVAILABLE');
    expect((await parking.adminClock({ reset: true })).offsetMs).toBe(0);
  });

  it('refuses a bad step', async () => {
    await expect(parking.adminClock({ advanceMin: -5 })).rejects.toMatchObject({ status: 400 });
  });
});

// Edge cases found in the logic review (13 Dec 2026).
describe('edge cases', () => {
  it('one car at a time: a second scan while the gate is busy is told to wait', async () => {
    const a = await book({ slot: 1 });
    const b = await book({ slot: 2, mobile: '9000000002' });
    expect((await parking.handleScan(a.qrToken, SIM)).result).toBe('ENTRY');
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'GATE_BUSY' });
    expect((await Booking.findById(b.id)).pendingAction).toBe(null);
    await parking.handleGateEvent('ENTRY_DONE', SIM);
    expect((await Booking.findById(a.id)).status).toBe('INSIDE'); // the right car is marked inside
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
  });

  it('gate refused by the ESP32 clears the pending action', async () => {
    const a = await book();
    await parking.handleScan(a.qrToken, SIM);
    expect((await parking.handleGateEvent('REFUSED', SIM)).cleared).toBe(1);
    expect((await Booking.findById(a.id)).pendingAction).toBe(null);
    expect(await EventLog.countDocuments({ type: 'GATE_REFUSED' })).toBe(1);
  });

  it('minimum stay uses real time, so a demo clock reset never traps a car inside', async () => {
    const a = await book({ ...win(0, 120) });
    travel(60);
    await enter(a); // entered on the demo clock, one hour ahead
    travel(-60); // admin pressed Reset
    config.minStaySec = 15;
    await Booking.updateOne({ _id: a.id }, { $set: { entryRealAt: new Date(Date.now() - 20000) } });
    expect((await parking.handleScan(a.qrToken, SIM)).result).toBe('EXIT');
  });

  it('a car already sitting in a slot does not become a wrong slot when another car comes in', async () => {
    await parking.handleSlotEvent(2, true, 6, SIM); // unknown car / stuck sensor
    expect(await slotStatus(2)).toBe('OCCUPIED');
    await enter(await book({ slot: 1 })); // this car is now "unparked" while it drives to slot 1
    await parking.tick();
    expect(await slotStatus(2)).toBe('OCCUPIED');
    expect(gateway.getStatus().buzzer).toBe(false);
  });

  it('an overstaying car blocks new bookings for at least one more overstay block', async () => {
    const a = await book({ slot: 1, ...win(0, 30) });
    await enter(a);
    travel(40); // 11 min past the end, still inside
    await expect(book({ slot: 1, ...win(2, 30) })).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
    expect((await book({ slot: 1, ...win(3, 30) })).status).toBe('BOOKED');
  });

  it('refunds a booking that expired because the previous car never left', async () => {
    const a = await book({ slot: 1, ...win(0, 30) });
    const b = await book({ slot: 1, ...win(3, 30), mobile: '9000000002' });
    await enter(a);
    travel(49); // b's window is open, a is still inside
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'SLOT_NOT_FREE' });
    travel(30); // b's end has passed
    await parking.tick();
    expect(await Booking.findById(b.id)).toMatchObject({ status: 'EXPIRED', refundAmount: 50 });
  });

  it('bills overstay at the exit scan, the amount the kiosk announced', async () => {
    const a = await book({ slot: 1, ...win(0, 30) });
    await enter(a);
    travel(33); // end + 4 min: still free
    expect((await parking.handleScan(a.qrToken, SIM)).result).toBe('EXIT');
    travel(2); // the car takes a while to pass the gate: end + 6 min
    await parking.handleGateEvent('EXIT_DONE', SIM);
    expect(await Booking.findById(a.id)).toMatchObject({ status: 'COMPLETED', extraAmount: 0 });
  });

  it('admin can mark a car as exited (no exit scan) and overstay is billed', async () => {
    const a = await book({ slot: 1, ...win(0, 30) });
    await expect(parking.adminCompleteBooking(a.id)).rejects.toMatchObject({ code: 'NOT_INSIDE' });
    await enter(a);
    travel(45); // 16 min late
    const done = await parking.adminCompleteBooking(a.id);
    expect(done).toMatchObject({ status: 'COMPLETED', extraAmount: 50 });
    expect(await slotStatus(1)).toBe('AVAILABLE');
    expect(await EventLog.countDocuments({ type: 'ADMIN_MARKED_EXITED' })).toBe(1);
  });

  it('shows a started-but-unused booking as next while the previous car overstays', async () => {
    const a = await book({ slot: 1, ...win(0, 30) });
    const b = await book({ slot: 1, ...win(3, 30), mobile: '9000000002' });
    await enter(a);
    travel(49);
    const slots = await parking.getSlots();
    expect(slots[0].next?.startAt).toEqual(new Date(b.startAt));
  });
});
