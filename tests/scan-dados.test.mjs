// Transparência: os números do topo e os arquivos para baixar saem só da cadeia, exatos, sem ranking nem estimativa de dono.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { blockReward } from '../src/core/params.js';
import { addressToText } from '../src/core/address.js';
import { nova, COIN, minerar, moedaSimples, pagar, vazios, chave } from './raiz-util.mjs';

// 1. O que assustava saiu do app inteiro.
for (const f of ['mining-gauge.js', 'risk-chip.js', 'scan-mining-panel.js', 'mining-distribution.js']) assert.ok(!existsSync(new URL(`../src/ui/${f}`, import.meta.url)), `${f} saiu`);
const telas = readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')).join('\n');
for (const frase of ['Risco de 51%', 'com o maior endereço', 'com os 10 maiores', 'Distribuição da mineração', 'Distribuição das moedas', 'maior chave', 'Concentração alta']) assert.ok(!telas.includes(frase), `não aparece mais: ${frase}`);

// 2. Os arquivos trazem a cadeia inteira.
const { blocosCsv, recompensasCsv, taxasDoBloco, celulaCsv } = await import('../src/ui/scan-export.js');
const c = await nova();
const m = await moedaSimples(c, 100); await vazios(c, 4);
const p = await pagar([m], [{ value: 20 * COIN, addr: (await chave(140)).addr }, { value: 29 * COIN, addr: (await chave(141)).addr }]);
const r = await minerar(c, { txs: [p.bytes], taxas: COIN }); assert.equal(r.status, 'aceito', r.reason);
await minerar(c, { texto: 'mineradora-com-nome-comprido-' });
const linhas = (s) => s.trim().split('\r\n').map((l) => l.split(','));
const b = linhas(blocosCsv(c)), [cab, ...dados] = b, col = (n) => cab.indexOf(n);
assert.equal(dados.length, c.height + 1, 'uma linha por bloco, da gênese à ponta');
dados.forEach((l, i) => { assert.equal(l.length, cab.length); assert.equal(+l[0], i); assert.equal(l[1], c.best[i]); });
const comPagamento = dados[c.height - 1];
assert.equal(comPagamento[col('payments')], '1'); assert.equal(comPagamento[col('fees_blun')], '1.00000000');
assert.equal(taxasDoBloco(c, c.entryAt(c.height - 1)), COIN);
assert.match(dados[c.height][col('miner_tag')], /^mineradora-com-nome-comprido-\d+$/, 'assinatura inteira no arquivo');
const rec = linhas(await recompensasCsv(c)), rc = rec[0], soma = new Map();
for (const l of rec.slice(1)) soma.set(+l[0], (soma.get(+l[0]) ?? 0) + Math.round(+l[rc.indexOf('amount_blun')] * COIN));
for (let h = 1; h <= c.height; h++) assert.equal(soma.get(h), c.entryAt(h).txs[0].tx.outputs.reduce((s, o) => s + o.value, 0), `recompensas do bloco ${h} somam o total`);
const o = c.entryAt(1).txs[0].tx.outputs[0];
assert.equal(rec.find((l) => l[0] === '1')[rc.indexOf('address')], await addressToText(o.addr, o.type ?? 1));
// 3. A assinatura do bloco é texto livre de quem minera: não pode virar fórmula na planilha nem quebrar a linha.
assert.equal(celulaCsv('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
for (const ruim of ['+1', '-1', '@x', '\t=1', ' =1']) assert.ok(celulaCsv(ruim).replace(/^"/, '').startsWith("'"), ruim);
assert.equal(celulaCsv('a,b'), '"a,b"'); assert.equal(celulaCsv('Blokun'), 'Blokun');
// 4. Oferta: soma das moedas que existem, igual à emissão da regra.
const { emitido } = await import('../src/ui/scan-network.js');
let regra = 0; for (let h = 1; h <= c.height; h++) regra += blockReward(h, c.net);
assert.equal(emitido(c), regra);
console.log('✓ Transparência: sem medidores nem ranking; blocos e recompensas exatos para baixar');
