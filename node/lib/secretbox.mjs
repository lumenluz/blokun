// blokund · wallet secret encryption at rest: scrypt (N=2^17, r=8, p=1) + AES-256-GCM.

import { scryptSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

const PARAMS = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export function seal(secret, passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('passphrase must have at least 12 characters');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase.normalize('NFKC'), salt, 32, PARAMS);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(secret), c.final()]);
  key.fill(0);
  return { kdf: 'scrypt', N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, salt: salt.toString('hex'), iv: iv.toString('hex'), ct: ct.toString('hex'), tag: c.getAuthTag().toString('hex') };
}

/** Returns the secret, or null if the passphrase is wrong. */
export function open(box, passphrase) {
  const key = scryptSync(String(passphrase).normalize('NFKC'), Buffer.from(box.salt, 'hex'), 32, { N: box.N, r: box.r, p: box.p, maxmem: PARAMS.maxmem });
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'hex'));
    d.setAuthTag(Buffer.from(box.tag, 'hex'));
    return new Uint8Array(Buffer.concat([d.update(Buffer.from(box.ct, 'hex')), d.final()]));
  } catch { return null; } finally { key.fill(0); }
}
