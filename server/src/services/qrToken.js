// QR token = <bookingId>.<qrNonce>.<hmac>
// hmac = base64url(HMAC_SHA256(QR_SECRET, bookingId + "." + qrNonce))
// The QR holds only this token, never personal data.
import crypto from 'node:crypto';

export function newNonce() {
  return crypto.randomBytes(12).toString('base64url');
}

function sign(bookingId, nonce, secret) {
  return crypto.createHmac('sha256', secret).update(`${bookingId}.${nonce}`).digest('base64url');
}

export function createToken(bookingId, nonce, secret) {
  return `${bookingId}.${nonce}.${sign(String(bookingId), nonce, secret)}`;
}

// Returns { bookingId, nonce } when the signature is valid, otherwise null.
export function verifyToken(token, secret) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [bookingId, nonce, mac] = parts;
  if (!bookingId || !nonce || !mac) return null;
  const expected = Buffer.from(sign(bookingId, nonce, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return { bookingId, nonce };
}
