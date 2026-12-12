// Testes da divisão da pool (Parte 1). Rodar: node tests/pool-divisao.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dividir, PAGAMENTO_MINIMO, MAX_SAIDAS } from '../src/pool/divisao.js';

const BLUN = 100_000_000n;
const end = (n) => ({ tipo: 1, addr: createHash('sha256').update('end' + n).digest() });
const sem = (n) => new Uint8Array(createHash('sha256').update('sem' + n).digest());
const taxa = end('taxa');
const hex = (u) => Buffer.from(u).toString('hex');
const soma = (s) => s.reduce((a, o) => a + o.value, 0n);
let ok = 0;
const t = (nome, fn) => { fn(); ok++; console.log('✓', nome); };

t('Taxa é exatamente 2% e vem como primeira saída', () => {
  const a = end(1);
  const r = dividir({ total: 50n * BLUN, partes: [{ ...a, peso: 10n }], autor: a, taxa, semente: sem(1) });
  assert.equal(r.taxa, 1n * BLUN);
  assert.equal(hex(r.saidas[0].addr), hex(taxa.addr));
  assert.equal(r.saidas[0].value, 1n * BLUN);
  assert.equal(r.saidas[1].value, 49n * BLUN);
});

t('Nada se cria; o que não é pago fica sem dono, às claras (soma + sem dono = total)', () => {
  for (let i = 0; i < 300; i++) {
    const n = 1 + (i % 40);
    const partes = Array.from({ length: n * 3 }, (_, j) => ({ ...end(j % n), peso: BigInt(1 + ((i * 7 + j * 13) % 97)) }));
    const total = 50n * BLUN + BigInt(i * 12345 + 7);
    const r = dividir({ total, partes, autor: end(0), taxa, semente: sem(i) });
    assert.equal(soma(r.saidas), total);
    assert.ok(r.semDono < 10_000_000n, 'só fica sem dono poeira abaixo de 0,1 BLUN');
    const pagamentos = r.semDono ? r.saidas.slice(0, -1) : r.saidas;
    assert.ok(pagamentos.every((o) => o.value >= 10_000_000n), 'todo pagamento da pool vale pelo menos 0,1 BLUN');
    if (r.semDono) { const z = r.saidas.at(-1); assert.ok(z.addr.every((x) => x === 0) && z.value === r.semDono, 'sem dono vai para o endereço zero, às claras'); }
    assert.equal(r.taxa, (total * 2n) / 100n);
    assert.ok(r.saidas.length <= MAX_SAIDAS);
  }
});

t('Divisão proporcional ao trabalho (3 : 1)', () => {
  const a = end('A'), b = end('B');
  const r = dividir({ total: 100n * BLUN, partes: [{ ...a, peso: 3n }, { ...b, peso: 1n }], autor: b, taxa, semente: sem(2) });
  const v = Object.fromEntries(r.saidas.map((o) => [hex(o.addr), o.value]));
  assert.equal(v[hex(a.addr)], 7350000000n);  // 98 BLUN × 3/4
  assert.equal(v[hex(b.addr)], 2450000000n);  // 98 BLUN × 1/4
});

t('Várias partes do mesmo endereço somam o peso', () => {
  const a = end('A'), b = end('B');
  const r1 = dividir({ total: 10n * BLUN, partes: [{ ...a, peso: 2n }, { ...a, peso: 2n }, { ...b, peso: 4n }], autor: a, taxa, semente: sem(3) });
  const r2 = dividir({ total: 10n * BLUN, partes: [{ ...a, peso: 4n }, { ...b, peso: 4n }], autor: a, taxa, semente: sem(3) });
  assert.deepEqual(r1.saidas.map((o) => o.value), r2.saidas.map((o) => o.value));
});

t('Ordem de chegada das partes não muda nada (determinística)', () => {
  const partes = Array.from({ length: 60 }, (_, j) => ({ ...end(j % 25), peso: BigInt(1 + j) }));
  const base = dividir({ total: 50n * BLUN, partes, autor: end(3), taxa, semente: sem(4) });
  for (let k = 0; k < 20; k++) {
    const emb = [...partes].sort(() => Math.random() - 0.5);
    const r = dividir({ total: 50n * BLUN, partes: emb, autor: end(3), taxa, semente: sem(4) });
    assert.deepEqual(r.saidas.map((o) => hex(o.addr) + ':' + o.value), base.saidas.map((o) => hex(o.addr) + ':' + o.value));
  }
});

t('Sobra do arredondamento vai para o autor da parte vencedora', () => {
  const a = end('A'), b = end('B'), c = end('C');
  const total = 1_000_000_001n; // 98% = 980000000 (resto 0,98 kostab arredondado)
  const r = dividir({ total, partes: [{ ...a, peso: 1n }, { ...b, peso: 1n }, { ...c, peso: 1n }], autor: c, taxa, semente: sem(5) });
  const v = Object.fromEntries(r.saidas.map((o) => [hex(o.addr), o.value]));
  const resto = total - r.taxa;
  assert.equal(v[hex(a.addr)], resto / 3n);
  assert.equal(v[hex(c.addr)], resto - 2n * (resto / 3n));
});

