// Live data hooks backed by the shared socket.
import { useEffect, useState } from 'react';
import { socket, latest } from './socket.js';
import { api } from './api.js';

export function useSocketConnected() {
  const [connected, setConnected] = useState(socket.connected);
  useEffect(() => {
    const on = () => setConnected(true);
    const off = () => setConnected(false);
    socket.on('connect', on);
    socket.on('disconnect', off);
    setConnected(socket.connected); // the socket may have connected between render and this effect
    return () => {
      socket.off('connect', on);
      socket.off('disconnect', off);
    };
  }, []);
  return connected;
}

// Live slots: initial REST fetch, then slots:update pushes.
export function useSlots() {
  const [slots, setSlots] = useState(latest.slots);
  useEffect(() => {
    let alive = true;
    if (latest.slots) setSlots(latest.slots);
    api('/slots').then((s) => alive && !latest.slots && setSlots(s)).catch(() => {});
    const onUpdate = (s) => setSlots(s);
    socket.on('slots:update', onUpdate);
    return () => {
      alive = false;
      socket.off('slots:update', onUpdate);
    };
  }, []);
  return slots;
}

const OFFLINE_STATUS = { bridgeOnline: false, espOnline: false, gateState: 'UNKNOWN', buzzer: false, lastHb: null };

export function useGatewayStatus() {
  const [status, setStatus] = useState(latest.gatewayStatus || OFFLINE_STATUS);
  useEffect(() => {
    const onStatus = (s) => setStatus(s);
    socket.on('gateway:status', onStatus);
    if (latest.gatewayStatus) setStatus(latest.gatewayStatus);
    return () => socket.off('gateway:status', onStatus);
  }, []);
  return status;
}

let configCache = null;
export function useConfig() {
  const [config, setConfig] = useState(configCache);
  useEffect(() => {
    if (configCache) return;
    api('/config').then((c) => {
      configCache = c;
      latest.skewMs = new Date(c.now).getTime() - Date.now();
      setConfig(c);
    }).catch(() => {});
  }, []);
  return config;
}

// The server's "now" in ms. Booking times follow the server clock, which the admin can jump
// forward in demo mode, so countdowns use this instead of Date.now().
export const serverNow = () => Date.now() + latest.skewMs;

// Re-renders every `ms` milliseconds (and when the server clock jumps); returns serverNow().
export function useNow(ms = 1000) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const update = () => setNow(serverNow());
    const t = setInterval(update, ms);
    // The 'clock' handler in socket.js runs first (registered earlier), so skewMs is fresh here.
    socket.on('clock', update);
    return () => {
      clearInterval(t);
      socket.off('clock', update);
    };
  }, [ms]);
  return now;
}

// Booked windows for the booking form: [{ slot, status, startAt, endAt, blockedFrom, blockedUntil }].
// Refetched whenever slots change (a booking was made, cancelled, used or expired).
export function useSchedule(fromMs, toMs) {
  const [list, setList] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => api(`/schedule?from=${new Date(fromMs).toISOString()}&to=${new Date(toMs).toISOString()}`)
      .then((l) => alive && setList(l))
      .catch(() => {});
    load();
    socket.on('slots:update', load);
    socket.on('clock', load);
    return () => {
      alive = false;
      socket.off('slots:update', load);
      socket.off('clock', load);
    };
  }, [fromMs, toMs]);
  return list;
}

// Runs `onConnect` now (if connected) and after every reconnect, e.g. to re-join rooms.
export function useOnConnect(onConnect, deps) {
  useEffect(() => {
    if (socket.connected) onConnect();
    socket.on('connect', onConnect);
    return () => socket.off('connect', onConnect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
