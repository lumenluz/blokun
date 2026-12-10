// Blokun — pacotes que viajam por som, luz, texto ou arquivo.
//   "LM" | versão u8 (=2) | tipo u8 | corpo
//   tipo 2    CÓDIGO DE RECEBER: n u8 | endereços (32 B cada) [| m u8 | ponto da cadeia de quem recebe (8 B cada)]
//   tipo 0x10 TRANSAÇÃO:         bytes da transação
//   tipo 0x11 MEU PONTO:         n u8 | hashes truncados (8 B cada) — pedido de sincronização
//   tipo 0x12 BLOCOS:            n u16 | (tamanho u32 | bloco) × n
//   tipo 0x13 PAGAMENTO:         n u8 | (tamanho u16 | transação) × n — dependências primeiro, o pagamento por último
//   tipo 0x14 PAGAMENTO+PROVA:   nb u16 | (tamanho u32 | bloco) × nb | depois igual ao 0x13 — leva os blocos que quem
//                                recebe ainda não tem (moedas mineradas offline), para conferir sem internet

import { concatBytes, u16be, readU16be, u32be, readU32be } from './bytes.js';
import { ADDR_BYTES } from './wots.js';

export const PACKET_VERSION = 2;
export const PKT = { RECEIVE: 2, TX: 0x10, LOCATOR: 0x11, BLOCKS: 0x12, PAYMENT: 0x13, PAYMENT_PROOF: 0x14, ACK: 0x15, PAIR: 0x16,
  PENDING_ACK: 0x17, SESSION_HELLO: 0x18, SESSION_OFFER: 0x19, SESSION_ACK: 0x1a, RADIO_BLOCKS: 0x1b, SESSION_ACK_SEEN: 0x1c, SESSION_QR: 0x1d };

const head = (type) => Uint8Array.of(0x42, 0x4b, PACKET_VERSION, type);

export function encodeReceiveCode(addrs, locator = []) {
  const loc = locator.slice(0, 255);
  return concatBytes(head(PKT.RECEIVE), Uint8Array.of(addrs.length), ...addrs, ...(loc.length ? [Uint8Array.of(loc.length), ...loc] : []));
}
export function encodeTxPacket(txBytes) { return concatBytes(head(PKT.TX), txBytes); }
export function encodePayment(txs, blocks = []) {
  if (!txs.length || txs.length > 255) throw new Error('Pacote de pagamento inválido');
  const body = [Uint8Array.of(txs.length), ...txs.flatMap((t) => [u16be(t.length), t])];
  if (!blocks.length) return concatBytes(head(PKT.PAYMENT), ...body);
  return concatBytes(head(PKT.PAYMENT_PROOF), u16be(blocks.length), ...blocks.flatMap((b) => [u32be(b.length), b]), ...body);
}
// tipo 0x15 RECEBIDO: txid (32 B) — quem recebeu devolve pela luz; quem pagou vê "chegou"
// PAIR only acknowledges discovery, never acceptance or payment authorization.
export function encodePair(addr) { if(!(addr instanceof Uint8Array)||addr.length!==ADDR_BYTES)throw Error('Destino inválido');return concatBytes(head(PKT.PAIR),addr); }
export function encodeAck(txid, pending = false) { return concatBytes(head(pending ? PKT.PENDING_ACK : PKT.ACK), txid); }
export function encodeSessionHello(nonce) { return concatBytes(head(PKT.SESSION_HELLO), nonce); }
export function encodeSessionOffer(nonce, publicKey, addr, locator) {
  return concatBytes(head(PKT.SESSION_OFFER), nonce, publicKey, encodeReceiveCode([addr], locator));
}
export function encodeSessionAck(txid, pending, signature) {
  return concatBytes(head(PKT.SESSION_ACK), Uint8Array.of(Number(pending)), txid, signature);
}
// A short echo of this session's signed receipt closes the audio exchange.
export function encodeSessionAckSeen(signature) {
  return concatBytes(head(PKT.SESSION_ACK_SEEN), signature.subarray(0, 16));
}
export function encodeSessionQR(nonce) { return concatBytes(head(PKT.SESSION_QR), nonce); }
export function encodeLocator(hashes) { return concatBytes(head(PKT.LOCATOR), Uint8Array.of(hashes.length), ...hashes); }
export function encodeBlocks(blocks) {
  return concatBytes(head(PKT.BLOCKS), u16be(blocks.length), ...blocks.flatMap((b) => [u32be(b.length), b]));
}
export function encodeRadioBlocks(tip, height, blocks) {
  if (tip.length !== 32 || !Number.isInteger(height) || height < 0 || height > 0xffffffff) throw Error('Ponta da estação inválida');
  return concatBytes(head(PKT.RADIO_BLOCKS), tip, u32be(height), encodeBlocks(blocks).subarray(4));
}

