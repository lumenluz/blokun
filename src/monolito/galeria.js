// A galeria do Blokun Art. Chega quando a rede alcança a primeira altura possível, confere na cadeia se já nasceu alguma Blokita
// e só então troca a sala de espera pelos cards. Não vê carteira nem chaves: lê blocos públicos do relay e desenha no aparelho.
import { compactToTarget, powHash } from '../core/block.js';
import { addressToText } from '../core/address.js';
import { bytesToBig, fromBase64 } from '../core/bytes.js';
import { NET } from '../core/params.js';
import { KIND_PROVA } from '../pool/prova.js';
import { NOBLE_ARGON2_SRC } from '../vendor/noble-argon2-src.js';
import { FORMAS, METAIS, cardVivo, comLetras, costas, grauDe, miniatura, num } from '../ui/card-blokita.js';
import { desenhista } from '../ui/desenhista.js';
import { h } from '../ui/dom.js';
import { t, language } from '../ui/i18n.js';
import { Acervo } from './acervo.js';
import { ESTILO, TEXTO } from './galeria-textos.js';

const $ = (i) => document.getElementById(i), T = TEXTO[language()], por = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]), espera = (ms) => new Promise((r) => { setTimeout(r, ms); });
const PAGINA = 12, arte = desenhista('/arte/peca.html');
document.documentElement.dataset.raiz = '/';

// ---------- o relay: uma conexão, um pedido por vez no fio, e cada bloco novo avisado
const cano = (() => {
  const pedidos = new Map(); let ws = null, aberto = null, n = 0, volta = 3000;
  const cai = () => { ws = aberto = null; for (const p of pedidos.values()) p.nao(new Error('sem relay')); pedidos.clear(); };
  const liga = () => aberto ??= new Promise((ok, nao) => {
    const meu = ws = new WebSocket('wss://relay.blokun.org'); meu.onopen = () => { volta = 3000; ok(meu); meu.send(JSON.stringify(['REQ', 'ponta', { kinds: [4747], '#t': [NET.id], limit: 3 }])); };
    meu.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } const p = pedidos.get(d[1]);
      if (d[1] === 'ponta') { if (d[0] === 'EVENT') void novo(d[2]); return; } if (!p) return;
      if (d[0] === 'EVENT') p.l.push(d[2]); else if (d[0] === 'EOSE') { pedidos.delete(d[1]); p.ok(p.l); try { meu.send(JSON.stringify(['CLOSE', d[1]])); } catch { /* já fechou */ } } else if (d[0] === 'CLOSED') { pedidos.delete(d[1]); p.nao(new Error('relay ocupado')); } };
    meu.onclose = () => { nao(new Error('sem relay')); if (ws !== meu) return; cai(); const religa = () => { if (document.hidden) document.addEventListener('visibilitychange', religa, { once: true }); else liga().catch(() => {}); }; setTimeout(religa, volta = Math.min(120000, volta * 2)); };
  });
  return { liga: () => liga().catch(() => {}), async pede(filtro) { const w = await liga(), id = 'g' + ++n; return new Promise((ok, nao) => { const fim = setTimeout(() => { pedidos.delete(id); nao(new Error('relay lento')); }, 15000); pedidos.set(id, { l: [], ok: (l) => { clearTimeout(fim); ok(l); }, nao: (e) => { clearTimeout(fim); nao(e); } }); w.send(JSON.stringify(['REQ', id, filtro])); }); } };
})();
const base = { '#t': [NET.id] }, acervo = new Acervo({ regra: NET.raiz,
  blocos: async ({ alturas, hashes }) => (await cano.pede({ ...base, kinds: [4747], ...(alturas ? { '#h': alturas.map(String) } : { '#x': hashes }), limit: 1000 })).map((e) => fromBase64(e.content)),
  provas: async (hs) => (await cano.pede({ ...base, kinds: [KIND_PROVA], '#x': hs })).map((e) => ({ hex: e.tags.find((x) => x[0] === 'x')[1], bytes: fromBase64(e.content) })) });

