// Endereços fixos da taxa da pool (decisão do Batista em 26/12/2026): ficam na carteira do projeto, com as mesmas 17
// palavras, e nunca se misturam com os da mineração dela. Rode com: node tests/raiz-taxa.test.mjs
import assert from 'node:assert/strict';
import { nucleoRaiz } from '../src/core/raiz-nucleo.js';
import { CONTA_TAXA, KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { inicioFilaCoinbase, mestreDaRaiz } from '../src/core/raiz.js';
import { lerRaizesDaTaxa } from '../src/pool/taxa.js';
import { fromHex, toHex } from '../src/core/bytes.js';
import { lerEndereco } from '../src/core/address.js';
import { ATIVA_EM, bloco, COIN, nova, vazios } from './raiz-util.mjs';

let ok = 0; const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };
/** Motor de mentira: galho diferente para cada chave-mestra e parte. */
let galhos = 0;
const falso = () => ({ async galho(m, corte, parte) { galhos++; if (!(parte & 63)) await new Promise((r) => setTimeout(r, 0)); const n = m.slice(); new DataView(n.buffer).setUint32(0, new DataView(n.buffer).getUint32(0) ^ (parte + 1)); return n; }, fechar() {} });
const nova_ = async (opcoes) => { const g = memoryKeyStore(), w = new KeyWallet(g, opcoes); w.g = g; w.motoresDeRaiz = () => [falso(), falso()]; return w; };