export function decodePacket(u8) {
  if (u8.length < 4 || u8[0] !== 0x42 || u8[1] !== 0x4b) throw new Error('Não é um pacote Blokun');
  if (u8[2] === 1) throw new Error('Pacote da versão antiga (v0.1, notas). Esta versão usa a cadeia Blokun.');
  if (u8[2] !== PACKET_VERSION) throw new Error(`Versão de pacote desconhecida (${u8[2]})`);
  const type = u8[3];
  const body = u8.subarray(4);
  if (type === PKT.RECEIVE) {
    const n = body[0];
    if(!n||n>16||body.length<1+n*ADDR_BYTES)throw Error('Código de recebimento inválido');
    const addrs = [];
    for (let i = 0; i < n; i++) addrs.push(body.slice(1 + i * ADDR_BYTES, 1 + (i + 1) * ADDR_BYTES));
    if (addrs.some((a) => a.length !== ADDR_BYTES)) throw new Error('Código de recebimento truncado');
    let off = 1 + n * ADDR_BYTES;
    const locator = [];
    if (off < body.length) {
      const m = body[off++];
      if(body.length!==off+m*8)throw Error('Localizador truncado');
      for (let i = 0; i < m; i++) { const hsh = body.slice(off, off + 8); off += 8; if (hsh.length === 8) locator.push(hsh); }
    }
    return { type, addrs, locator };
  }
  if (type === PKT.TX) return { type, tx: body.slice() };
  if (type === PKT.PAYMENT || type === PKT.PAYMENT_PROOF) {
    let off = 0;
    const blocks = [];
    if (type === PKT.PAYMENT_PROOF) {
      if (body.length < 2) throw new Error('Pagamento truncado');
      const nb = readU16be(body, 0); off = 2;
      for (let i = 0; i < nb; i++) {
        if (off + 4 > body.length) throw new Error('Pagamento truncado');
        const len = readU32be(body, off); off += 4;
        if (off + len > body.length) throw new Error('Pagamento truncado');
        blocks.push(body.slice(off, off + len)); off += len;
      }
    }
    const n = body[off++];
    if(!n)throw Error('Pagamento vazio');
    const txs = [];
    for (let i = 0; i < n; i++) {
      if (off + 2 > body.length) throw new Error('Pagamento truncado');
      const len = readU16be(body, off); off += 2;
      if (off + len > body.length) throw new Error('Pagamento truncado');
      txs.push(body.slice(off, off + len)); off += len;
    }
    if (!txs.length||off!==body.length) throw new Error('Pagamento inválido');
    return { type: PKT.PAYMENT, txs, tx: txs[txs.length - 1], blocks };
  }
  if(type===PKT.PAIR){if(body.length!==ADDR_BYTES)throw Error('Pareamento inválido');return {type,addr:body.slice()};}
  if (type === PKT.ACK || type === PKT.PENDING_ACK) {
    if (body.length !== 32) throw new Error('Recebido truncado');
    return { type, txid: body };
  }
  if (type === PKT.SESSION_HELLO || type === PKT.SESSION_QR) {
    if (body.length !== 8) throw Error('Solicitação de pagamento inválida');
    return { type, nonce: body.slice() };
  }
  if (type === PKT.SESSION_OFFER) {
    if (body.length < 65 || body.length > 114 || body[43] !== PKT.RECEIVE) throw Error('Destino inválido');
    const code = decodePacket(body.subarray(40));
    if (code.addrs.length !== 1 || code.locator.length > 6) throw Error('Destino inválido');
    return { ...code, type, nonce: body.slice(0, 8), publicKey: body.slice(8, 40) };
  }
  if (type === PKT.SESSION_ACK) {
    if (body.length !== 97 || body[0] > 1) throw Error('Recibo inválido');
    return { type, pending: body[0] === 1, txid: body.slice(1, 33), signature: body.slice(33) };
  }
  if (type === PKT.SESSION_ACK_SEEN) {
    if (body.length !== 16) throw Error('Retorno de recibo inválido');
    return { type, tag: body };
  }
  if (type === PKT.LOCATOR) {
    const n = body[0];
    if (body.length !== 1 + n * 8) throw Error('Localizador inválido');
    return { type, hashes: Array.from({ length: n }, (_, i) => body.slice(1 + i * 8, 9 + i * 8)) };
  }
  if (type === PKT.BLOCKS || type === PKT.RADIO_BLOCKS) {
    const prefix = type === PKT.RADIO_BLOCKS ? 36 : 0;
    if (body.length < prefix + 2) throw Error('Pacote de blocos truncado');
    const n = readU16be(body, prefix);
    let off = prefix + 2;
    const blocks = [];
    for (let i = 0; i < n; i++) {
      if (off + 4 > body.length) throw Error('Pacote de blocos truncado');
      const len = readU32be(body, off); off += 4;
      if (!len || off + len > body.length) throw Error('Tamanho de bloco inválido');
      blocks.push(body.slice(off, off + len)); off += len;
    }
    if (off !== body.length) throw Error('Bytes excedentes no pacote de blocos');
    if (prefix) return { type, blocks, tip: body.slice(0, 32), height: readU32be(body, 32) };
    return { type, blocks };
  }
  throw new Error(`Tipo de pacote desconhecido (${type})`);
}
