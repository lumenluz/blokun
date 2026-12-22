// Simulador da pool Blokun (Fase 3).
// Usa o código real da pool (divisão, formato da parte, cadeia de partes e todas as regras de validade).
// Só a prova de trabalho é trocada por sorteio estatístico: quem acha cada parte é decidido pela força
// de cada minerador, e cada parte vira bloco da rede com a chance exata (alvo da parte ÷ alvo da rede).
//
// Uso: node --no-warnings sim/pool-simulador.mjs [cenário] [dias] [semente]
//   cenários: normal | pequenos | entra-e-sai | latencia | dominante | todos

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { encodeTx } from '../src/core/tx.js';
import { encodeHeader, compactToTarget, targetToCompact, workOf } from '../src/core/block.js';
import { sha256 } from '../src/core/hash.js';
import { toHex } from '../src/core/bytes.js';
import { extraDaParte, encodeParte, encodeLista } from '../src/pool/parte.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { precisaTrocar, reservaDaCauda, SEGUNDOS_CAUDA, TAMANHO_LISTA } from '../src/pool/enderecos.js';

const BLUN = 100_000_000n;
const RECOMPENSA = 50n * BLUN;
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
const fromHex = (h) => new Uint8Array(Buffer.from(h, 'hex'));
const chave = (tipo, addr) => tipo.toString(16).padStart(2, '0') + toHex(addr);

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const expo = (r, taxa) => -Math.log(1 - r()) / taxa;

// ---------------------------------------------------------------- cenários

function cenario(nome, r) {
  const m = [];
  const add = (n, de, ate, extra = {}) => { for (let i = 0; i < n; i++) m.push({ hs: de * Math.pow(ate / de, r()), ...extra }); };
  switch (nome) {
    case 'normal':      add(40, 150, 50_000); return { mineiros: m, redeForaDaPool: 300_000, latencia: [0.2, 2] };
    case 'pequenos':    add(190, 150, 800); add(2, 40_000, 60_000); return { mineiros: m, redeForaDaPool: 400_000, latencia: [0.2, 2] };
    case 'entra-e-sai': add(20, 300, 20_000); add(30, 300, 20_000, { meioPeriodo: true }); return { mineiros: m, redeForaDaPool: 250_000, latencia: [0.2, 2] };
    case 'latencia':    add(40, 150, 50_000); return { mineiros: m, redeForaDaPool: 300_000, latencia: [3, 15] };
    case 'celulares':   add(3, 4_000, 60_000); add(3, 4, 25); return { mineiros: m, redeForaDaPool: 60_000, latencia: [0.2, 2] };
    case 'dominante':   return {
      mineiros: [{ hs: 950_000 }, { hs: 50_000 }], redeForaDaPool: 0,
      latencia: [0.2, 2], tempoBloco: 360, tamanhoLista: TAMANHO_LISTA,
    };
    default: throw new Error('cenário desconhecido: ' + nome);
  }
}

// quem está ligado agora (meio período: 8 h por dia, cada um num horário)
const ativo = (mi, t) => !mi.meioPeriodo || ((t / 3600 + mi.fase) % 24) < 8;

// ---------------------------------------------------------------- simulação

