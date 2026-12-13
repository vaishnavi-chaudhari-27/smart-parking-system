// Tracks the laptop bridge and the ESP32 behind it, and sends commands to them.
// The server never talks to hardware directly: commands go to the bridge over the
// authenticated /gateway Socket.io namespace, and the bridge writes them to serial.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { emitGatewayStatus } from './realtime.js';

let gatewayNs = null;
let streamWanted = false; // true while at least one kiosk is open: the bridge then sends camera frames

const state = {
  bridgeOnline: false,
  espOnline: false,
  gateState: 'UNKNOWN', // OPEN | CLOSED | UNKNOWN
  buzzer: false,
  buzzerSynced: true, // false when the last buzzer command did not reach the ESP32
  lastBridgeHb: 0,
  lastEspHb: 0,
};

export function attachGatewayNamespace(ns) {
  gatewayNs = ns;
}

function connectedBridges() {
  return gatewayNs ? gatewayNs.sockets.size : 0;
}

export function getStatus() {
  return {
    bridgeOnline: state.bridgeOnline,
    espOnline: state.espOnline,
    gateState: state.gateState,
    buzzer: state.buzzer,
    lastHb: state.lastEspHb ? new Date(state.lastEspHb).toISOString() : null,
  };
}

export function isGateOnline() {
  return state.bridgeOnline && state.espOnline;
}

export function markBridgeHeartbeat({ espOnline } = {}) {
  state.lastBridgeHb = Date.now();
  // The bridge reports espOnline=false when its serial link is down.
  if (espOnline === false) state.lastEspHb = 0;
  checkLiveness();
}

export function markEspHeartbeat() {
  state.lastEspHb = Date.now();
  checkLiveness();
}

export function setGateState(gateState) {
  if (state.gateState !== gateState) {
    state.gateState = gateState;
    emitGatewayStatus(getStatus());
  }
}

// Recomputes online flags from heartbeat age. Called every second and on every heartbeat.
export function checkLiveness(now = Date.now()) {
  const timeoutMs = config.heartbeatTimeoutSec * 1000;
  const bridgeOnline = connectedBridges() > 0 && now - state.lastBridgeHb < timeoutMs;
  const espOnline = bridgeOnline && now - state.lastEspHb < timeoutMs;
  const changed = bridgeOnline !== state.bridgeOnline || espOnline !== state.espOnline;
  state.bridgeOnline = bridgeOnline;
  state.espOnline = espOnline;
  if (changed) emitGatewayStatus(getStatus());
  return changed;
}

// Sends a command (e.g. "GATE:OPEN", "BUZZ:ON") to every connected bridge.
// Returns { delivered, reqId }. delivered=false means no bridge is connected.
export function sendCommand(cmd) {
  const reqId = crypto.randomUUID();
  const buzzerBefore = state.buzzer;
  if (cmd === 'BUZZ:ON') state.buzzer = true;
  if (cmd === 'BUZZ:OFF') state.buzzer = false;
  if (state.buzzer !== buzzerBefore) emitGatewayStatus(getStatus());
  const delivered = Boolean(gatewayNs) && connectedBridges() > 0;
  if (cmd.startsWith('BUZZ:')) state.buzzerSynced = delivered;
  if (!delivered) {
    if (process.env.NODE_ENV !== 'test') console.log(`[gateway] no bridge connected, command not delivered: ${cmd}`);
    return { delivered: false, reqId };
  }
  gatewayNs.emit('gw:cmd', { cmd, reqId });
  return { delivered: true, reqId };
}

// True when the buzzer command should be sent again: it was not delivered, or the ESP32/bridge
// restarted (buzzer state unknown). Only while a bridge is connected, so nothing is spammed.
export function buzzerNeedsResend() {
  return !state.buzzerSynced && connectedBridges() > 0;
}

export function markBuzzerUnknown() {
  state.buzzerSynced = false;
}

// Tells the bridge to start/stop sending camera frames, depending on whether any kiosk is open.
export function updateStreamDemand(kioskViewers) {
  const on = kioskViewers > 0;
  if (on === streamWanted) return;
  streamWanted = on;
  gatewayNs?.emit('gw:stream', { on });
}

export function isStreamWanted() {
  return streamWanted;
}

// Keeps only well-formed QR outlines: up to 4 boxes of 4 points, coordinates 0..1.
export function cleanBoxes(boxes) {
  if (!Array.isArray(boxes)) return [];
  const inRange = (v) => typeof v === 'number' && Number.isFinite(v) && v >= -0.1 && v <= 1.1;
  return boxes
    .slice(0, 4)
    .filter((b) => Array.isArray(b?.pts) && b.pts.length === 4 && b.pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(inRange)))
    .map((b) => ({ pts: b.pts.map(([x, y]) => [x, y]), read: Boolean(b.read) }));
}

// For tests: reset to a clean state.
export function resetGatewayState() {
  streamWanted = false;
  Object.assign(state, {
    bridgeOnline: false, espOnline: false, gateState: 'UNKNOWN', buzzer: false, buzzerSynced: true, lastBridgeHb: 0, lastEspHb: 0,
  });
}
