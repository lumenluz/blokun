// A ponte entre a arena e a carteira nos duelos valendo. A arena roda isolada e só pede; tudo que vem dela é tratado como
// desconhecido. Aqui se confere, se pede a senha (uma vez por sala, até o valor autorizado) e se assina.
import { addressToText } from '../core/address.js';
import { fromHex } from '../core/bytes.js';
import { grau } from '../bluncard/regras.js';
import { Partida } from '../monolito/partida.js';
import { apostaValida } from '../monolito/rodada.js';
import { desenhista } from './desenhista.js';
import { t } from './i18n.js';
import { formatPaymentAmount } from './payment-locale.js';

const HEX = /^[0-9a-f]{64}$/, RAIZ = /^\d{1,3}:[0-9a-f]{64}$/, CHAVE = /^[0-9a-f]{16}$/, inteiro = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b;
export const trato = (d) => d && (d.tipo === 'carta' || d.tipo === 'blun') && inteiro(d.n, 1, 5) && apostaValida(d.tipo, d.n, d.valor) ? { tipo: d.tipo, cartas: d.n, aposta: d.valor } : null;
const jogadaDe = (j, n) => (Array.isArray(j) && j.length === n && j.every((x) => Array.isArray(x) && x.length === 2 && inteiro(x[0], 1, 1e7) && inteiro(x[1], 0, 2)) ? j.map(([h, p]) => [h, p]) : null);
const hexCor = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();
/** Ordem das formas na arena, pelo número da família no motor. */
const FORMA = [1, 7, 9, 6, 4, 11, 10, 5, 3, 8, 2, 0], ANGULOS = 18, LADO = 160, PACIENCIA = 90_000;

