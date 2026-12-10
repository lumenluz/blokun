import { randomBytes } from '../core/bytes.js';
import { taggedHash } from '../core/hash.js';
import { encodeSessionAck } from '../core/packets.js';

export function createReceiptKey() {
  const schnorr = globalThis.nobleSchnorr.schnorr;
  const secret = schnorr.utils.randomSecretKey();
  return { secret, publicKey: schnorr.getPublicKey(secret) };
}

function receiptHash(nonce, address, txid, pending) {
  return taggedHash('lumen/acoustic-receipt/v1', nonce, address, txid, Uint8Array.of(Number(pending)));
}

export async function signReceipt(session, txid, pending) {
  const hash = await receiptHash(session.nonce, session.address, txid, pending);
  const signature = globalThis.nobleSchnorr.schnorr.sign(hash, session.secret, randomBytes(32));
  return encodeSessionAck(txid, pending, signature);
}

export async function verifyReceipt(session, receipt) {
  const hash = await receiptHash(session.nonce, session.address, receipt.txid, receipt.pending);
  return globalThis.nobleSchnorr.schnorr.verify(receipt.signature, hash, session.publicKey);
}
