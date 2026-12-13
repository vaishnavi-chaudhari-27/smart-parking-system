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

export function emitGatewayStatus(status) {
  io?.emit('gateway:status', status);
}