export async function simular({ nome, dias = 10, semente = 1, silencioso = false, semDescarte = false }) {
  const r = rng(semente * 7919 + nome.length);
  const { mineiros, redeForaDaPool, latencia, tempoBloco = 600, tamanhoLista = 255 } = cenario(nome, r);
  mineiros.forEach((mi, i) => { mi.id = i; mi.n = 0; mi.trabalho = 0; mi.recebido = 0n; mi.partes = 0; mi.fase = r() * 24; });
  const forcaPoolMax = mineiros.reduce((s, m) => s + m.hs, 0);
  const forcaRede = forcaPoolMax + redeForaDaPool;
  const trabalhoBloco = forcaRede * tempoBloco;
  const alvoRede = (1n << 256n) / BigInt(Math.round(trabalhoBloco));
  const BITS_REDE = targetToCompact(alvoRede);

  // estado da "rede": altura, endereços pagos, lista da taxa
  let alturaRede = 1000;
  let ultimoBloco = 0;
  const blocosRecentes = [];
  const pagoEm = new Map();                                    // chave → altura da rede
  const listaTaxa = Array.from({ length: 5000 }, (_, i) => ({ tipo: 1, addr: h32(`taxa-${nome}-${i}`) }));
  const chavesTaxa = new Set(listaTaxa.map((e) => chave(1, e.addr)));
  const enderecoTaxa = () => listaTaxa.find((e) => !pagoEm.has(chave(1, e.addr)));
  let relogio = 1_800_000_000;

  const cadeia = new CadeiaDePartes({
    limite: alvoRede * 1_000_000n,
    contexto: {
      powHash: async () => new Uint8Array(32),            // a "sorte" já foi decidida pelo simulador
      redeConfere: async () => null,
      jaPago: (k) => pagoEm.has(k),
      ehEnderecoTaxa: (k) => chavesTaxa.has(k),
      enderecoTaxa,
      agora: () => relogio,
      semDescarte: () => semDescarte,
    },
  });

  const donoDe = new Map();                                    // chave do endereço → minerador
  const chegada = new Map();                                   // hex da parte → quando todos a recebem
  const recusas = {};
  let listasPublicadas = 0, semDonoTotal = 0n, semDonoPorEsgotamento = 0n;
  let blocosPool = 0, blocosSolo = 0, partesAceitas = 0, tiosCitados = 0, taxaTotal = 0n, distribuido = 0n, sorteios = 0;
  const fim = dias * 86400;
  let t = 0;

  // ponta vista por quem minera no instante t (só partes que já chegaram)
  const pontaVista = () => {
    let melhor = null;
    for (const e of ultimas) if (chegada.get(e.hex) <= t && (!melhor || e.trabalho > melhor.trabalho)) melhor = e;
    return melhor;
  };
  const ultimas = [];                                          // partes recentes (as candidatas a ponta)
  const tiosVistos = (ant, altura) => {
    if (!ant) return [];
    const linhaArr = cadeia.ancestrais(ant, cadeia.p.profTios + 2);
    const linha = new Set(linhaArr.map((e) => e.hex)), citados = new Set();
    for (const e of linhaArr) for (const x of e.tiosHex) citados.add(x);
    const out = [];
    for (let a = altura - cadeia.p.profTios; a < altura && out.length < 3; a++)
      for (const h of cadeia.porAltura.get(a) || []) {
        if (out.length >= 3) break;
        const e = cadeia.partes.get(h);
        if (chegada.get(h) > t || linha.has(h) || citados.has(h)) continue;
        if (e.anteriorHex && !linha.has(e.anteriorHex)) continue;
        out.push(e);
      }
    return out;
  };

  let ultimoLog = 0;
  while (t < fim) {
    const ativos = mineiros.filter((m) => ativo(m, t));
    const forcaPool = ativos.reduce((s, m) => s + m.hs, 0);
    const ant = pontaVista();
    const bits = cadeia.proxBits(ant, BITS_REDE);
    const alvoParte = compactToTarget(bits);
    const trabalhoParte = Number(workOf(alvoParte));
    // próximo evento: parte da pool ou bloco de fora da pool
    const dtParte = expo(r, forcaPool / trabalhoParte);
    const dtSolo = expo(r, redeForaDaPool / trabalhoBloco);
    // reavalia a cada chegada de parte (a ponta muda) e pelo menos a cada 10 min (quem está ativo muda)
    let proxChegada = Infinity;
    for (const e of ultimas) { const c = chegada.get(e.hex); if (c > t && c < proxChegada) proxChegada = c; }
    const passo = Math.min(dtParte, dtSolo, 600, proxChegada - t);
    for (const m of ativos) m.trabalho += m.hs * passo;
    t += passo;
    relogio = 1_800_000_000 + Math.floor(t);
    if (passo === dtSolo) { blocosSolo++; alturaRede++; ultimoBloco = t; continue; }
    if (passo !== dtParte) continue;

    // quem achou: proporcional à força
    let x = r() * forcaPool, quem = ativos[ativos.length - 1];
    for (const m of ativos) { x -= m.hs; if (x <= 0) { quem = m; break; } }
    while (blocosRecentes.length && blocosRecentes[0] < ultimoBloco - SEGUNDOS_CAUDA) blocosRecentes.shift();
    const livres = quem.lista?.enderecos.filter((e) => !pagoEm.has(chave(1, e.addr))).length ?? 0;
    const ultimaHora = blocosRecentes.filter(tempo => tempo >= ultimoBloco - 3600).length;
    if (precisaTrocar(livres, reservaDaCauda(blocosRecentes.length, ultimaHora))) {
      const enderecos = Array.from({ length: tamanhoLista }, () => ({ tipo: 1, addr: h32(`m${nome}-${quem.id}-${quem.n++}`) }));
      const bytes = encodeLista(enderecos);
      for (const e of enderecos) donoDe.set(chave(1, e.addr), quem);
      const rl = await cadeia.adicionarLista(bytes);
      if (rl.status !== 'aceita') throw new Error('lista recusada: ' + rl.motivo);
      quem.lista = { enderecos, raiz: fromHex(rl.raiz) };
      listasPublicadas++;
    }
    const raiz = quem.lista.raiz;

    const altura = ant ? ant.altura + 1 : 0;
    const tios = tiosVistos(ant, altura);
    const meta = { anterior: ant ? fromHex(ant.hex) : new Uint8Array(32), altura, raiz, bits, tios: tios.map((e) => fromHex(e.hex)) };
    const prevRede = h32('rede' + alturaRede);
    const tempo = Math.max(relogio, ant ? cadeia.medianaTempo(ant) + 1 : 0);
    const { saidas } = await cadeia.coinbaseEsperada({ anterior: ant, meta, header: { prev: prevRede, bits: BITS_REDE }, total: RECOMPENSA });
    const coinbase = encodeTx({ coinbase: { height: alturaRede + 1, extra: await extraDaParte(meta) }, outputs: saidas });
    const nonce = h32('n' + t).slice(0, 8);
    const cabecalho = encodeHeader({ prev: prevRede, merkle: await sha256(coinbase), time: tempo, bits: BITS_REDE, nonce });
    const res = await cadeia.adicionar(encodeParte({ cabecalho, coinbase, ramo: [], meta }));
    if (res.status !== 'aceita') { recusas[res.motivo || res.status] = (recusas[res.motivo || res.status] || 0) + 1; continue; }
    partesAceitas++; quem.partes++; tiosCitados += tios.length;
    chegada.set(res.hex, t + latencia[0] + r() * (latencia[1] - latencia[0]));
    ultimas.push(cadeia.partes.get(res.hex)); if (ultimas.length > 40) ultimas.shift();

    // vira bloco da rede?
    if (r() < trabalhoParte / trabalhoBloco) {
      blocosPool++; alturaRede++;
      ultimoBloco = t;
      blocosRecentes.push(t);
      taxaTotal += saidas[0].value;
      const semDono = saidas.find(o => o.addr.every(x => x === 0));
      if (semDono) {
        const header = { prev: prevRede, bits: BITS_REDE };
        const janela = cadeia.janelaPara(ant, { meta, peso: workOf(alvoParte), tiosEntradas: tios });
        const destinos = new Map();
        let pesoTotal = 0n, pesoEsgotado = 0n;
        for (const { raiz, peso } of janela) {
          if (!destinos.has(raiz)) destinos.set(raiz, cadeia.destino(raiz, header));
          pesoTotal += peso;
          if (!destinos.get(raiz)) pesoEsgotado += peso;
        }
        semDonoTotal += semDono.value;
        semDonoPorEsgotamento += (RECOMPENSA - saidas[0].value) * pesoEsgotado / pesoTotal;
      }
      for (const o of saidas.slice(1)) {
        if (o === semDono) continue;
        distribuido += o.value;
        const k = chave(o.type, o.addr);
        if (pagoEm.has(k)) throw new Error('ENDEREÇO PAGO DUAS VEZES: ' + k);
        pagoEm.set(k, alturaRede);
        const dono = donoDe.get(k);
        if (!dono) throw new Error('pagamento para endereço sem dono!');
        dono.recebido += o.value;
      }
      pagoEm.set(chave(saidas[0].type, saidas[0].addr), alturaRede);
      if (saidas.length > 1 && (saidas.length - 1) < new Set(cadeia.janelaPara(ant, { meta, peso: 1n, tiosEntradas: [] }).map((p) => p.raiz)).size) sorteios++;
    }
    if (!silencioso && t - ultimoLog > 86400) { ultimoLog = t; process.stdout.write(`  ${nome}: dia ${Math.round(t / 86400)} · ${partesAceitas} partes · ${blocosPool} blocos da pool\r`); }
  }

  // ---------------------------------------------------------------- justiça
  // Esperado: parte do total distribuído proporcional ao trabalho feito. Descontamos as bordas
  // (a primeira e a última janela de 6 h não fecham a conta em nenhuma PPLNS).
  const trabTotal = mineiros.reduce((s, m) => s + m.trabalho, 0);
  const linhas = mineiros.map((m) => {
    const esperado = Number(distribuido) * (m.trabalho / trabTotal);
    const recebido = Number(m.recebido);
    // desvio padrão aproximado: o recebimento depende de quantas partes a pessoa achou (Poisson)
    const partesEsperadas = m.partes || 1e-9;
    return { id: m.id, hs: Math.round(m.hs), meioPeriodo: !!m.meioPeriodo, partes: m.partes, esperadoBLUN: esperado / 1e8, recebidoBLUN: recebido / 1e8,
      razao: esperado ? recebido / esperado : null, sigmas: esperado ? (recebido - esperado) / (esperado / Math.sqrt(partesEsperadas)) : null };
  });
  const somaRecebido = mineiros.reduce((s, m) => s + m.recebido, 0n);
  const resumo = {
    cenario: nome, dias, semente, mineiros: mineiros.length,
    forcaPoolKHs: Math.round(forcaPoolMax / 1000), forcaRedeKHs: Math.round(forcaRede / 1000),
    alturaPonta: cadeia.ponta ? cadeia.ponta.altura : 0, tempoMedioUltimas: (() => { const w = cadeia.ancestrais(cadeia.ponta, 500); return +((w[w.length-1].header.time - w[0].header.time) / (w.length - 1)).toFixed(1); })(), adiantamentoRelogioS: cadeia.ponta ? cadeia.ponta.header.time - relogio : 0,
    partesAceitas, partesPorMinuto: +(partesAceitas / (fim / 60)).toFixed(2), recusas,
    tiosCitados, listasPublicadas, enderecosPagosDuasVezes: 0, blocosPool, blocosSolo, sorteiosComPoeira: sorteios,
    taxaBLUN: Number(taxaTotal) / 1e8, distribuidoBLUN: Number(distribuido) / 1e8,
    taxaPct: blocosPool ? +(100 * Number(taxaTotal) / (blocosPool * Number(RECOMPENSA))).toFixed(4) : 0,
    semDonoBLUN: Number(semDonoTotal) / 1e8,
    semDonoPorEsgotamentoBLUN: Number(semDonoPorEsgotamento) / 1e8,
    semDonoPorPoeiraBLUN: Number(semDonoTotal - semDonoPorEsgotamento) / 1e8,
    conservacao: taxaTotal + distribuido + semDonoTotal === BigInt(blocosPool) * RECOMPENSA && somaRecebido === distribuido,
    // justiça entre quem tem bastante partes (estatística significativa)
    piorRazaoComMais100Partes: Math.min(...linhas.filter((l) => l.partes >= 100).map((l) => l.razao)),
    melhorRazaoComMais100Partes: Math.max(...linhas.filter((l) => l.partes >= 100).map((l) => l.razao)),
    foraDe3Sigmas: linhas.filter((l) => l.partes >= 30 && Math.abs(l.sigmas) > 3).length,
    // pequenos: soma do grupo (o sorteio é justo na média do grupo)
    grupos: grupo(linhas),
  };
  if (!silencioso) process.stdout.write('\n');
  return { resumo, linhas };
}

