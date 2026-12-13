// Socket.io tests: a real server on a random port, a fake bridge and fake browsers.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { io as connect } from 'socket.io-client';
import { useTestDb, bookingInput } from './helpers.js';
import { config } from '../src/config.js';
import { createServer } from '../src/server.js';
import * as parking from '../src/services/parking.js';

useTestDb();

let server;
let url;
const sockets = [];

beforeAll(async () => {
  server = createServer();
  await new Promise((resolve) => server.httpServer.listen(0, resolve));
  url = `http://localhost:${server.httpServer.address().port}`;
});

afterAll(async () => {
  await server.close();
});

afterEach(() => {
  while (sockets.length) sockets.pop().close();
});

function open(path = '', opts = {}) {
  const s = connect(url + path, { reconnection: false, forceNew: true, ...opts });
  sockets.push(s);
  return s;
}

const connected = (s) => new Promise((resolve, reject) => {
  s.once('connect', resolve);
  s.once('connect_error', reject);
});

// Resolves with the first event of this name that matches the predicate.
const next = (s, event, pred = () => true, ms = 5000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
  const fn = (data) => {
    if (pred(data)) {
      clearTimeout(t);
      s.off(event, fn);
      resolve(data);
    }
  };
  s.on(event, fn);
});

async function onlineBridge() {
  const bridge = open('/gateway', { auth: { token: config.gatewayToken } });
  await connected(bridge);
  bridge.emit('gw:hb', { espOnline: true });
  await bridge.emitWithAck('gw:event', { type: 'HB', raw: 'EVT:HB:1' });
  return bridge;
}

