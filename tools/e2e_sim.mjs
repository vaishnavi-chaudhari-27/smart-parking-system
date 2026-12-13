#!/usr/bin/env node
// End-to-end simulator: walks the full demo story over HTTP with no hardware.
//   book + pay a window starting now -> too-early and cancel checks on a future booking
//   -> entry scan -> ENTRY_DONE -> park (right slot) -> wrong-slot case
//   -> demo clock past the end (overstay) -> exit scan -> EXIT_DONE with Rs 25 extra
//   -> replayed QR rejected -> demo clock back to real time
//
// Usage (server must be running):
//   node tools/e2e_sim.mjs                          # http://localhost:3000, admin key from server/.env
//   node tools/e2e_sim.mjs --url http://localhost:3100
//   ADMIN_KEY=... node tools/e2e_sim.mjs --url https://<vps>
//
// It needs a free slot. Run `npm run seed -- --reset` (in server/) first for a clean start.
// Waits automatically through the server's scan debounce and MIN_STAY_SEC.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function runE2E({ baseUrl, adminKey, log = console.log, retryMs = 1000, maxWaitMs = 40000 }) {
  const api = `${baseUrl.replace(/\/$/, '')}/api`;
  const steps = [];

  async function call(method, p, body, admin = false) {
    const headers = { 'content-type': 'application/json' };
    if (admin) headers['x-admin-key'] = adminKey;
    const res = await fetch(api + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json };
  }

  function check(name, ok, detail = '') {
    steps.push({ name, ok });
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) throw new Error(`E2E step failed: ${name} ${detail}`);
  }

  // Scans until the result is not IGNORED (debounce / minimum stay), then returns it.
  async function scan(token) {
    const start = Date.now();
    for (;;) {
      const r = await call('POST', '/admin/sim/scan', { token }, true);
      if (r.body.result !== 'IGNORED' || Date.now() - start > maxWaitMs) return r;
      log(`      ...scan ignored (${r.body.reason}), retrying`);
      await new Promise((res) => setTimeout(res, retryMs));
    }
  }

  const slotsNow = async () => Object.fromEntries((await call('GET', '/slots')).body.map((s) => [s.number, s.status]));
  const sim = (p, body) => call('POST', `/admin/sim/${p}`, body, true);

  const health = await call('GET', '/health');
  check('server healthy and database connected', health.body.db === 'connected', health.body.dbName);

  const start = await slotsNow();
  const mySlot = start[1] === 'AVAILABLE' ? 1 : start[2] === 'AVAILABLE' ? 2 : null;
  check('a free slot exists', mySlot !== null, JSON.stringify(start));
  const otherSlot = mySlot === 1 ? 2 : 1;

  // Time windows come from the server clock, on 15-minute steps.
  const cfg = (await call('GET', '/config')).body;
  const stepMs = cfg.stepMin * 60000;
  const stepNow = Math.floor(new Date(cfg.now).getTime() / stepMs) * stepMs;
  const iso = (ms) => new Date(ms).toISOString();
  const person = { name: 'Rahul Sharma', mobile: '9876543210', email: 'rahul@example.com', vehicleNo: 'MH12AB1234', payMethod: 'UPI' };

  const booking = await call('POST', '/bookings', { ...person, slot: mySlot, startAt: iso(stepNow), endAt: iso(stepNow + 30 * 60000) });
  check(`book + pay slot ${mySlot}, starting now for 30 min`, booking.status === 201 && booking.body.status === 'BOOKED' && Boolean(booking.body.qrDataUrl),
    `amount Rs ${booking.body.amount}`);
  const id = booking.body.id;
  const token = booking.body.qrToken;
  check('slot shows RESERVED (window active)', (await slotsNow())[mySlot] === 'RESERVED');

  const clash = await call('POST', '/bookings', { ...person, slot: mySlot, startAt: iso(stepNow + stepMs), endAt: iso(stepNow + 3 * stepMs) });
  check('an overlapping window on the same slot is refused', clash.status === 409 && clash.body.error === 'SLOT_TAKEN');

  const later = await call('POST', '/bookings', {
    ...person, vehicleNo: 'MH12CD5678', slot: otherSlot, startAt: iso(stepNow + 4 * stepMs), endAt: iso(stepNow + 6 * stepMs),
  });
  check(`book slot ${otherSlot} for later (in about 1 hour)`, later.status === 201);
  const early = await scan(later.body.qrToken);
  check('scan before start - 5 min is denied (TOO_EARLY)', early.body.result === 'DENIED' && early.body.reason === 'TOO_EARLY');
  const cancelled = await call('POST', `/bookings/${later.body.id}/cancel`);
  check('cancel before start refunds', cancelled.body.status === 'CANCELLED' && cancelled.body.refundAmount === later.body.amount);

  const lookup = await call('GET', `/bookings/lookup?mobile=9876543210&id=${id}`);
  check('lookup by mobile + booking ID', lookup.status === 200 && lookup.body.id === id);

  const tampered = await scan(`${token.slice(0, -4)}AAAA`);
  check('tampered QR is denied', tampered.body.result === 'DENIED' && tampered.body.reason === 'INVALID_QR');

  const entry = await scan(token);
  check('entry scan opens the gate (WELCOME)', entry.body.result === 'ENTRY', `slot ${entry.body.slot}`);
  const entryDone = await sim('gate-done', { event: 'ENTRY_DONE' });
  check('ENTRY_DONE -> booking INSIDE', entryDone.body.status === 'INSIDE');

  const right = await sim('slot', { slot: mySlot, occupied: true });
  check(`car parks in slot ${mySlot} -> OCCUPIED`, right.body.find((s) => s.number === mySlot)?.status === 'OCCUPIED');
  await sim('slot', { slot: mySlot, occupied: false });

  const wrong = await sim('slot', { slot: otherSlot, occupied: true });
  check(`car in slot ${otherSlot} -> WRONG_SLOT`, wrong.body.find((s) => s.number === otherSlot)?.status === 'WRONG_SLOT');
  const buzz = await call('GET', '/admin/status', null, true);
  check('buzzer is on', buzz.body.gateway.buzzer === true);
  await sim('slot', { slot: otherSlot, occupied: false });
  const fixed = await sim('slot', { slot: mySlot, occupied: true });
  check('car moves to the right slot -> alert clears', fixed.body.find((s) => s.number === otherSlot)?.status !== 'WRONG_SLOT'
    && fixed.body.find((s) => s.number === mySlot)?.status === 'OCCUPIED');
  check('buzzer is off', (await call('GET', '/admin/status', null, true)).body.gateway.buzzer === false);

  await sim('slot', { slot: mySlot, occupied: false });

  // Demo clock: jump to 10 minutes after the end -> one started 15-minute overstay block.
  const nowMs = new Date((await call('GET', '/config')).body.now).getTime();
  const jumpMin = Math.ceil((new Date(booking.body.endAt).getTime() + 10 * 60000 - nowMs) / 60000);
  const clockRes = await call('POST', '/admin/clock', { advanceMin: jumpMin }, true);
  check(`demo clock +${jumpMin} min (10 min after the end)`, clockRes.status === 200);
  try {
    const exit = await scan(token);
    check('exit scan opens the gate (GOODBYE)', exit.body.result === 'EXIT');
    const exitDone = await sim('gate-done', { event: 'EXIT_DONE' });
    check('EXIT_DONE -> booking COMPLETED', exitDone.body.status === 'COMPLETED');
    const done = (await call('GET', `/bookings/${id}`)).body;
    check('overstay charged Rs 25 (one started 15-minute block)', done.extraAmount === 25, `total Rs ${done.totalPaid}`);
    check(`slot ${mySlot} AVAILABLE again`, (await slotsNow())[mySlot] === 'AVAILABLE');

    const replay = await scan(token);
    check('replayed QR is rejected', replay.body.result === 'DENIED' && replay.body.reason === 'ALREADY_USED');
  } finally {
    await call('POST', '/admin/clock', { reset: true }, true);
  }

  log(`\nAll ${steps.length} steps passed.`);
  return steps;
}

// ---- CLI ----
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argUrl = process.argv.indexOf('--url');
  const baseUrl = argUrl > 0 ? process.argv[argUrl + 1] : 'http://localhost:3000';
  let adminKey = process.env.ADMIN_KEY;
  if (!adminKey) {
    const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../server/.env');
    const line = fs.existsSync(envFile) && fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith('ADMIN_KEY='));
    adminKey = line ? line.slice('ADMIN_KEY='.length).trim() : '';
  }
  if (!adminKey) {
    console.error('No admin key: set ADMIN_KEY or create server/.env');
    process.exit(2);
  }
  console.log(`E2E simulator against ${baseUrl}\n`);
  runE2E({ baseUrl, adminKey }).catch((err) => {
    console.error(`\n${err.message}`);
    process.exit(1);
  });
}
