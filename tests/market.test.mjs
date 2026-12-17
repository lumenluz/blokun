// Mercado P2P: validação das ofertas, conferência de assinatura e o ciclo publicar → ler → cancelar
// contra relays simulados (inclusive um relay mentiroso e um que não responde).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { montarOferta, lerEvento, consolidar, livro, parseDecimal, formatDecimal, normalizarContato, linkContato, etiquetas, KIND_OFERTA, TAG_MERCADO, VALIDADE_S } from '../src/market/ofertas.js';
import { buscarOfertas, publicarOferta, cancelarOferta, eventoValido, pubkeyDe } from '../src/market/rede.js';
import { makeEvent } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };
const sk = () => crypto.getRandomValues(new Uint8Array(32));
const base = { lado: 'vender', moeda: 'BRL', preco: '0,35', min: '10', max: '1000', pagamento: 'Pix', contatoTipo: 'telegram', contato: '@vendedor_blun', nota: '' };

// Relay simulado: guarda o evento mais novo por (autor, kind, d), responde REQ com EOSE.
function relaySimulado({ mentiroso = false, mudo = false } = {}) {
  const guardados = new Map();
  class WS {
    constructor() { setTimeout(() => this.onopen?.(), 1); }
    send(txt) {
      if (mudo) return;
      const m = JSON.parse(txt);
      const out = (d) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(d) }), 1);
      if (m[0] === 'EVENT') {
        const ev = m[1];
        const d = ev.tags.find((t) => t[0] === 'd')?.[1];
        const k = `${ev.pubkey}:${ev.kind}:${d}`;
        const ant = guardados.get(k);
        if (!ant || ev.created_at >= ant.created_at) guardados.set(k, ev);
        out(['OK', ev.id, true, '']);
      }
      if (m[0] === 'REQ') {
        for (let ev of guardados.values()) {
          if (mentiroso) ev = { ...ev, content: ev.content.replace(/"preco":"[^"]+"/, '"preco":"0.01"') }; // adultera o preço
          out(['EVENT', m[1], ev]);
        }
        out(['EOSE', m[1]]);
      }
    }
    close() { setTimeout(() => this.onclose?.(), 1); }
  }
  return { WS, guardados };
}
// Um "WebSocket" que encaminha cada URL ao relay simulado correspondente.
function rede(map) {
  return class { constructor(url) { return new map[url].WS(url); } };
}

console.log('Blokun — mercado P2P');

await test('formulário: valores canônicos, limites e mensagens claras', () => {
  const r = montarOferta(base);
  assert.equal(r.oferta.preco, '0.35');
  assert.equal(r.oferta.min, '10');
  assert.equal(r.oferta.contato.valor, 'vendedor_blun');
  assert.match(montarOferta({ ...base, min: '2000' }).erro, /mínima/);
  assert.match(montarOferta({ ...base, preco: '0,351' }).erro, /Preço/);           // BRL: 2 casas
  assert.ok(montarOferta({ ...base, moeda: 'BTC', preco: '0.00000123' }).oferta);   // BTC: 8 casas
  assert.match(montarOferta({ ...base, max: '21000001' }).erro, /total/);
  assert.match(montarOferta({ ...base, contato: 'https://evil.example/login' }).erro, /Contato/);
  assert.match(montarOferta({ ...base, pagamento: 'x'.repeat(61) }).erro, /pagamento/);
  assert.match(montarOferta({ ...base, lado: 'doar' }).erro, /comprar ou vender/);
  assert.equal(parseDecimal('1.123456789', 8), null);
  assert.equal(formatDecimal(parseDecimal('20999999.99999999', 8), 8), '20999999.99999999');
});