describe('gateway namespace', () => {
  it('rejects a wrong gateway token', async () => {
    const bad = open('/gateway', { auth: { token: 'wrong' } });
    await expect(connected(bad)).rejects.toThrow('unauthorized');
  });

  it('rejects a missing token', async () => {
    await expect(connected(open('/gateway'))).rejects.toThrow('unauthorized');
  });

  it('heartbeats bring the bridge and ESP32 online for browsers', async () => {
    const browser = open();
    await connected(browser);
    const online = next(browser, 'gateway:status', (s) => s.bridgeOnline && s.espOnline);
    await onlineBridge();
    expect(await online).toMatchObject({ bridgeOnline: true, espOnline: true });
  });

  it('scan -> GATE:OPEN command -> ENTRY_DONE, with kiosk and booking updates', async () => {
    const bridge = await onlineBridge();
    const kiosk = open();
    await connected(kiosk);
    kiosk.emit('kiosk:join', { key: config.adminKey });

    const b = await parking.createBooking(bookingInput({ name: 'Priya Patil', slot: 2 }));
    const driver = open();
    await connected(driver);
    driver.emit('booking:join', { bookingId: b.id });
    await new Promise((r) => setTimeout(r, 100)); // let the joins land

    const cmd = next(bridge, 'gw:cmd', (c) => c.cmd === 'GATE:OPEN');
    const welcome = next(kiosk, 'kiosk:event', (e) => e.type === 'WELCOME');
    const result = await bridge.emitWithAck('gw:scan', { token: b.qrToken });
    expect(result).toMatchObject({ result: 'ENTRY', slot: 2 });
    expect((await cmd).reqId).toBeTruthy();
    const w = await welcome;
    expect(w.text).toBe('Welcome, Priya! Please proceed to slot 2.');
    expect(w).not.toHaveProperty('vehicle'); // the kiosk never gets the vehicle number

    const inside = next(driver, 'booking:update', (u) => u.status === 'INSIDE');
    const done = await bridge.emitWithAck('gw:event', { type: 'GATE', state: 'ENTRY_DONE', raw: 'EVT:GATE:ENTRY_DONE' });
    expect(done.ok).toBe(true);
    expect((await inside).entryAt).toBeTruthy();
  });

  it('wrong slot sends BUZZ:ON to the bridge and warns the kiosk and the driver', async () => {
    const bridge = await onlineBridge();
    const kiosk = open();
    await connected(kiosk);
    kiosk.emit('kiosk:join', { key: config.adminKey });
    const b = await parking.createBooking(bookingInput({ slot: 1 }));
    const driver = open();
    await connected(driver);
    driver.emit('booking:join', { bookingId: b.id });
    await new Promise((r) => setTimeout(r, 100));

    await bridge.emitWithAck('gw:scan', { token: b.qrToken });
    await bridge.emitWithAck('gw:event', { type: 'GATE', state: 'ENTRY_DONE' });

    const buzz = next(bridge, 'gw:cmd', (c) => c.cmd === 'BUZZ:ON');
    const warn = next(kiosk, 'kiosk:event', (e) => e.type === 'WRONG_SLOT');
    const alert = next(driver, 'booking:update', (u) => u.alert?.type === 'WRONG_SLOT');
    await bridge.emitWithAck('gw:event', { type: 'SLOT', slot: 2, state: 'OCCUPIED', dist: 6 });
    await buzz;
    expect((await warn).text).toBe('Wrong slot. Please move to slot 1.');
    expect((await alert).alert.correctSlot).toBe(1);

    const off = next(bridge, 'gw:cmd', (c) => c.cmd === 'BUZZ:OFF');
    await bridge.emitWithAck('gw:event', { type: 'SLOT', slot: 2, state: 'FREE', dist: 15 });
    await off;
  });

  it('bridge disconnect marks the gateway offline', async () => {
    const browser = open();
    await connected(browser);
    const bridge = await onlineBridge();
    const offline = next(browser, 'gateway:status', (s) => !s.bridgeOnline);
    bridge.close();
    expect(await offline).toMatchObject({ bridgeOnline: false, espOnline: false });
  });

  it('kiosk:join needs the admin key: without it no camera frames or gate events', async () => {
    const bridge = await onlineBridge();
    const intruder = open();
    await connected(intruder);
    expect(await intruder.emitWithAck('kiosk:join', { key: 'wrong' })).toEqual({ ok: false });
    expect(await intruder.emitWithAck('kiosk:join')).toEqual({ ok: false });
    let got = 0;
    intruder.on('kiosk:frame', () => got++);
    intruder.on('kiosk:event', () => got++);
    await bridge.emitWithAck('gw:frame', { jpg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), w: 640, h: 480, boxes: [] });
    await bridge.emitWithAck('gw:scan', { token: 'bad.token.value' }); // kiosk DENIED event
    await new Promise((r) => setTimeout(r, 200));
    expect(got).toBe(0);
  });

  it('relays camera frames to kiosks, and asks for them only while a kiosk is open', async () => {
    const bridge = await onlineBridge();
    const kiosk = open();
    await connected(kiosk);
    const on = next(bridge, 'gw:stream', (d) => d.on === true);
    kiosk.emit('kiosk:join', { key: config.adminKey });
    await on;

    const frame = next(kiosk, 'kiosk:frame');
    await bridge.emitWithAck('gw:frame', {
      jpg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      w: 640,
      h: 480,
      boxes: [{ pts: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]], read: true }, { pts: 'bad' }],
    });
    const f = await frame;
    expect(f).toMatchObject({ w: 640, h: 480 });
    expect(f.boxes).toEqual([{ pts: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]], read: true }]);
    expect(Buffer.from(f.jpg)).toHaveLength(4);

    const off = next(bridge, 'gw:stream', (d) => d.on === false);
    kiosk.close();
    await off;
  });
});

describe('browser namespace', () => {
  it('sends current slots on connect', async () => {
    const browser = open();
    const slots = next(browser, 'slots:update');
    await connected(browser);
    expect((await slots).map((s) => s.number)).toEqual([1, 2]);
  });

  it('admin:join needs the admin key before admin:log is delivered', async () => {
    const intruder = open();
    await connected(intruder);
    expect(await intruder.emitWithAck('admin:join', { key: 'wrong' })).toEqual({ ok: false });

    const adminSock = open();
    await connected(adminSock);
    expect(await adminSock.emitWithAck('admin:join', { key: config.adminKey })).toEqual({ ok: true });

    let intruderGotLog = false;
    intruder.on('admin:log', () => { intruderGotLog = true; });
    const log = next(adminSock, 'admin:log', (e) => e.type === 'BOOKING_CREATED');
    await parking.createBooking(bookingInput());
    expect((await log).source).toBe('api');
    await new Promise((r) => setTimeout(r, 200));
    expect(intruderGotLog).toBe(false);
  });
});
