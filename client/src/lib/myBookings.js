// Remembers the driver's bookings on this device, so they can reopen their pass without typing IDs.
const KEY = 'smartpark.bookings';

export function getMyBookings() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}

export function rememberBooking(b) {
  const list = getMyBookings().filter((x) => x.id !== b.id);
  list.unshift({ id: b.id, slot: b.slot, vehicleNo: b.vehicleNo, createdAt: b.createdAt });
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 5)));
}

export function forgetBooking(id) {
  localStorage.setItem(KEY, JSON.stringify(getMyBookings().filter((x) => x.id !== id)));
}