t('Abaixo de 0,1 BLUN: um sorteio leva toda a poeira', () => {
  const grande = end('G');
  const partes = [{ ...grande, peso: 1_000_000n }];
  for (let i = 0; i < 50; i++) partes.push({ ...end('p' + i), peso: 100n + BigInt(i) });
  const r = dividir({ total: 50n * BLUN, partes, autor: grande, taxa, semente: sem(6) });
  assert.equal(r.saidas.length, 3); // taxa + grande + vencedor
  assert.equal(r.sorteio.participantes, 50);
  assert.ok(r.saidas.every((o, i) => i === 0 || o.value > 0n));
  assert.equal(soma(r.saidas), 50n * BLUN);
});

t('Sorteio é justo: na média cada pequeno recebe o que lhe cabe', () => {
  const grande = end('G');
  const pequenos = [end('x'), end('y'), end('z')];
  const pesos = [2n, 3n, 5n]; // 20%, 30%, 50% da poeira (soma ≈ 0,16 BLUN: há sorteio; cada um < 0,1 BLUN)
  const partes = [{ ...grande, peso: 30_000n }, ...pequenos.map((p, i) => ({ ...p, peso: pesos[i] * 10n }))];
  const ganhou = new Map();
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const r = dividir({ total: 50n * BLUN, partes, autor: grande, taxa, semente: sem('j' + i) });
    ganhou.set(r.sorteio.vencedor, (ganhou.get(r.sorteio.vencedor) || 0) + 1);
  }
  pequenos.forEach((p, i) => {
    const f = (ganhou.get('01' + hex(p.addr)) || 0) / N;
    const esperado = Number(pesos[i]) / 10;
    assert.ok(Math.abs(f - esperado) < 0.015, `frequência ${f} longe de ${esperado}`);
  });
});

t('Limite de 255 saídas com 400 mineradores', () => {
  const partes = Array.from({ length: 400 }, (_, j) => ({ ...end(j), peso: BigInt(1000 + j) }));
  const r = dividir({ total: 5000n * BLUN, partes, autor: end(399), taxa, semente: sem(7) });
  assert.ok(r.saidas.length >= MAX_SAIDAS - 1 && r.saidas.length <= MAX_SAIDAS, `saídas: ${r.saidas.length}`); // 1 vaga fica reservada para o 'sem dono'
  assert.ok(r.sorteio && r.sorteio.participantes === 400 - 252);
  assert.equal(soma(r.saidas), 5000n * BLUN);
  // quem ficou com saída própria é sempre mais pesado que quem foi para o sorteio
  const comSaida = new Set(r.saidas.slice(1).filter((o) => !o.addr.every((x) => x === 0)).map((o) => hex(o.addr)));
  const pesosCom = partes.filter((p) => comSaida.has(hex(p.addr)) && r.sorteio.vencedor !== '01' + hex(p.addr)).map((p) => p.peso);
  const pesosSem = partes.filter((p) => !comSaida.has(hex(p.addr))).map((p) => p.peso);
  assert.ok(pesosSem.every((s) => pesosCom.every((c) => c >= s)));
});

t('Poeira que soma menos de 0,1 BLUN não é sorteada: fica sem dono (pagamento sempre reconhecível)', () => {
  const grande = end('G');
  const r = dividir({ total: 50n * BLUN, partes: [{ ...grande, peso: 10_000_000n }, { ...end('mini'), peso: 1n }], autor: grande, taxa, semente: sem(11) });
  assert.equal(r.saidas.length, 3); // taxa + grande + sem dono
  assert.ok(r.semDono > 0n && r.semDono < 10_000_000n);
  assert.equal(soma(r.saidas), 50n * BLUN);
});

t('Peso de lista sem endereço livre fica sem dono, não vai para os outros (auditoria C1)', () => {
  const a = end('A'), b = end('B');
  const normal = dividir({ total: 100n * BLUN, partes: [{ ...a, peso: 1n }, { ...b, peso: 1n }], autor: a, taxa, semente: sem(12) });
  const comVitima = dividir({ total: 100n * BLUN, partes: [{ ...a, peso: 1n }, { ...b, peso: 1n }], autor: a, taxa, semente: sem(12), semDono: 2n });
  const va = (r) => r.saidas.find((o) => Buffer.from(o.addr).equals(Buffer.from(a.addr))).value;
  assert.equal(va(normal), 49n * BLUN);
  assert.equal(va(comVitima), 2450000000n); // continua recebendo só a sua parte (1/4), não a da vítima
  assert.equal(comVitima.semDono, 49n * BLUN);
});

t('Endereço do minerador igual ao da taxa é recusado', () => {
  assert.throws(() => dividir({ total: 50n * BLUN, partes: [{ ...taxa, peso: 1n }], autor: taxa, taxa, semente: sem(8) }), /taxa/);
});

t('Entradas inválidas são recusadas', () => {
  const a = end('A');
  const base = { total: 50n * BLUN, partes: [{ ...a, peso: 1n }], autor: a, taxa, semente: sem(9) };
  assert.throws(() => dividir({ ...base, total: 0n }));
  assert.throws(() => dividir({ ...base, total: 50 }));
  assert.throws(() => dividir({ ...base, partes: [] }));
  assert.throws(() => dividir({ ...base, partes: [{ ...a, peso: 0n }] }));
  assert.throws(() => dividir({ ...base, autor: end('fora') }));
  assert.throws(() => dividir({ ...base, semente: new Uint8Array(31) }));
  assert.throws(() => dividir({ ...base, partes: [{ tipo: 1, addr: new Uint8Array(31), peso: 1n }] }));
});

t('Mínimo de pagamento é 0,1 BLUN', () => assert.equal(PAGAMENTO_MINIMO, 10_000_000n));

console.log(`\nPool · divisão: ${ok} testes passaram.`);