await test('contato vira link montado pelo Blokun, nunca um link vindo da rede', () => {
  assert.equal(linkContato(normalizarContato('telegram', 't.me/Fulano_123')), 'https://t.me/Fulano_123');
  assert.equal(linkContato(normalizarContato('x', 'https://x.com/blokunorg')), 'https://x.com/blokunorg');
  assert.equal(linkContato(normalizarContato('email', 'A@B.com')), 'mailto:a@b.com');
  assert.equal(normalizarContato('telegram', 'javascript:alert(1)'), null);
  assert.equal(normalizarContato('x', '@nome com espaço'), null);
  assert.equal(normalizarContato('email', 'x@y'), null);
});

await test('eventos forjados, adulterados, vencidos ou de outro mercado são descartados', async () => {
  const k = sk(), agora = Math.floor(Date.now() / 1000);
  const ev = await makeEvent(k, KIND_OFERTA, etiquetas('abc12345', 'vender', agora), JSON.stringify(montarOferta(base).oferta), agora);
  assert.ok(await eventoValido(ev));
  assert.ok(lerEvento(ev, agora));
  assert.equal(await eventoValido({ ...ev, content: ev.content.replace('0.35', '0.01') }), false);
  assert.equal(await eventoValido({ ...ev, pubkey: pubkeyDe(sk()) }), false);
  assert.equal(lerEvento(ev, agora + VALIDADE_S + 1), null);
  const longo = await makeEvent(k, KIND_OFERTA, [['d', 'abc12345'], ['t', TAG_MERCADO], ['expiration', String(agora + 30 * 86400)], ['lado', 'vender']], ev.content, agora);
  assert.equal(lerEvento(longo, agora), null, 'validade acima de 7 dias');
  const outro = await makeEvent(k, KIND_OFERTA, [['d', 'abc12345'], ['t', 'outra-coisa'], ['expiration', String(agora + 3600)], ['lado', 'vender']], ev.content, agora);
  assert.equal(lerEvento(outro, agora), null);
  const ladoTrocado = await makeEvent(k, KIND_OFERTA, etiquetas('abc12345', 'comprar', agora), ev.content, agora);
  assert.equal(lerEvento(ladoTrocado, agora), null);
  const naoCanonico = await makeEvent(k, KIND_OFERTA, etiquetas('abc12345', 'vender', agora), ev.content.replace('"0.35"', '"0.350"'), agora);
  assert.equal(lerEvento(naoCanonico, agora), null);
});

await test('livro: venda mais barata primeiro, compra mais cara primeiro; 3 ofertas por autor', () => {
  const agora = 1_900_000_000;
  const o = (autor, id, lado, preco, criada = agora) => ({ ...montarOferta({ ...base, lado, preco }).oferta, id, autor, criada, expira: agora + 100 });
  const lista = consolidar([o('a', 'id00000001', 'vender', '0.50'), o('b', 'id00000002', 'vender', '0.30'), o('c', 'id00000003', 'comprar', '0.20'), o('d', 'id00000004', 'comprar', '0.25'),
    o('e', 'e0000001', 'vender', '1', agora - 4), o('e', 'e0000002', 'vender', '1', agora - 3), o('e', 'e0000003', 'vender', '1', agora - 2), o('e', 'e0000004', 'vender', '1', agora - 1)]);
  assert.deepEqual(livro(lista, 'vender', 'BRL').map((x) => x.preco), ['0.3', '0.5', '1', '1', '1']);
  assert.deepEqual(livro(lista, 'comprar', 'BRL').map((x) => x.preco), ['0.25', '0.2']);
  assert.ok(!lista.some((x) => x.id === 'e0000001'), 'a mais antiga do autor que passou de 3 sai');
});

