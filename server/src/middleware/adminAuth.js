// Protects admin routes with the x-admin-key header (constant-time comparison).
import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../errors.js';

export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function isAdminKey(key) {
  return safeEqual(key, config.adminKey);
}

export function adminAuth(req, res, next) {
  if (!isAdminKey(req.get('x-admin-key'))) {
    return next(new AppError(401, 'ADMIN_KEY_REQUIRED', 'A valid admin key is required.'));
  }
  next();
}
