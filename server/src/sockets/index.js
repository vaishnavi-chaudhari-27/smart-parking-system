// Socket.io setup.
//  - Default namespace: browsers (driver, kiosk, admin).
//  - /gateway namespace: the laptop bridge, authenticated with GATEWAY_TOKEN.
import mongoose from 'mongoose';
import { config } from '../config.js';
import { safeEqual, isAdminKey } from '../middleware/adminAuth.js';
import { attachIo, ROOMS, kioskViewerCount, emitKioskFrame } from '../services/realtime.js';
import * as gateway from '../services/gateway.js';
import * as parking from '../services/parking.js';
import { logEvent } from '../services/eventLog.js';

export function setupSockets(io) {
  attachIo(io);

  // ---------------- Browsers ----------------
  io.on('connection', (socket) => {
    // Register listeners synchronously first: anything awaited before this point would
    // let early client messages (e.g. kiosk:join sent on connect) arrive with no listener.
    // The kiosk room carries the live gate camera and drivers' first names: admin key required.
    socket.on('kiosk:join', (...args) => {
      const ack = typeof args.at(-1) === 'function' ? args.pop() : null; // works with or without a payload
      const ok = isAdminKey(args[0]?.key);
      if (ok) {
        socket.join(ROOMS.kiosk);
        gateway.updateStreamDemand(kioskViewerCount());
      }
      ack?.({ ok });
    });

    socket.on('kiosk:leave', () => {
      socket.leave(ROOMS.kiosk);
      gateway.updateStreamDemand(kioskViewerCount());
    });

    // Rooms are already left when 'disconnect' fires, so the count is correct here.
    socket.on('disconnect', () => gateway.updateStreamDemand(kioskViewerCount()));

    socket.on('booking:join', ({ bookingId } = {}) => {
      if (mongoose.isValidObjectId(bookingId)) socket.join(ROOMS.booking(bookingId));
    });

    socket.on('booking:leave', ({ bookingId } = {}) => {
      if (mongoose.isValidObjectId(bookingId)) socket.leave(ROOMS.booking(bookingId));
    });

    // Admin sockets must present the admin key before they receive admin:log.
    socket.on('admin:join', ({ key } = {}, ack) => {
      const ok = isAdminKey(key);
      if (ok) socket.join(ROOMS.admins);
      if (typeof ack === 'function') ack({ ok });
    });

    // Initial state for the new browser.
    socket.emit('clock', parking.clockInfo());
    socket.emit('gateway:status', gateway.getStatus());
    parking.getSlots().then((slots) => socket.emit('slots:update', slots)).catch(() => {});
  });

  // ---------------- Bridge (/gateway) ----------------
  const gw = io.of('/gateway');
  gateway.attachGatewayNamespace(gw);

  gw.use((socket, next) => {
    if (safeEqual(socket.handshake.auth?.token, config.gatewayToken)) return next();
    next(new Error('unauthorized'));
  });

  gw.on('connection', (socket) => {
    logEvent('gateway', 'BRIDGE_CONNECTED', { socketId: socket.id });
    gateway.markBridgeHeartbeat();
    parking.resyncHardware().catch(() => {});
    socket.emit('gw:stream', { on: gateway.isStreamWanted() });

    // Live camera preview for the kiosk: { jpg: <binary>, w, h, boxes: [{ pts, read }] }.
    // The ack lets the bridge send the next frame only after this one arrived (no backlog).
    socket.on('gw:frame', (frame, ack) => {
      if (frame && Buffer.isBuffer(frame.jpg) && frame.jpg.length > 0 && frame.jpg.length <= 300_000) {
        emitKioskFrame({
          jpg: frame.jpg,
          w: Number(frame.w) || 0,
          h: Number(frame.h) || 0,
          boxes: gateway.cleanBoxes(frame.boxes),
        });
      }
      if (typeof ack === 'function') ack();
    });

    socket.on('gw:hb', (payload = {}) => gateway.markBridgeHeartbeat(payload));

    socket.on('gw:scan', async ({ token } = {}, ack) => {
      try {
        const result = await parking.handleScan(token, { source: 'gateway' });
        if (typeof ack === 'function') ack(result);
      } catch (err) {
        console.error('[gateway] scan failed:', err.message);
        if (typeof ack === 'function') ack({ result: 'ERROR' });
      }
    });

    socket.on('gw:event', async (evt = {}, ack) => {
      try {
        const result = await handleGatewayEvent(evt);
        if (typeof ack === 'function') ack({ ok: true, result });
      } catch (err) {
        console.error('[gateway] event failed:', err.message);
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('gw:ack', ({ reqId } = {}) => {
      if (config.nodeEnv !== 'test') console.log(`[gateway] command acknowledged: ${reqId}`);
    });

    socket.on('disconnect', (reason) => {
      logEvent('gateway', 'BRIDGE_DISCONNECTED', { reason });
      // Re-check on the next tick, after Socket.io has removed the socket.
      setImmediate(() => gateway.checkLiveness());
    });
  });
}

// Dispatches one event from the bridge. Shape: { type, slot?, state?, dist?, raw? }
//   HB              ESP32 heartbeat
//   BOOT            ESP32 (re)started
//   SLOT            slot sensor changed: state OCCUPIED | FREE
//   GATE            state OPENED | CLOSED | ENTRY_DONE | EXIT_DONE | TIMEOUT
//   IR, ERR, other  logged only
export async function handleGatewayEvent(evt) {
  const { type, slot, state, dist, raw } = evt;
  if (type === 'HB') return gateway.markEspHeartbeat();

  gateway.markEspHeartbeat(); // any ESP32 line proves it is alive
  switch (type) {
    case 'BOOT':
      await logEvent('esp32', 'ESP_BOOT', { raw });
      return parking.resyncHardware(); // a rebooted ESP32 has its buzzer off
    case 'SLOT':
      return parking.handleSlotEvent(slot, state === 'OCCUPIED', dist, { source: 'esp32' });
    case 'GATE':
      return parking.handleGateEvent(state, { source: 'esp32' });
    case 'IR':
      return logEvent('esp32', 'IR', { sensor: evt.sensor ?? null, state: state ?? null, raw });
    case 'ERR':
      await logEvent('esp32', 'ESP_ERROR', { raw });
      // GATE:OPEN refused by the ESP32 (its host watchdog): the car is still outside.
      if (String(raw || '').includes('HOST_OFFLINE')) return parking.handleGateEvent('REFUSED', { source: 'esp32' });
      return undefined;
    default:
      return logEvent('esp32', 'ESP_OTHER', { type: type ?? null, raw });
  }
}
