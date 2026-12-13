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

export const PAY_METHODS = ['UPI', 'CARD', 'WALLET'];

// Validates the booking form + time window. `now` is a Date (the server clock).
// Times are ISO strings; start/end must be on the step grid (e.g. :00 :15 :30 :45).
export function validateBookingInput(body, rules, now) {
  const { stepMin, minBookingMin, maxBookingHours, maxDaysAhead } = rules;
  const errors = {};
  const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ');
  const mobile = normalizeMobile(body?.mobile);
  const email = String(body?.email ?? '').trim().toLowerCase();
  const vehicleNo = String(body?.vehicleNo ?? '').toUpperCase().replace(/[\s-]/g, '');
  const slot = Number(body?.slot);
  const payMethod = String(body?.payMethod ?? 'UPI').toUpperCase();
  const startAt = new Date(body?.startAt ?? NaN);
  const endAt = new Date(body?.endAt ?? NaN);

  if (name.length < 2 || name.length > 60) errors.name = 'Name must be 2-60 characters.';
  if (!MOBILE_RE.test(mobile)) errors.mobile = 'Enter a valid 10-digit mobile number.';
  if (!EMAIL_RE.test(email) || email.length > 100) errors.email = 'Enter a valid email address.';
  if (!VEHICLE_RE.test(vehicleNo)) errors.vehicleNo = 'Enter a valid vehicle number (e.g. MH12AB1234).';
  if (![1, 2].includes(slot)) errors.slot = 'Slot must be 1 or 2.';
  if (!PAY_METHODS.includes(payMethod)) errors.payMethod = 'Choose UPI, card or wallet.';

  const stepMs = stepMin * 60 * 1000;
  const onGrid = (d) => d.getTime() % stepMs === 0;
  if (Number.isNaN(startAt.getTime()) || !onGrid(startAt)) {
    errors.startAt = `Choose a start time on a ${stepMin}-minute step.`;
  } else {
    const currentStep = Math.floor(now.getTime() / stepMs) * stepMs; // "now" = the current 15-min step
    if (startAt.getTime() < currentStep) errors.startAt = 'The start time has already passed.';
    else if (startAt.getTime() > now.getTime() + maxDaysAhead * 24 * 3600 * 1000) {
      errors.startAt = `Bookings can be made up to ${maxDaysAhead} days ahead.`;
    }
  }
  if (Number.isNaN(endAt.getTime()) || !onGrid(endAt)) {
    errors.endAt = `Choose an end time on a ${stepMin}-minute step.`;
  } else if (!errors.startAt) {
    const minutes = (endAt - startAt) / 60000;
    if (minutes < minBookingMin) errors.endAt = `The booking must be at least ${minBookingMin} minutes.`;
    else if (minutes > maxBookingHours * 60) errors.endAt = `The booking can be at most ${maxBookingHours} hours.`;
  }

  if (Object.keys(errors).length) {
    const err = new AppError(400, 'VALIDATION_FAILED', 'Please correct the highlighted fields.');
    err.fields = errors;
    throw err;
  }
  return { name, mobile, email, vehicleNo, slot, payMethod, startAt, endAt, minutes: (endAt - startAt) / 60000 };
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
