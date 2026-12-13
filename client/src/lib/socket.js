// One shared Socket.io connection for the whole app (same origin unless VITE_API_URL is set).
// The latest server-pushed state is cached here from the moment the app loads, so a page
// that mounts after the initial push (or mid-way through connecting) never misses it.
import { io } from 'socket.io-client';

export const socket = io(import.meta.env.VITE_API_URL || undefined, {
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});

export const latest = {
  gatewayStatus: null,
  slots: null,
};

socket.on('gateway:status', (s) => {
  latest.gatewayStatus = s;
});
socket.on('slots:update', (s) => {
  latest.slots = s;
});
