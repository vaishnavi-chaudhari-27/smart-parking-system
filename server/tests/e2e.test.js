// Runs tools/e2e_sim.mjs (the full demo story) against an in-process server.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { useTestDb } from './helpers.js';
import { config } from '../src/config.js';
import { createServer } from '../src/server.js';
import { runE2E } from '../../tools/e2e_sim.mjs';

useTestDb();

let server;
let baseUrl;

beforeAll(async () => {
  server = createServer();
  await new Promise((resolve) => server.httpServer.listen(0, resolve));
  baseUrl = `http://localhost:${server.httpServer.address().port}`;
});

afterAll(async () => {
  await server.close();
});

describe('end-to-end simulator story', () => {
  it('passes every step with realistic debounce and minimum-stay timings', async () => {
    // Real timings would make the test take ~20 s; shortened but non-zero to exercise the retry path.
    config.scanDebounceSec = 1;
    config.minStaySec = 2;
    const lines = [];
    const steps = await runE2E({ baseUrl, adminKey: config.adminKey, log: (l) => lines.push(l), retryMs: 300 });
    expect(steps.every((s) => s.ok)).toBe(true);
    expect(steps.length).toBeGreaterThanOrEqual(18);
  }, 60000);
});
