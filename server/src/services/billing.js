// Prepaid billing: amount = max(1, hours) x ratePerHour.
export function computeAmount(hours, ratePerHour) {
  return Math.max(1, Math.ceil(Number(hours) || 0)) * ratePerHour;
}

// When the prepaid time ends, counted from entry. One billed "hour" lasts
// minutesPerBilledHour minutes (60 normally, 1 in demo mode).
export function paidUntil(entryAt, hours, minutesPerBilledHour) {
  if (!entryAt) return null;
  return new Date(new Date(entryAt).getTime() + hours * minutesPerBilledHour * 60 * 1000);
}
