// Booking / slot state machine, called directly (same functions the gateway and simulator use).
import { describe, it, expect } from 'vitest';
import { useTestDb, bookingInput } from './helpers.js';
import { config } from '../src/config.js';
import { Booking } from '../src/models/Booking.js';
import { Slot } from '../src/models/Slot.js';
import { EventLog } from '../src/models/EventLog.js';
import * as parking from '../src/services/parking.js';
import * as gateway from '../src/services/gateway.js';

useTestDb();

const SIM = { source: 'sim' };

async function paidBooking(overrides) {
  const b = await parking.createBooking(bookingInput(overrides));
  return parking.payBooking(b.id);
}

async function slotStatus(n) {
  return (await Slot.findOne({ number: n })).status;
}

async function enter(b) {
  expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
  expect((await parking.handleGateEvent('ENTRY_DONE', SIM)).ok).toBe(true);
}

describe('booking and payment', () => {
  it('reserves the slot and prices the booking', async () => {
    const b = await parking.createBooking(bookingInput({ slot: 2, hours: 3 }));
    expect(b.status).toBe('RESERVED');
    expect(b.amount).toBe(3 * config.ratePerHour);
    expect(b.qrToken).toBeNull(); // no QR before payment
    expect(await slotStatus(2)).toBe('RESERVED');
  });

  it('rejects a second booking for a taken slot', async () => {
    await parking.createBooking(bookingInput({ slot: 1 }));
    await expect(parking.createBooking(bookingInput({ slot: 1 }))).rejects.toMatchObject({ status: 409, code: 'SLOT_UNAVAILABLE' });
  });

  it('only one of two simultaneous bookings for the same slot wins', async () => {
    const results = await Promise.allSettled([
      parking.createBooking(bookingInput({ slot: 1 })),
      parking.createBooking(bookingInput({ slot: 1 })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await Booking.countDocuments()).toBe(1);
  });

  it('shows the QR only after payment, and paying twice is harmless', async () => {
    const b = await parking.createBooking(bookingInput());
    const paid = await parking.payBooking(b.id);
    expect(paid.paid).toBe(true);
    expect(paid.qrToken).toMatch(/^[a-f0-9]{24}\.[\w-]+\.[\w-]+$/);
    expect(paid.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await parking.payBooking(b.id)).qrToken).toBe(paid.qrToken);
  });

  it('refuses payment after the reservation hold has passed', async () => {
    const b = await parking.createBooking(bookingInput());
    await Booking.updateOne({ _id: b.id }, { validUntil: new Date(Date.now() - 1000) });
    await expect(parking.payBooking(b.id)).rejects.toMatchObject({ status: 410 });
  });
});

describe('QR scans and the gate', () => {
  it('denies an unpaid booking', async () => {
    const b = await parking.createBooking(bookingInput());
    const r = await parking.handleScan(parking.tokenFor(await Booking.findById(b.id)), SIM);
    expect(r).toMatchObject({ result: 'DENIED', reason: 'NOT_PAID' });
  });

  it('denies a tampered token and logs it', async () => {
    const b = await paidBooking();
    const r = await parking.handleScan(`${b.qrToken.slice(0, -4)}AAAA`, SIM);
    expect(r).toMatchObject({ result: 'DENIED', reason: 'INVALID_QR' });
    expect(await EventLog.countDocuments({ type: 'SCAN_DENIED', 'payload.reason': 'INVALID_QR' })).toBe(1);
  });

  it('runs the full entry -> exit cycle and rejects a replay', async () => {
    const b = await paidBooking({ slot: 1 });

    const entry = await parking.handleScan(b.qrToken, SIM);
    expect(entry.result).toBe('ENTRY');
    expect((await Booking.findById(b.id)).pendingAction).toBe('ENTRY');

    // A second scan while the gate action is pending is ignored.
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'IGNORED', reason: 'ACTION_PENDING' });

    await parking.handleGateEvent('ENTRY_DONE', SIM);
    let doc = await Booking.findById(b.id);
    expect(doc.status).toBe('INSIDE');
    expect(doc.pendingAction).toBeNull();
    expect(doc.entryAt).toBeInstanceOf(Date);

    await parking.handleSlotEvent(1, true, 5, SIM);
    expect(await slotStatus(1)).toBe('OCCUPIED');
    await parking.handleSlotEvent(1, false, 15, SIM);

    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('EXIT');
    await parking.handleGateEvent('EXIT_DONE', SIM);
    doc = await Booking.findById(b.id);
    expect(doc.status).toBe('COMPLETED');
    expect(doc.exitAt).toBeInstanceOf(Date);
    expect(await slotStatus(1)).toBe('AVAILABLE');

    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'ALREADY_USED' });
  });

  it('gate TIMEOUT clears the pending action so the QR works again', async () => {
    const b = await paidBooking();
    await parking.handleScan(b.qrToken, SIM);
    const r = await parking.handleGateEvent('TIMEOUT', SIM);
    expect(r.cleared).toBe(1);
    const doc = await Booking.findById(b.id);
    expect(doc.status).toBe('RESERVED');
    expect(doc.pendingAction).toBeNull();
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('ENTRY');
  });

  it('ignores the same QR within SCAN_DEBOUNCE_SEC', async () => {
    config.scanDebounceSec = 4;
    const b = await parking.createBooking(bookingInput());
    const token = parking.tokenFor(await Booking.findById(b.id));
    expect((await parking.handleScan(token, SIM)).reason).toBe('NOT_PAID');
    expect((await parking.handleScan(token, SIM)).reason).toBe('DEBOUNCED');
  });

  it('ignores an exit scan right after entry (MIN_STAY_SEC)', async () => {
    config.minStaySec = 15;
    const b = await paidBooking();
    await enter(b);
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'IGNORED', reason: 'TOO_SOON_AFTER_ENTRY' });
  });

  it('STRICT_EXIT_CHECK denies exit while the booked slot still reads occupied', async () => {
    config.strictExitCheck = true;
    const b = await paidBooking({ slot: 1 });
    await enter(b);
    await parking.handleSlotEvent(1, true, 5, SIM);
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'SLOT_STILL_OCCUPIED' });
    await parking.handleSlotEvent(1, false, 15, SIM);
    expect((await parking.handleScan(b.qrToken, SIM)).result).toBe('EXIT');
  });

  it('denies real (non-simulator) scans while the gate hardware is offline', async () => {
    const b = await paidBooking();
    const r = await parking.handleScan(b.qrToken, { source: 'gateway' });
    expect(r).toMatchObject({ result: 'DENIED', reason: 'GATE_OFFLINE' });
    expect((await Booking.findById(b.id)).pendingAction).toBeNull();
  });

  it('logs a direction mismatch and clears the pending action', async () => {
    const b = await paidBooking();
    await parking.handleScan(b.qrToken, SIM); // pending ENTRY
    const r = await parking.handleGateEvent('EXIT_DONE', SIM);
    expect(r).toMatchObject({ ok: false, reason: 'DIRECTION_MISMATCH' });
    expect((await Booking.findById(b.id)).pendingAction).toBeNull();
  });

  it('logs a crossing with no valid scan (tailgating / manual open)', async () => {
    const r = await parking.handleGateEvent('ENTRY_DONE', SIM);
    expect(r).toMatchObject({ ok: false, reason: 'NO_PENDING_ACTION' });
    expect(await EventLog.countDocuments({ type: 'UNEXPECTED_ENTRY' })).toBe(1);
  });
});

