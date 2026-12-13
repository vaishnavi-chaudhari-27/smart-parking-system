// Pure unit tests (no database): QR token, billing, overlap rule, validation.
import { describe, it, expect } from 'vitest';
import { createToken, verifyToken, newNonce } from '../src/services/qrToken.js';
import { bookingPrice, overstayCharge, overstayMinutes } from '../src/services/billing.js';
import { overlaps } from '../src/services/parking.js';
import { validateBookingInput, normalizeMobile, firstName, maskVehicle } from '../src/services/validate.js';

const SECRET = 'test-secret-1234567890';
const ID = '6b1e65ccbb18341cee7640c9';

describe('QR token', () => {
  it('round-trips a valid token', () => {
    const nonce = newNonce();
    const token = createToken(ID, nonce, SECRET);
    expect(token.split('.')).toHaveLength(3);
    expect(verifyToken(token, SECRET)).toEqual({ bookingId: ID, nonce });
  });

  it('contains no personal data, only id.nonce.hmac', () => {
    const token = createToken(ID, 'abc', SECRET);
    expect(token.startsWith(`${ID}.abc.`)).toBe(true);
  });

  it('rejects a tampered signature, booking id or nonce', () => {
    const token = createToken(ID, 'nonce1', SECRET);
    const [id, nonce, mac] = token.split('.');
    expect(verifyToken(`${id}.${nonce}.${mac.slice(0, -2)}xx`, SECRET)).toBeNull();
    expect(verifyToken(`6b1e65ccbb18341cee7640ca.${nonce}.${mac}`, SECRET)).toBeNull();
    expect(verifyToken(`${id}.nonce2.${mac}`, SECRET)).toBeNull();
  });

  it('rejects a token signed with another secret', () => {
    expect(verifyToken(createToken(ID, 'n', 'other-secret'), SECRET)).toBeNull();
  });

  it('rejects malformed input', () => {
    for (const bad of [undefined, null, 42, '', 'a.b', 'a.b.c.d', '..', 'x'.repeat(500)]) {
      expect(verifyToken(bad, SECRET)).toBeNull();
    }
  });

  it('generates different nonces', () => {
    expect(newNonce()).not.toEqual(newNonce());
  });
});

describe('billing', () => {
  const rules = { ratePerHour: 100, bufferMin: 5, blockMin: 15 };
  const end = new Date('2026-12-13T11:30:00Z');
  const at = (min) => new Date(end.getTime() + min * 60000);

  it('prices a window by its length (Rs 25 per 15 minutes at Rs 100/hour)', () => {
    expect(bookingPrice(90, 100)).toBe(150);
    expect(bookingPrice(30, 100)).toBe(50);
    expect(bookingPrice(15, 100)).toBe(25);
  });

  it('charges nothing for leaving within the 5-minute grace', () => {
    expect(overstayCharge(end, at(-20), rules)).toBe(0);
    expect(overstayCharge(end, at(0), rules)).toBe(0);
    expect(overstayCharge(end, at(5), rules)).toBe(0);
  });

  it('charges every started 15-minute block after the end once the grace is over', () => {
    expect(overstayCharge(end, at(6), rules)).toBe(25);
    expect(overstayCharge(end, at(15), rules)).toBe(25);
    expect(overstayCharge(end, at(16), rules)).toBe(50);
    expect(overstayCharge(end, at(61), rules)).toBe(125);
  });

  it('counts overstay minutes', () => {
    expect(overstayMinutes(end, at(-3))).toBe(0);
    expect(overstayMinutes(end, at(7.2))).toBe(7);
  });
});

describe('overlap rule', () => {
  it('two windows overlap only if each starts before the other ends', () => {
    expect(overlaps(0, 10, 5, 15)).toBe(true);
    expect(overlaps(5, 15, 0, 10)).toBe(true);
    expect(overlaps(0, 10, 10, 20)).toBe(false); // touching is fine
    expect(overlaps(0, 10, 2, 3)).toBe(true);
  });
});

describe('validation', () => {
  const rules = { stepMin: 15, minBookingMin: 30, maxBookingHours: 12, maxDaysAhead: 7 };
  const now = new Date('2026-12-13T04:31:00Z'); // 10:01 IST
  const t = (iso) => new Date(iso).toISOString();
  const valid = {
    name: '  Rahul   Sharma ', mobile: '+91 98765-43210', email: 'Rahul@Example.com', vehicleNo: 'mh 12 ab-1234', slot: '1',
    payMethod: 'card', startAt: t('2026-12-13T04:30:00Z'), endAt: t('2026-12-13T06:00:00Z'),
  };
  const fieldsOf = (body) => {
    try {
      validateBookingInput(body, rules, now);
      return [];
    } catch (err) {
      expect(err.status).toBe(400);
      return Object.keys(err.fields).sort();
    }
  };

  it('cleans valid input and works out the length', () => {
    const out = validateBookingInput(valid, rules, now);
    expect(out).toMatchObject({
      name: 'Rahul Sharma', mobile: '9876543210', email: 'rahul@example.com', vehicleNo: 'MH12AB1234', slot: 1, payMethod: 'CARD', minutes: 90,
    });
  });

  it('reports every invalid personal field', () => {
    expect(fieldsOf({ ...valid, name: 'R', mobile: '12345', email: 'no', vehicleNo: '#', slot: 3, payMethod: 'cash' }))
      .toEqual(['email', 'mobile', 'name', 'payMethod', 'slot', 'vehicleNo']);
  });

  it('accepts the current 15-minute step as "start now"', () => {
    expect(fieldsOf(valid)).toEqual([]);
  });

  it('rejects times off the 15-minute grid, in the past, or too far ahead', () => {
    expect(fieldsOf({ ...valid, startAt: t('2026-12-13T04:40:00Z') })).toEqual(['startAt']);
    expect(fieldsOf({ ...valid, startAt: t('2026-12-13T04:15:00Z') })).toEqual(['startAt']);
    expect(fieldsOf({ ...valid, startAt: t('2026-12-21T04:30:00Z'), endAt: t('2026-12-21T05:30:00Z') })).toEqual(['startAt']);
    expect(fieldsOf({ ...valid, startAt: 'tomorrow' })).toEqual(['startAt']);
  });

  it('rejects windows that are too short or too long', () => {
    expect(fieldsOf({ ...valid, endAt: t('2026-12-13T04:45:00Z') })).toEqual(['endAt']);
    expect(fieldsOf({ ...valid, endAt: t('2026-12-13T04:30:00Z') })).toEqual(['endAt']);
    expect(fieldsOf({ ...valid, endAt: t('2026-12-13T16:45:00Z') })).toEqual(['endAt']);
  });
  it('normalizes mobile numbers', () => {
    expect(normalizeMobile('919876543210')).toBe('9876543210');
    expect(normalizeMobile('98765 43210')).toBe('9876543210');
  });

  it('builds kiosk-safe names and plates', () => {
    expect(firstName('Rahul Sharma')).toBe('Rahul');
    expect(firstName('')).toBe('Guest');
    expect(maskVehicle('MH12AB1234')).toBe('MH12****34');
  });
});
