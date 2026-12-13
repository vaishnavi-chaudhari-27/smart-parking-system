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

export const SLOT_META = {
  AVAILABLE: { label: 'Available', tone: 'green', icon: 'check' },
  RESERVED: { label: 'Reserved', tone: 'amber', icon: 'clock' },
  OCCUPIED: { label: 'Occupied', tone: 'red', icon: 'car' },
  WRONG_SLOT: { label: 'Wrong slot', tone: 'magenta', icon: 'alert' },
};

export const BOOKING_META = {
  RESERVED: { label: 'Reserved', tone: 'amber' },
  INSIDE: { label: 'Parked inside', tone: 'blue' },
  COMPLETED: { label: 'Completed', tone: 'green' },
  EXPIRED: { label: 'Expired', tone: 'gray' },
  CANCELLED: { label: 'Cancelled', tone: 'gray' },
};

export function hoursLabel(hours, minutesPerBilledHour) {
  const h = `${hours} hour${hours === 1 ? '' : 's'}`;
  return minutesPerBilledHour && minutesPerBilledHour !== 60 ? `${h} (demo: ${hours * minutesPerBilledHour} min)` : h;
}
