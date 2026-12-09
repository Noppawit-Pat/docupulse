import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT_PREFIX = 'scrypt';
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const HEX_PATTERN = /^[0-9a-f]+$/i;

/**
 * Hashes a plaintext password using scrypt with a 16-byte random salt (`scrypt$<saltHex>$<hashHex>`).
 */
export function hashPassword(plain: string): string {
  const salt = randomBytes(SALT_BYTES);
  const derived = scryptSync(plain, salt, KEY_BYTES);
  return `${SCRYPT_PREFIX}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt$<saltHex>$<hashHex>` hash in constant time.
 */
export function verifyPassword(plain: string, stored: string): boolean {
  if (!stored || typeof stored !== 'string') {
    return false;
  }

  const parts = stored.split('$');
  if (parts.length !== 3) {
    return false;
  }

  const [prefix, saltHex, hashHex] = parts;
  if (
    prefix !== SCRYPT_PREFIX ||
    !saltHex ||
    !hashHex ||
    saltHex.length % 2 !== 0 ||
    hashHex.length % 2 !== 0 ||
    !HEX_PATTERN.test(saltHex) ||
    !HEX_PATTERN.test(hashHex)
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (salt.length < 8 || expected.length < 16) {
      return false;
    }

    const actual = scryptSync(plain, salt, expected.length);
    if (actual.length !== expected.length) {
      return false;
    }

    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest.
 */
export function sha256Hex(val: string | Buffer): string {
  return createHash('sha256').update(val).digest('hex');
}

/**
 * Computes a lowercase hexadecimal HMAC-SHA256 signature.
 */
export function hmacSha256Hex(val: string, secret: string): string {
  return createHmac('sha256', secret).update(val).digest('hex');
}

/**
 * Compares two hexadecimal strings using constant-time equality.
 */
export function safeCompareHex(aHex: string, bHex: string): boolean {
  if (
    !aHex ||
    !bHex ||
    aHex.length !== bHex.length ||
    aHex.length % 2 !== 0 ||
    !HEX_PATTERN.test(aHex) ||
    !HEX_PATTERN.test(bHex)
  ) {
    return false;
  }

  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return timingSafeEqual(aBuf, bBuf);
}
