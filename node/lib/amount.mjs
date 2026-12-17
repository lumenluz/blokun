// blokund · exact BLUN amounts.
//
// Internally every amount is an integer number of kostab (1 BLUN = 100,000,000 kostab). The JSON-RPC
// interface speaks BLUN decimals like bitcoind speaks BTC, but never through binary floating point:
// requests are parsed from the original JSON text and responses are written as raw JSON numbers with
// exactly 8 decimals.

import { COIN } from './networks.mjs';

export const COIN_BIG = BigInt(COIN);
export const MAX_MONEY = 21_000_000n * COIN_BIG;

export class RawNumber {
  constructor(source) { this.source = source; }
  toJSON() { return JSON.rawJSON(this.source); }
}

/** kostab (number or bigint) → raw JSON number "123.45678900". */
export function amountJSON(kostab) {
  const v = BigInt(kostab);
  const neg = v < 0n;
  const a = neg ? -v : v;
  return JSON.rawJSON(`${neg ? '-' : ''}${a / COIN_BIG}.${(a % COIN_BIG).toString().padStart(8, '0')}`);
}

/** kostab → "123.456789" (no trailing zeros), for messages. */
export function amountText(kostab) {
  const v = BigInt(kostab);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const frac = (a % COIN_BIG).toString().padStart(8, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / COIN_BIG}${frac ? '.' + frac : ''}`;
}

const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/**
 * BLUN amount from a request value (RawNumber from the exact JSON parser, string or safe number).
 * Throws an Error with `code = -3` (bitcoind "Invalid amount") on anything that is not exact.
 * @returns {bigint} kostab
 */
export function parseAmount(value, { allowZero = false } = {}) {
  const fail = (msg) => Object.assign(new Error(msg), { code: -3 });
  let text;
  if (value instanceof RawNumber) text = value.source;
  else if (typeof value === 'string') text = value.trim();
  else if (typeof value === 'number' && Number.isFinite(value)) text = String(value);
  else throw fail('Amount is not a number or string');
  const m = DECIMAL.exec(text);
  if (!m) throw fail('Invalid amount');
  if (m[1]) throw fail('Amount out of range');
  let digits = m[2] + (m[3] ?? '');
  let scale = (m[3] ?? '').length - Number(m[4] ?? 0); // value = digits × 10^-scale
  if (Math.abs(scale) > 40) throw fail('Invalid amount');
  // Normalise to exactly 8 decimals; any non-zero digit beyond the 8th is an error.
  if (scale > 8) {
    const extra = scale - 8;
    const dropped = digits.slice(-extra);
    if (/[^0]/.test(dropped)) throw fail('Invalid amount (more than 8 decimal places)');
    digits = digits.slice(0, -extra) || '0';
    scale = 8;
  }
  const kostab = BigInt(digits || '0') * 10n ** BigInt(8 - scale);
  if (kostab > MAX_MONEY) throw fail('Amount out of range');
  if (kostab === 0n && !allowZero) throw fail('Amount must be greater than 0');
  return kostab;
}