describe('slot sensors and wrong-slot detection', () => {
  it('flags a car in the wrong slot, sounds the buzzer, and recovers', async () => {
    const b = await paidBooking({ slot: 1 });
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
    const other = await parking.createBooking(bookingInput({ slot: 2, mobile: '9000000002' }));
    const b = await paidBooking({ slot: 1 });
    await enter(b);
    await parking.handleSlotEvent(2, true, 6, SIM);
    expect(await slotStatus(2)).toBe('WRONG_SLOT');
    await parking.handleSlotEvent(2, false, 15, SIM);
    expect(await slotStatus(2)).toBe('RESERVED');
    expect(String((await Slot.findOne({ number: 2 })).currentBooking)).toBe(other.id);
  });

  it('a car in a slot with nobody inside is a wrong slot', async () => {
    await parking.handleSlotEvent(1, true, 6, SIM);
    expect(await slotStatus(1)).toBe('WRONG_SLOT');
  });

  it('admin buzzer silence holds until the wrong slot clears', async () => {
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

describe('reservation expiry', () => {
  it('expires stale reservations and frees the slot', async () => {
    const b = await parking.createBooking(bookingInput({ slot: 2 }));
    await Booking.updateOne({ _id: b.id }, { validUntil: new Date(Date.now() - 1000) });
    expect(await parking.expireReservations()).toBe(1);
    expect((await Booking.findById(b.id)).status).toBe('EXPIRED');
    expect(await slotStatus(2)).toBe('AVAILABLE');
    expect((await parking.createBooking(bookingInput({ slot: 2 }))).status).toBe('RESERVED');
  });

  it('does not expire a booking that is mid-gate or already inside', async () => {
    const b = await paidBooking();
    await parking.handleScan(b.qrToken, SIM);
    await Booking.updateOne({ _id: b.id }, { validUntil: new Date(Date.now() - 1000) });
    expect(await parking.expireReservations()).toBe(0);
    await parking.handleGateEvent('ENTRY_DONE', SIM);
    expect(await parking.expireReservations()).toBe(0);
    expect((await Booking.findById(b.id)).status).toBe('INSIDE');
  });

  it('denies a scan of an expired booking', async () => {
    const b = await paidBooking();
    await Booking.updateOne({ _id: b.id }, { validUntil: new Date(Date.now() - 1000) });
    expect(await parking.handleScan(b.qrToken, SIM)).toMatchObject({ result: 'DENIED', reason: 'BOOKING_EXPIRED' });
  });
});
