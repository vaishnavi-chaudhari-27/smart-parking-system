// Builds the Express app (no network listening here, so tests can use supertest).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { publicRouter } from './routes/public.js';
import { adminRouter } from './routes/admin.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, '../../client/dist');

export function corsOptions() {
  return { origin: config.corsOrigins.length ? config.corsOrigins : true };
}

export function createApp() {
  const app = express();
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
  app.disable('x-powered-by');
  app.use(cors(corsOptions()));
  app.use(express.json({ limit: '20kb' }));

  app.use('/api', publicRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND', message: 'Unknown API route.' }));

  // Serve the React build (production). Any non-API path returns index.html (SPA routes).
  if (fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  // Error handler: known AppErrors keep their status; anything else is a 500 without details.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'BAD_JSON', message: 'Request body is not valid JSON.' });
    }
    if (err.status && err.code) {
      return res.status(err.status).json({ error: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}), ...(err.details ? { details: err.details } : {}) });
    }
    console.error('[http] unexpected error:', err);
    res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Something went wrong.' });
  });

  return app;
}
