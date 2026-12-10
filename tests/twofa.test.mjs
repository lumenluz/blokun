// 2FA no consenso: saída que só gasta com a assinatura de dois aparelhos.
import { wotsKeygen, wotsSign } from '../src/core/wots.js';
import { encodeTx, decodeTx, txidOf, sighash, verifyTxSigs, twoFactorAddress, ADDR_TYPE_2FA } from '../src/core/tx.js';
const ok = (c, m) => { if (!c) { console.error('✗', m); process.exit(1); } };
const masterA = new Uint8Array(32).fill(1), masterB = new Uint8Array(32).fill(2), masterC = new Uint8Array(32).fill(3);
const [kA, kB, kC] = await Promise.all([wotsKeygen(masterA, 0), wotsKeygen(masterB, 0), wotsKeygen(masterC, 0)]);
const owner = await twoFactorAddress(kA.address, kB.address);
const prevTxid = new Uint8Array(32).fill(5);
const base = { coinbase: null, outputs: [{ value: 10n, type: 1, addr: kC.address }] };
const sign = async (signers) => {
  const tx = { ...base, inputs: [{ prevTxid, prevIndex: 0, sigs: signers.map(() => new Uint8Array(1120)) }] };
  const txid = await txidOf(tx); const d = await sighash(txid, 0);
  tx.inputs[0].sigs = await Promise.all(signers.map(([m, i]) => wotsSign(m, i, d)));
  const back = decodeTx(encodeTx(tx)).tx;
  return verifyTxSigs(back, await txidOf(back), [owner]);
};
ok(await sign([[masterA, 0], [masterB, 0]]) === null, 'os dois aparelhos assinam: aceito');
ok(await sign([[masterA, 0]]), 'só um aparelho: recusado');
ok(await sign([[masterB, 0], [masterA, 0]]), 'ordem trocada: recusado');
ok(await sign([[masterA, 0], [masterC, 0]]), 'aparelho estranho: recusado');
ok(await sign([[masterA, 0], [masterA, 0]]), 'mesmo aparelho duas vezes: recusado');
const out = decodeTx(encodeTx({ coinbase: { height: 1, extra: new Uint8Array(0) }, inputs: [], outputs: [{ value: 1n, type: ADDR_TYPE_2FA, addr: owner }] })).tx.outputs[0];
ok(out.type === ADDR_TYPE_2FA, 'saída 2FA mantém o tipo');
let bad = false; try { decodeTx(encodeTx({ ...base, inputs: [{ prevTxid, prevIndex: 0, sigs: [1, 2, 3].map(() => new Uint8Array(1120)) }] })); } catch { bad = true; }
ok(bad, 'três assinaturas: formato recusado');
console.log('✓ 2FA: gasta só com os dois aparelhos, na ordem certa; um só, trocado, estranho ou repetido é recusado');
