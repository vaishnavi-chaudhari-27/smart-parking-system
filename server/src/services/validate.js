// Input validation for the public booking form.
// Returns the cleaned values, or throws a 400 AppError with per-field messages in err.fields.
import { AppError } from '../errors.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MOBILE_RE = /^[6-9]\d{9}$/; // Indian 10-digit mobile number
const VEHICLE_RE = /^[A-Z0-9]{4,12}$/;

export function normalizeMobile(raw) {
  let m = String(raw ?? '').replace(/[\s-]/g, '');
  if (m.startsWith('+91')) m = m.slice(3);
  else if (m.length === 12 && m.startsWith('91')) m = m.slice(2);
  return m;
}

export function validateBookingInput(body, { maxHours }) {
  const errors = {};
  const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ');
  const mobile = normalizeMobile(body?.mobile);
  const email = String(body?.email ?? '').trim().toLowerCase();
  const vehicleNo = String(body?.vehicleNo ?? '').toUpperCase().replace(/[\s-]/g, '');
  const slot = Number(body?.slot);
  const hours = Number(body?.hours);

  if (name.length < 2 || name.length > 60) errors.name = 'Name must be 2-60 characters.';
  if (!MOBILE_RE.test(mobile)) errors.mobile = 'Enter a valid 10-digit mobile number.';
  if (!EMAIL_RE.test(email) || email.length > 100) errors.email = 'Enter a valid email address.';
  if (!VEHICLE_RE.test(vehicleNo)) errors.vehicleNo = 'Enter a valid vehicle number (e.g. MH12AB1234).';
  if (![1, 2].includes(slot)) errors.slot = 'Slot must be 1 or 2.';
  if (!Number.isInteger(hours) || hours < 1 || hours > maxHours) errors.hours = `Hours must be a whole number from 1 to ${maxHours}.`;

  if (Object.keys(errors).length) {
    const err = new AppError(400, 'VALIDATION_FAILED', 'Please correct the highlighted fields.');
    err.fields = errors;
    throw err;
  }
  return { name, mobile, email, vehicleNo, slot, hours };
}

export function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'Guest';
}

// "MH12AB1234" -> "MH12****34"
export function maskVehicle(v) {
  const s = String(v || '');
  if (s.length <= 6) return s.replace(/.(?=.{2})/g, '*');
  return s.slice(0, 4) + '*'.repeat(s.length - 6) + s.slice(-2);
}
