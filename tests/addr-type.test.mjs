// Byte de tipo nas saídas e no endereço escrito.
import { encodeTx, decodeTx, ADDR_TYPE_WOTS } from '../src/core/tx.js';
import { addressToText, addressFromText } from '../src/core/address.js';
import { NET } from '../src/core/params.js';
const ok = (c, m) => { if (!c) { console.error('✗', m); process.exit(1); } };
const addr = new Uint8Array(32).fill(9);
const tx = { coinbase: { height: 5, extra: new Uint8Array(0) }, inputs: [], outputs: [{ value: 100n, addr }] };
const bytes = encodeTx(tx);
const { tx: back } = decodeTx(bytes);
ok(back.outputs[0].type === ADDR_TYPE_WOTS && back.outputs[0].addr.every(v => v === 9), 'saída volta com tipo 1');
const bad = bytes.slice(); bad[bytes.length - 33] = 7;
let refused = false; try { decodeTx(bad); } catch { refused = true; }
ok(refused, 'tipo desconhecido é recusado');
const text = await addressToText(addr);
ok((await addressFromText(text)).every(v => v === 9), 'endereço ida e volta');
const t9 = await addressToText(addr, 9); refused = false;
try { await addressFromText(t9); } catch (e) { refused = /suportado/.test(e.message); }
ok(refused, 'endereço de tipo futuro: mensagem clara');
const hrp = NET.hrp, otherHrp = hrp === 'blk1' ? 'tblk1' : 'blk1'; NET.hrp = otherHrp; const other = await addressToText(addr); NET.hrp = hrp;
refused = false; try { await addressFromText(hrp + other.slice(otherHrp.length)); } catch { refused = true; }
ok(refused, 'endereço de outra rede não passa nem trocando o prefixo');
console.log('✓ tipo de endereço: saída e texto carregam o tipo; tipo desconhecido e outra rede recusados');