await test('ciclo real: publicar, ler de vários relays, corrigir, cancelar; relay mentiroso e relay mudo não atrapalham', async () => {
  const bom = relaySimulado(), mentiroso = relaySimulado({ mentiroso: true }), mudo = relaySimulado({ mudo: true });
  const relays = ['wss://bom', 'wss://mentiroso', 'wss://mudo'];
  const WS = rede({ 'wss://bom': bom, 'wss://mentiroso': mentiroso, 'wss://mudo': mudo });
  const k = sk();
  const p = await publicarOferta(k, montarOferta(base).oferta, { relays, WS, ms: 300 });
  assert.equal(p.aceitos, 2, 'os dois relays que respondem confirmam');
  let r = await buscarOfertas({ relays, WS, ms: 300 });
  assert.equal(r.relaysOk, 2);
  assert.equal(r.ofertas.length, 1);
  assert.equal(r.ofertas[0].preco, '0.35', 'a versão adulterada pelo relay mentiroso é descartada');
  assert.equal(r.ofertas[0].autor, pubkeyDe(k));
  await new Promise((res) => setTimeout(res, 1100)); // a versão nova precisa de created_at maior
  await publicarOferta(k, montarOferta({ ...base, preco: '0,40' }).oferta, { relays, WS, ms: 300, id: p.id });
  r = await buscarOfertas({ relays, WS, ms: 300 });
  assert.deepEqual(r.ofertas.map((x) => x.preco), ['0.4']);
  await new Promise((res) => setTimeout(res, 1100));
  await cancelarOferta(k, p.id, 'vender', { relays, WS, ms: 300 });
  r = await buscarOfertas({ relays, WS, ms: 300 });
  assert.equal(r.ofertas.length, 0, 'cancelada some do livro');
});

await test('sem nenhum relay respondendo: resolve vazio, sem travar', async () => {
  const mudo = relaySimulado({ mudo: true });
  const WS = rede({ 'wss://a': mudo, 'wss://b': mudo });
  const t0 = Date.now();
  const r = await buscarOfertas({ relays: ['wss://a', 'wss://b'], WS, ms: 200 });
  assert.deepEqual(r, { ofertas: [], relaysOk: 0 });
  assert.ok(Date.now() - t0 < 1500);
  class Quebra { constructor() { throw new Error('sem rede'); } }
  assert.deepEqual(await buscarOfertas({ relays: ['wss://a'], WS: Quebra, ms: 200 }), { ofertas: [], relaysOk: 0 });
  assert.equal((await publicarOferta(sk(), montarOferta(base).oferta, { relays: ['wss://a'], WS: Quebra, ms: 200 })).aceitos, 0);
});

await test('relay que derruba a primeira conexão (como o damus às vezes faz): reconecta sozinho', async () => {
  const bom = relaySimulado();
  let tentativas = 0;
  class Instavel {
    constructor(url) {
      tentativas++;
      if (tentativas % 2 === 1) { this.readyState = 0; setTimeout(() => { this.onerror?.({}); this.onclose?.({}); }, 5); return; }
      return new bom.WS(url);
    }
    send() {} close() {}
  }
  const k = sk();
  const p = await publicarOferta(k, montarOferta(base).oferta, { relays: ['wss://x'], WS: Instavel, ms: 4000 });
  assert.equal(p.aceitos, 1, 'publica na segunda tentativa');
  const r = await buscarOfertas({ relays: ['wss://x'], WS: Instavel, ms: 4000 });
  assert.equal(r.relaysOk, 1); assert.equal(r.ofertas.length, 1, 'lê na segunda tentativa');
  // Relay que nunca conecta: desiste dentro do prazo, sem laço infinito.
  class Morto { constructor() { setTimeout(() => this.onerror?.({}), 5); } send() {} close() {} }
  const t0 = Date.now();
  assert.equal((await buscarOfertas({ relays: ['wss://x'], WS: Morto, ms: 4000 })).relaysOk, 0);
  assert.ok(Date.now() - t0 < 4000, 'respeita o prazo');
  // Relay que recusa a busca (CLOSED): não conta como resposta.
  class Recusa { constructor() { setTimeout(() => this.onopen?.(), 1); } send(t) { const m = JSON.parse(t); setTimeout(() => this.onmessage?.({ data: JSON.stringify(['CLOSED', m[1], 'auth-required: ']) }), 1); } close() {} }
  assert.equal((await buscarOfertas({ relays: ['wss://x'], WS: Recusa, ms: 1000 })).relaysOk, 0);
});

console.log(`${n} testes do mercado passaram`);
