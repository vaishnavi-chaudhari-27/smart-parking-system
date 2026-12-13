// Pure unit tests (no database): QR token, billing, validation helpers.
import { describe, it, expect } from 'vitest';
import { createToken, verifyToken, newNonce } from '../src/services/qrToken.js';
import { computeAmount, paidUntil } from '../src/services/billing.js';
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
  it('charges hours x rate with a minimum of 1 hour', () => {
    expect(computeAmount(2, 100)).toBe(200);
    expect(computeAmount(1, 100)).toBe(100);
    expect(computeAmount(0, 100)).toBe(100);
  });

  it('computes paid-until from entry time', () => {
    const entry = new Date('2026-12-13T10:00:00Z');
    expect(paidUntil(entry, 2, 60).toISOString()).toBe('2026-12-13T12:00:00.000Z');
    expect(paidUntil(entry, 2, 1).toISOString()).toBe('2026-12-13T10:02:00.000Z'); // demo mode
    expect(paidUntil(null, 2, 60)).toBeNull();
  });
});

describe('validation helpers', () => {
  const valid = { name: '  Rahul   Sharma ', mobile: '+91 98765-43210', email: 'Rahul@Example.com', vehicleNo: 'mh 12 ab-1234', slot: '1', hours: '2' };

  it('cleans valid input', () => {
    expect(validateBookingInput(valid, { maxHours: 24 })).toEqual({
      name: 'Rahul Sharma', mobile: '9876543210', email: 'rahul@example.com', vehicleNo: 'MH12AB1234', slot: 1, hours: 2,
    });
  });

  it('reports every invalid field', () => {
    try {
      validateBookingInput({ name: 'R', mobile: '12345', email: 'no', vehicleNo: '#', slot: 3, hours: 1.5 }, { maxHours: 24 });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.status).toBe(400);
      expect(Object.keys(err.fields).sort()).toEqual(['email', 'hours', 'mobile', 'name', 'slot', 'vehicleNo']);
    }
  });

  it('rejects hours above the maximum', () => {
    expect(() => validateBookingInput({ ...valid, hours: 25 }, { maxHours: 24 })).toThrow();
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
