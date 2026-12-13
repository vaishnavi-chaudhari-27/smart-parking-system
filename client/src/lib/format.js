// Display helpers and status metadata shared by all pages.

export const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export const shortId = (id) => String(id || '').slice(-6).toUpperCase();

export function formatClock(date) {
  if (!date) return '—';
  return new Date(date).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(date) {
  if (!date) return '—';
  return new Date(date).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// 3725000 -> "1:02:05", 65000 -> "01:05"
export function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatDuration(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

// All booking times are shown in the car park's time zone (from /api/config).
const TZ = 'Asia/Kolkata';

// "10:30 am"
export function formatTime(date) {
  if (!date) return '—';
  return new Date(date).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
}

// "Sat, 13 Dec"
export function formatDay(date) {
  return new Date(date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
}

// "Today" / "Tomorrow" / "Mon, 15 Dec", relative to `now`.
export function dayLabel(date, now) {
  const key = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
  if (key(date) === key(now)) return 'Today';
  if (key(date) === key(new Date(now).getTime() + 86400000)) return 'Tomorrow';
  return formatDay(date);
}

// "Today, 10:00 am – 11:30 am"
export function formatWindow(startAt, endAt, now = Date.now()) {
  return `${dayLabel(startAt, now)}, ${formatTime(startAt)} – ${formatTime(endAt)}`;
}

// 90 -> "1 h 30 min"
export function minutesLabel(mins) {
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
}

// Same overlap rule as the server: two windows clash when each starts before the other ends.
export const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

export const SLOT_META = {
  AVAILABLE: { label: 'Available', tone: 'green', icon: 'check' },
  RESERVED: { label: 'Reserved', tone: 'amber', icon: 'clock' },
  OCCUPIED: { label: 'Occupied', tone: 'red', icon: 'car' },
  WRONG_SLOT: { label: 'Wrong slot', tone: 'magenta', icon: 'alert' },
};

export const BOOKING_META = {
  BOOKED: { label: 'Booked', tone: 'amber' },
  INSIDE: { label: 'Parked inside', tone: 'blue' },
  COMPLETED: { label: 'Completed', tone: 'green' },
  EXPIRED: { label: 'Expired', tone: 'gray' },
  CANCELLED: { label: 'Cancelled', tone: 'gray' },
};

// Live estimate of the overstay charge, same formula as server/src/services/billing.js:
// free until end + buffer, then ₹ per started block, counted from the end time.
export function overstayEstimate(endAt, nowMs, { ratePerHour, bufferMin, overstayBlockMin }) {
  const late = (nowMs - new Date(endAt).getTime()) / 60000;
  if (late <= bufferMin) return 0;
  return Math.round(((Math.ceil(late / overstayBlockMin) * overstayBlockMin) / 60) * ratePerHour);
}