// ---------- a força da prova é refeita aqui, ao lado, para a página não parar
const SAL = 'blokun/pow/v1', OP = { t: NET.pow.time, m: NET.pow.memoryKiB, p: NET.pow.parallelism, dkLen: 32 }, prova = (() => {
  const pedidos = new Map(), aqui = (cab) => powHash(cab, NET); let ajudante = null, n = 0; const sozinho = () => { ajudante = null; for (const [cab, ok] of pedidos.values()) ok(aqui(cab)); pedidos.clear(); };
  try { ajudante = new Worker(URL.createObjectURL(new Blob([`${NOBLE_ARGON2_SRC};onmessage=({data:[i,c]})=>postMessage([i,NobleArgon2.argon2id(c,new TextEncoder().encode('${SAL}'),${JSON.stringify(OP)})])`], { type: 'text/javascript' })));
    ajudante.onmessage = ({ data: [i, r] }) => { pedidos.get(i)?.[1](r); pedidos.delete(i); }; ajudante.onerror = sozinho; } catch { ajudante = null; }
  return (cab) => ajudante ? new Promise((ok) => { pedidos.set(++n, [cab, ok]); ajudante.postMessage([n, cab]); }) : aqui(cab);
})();
const fichas = new Map();
/** Tudo o que o card mostra. A prova que não vence o alvo não vira peça. */
function ficha(b) {
  if (!fichas.has(b.x)) fichas.set(b.x, (async () => {
    const forca = Number(compactToTarget(b.bits) * 100000n / bytesToBig(await prova(b.cab))) / 100000; if (!(forca >= 1)) throw new Error('prova fraca');
    const d = await arte.peca(b.x, forca, 0); if (d.falhou) throw new Error('sem desenho'); await comLetras(); const dono = await addressToText(b.addr, b.tipo); return { ...d, h: b.h, hash: b.x, forca, dono, curto: `${dono.slice(0, 9)}…${dono.slice(-5)}` };
  })().catch((e) => { fichas.delete(b.x); throw e; })); return fichas.get(b.x);
}
const quando = (s) => { const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60)), f = new Intl.RelativeTimeFormat(language(), { numeric: 'auto', style: 'long' }); return m < 60 ? f.format(-m, 'minute') : m < 1440 ? f.format(-Math.round(m / 60), 'hour') : f.format(-Math.round(m / 1440), 'day'); };
const nomeDe = (d) => `${t(FORMAS[d.forma])} #${num(d.h)}`;
function certidao(b, d) { return [[t('Achada em'), new Date(b.hora * 1000).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' })], [t('Tempo do bloco'), `${Math.floor(b.demorou / 60)} min ${b.demorou % 60} s`], [t('Força'), grauDe(d.forca)], [t('Metal'), t(METAIS[d.metal])], [t('Raridade'), t(d.nivel)], [t('Achada por'), d.curto], [T.como, b.pool ? T.pool : T.sozinho]]; }

// ---------- a sala
let sala = null, lista = [], cena = null, card = null, escolhida = false, acabou = false, ocupado = false, vez = 0; const cartoes = new Map();
const vista = new IntersectionObserver((l) => { for (const { target: c, isIntersecting } of l) if (isIntersecting) { vista.unobserve(c); void c.pinta(); } }, { rootMargin: '300px' });
function cartao(b) {
  if (cartoes.has(b.x)) return cartoes.get(b.x); const tela = h('canvas', { width: 600, height: 840, 'aria-hidden': 'true' }), pe = h('span', {}, h('b', {}, '…'), h('small', {}, quando(b.hora))), c = h('button', { type: 'button', class: 'gl', 'aria-label': `#${num(b.h)}`, onclick: () => { escolhida = b.x !== lista[0]?.x; void mostra(b); $('cena').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); } }, tela, pe);
  c.b = b; c.pinta = async () => { try { const d = await ficha(b); pe.firstChild.textContent = d.curto; c.setAttribute('aria-label', nomeDe(d)); c.style.setProperty('--luz', d.cor.join()); await miniatura(tela, d, null); c.classList.add('chegou'); const { img } = await arte.peca(d.hash, d.forca, 360); if (img) await miniatura(tela, d, img); } catch (e) { if (e.message === 'prova fraca') c.remove(); } };
  tela.getContext('2d').drawImage(costas(), 0, 0); cartoes.set(b.x, c); vista.observe(c); return c;
}
/** Põe uma peça no centro. nascendo: chega de costas e vira. */
async function mostra(b, nascendo = false) {
  const minha = ++vez; cena = b; sala.palco.classList.add('trocando'); let d; try { d = await ficha(b); } catch { return; } if (minha !== vez) return;
  if (card) { card.fechar(); arte.solta(card.hash, 480); } card = cardVivo(d, certidao(b, d), { pedir: async (g) => (await arte.peca(d.hash, d.forca, 480, g)).img, fechado: nascendo }); card.hash = d.hash; sala.palco.replaceChildren(card.element); sala.palco.classList.remove('trocando');
  $('cena').style.setProperty('--luz', d.cor.join()); sala.nome.textContent = nomeDe(d); sala.quem.replaceChildren(h('dt', {}, T.achadaPor), h('dd', { title: d.dono }, d.curto), h('dt', {}, T.nasceu), h('dd', {}, quando(b.hora)), h('dt', {}, T.como), h('dd', {}, b.pool ? T.pool : T.sozinho)); marca();
  try { history.replaceState(null, '', '#' + b.h); } catch { /* quadro isolado dentro do app */ }
  if (nascendo) { sala.chapeu.textContent = T.agora; sala.raiz.classList.add('nascendo'); await espera(1100); if (minha === vez) card.vira(); sala.raiz.classList.remove('nascendo'); } else sala.chapeu.textContent = b.x === lista[0]?.x ? T.ultima : 'Blokun Art';
}
function marca() { for (const c of sala.grade.children) c.classList.toggle('em-cena', c.b.x === cena?.x); const i = lista.findIndex((b) => b.x === cena?.x); sala.antes.disabled = i === 0; sala.depois.disabled = i === lista.length - 1 && acabou; }
const anda = async (n) => { let i = lista.findIndex((b) => b.x === cena?.x); if (i < 0) i = n > 0 ? -1 : 1; if (i + n >= lista.length && !acabou) await mais(); const b = lista[i + n]; if (b) { escolhida = i + n > 0; void mostra(b); } };
function poe() { sala.grade.replaceChildren(...lista.map(cartao)); sala.mais.hidden = acabou; marca(); }
async function mais() { if (ocupado) return; ocupado = true; sala.mais.disabled = true; try { const l = await acervo.pecas({ quantas: PAGINA, abaixo: lista.at(-1)?.h }); acabou = acervo.fim; lista.push(...l.filter((b) => !lista.some((q) => q.x === b.x))); poe(); } catch { /* sem rede: o botão continua ali */ } finally { ocupado = false; sala.mais.disabled = false; } }

function abre() {
  const seta = (n, nome, d) => h('button', { type: 'button', class: 'gv-seta', 'aria-label': nome, onclick: () => anda(n) }, d);
  sala = { palco: h('div', { class: 'gv-card' }), chapeu: h('p', { class: 'gv-chapeu', role: 'status' }), nome: h('h1', { class: 'gv-nome' }), quem: h('dl', { class: 'gv-quem' }), grade: h('div', { class: 'gl-grade' }), mais: h('button', { type: 'button', class: 'gl-mais', onclick: mais }, T.mais), antes: seta(-1, T.maisNova, '‹'), depois: seta(1, T.maisAntiga, '›'), aviso: h('button', { type: 'button', class: 'gv-aviso', hidden: true }) };
  sala.raiz = h('div', { class: 'gv w' }, h('div', { class: 'gv-palco' }, sala.antes, sala.palco, sala.depois), h('div', { class: 'gv-texto' }, sala.chapeu, sala.nome, sala.quem, h('p', { class: 'gv-dica' }, T.dica), h('div', { class: 'a' }, $('duelos'), h('a', { class: 'bt sair', href: '/' }, T.minerar))));
  document.head.append(h('style', {}, ESTILO)); document.dispatchEvent(new Event('blokun:nasceu')); document.documentElement.classList.add('galeria'); document.title = T.titulo;
  const c = $('cena'); c.replaceChildren(c.querySelector('header'), sala.raiz, sala.aviso);
  c.after(h('section', { class: 's', id: 'nascidas' }, h('div', { class: 'w' }, h('h2', {}, T.ultimasT), h('p', {}, T.ultimasP), sala.grade, sala.mais)), h('section', { class: 's', id: 'mercado' }, h('div', { class: 'w' }, h('h2', {}, T.mercadoT), h('p', {}, T.mercadoP), h('a', { class: 'bt sair', href: '/' }, T.carteira))));
  $('quando')?.remove(); if ($('fim')) $('fim').textContent = T.fim; if ($('nota')) $('nota').textContent = T.nota; if (/venda|minhas/.test(location.hash)) $('mercado').scrollIntoView();
}

let primeira = true, rodando = false, denovo = false;
/** Confere a ponta outra vez: abre a sala na primeira peça, e depois mostra as que forem nascendo. */
async function confere() {
  if (rodando) { denovo = true; return; } rodando = true;
  try {
    // as que já estão na lista ficam; depois de muito tempo parada, recomeça pelas mais novas
    const novas = lista.length ? acervo.ponta.h - lista[0].h : 0, l = await acervo.pecas({ quantas: novas > 48 ? PAGINA : Math.max(PAGINA, lista.length + Math.max(0, novas)) }), fim = acervo.fim; if (!l.length) return;
    if (primeira) await ficha(l[0]); // a sala só troca com a primeira peça pronta para aparecer
    const antes = lista[0]?.x, igual = l.length === lista.length && l.every((b, i) => b.x === lista[i].x); if (igual) return; lista = l; acabou = fim;
    if (primeira) { primeira = false; const pedida = Number(location.hash.slice(1)), b = pedida ? lista.find((q) => q.h === pedida) ?? await acervo.peca(pedida).catch(() => null) : null; abre(); poe(); escolhida = !!b && b.x !== l[0].x; void mostra(b ?? l[0]); return; }
    const continua = cena && (cena.h < l.at(-1).h || l.some((b) => b.x === cena.x)); poe(); if (l[0].x === antes && continua) return; // sai de cena só a peça de um bloco que a rede trocou
    // quem está vendo outra peça não é interrompido: recebe o aviso
    if (escolhida && continua) { const d = await ficha(l[0]); sala.aviso.textContent = por(T.nasceuAgora, { n: nomeDe(d) }); sala.aviso.hidden = false; sala.aviso.onclick = () => { sala.aviso.hidden = true; escolhida = false; void mostra(lista[0], true); }; setTimeout(() => { sala.aviso.hidden = true; }, 20000); } else { escolhida = false; void mostra(l[0], true); }
  } catch { /* sem rede agora: a próxima volta tenta de novo */ } finally { rodando = false; if (denovo) { denovo = false; void confere(); } }
}
async function novo(ev) { try { await acervo.chega(fromBase64(ev.content)); } catch { /* o relay falhou no meio: a volta de 30 s refaz */ ultimo = ev; return; } ultimo = null; void confere(); }
let ultimo = null;
setInterval(() => { if (document.hidden) return; void cano.liga(); if (ultimo) void novo(ultimo); else if (acervo.ponta) void confere(); for (const c of cartoes.values()) c.querySelector('small').textContent = quando(c.b.hora); }, 30000);
void cano.liga();
