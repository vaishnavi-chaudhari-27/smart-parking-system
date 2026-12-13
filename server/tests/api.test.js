// REST API tests through Express (supertest).
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { useTestDb, bookingInput } from './helpers.js';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';

useTestDb();
const app = createApp();
const admin = (req) => req.set('x-admin-key', config.adminKey);

describe('public API', () => {
  it('GET /api/health reports the test database', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, db: 'connected', dbName: 'parking_test' });
  });

  it('GET /api/config exposes the rate', async () => {
    const res = await request(app).get('/api/config');
    expect(res.body.ratePerHour).toBe(config.ratePerHour);
  });

  it('GET /api/slots lists both slots', async () => {
    const res = await request(app).get('/api/slots');
    expect(res.body.map((s) => [s.number, s.status])).toEqual([[1, 'AVAILABLE'], [2, 'AVAILABLE']]);
  });

  it('POST /api/bookings validates input with per-field errors', async () => {
    const res = await request(app).post('/api/bookings').send({ name: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_FAILED');
    expect(res.body.fields).toHaveProperty('mobile');
  });

  it('POST /api/bookings rejects malformed JSON', async () => {
    const res = await request(app).post('/api/bookings').set('content-type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('BAD_JSON');
  });

  it('booking conflict on a taken slot returns 409', async () => {
    expect((await request(app).post('/api/bookings').send(bookingInput({ slot: 2 }))).status).toBe(201);
    const res = await request(app).post('/api/bookings').send(bookingInput({ slot: 2 }));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('SLOT_UNAVAILABLE');
  });

  it('pay flow returns the QR, and GET shows the booking', async () => {
    const created = await request(app).post('/api/bookings').send(bookingInput());
    expect(created.status).toBe(201);
    expect(created.body.qrDataUrl).toBeNull();

    const paid = await request(app).post(`/api/bookings/${created.body.id}/pay`);
    expect(paid.status).toBe(200);
    expect(paid.body.paid).toBe(true);
    expect(paid.body.qrDataUrl).toMatch(/^data:image\/png/);

    const got = await request(app).get(`/api/bookings/${created.body.id}`);
    expect(got.body.status).toBe('RESERVED');
    expect(got.body.qrToken).toBe(paid.body.qrToken);
  });

  it('lookup needs the matching mobile number', async () => {
    const created = await request(app).post('/api/bookings').send(bookingInput({ mobile: '9123456780' }));
    const ok = await request(app).get('/api/bookings/lookup').query({ mobile: '+91 91234 56780', id: created.body.id });
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(created.body.id);
    const wrong = await request(app).get('/api/bookings/lookup').query({ mobile: '9000000000', id: created.body.id });
    expect(wrong.status).toBe(404);
  });

  it('unknown or malformed booking ids return 404', async () => {
    expect((await request(app).get('/api/bookings/not-an-id')).status).toBe(404);
    expect((await request(app).get('/api/bookings/6b1e65ccbb18341cee7640c9')).status).toBe(404);
    expect((await request(app).post('/api/bookings/not-an-id/pay')).status).toBe(404);
  });

  it('unknown API routes return JSON 404', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('NOT_FOUND');
  });
});

describe('admin API', () => {
  it('requires the admin key', async () => {
    expect((await request(app).get('/api/admin/bookings')).status).toBe(401);
    expect((await request(app).get('/api/admin/bookings').set('x-admin-key', 'wrong')).status).toBe(401);
    expect((await admin(request(app).get('/api/admin/bookings'))).status).toBe(200);
  });

  it('status, events and gate controls work with the key', async () => {
    await request(app).post('/api/bookings').send(bookingInput());
    const status = await admin(request(app).get('/api/admin/status'));
    expect(status.body.gateway).toHaveProperty('bridgeOnline', false);
    const events = await admin(request(app).get('/api/admin/events'));
    expect(events.body.map((e) => e.type)).toContain('BOOKING_CREATED');
    const open = await admin(request(app).post('/api/admin/gate/open'));
    expect(open.body.delivered).toBe(false); // no bridge connected in this test
  });

  it('simulator walks a booking through entry', async () => {
    const created = await request(app).post('/api/bookings').send(bookingInput());
    await request(app).post(`/api/bookings/${created.body.id}/pay`);
    const scan = await admin(request(app).post('/api/admin/sim/scan').send({ bookingId: created.body.id }));
    expect(scan.body.result).toBe('ENTRY');
    const done = await admin(request(app).post('/api/admin/sim/gate-done').send({ event: 'ENTRY_DONE' }));
    expect(done.body.status).toBe('INSIDE');
    const slot = await admin(request(app).post('/api/admin/sim/slot').send({ slot: 1, occupied: true }));
    expect(slot.body[0].status).toBe('OCCUPIED');
  });

  it('simulator validates its input', async () => {
    expect((await admin(request(app).post('/api/admin/sim/gate-done').send({ event: 'NOPE' }))).status).toBe(400);
    expect((await admin(request(app).post('/api/admin/sim/slot').send({ slot: 1 }))).status).toBe(400);
    expect((await admin(request(app).post('/api/admin/sim/scan').send({}))).status).toBe(400);
  });

  it('simulator is disabled in production', async () => {
    config.simulatorEnabled = false;
    const res = await admin(request(app).post('/api/admin/sim/gate-done').send({ event: 'TIMEOUT' }));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('SIMULATOR_DISABLED');
  });
});