/** ctx: { mercado, pedirSenha }. rival: resposta do relay que não chega em PACIENCIA conta como sumiço. */
export function ligaValendo(quadro, ctx, { arte = desenhista() } = {}) {
  const M = ctx.mercado, limpa = new Set(); let vivo = true, permissao = null, partida = null, relogio = 0, prazo = 0; const segredos = new Map(), fichas = new Map(), pedidas = new Set();
  const diz = (que, d = {}, passa = []) => { if (vivo) quadro.contentWindow?.postMessage({ bluncard: 'valendo', que, ...d }, '*', passa); }, texto = (e) => t(e?.message || 'Não foi possível enviar.');
  // o teclado está com a arena: sem isto, digitar a senha no computador não chega à carteira
  const senha = (titulo) => { quadro.blur(); window.focus(); return ctx.pedirSenha(titulo, limpa); };
  /** Tudo que a arena mostra de uma carta. */
  const carta = (h) => { if (!fichas.has(h)) fichas.set(h, (async () => {
    const p = (await M.previa()).pecas.get(h); if (!p) throw new Error('Esta Blokita não existe'); const forca = await M.grau(h), hash = M.hash(h), d = await arte.peca(hash, forca, 0), b = M.bloco(h); if (d.falhou) throw new Error('sem desenho'); const [tipo, addr] = p.passos[0][1].split(':'), nome = await addressToText(fromHex(addr), +tipo);
    return [h, FORMA[d.forma], d.metal, grau(forca), hexCor(d.cor), d.tom, hash, d.forma, d.nivel, d.chance, b.hora, b.demorou, `${nome.slice(0, 9)}…${nome.slice(-5)}`, +M.daPool(h)];
  })().catch((e) => { fichas.delete(h); throw e; })); return fichas.get(h); };
  /** A peça em 3D: o retrato, para a mão, ou o giro em 36 quadros, para a mesa. Nenhuma imagem pronta: sai do bloco. */
  async function desenha(h, giro) {
    const k = `${h}:${giro}`; if (pedidas.has(k)) return; pedidas.add(k); const forca = await M.grau(h), hash = M.hash(h), pinta = async (lado, giro) => (await arte.peca(hash, forca, lado, giro)).img;
    const tela = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, n, n); return [c, x]; };
    if (!giro) { for (const lado of [160, 448]) { const um = await pinta(lado, 0); if (!um || !vivo) return; const [c, x] = tela(lado); x.drawImage(um, 0, 0); const b = await createImageBitmap(c); diz('arte', { h, retrato: b }, [b]); arte.solta(hash, lado); } return; } // pequeno primeiro: num celular fraco a carta aparece logo, e melhora depois
    const [c, x] = tela(LADO * 6), q = []; for (let i = 0; i < ANGULOS; i++) { const g = await pinta(LADO, +((i / (ANGULOS - 1) * 2 - 1) * .63).toFixed(4)); if (!g || !vivo) return; q.push(g); }
    for (let i = 0; i < 36; i++) { const a = i / 35 * (ANGULOS - 1), j = Math.min(ANGULOS - 2, Math.floor(a)), m = a - j, X = i % 6 * LADO, Y = Math.floor(i / 6) * LADO; x.globalAlpha = 1; x.drawImage(q[j], X, Y); if (m > .02) { x.globalAlpha = m; x.drawImage(q[j + 1], X, Y); } }
    const b = await createImageBitmap(c, { imageOrientation: 'flipY' }); diz('arte', { h, giro: b }, [b]); arte.solta(hash, LADO);
  }
  let lendo = null; const estado = () => lendo ??= (async () => { try { const a = await M.arena(); if (!a.ativa) return diz('estado', { d: { ativa: false } }); const cartas = await Promise.all(a.cartas.map(async (c) => [...await carta(c.h), c.pendente])); diz('estado', { d: { ...a, cartas, fora: a.fora.length } }); } catch (e) { diz('estado', { d: { ativa: false, erro: texto(e) } }); } finally { lendo = null; } })();
  const para = () => { clearInterval(relogio); relogio = 0; if (partida) M.jogando.delete(partida.id); partida = null; };

  const FAZ = {
    estado, arte: ({ h, giro }) => { if (inteiro(h, 1, 1e7)) void desenha(h, giro === true).catch(() => pedidas.delete(`${h}:${giro === true}`)); },
    async preparar() { if (!await senha(t('Preparar os duelos: separar {v} BLUN em fichas suas', { v: formatPaymentAmount(4e7) }))) return diz('preparou', { ok: false }); try { await M.preparar(); diz('preparou', { ok: true }); } catch (e) { diz('preparou', { ok: false, erro: texto(e) }); } void estado(); },
    async lacra(d) {
      const x = trato(d), j = x && jogadaDe(d.jogada, d.n), sala = typeof d.sala === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(d.sala) ? d.sala : null; if (!x || !j || !sala || !inteiro(d.vez, 0, 1e9)) return;
      const nao = (erro) => diz('lacrado', { vez: d.vez, erro }); try {
        // a senha vale para a sala inteira, enquanto ninguém pedir mais do que o que foi autorizado
        const cabe = permissao?.sala === sala && permissao.tipo === x.tipo && x.cartas <= permissao.cartas && x.aposta <= permissao.aposta;
        if (!cabe) { const titulo = x.tipo === 'carta' ? t('Duelos desta sala: até {n} em cada um', { n: x.cartas === 1 ? t('1 carta') : t('{n} cartas', { n: x.cartas }) }) : t('Duelos desta sala: até {v} BLUN em cada um', { v: formatPaymentAmount(x.aposta) }); if (!await senha(titulo)) return nao(''); permissao = { sala, ...x }; }
        const l = await M.lacrar(x, j); segredos.set(l.lacre, { segredo: l.segredo, raiz: l.raiz }); diz('lacrado', { vez: d.vez, lacre: l.lacre, raiz: l.raiz });
      } catch (e) { nao(texto(e)); }
    },
    async joga(d) {
      const x = trato(d), eu = Array.isArray(d.lacres) && d.lacres.length === 2 && d.lacres.every((l) => HEX.test(l)) && segredos.get(d.lacres[0]); if (!x || !eu || !RAIZ.test(d.rival) || !CHAVE.test(d.r) || (d.papel !== 'a' && d.papel !== 'b')) return; para();
      const p = partida = new Partida({ trato: { papel: d.papel, r: d.r, ...x, lacres: d.lacres, rival: d.rival }, segredo: eu.segredo, rede: M.rede(eu.raiz), manda: () => diz('manda', { e: p.estado() }),
        fim: async (f) => { const cartas = await Promise.all(f.jogadas[1].map(([h]) => carta(h))).catch(() => []); para(); diz('fim', { f, cartas }); void estado(); }, erro: (e, q) => { para(); diz('parou', { erro: t(e), mesa: !!q?.mesa }); void estado(); } });
      if (!await M.rivalPode(d.rival, x.cartas).catch(() => false)) return p.para('O rival não tem Blokitas livres para este duelo.');
      prazo = Date.now() + PACIENCIA; relogio = setInterval(() => { if (partida !== p) return; if (Date.now() > prazo) void p.desisteDeEsperar(); else void p.anda(); }, 700); void p.anda();
    },
    recado: ({ e }) => { const x = e && typeof e === 'object' ? { r: e.r, m: e.m ?? null, s: e.s ?? null } : null; if (x && partida) void partida.recebe(x).then(() => { if (partida) diz('manda', { e: partida.estado() }); }); },
    sumiu: () => { void partida?.desisteDeEsperar(); }, saiu: () => { permissao = null; },
  };
  const ouve = (e) => { if (!vivo || e.source !== quadro.contentWindow || e.data?.bluncard !== 'valendo' || !Object.hasOwn(FAZ, e.data.que)) return; void FAZ[e.data.que](e.data); };
  let espera = 0; const mudou = () => { clearTimeout(espera); espera = setTimeout(() => { if (vivo && !partida) void estado(); else void partida?.anda(); }, 300); };
  ctx.naArena = true; addEventListener('message', ouve); addEventListener('blokun:blokitas', mudou);
  return () => { if (partida) void partida.desisteDeEsperar(); vivo = false; ctx.naArena = false; para(); clearTimeout(espera); removeEventListener('message', ouve); removeEventListener('blokun:blokitas', mudou); for (const f of limpa) f(); arte.fechar(); };
}
