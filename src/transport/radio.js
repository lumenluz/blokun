// The station exchanges public Blokun packets through audio or files.
import { decodePacket, encodeLocator, encodeRadioBlocks, PKT } from '../core/packets.js';
import { bytesEqual, fromHex, toHex } from '../core/bytes.js';
import { headerHash, HEADER_BYTES } from '../core/block.js';
import { handlePacket, paymentLocator } from './delivery.js';
import { MAX_TRANSFER_BYTES } from './fragments.js';

export const RADIO_BATCH_BYTES = 1800;
export const RADIO_FILE_BYTES = MAX_TRANSFER_BYTES;
const RADIO_HEADER_BYTES = 42;

export function radioRequest(chain, cursor) {
  const hashes = paymentLocator(chain);
  const checkpoint = cursor && chain.entries.get(cursor.hex);
  if (checkpoint?.status !== 'valid' || checkpoint.height === 0 || chain.best[checkpoint.height] === checkpoint.hex) return encodeLocator(hashes);

  const resume = fromHex(checkpoint.hex).slice(0, 8);
  return encodeLocator([resume, ...hashes.slice(0, -1).filter(hash => !bytesEqual(hash, resume)).slice(0, 9), hashes.at(-1)]);
}

export function radioReply(chain, hashes, maxBytes = RADIO_BATCH_BYTES) {
  if (!hashes.length || hashes.at(-1).length !== 8 ||
      toHex(hashes.at(-1)) !== chain.genesisHex.slice(0, 16)) throw Error('Pedido de blocos de outra rede ou inválido');
  const { blocks } = chain.blocksAfterLocator(hashes, maxBytes - RADIO_HEADER_BYTES);
  const batch = [];
  let size = RADIO_HEADER_BYTES;
  for (const block of blocks) {
    if (size + 4 + block.length > maxBytes) break;
    batch.push(block);
    size += 4 + block.length;
  }
  return { packet: encodeRadioBlocks(fromHex(chain.tipHex), chain.height, batch), tooLarge: blocks.length > 0 && !batch.length };
}

export function radioTipMatches(chain, advertised) {
  return advertised?.hex === chain.tipHex && advertised.height === chain.height;
}

export async function radioImport(ctx, bytes, origin) {
  if (bytes.length > RADIO_FILE_BYTES) throw Error('Pacote acima do limite da estação');
  const packet = decodePacket(bytes);
  if (packet.type === PKT.RADIO_BLOCKS) {
    const counts = await ctx.chain.importBlocks(packet.blocks);
    const tip = { hex: toHex(packet.tip), height: packet.height };
    const valid = !counts['inválido'] && !counts['órfão'];
    let cursor = null;
    if (!counts['inválido']) {
      for (let i = packet.blocks.length - 1; i >= 0; i--) {
        const blk = packet.blocks[i];
        const hex = toHex(await headerHash(blk.subarray(0, HEADER_BYTES)));
        const entry = ctx.chain.entries.get(hex);
        if (entry?.status === 'valid' && bytesEqual(entry.bytes, blk)) {
          cursor = { hex, height: entry.height, target: tip.hex };
          break;
        }
      }
    }
    return { kind: 'station-blocks', counts, tip, valid, cursor };
  }
  return handlePacket(ctx, bytes, origin, { retainFor: ctx.wallet ? hex => ctx.wallet.isMine(hex) : undefined });
}