function grupo(linhas) {
  const faixas = [[0, 1000, 'até 1 kH/s'], [1000, 10_000, '1–10 kH/s'], [10_000, 1e12, 'acima de 10 kH/s']];
  return faixas.map(([a, b, rotulo]) => {
    const g = linhas.filter((l) => l.hs >= a && l.hs < b);
    const esp = g.reduce((s, l) => s + l.esperadoBLUN, 0), rec = g.reduce((s, l) => s + l.recebidoBLUN, 0);
    return { faixa: rotulo, mineiros: g.length, esperadoBLUN: +esp.toFixed(2), recebidoBLUN: +rec.toFixed(2), razao: esp ? +(rec / esp).toFixed(4) : null };
  }).filter((g) => g.mineiros);
}

// ---------------------------------------------------------------- linha de comando
if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , qual = 'normal', diasTxt = '10', semTxt = '1'] = process.argv;
  const nomes = qual === 'todos' ? ['normal', 'pequenos', 'entra-e-sai', 'latencia', 'dominante'] : [qual];
  const todos = [];
  for (const nome of nomes) {
    const t0 = Date.now();
    const { resumo, linhas } = await simular({ nome, dias: +diasTxt, semente: +semTxt });
    resumo.segundos = Math.round((Date.now() - t0) / 1000);
    console.log(JSON.stringify(resumo, null, 1));
    todos.push({ resumo, linhas });
  }
  writeFileSync(new URL('./resultado-pool.json', import.meta.url), JSON.stringify(todos, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
}
