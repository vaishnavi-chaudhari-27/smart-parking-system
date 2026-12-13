// The server's idea of "now". Normally the real time. In demo mode the admin can jump
// the clock forward (offset) to show expiry and overstay in seconds instead of hours.
// Everything about booking times uses now() from here, never Date.now() directly.
let offsetMs = 0;

export function now() {
  return new Date(Date.now() + offsetMs);
}

export function nowMs() {
  return Date.now() + offsetMs;
}

export function getOffsetMs() {
  return offsetMs;
}

export function advance(minutes) {
  offsetMs += Math.round(Number(minutes) * 60 * 1000);
  return offsetMs;
}

export function reset() {
  offsetMs = 0;
  return offsetMs;
}
