import { HEADER_BYTES, headerHash } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';

export function blockRecord(height, bytes) {
  const prefix = Buffer.alloc(8);
  prefix.writeUInt32BE(height);
  prefix.writeUInt32BE(bytes.length, 4);
  return Buffer.concat([prefix, bytes]);
}

export function readBlockRecords(buffer, maxBlockBytes) {
  const records = [];
  let consumed = 0;
  while (consumed + 8 <= buffer.length) {
    const height = buffer.readUInt32BE(consumed);
    const size = buffer.readUInt32BE(consumed + 4);
    const end = consumed + 8 + size;
    if (size < HEADER_BYTES || size > maxBlockBytes || end > buffer.length) break;
    records.push({ height, bytes: new Uint8Array(buffer.subarray(consumed + 8, end)) });
    consumed = end;
  }
  return { records, consumed };
}

/** A cópia pública passa pelas mesmas validações dos blocos recebidos pelos relays. */
export async function verifyBootstrap(chain, buffer, progress = () => {}) {
  const { records, consumed } = readBlockRecords(buffer, chain.net.maxBlockBytes);
  if (!records.length || consumed !== buffer.length) throw new Error('Cópia inicial incompleta.');
  const tip = records.at(-1);
  const tipHash = toHex(await headerHash(tip.bytes.subarray(0, HEADER_BYTES)));
  if (chain.entryAt(tip.height)?.hex === tipHash) return tip.height;

  let previous = chain.genesisHex;
  for (const [index, record] of records.entries()) {
    if (record.height !== index + 1 || toHex(record.bytes.subarray(1, 33)) !== previous) {
      throw new Error('A cópia inicial não liga todos os blocos ao gênese da Blokun.');
    }
    const result = await chain.addBlock(record.bytes, { quiet: true });
    if (result.status !== 'aceito' && result.status !== 'duplicado') {
      throw new Error('Bloco #' + record.height + ' recusado · ' + (result.reason || result.status));
    }
    const entry = chain.entries.get(result.hex);
    if (!entry || entry.height !== record.height || entry.status !== 'valid') {
      throw new Error('Altura inválida na cópia inicial.');
    }
    previous = result.hex;
    if (record.height % 100 === 0 || record === tip) progress(record.height, tip.height);
  }
  return tip.height;
}
