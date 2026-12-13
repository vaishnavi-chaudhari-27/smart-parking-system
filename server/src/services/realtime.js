// Thin wrapper around Socket.io so services can emit without importing the server.
// When no io is attached (unit tests), every emit is a no-op.
let io = null;

export const ROOMS = {
  admins: 'admins',
  kiosk: 'kiosk',
  booking: (id) => `booking:${id}`,
};

export function attachIo(instance) {
  io = instance;
}

export function emitSlots(slots) {
  io?.emit('slots:update', slots);
}

export function emitBooking(bookingId, payload) {
  io?.to(ROOMS.booking(bookingId)).emit('booking:update', payload);
}

export function emitKiosk(event) {
  io?.to(ROOMS.kiosk).emit('kiosk:event', { ts: new Date().toISOString(), ...event });
}

export function emitAdminLog(entry) {
  io?.to(ROOMS.admins).emit('admin:log', entry);
}

// Server clock (moves when the admin jumps the demo clock): { now, offsetMs }.
export function emitClock(clockInfo) {
  io?.emit('clock', clockInfo);
}

export function emitGatewayStatus(status) {
  io?.emit('gateway:status', status);
}

// Number of browsers showing the kiosk (they are the only viewers of the camera feed).
export function kioskViewerCount() {
  return io?.of('/').adapter.rooms.get(ROOMS.kiosk)?.size ?? 0;
}

// Live camera frame for the kiosk. Volatile: a slow kiosk skips frames instead of queueing them.
export function emitKioskFrame(frame) {
  io?.to(ROOMS.kiosk).volatile.emit('kiosk:frame', frame);
}