const w = await nova_(); await w.createNew(); let taxa, texto;
await t('cria as pedidas, em ordem, retoma do ponto em que parou e não repete', async () => {
  let visto = 0; w.guardarRaizACada = 0;
  await assert.rejects(w.garantirRaizesDaTaxa(3, { onProgress: ({ numero, total, fracao }) => { assert.equal(total, 3); if (numero === 2 && fracao > .5) { visto = fracao; throw new Error('fechou o app'); } } }), /fechou/);
  assert.ok(visto > .5); assert.equal(w.raizesDaTaxa().length, 1); const antes = galhos;
  taxa = await w.garantirRaizesDaTaxa(3); assert.equal(taxa.length, 3); assert.ok(galhos - antes < 2 * 2048 - 900, 'aproveitou o que já estava pronto');
  const n = galhos; assert.deepEqual(await w.garantirRaizesDaTaxa(3), taxa); assert.equal(galhos, n);
  assert.equal(new Set(taxa.map((r) => toHex(r.addr))).size, 3); assert.ok(w.state.raizes.every((r) => r.conta >= CONTA_TAXA));
});
await t('a mineração da mesma carteira usa outros endereços, antes e depois', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); assert.deepEqual(w.raizesDaPool(), []); assert.deepEqual(await w.linhasDasRaizesDaPool(), []);
  const minha = await w.garantirRaizesDaPool(c); assert.equal(minha.length, 2); assert.deepEqual(w.state.raizes.filter((r) => r.conta < CONTA_TAXA).map((r) => r.conta), [0, 1]);
  const deTaxa = new Set(taxa.map((r) => toHex(r.addr))); assert.ok(minha.every((r) => !deTaxa.has(toHex(r.addr)))); assert.equal((await w.linhasDasRaizesDaPool()).length, 2);
  assert.deepEqual(await w.garantirRaizesDaTaxa(3), taxa, 'criar as da mineração não muda as da taxa');
});
await t('o texto público traz endereço e folha 0, e o programa lê de volta', async () => {
  texto = await w.textoDasRaizesDaTaxa(); const linhas = texto.trim().split('\n'); assert.match(linhas[0], /^# blokun-raizes-da-taxa-v1 /); assert.equal(linhas.length, 4);
  for (const [i, l] of linhas.slice(1).entries()) { const [end, folha] = l.split(' '), a = await lerEndereco(end); assert.equal(a.tipo ?? a.type, 5); assert.equal(toHex(a.addr), toHex(taxa[i].addr)); assert.match(folha, /^[0-9a-f]{64}$/); }
  assert.ok(!texto.includes(w.phrase.split(' ')[0] + ' ' + w.phrase.split(' ')[1]) && !texto.includes(toHex(w.master)), 'nenhum segredo');
  const m = await mestreDaRaiz(w.master, 5, CONTA_TAXA); assert.equal(nucleoRaiz().endereco(m, 0).length, 32);
  const lidas = lerRaizesDaTaxa(await publicadas()); assert.deepEqual(lidas.map((r) => [r.tipo, toHex(r.addr)]), taxa.map((r) => [5, toHex(r.addr)]));
  for (const ruim of ['zz', '5 ' + 'a'.repeat(63) + ' ' + 'b'.repeat(64), '3 ' + 'a'.repeat(64) + ' ' + 'b'.repeat(64)]) assert.throws(() => lerRaizesDaTaxa(ruim)); assert.throws(() => lerRaizesDaTaxa([1, 1].map(() => '5 ' + 'a'.repeat(64) + ' ' + 'b'.repeat(64)).join('\n')), /repetid/); assert.deepEqual(lerRaizesDaTaxa('\n'), []);
});
async function publicadas() { return (await Promise.all(texto.trim().split('\n').slice(1).map(async (l) => { const [end, folha] = l.split(' '), a = await lerEndereco(end); return `5 ${toHex(a.addr)} ${folha}`; }))).join('\n'); }
await t('só com as 17 palavras: reconhece as publicadas, refaz e gasta a taxa recebida; outra carteira não gera nada', async () => {
  const c = await nova(), lista = lerRaizesDaTaxa(await publicadas()); await vazios(c, ATIVA_EM - 1); const b = await bloco(c, { cb: [{ value: COIN, type: 5, addr: taxa[0].addr }] }); assert.equal((await c.addBlock(b.bytes)).status, 'aceito'); await vazios(c, 13);
  const x = await nova_({ raizesDaTaxa: lista }); await x.restore(w.phrase, c); assert.equal(x.balance(c).spendable, 0); assert.equal(await x.faltamRaizesDaTaxa(), 3);
  await x.recuperarRaizesDaTaxa(c); assert.equal(await x.faltamRaizesDaTaxa(), 0); assert.deepEqual(x.raizesDaTaxa().map((r) => toHex(r.addr)), taxa.map((r) => toHex(r.addr))); assert.ok(x.isMine(toHex(taxa[0].addr))); assert.equal(x.balance(c).spendable, COIN);
  const n = galhos, y = await nova_({ raizesDaTaxa: lista }); await y.createNew(); assert.equal(await y.faltamRaizesDaTaxa(), 0); await y.recuperarRaizesDaTaxa(c); assert.equal(galhos, n, 'não gastou nem uma conta'); assert.equal(y.state.raizes?.length ?? 0, 0);
});
await t('publicação trocada: se o endereço refeito não é o publicado, a carteira recusa', async () => {
  const lista = lerRaizesDaTaxa((await publicadas()).split('\n').map((l) => { const [a, b, f] = l.split(' '); return `${a} ${b.replace(/^../, (z) => (z === '00' ? '01' : '00'))} ${f}`; }).join('\n')), c = await nova(), x = await nova_({ raizesDaTaxa: lista }); await x.restore(w.phrase, c);
  await assert.rejects(x.recuperarRaizesDaTaxa(c), /não confere/); assert.equal(x.raizesDaTaxa().length, 0);
});
await t('versão anterior do programa: abre a carteira com as raízes da taxa e continua lendo', async () => {
  const y = new KeyWallet(w.g); assert.equal(y.state.raizes.length, 5); assert.ok(inicioFilaCoinbase(5) === 32_768);
});
{ // a lista publicada: mudar uma letra dela muda quem recebe a taxa
  const { TAXA_RAIZES, TAXA_RAIZES_TEXTO, TAXA_TEXTO_COMPLETO } = await import('../src/pool/taxa.js'), { createHash } = await import('node:crypto'), { addressToText } = await import('../src/core/address.js');
  assert.equal(TAXA_RAIZES.length, 8); assert.equal(createHash('sha256').update(TAXA_RAIZES_TEXTO.trim()).digest('hex'), '84eee58feddfeca3cbaaf031a894c694accc23f04a5fc813a7121cad30b4ddbc');
  assert.match(await addressToText(TAXA_RAIZES[0].addr, 5), /^blk1aukd6yh3tglihlh6suygke63gau7etwl5vfepg6hn5lg5esdkstbj27zwkkq$/); for (const r of TAXA_RAIZES) assert.ok(!TAXA_TEXTO_COMPLETO().includes(await addressToText(r.addr, 5)));
  console.log('  ✓ lista publicada: os 8 endereços fixos da taxa, sem mistura com a lista de uso único');
}
console.log(`\n${ok} testes dos endereços fixos da taxa passaram`);
