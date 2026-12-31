// A Blokita como card de colecionador: moldura no metal que a mineração deu, a peça saindo da moldura, película que responde à
// luz e o verso com a certidão do bloco. Tudo é desenhado no aparelho, a partir do bloco; nenhuma imagem pronta.
import { h } from './dom.js';
import { language, t } from './i18n.js';
import { LOGO_OPEN } from './logo-paths.js';

export const FORMAS = ['Monolito', 'Superfície Mínima', 'Nó', 'Fractal', 'Supernova', 'Torre', 'Cristal', 'Astrolábio', 'Árvore', 'Flor', 'Horizonte', 'Núcleo'];
export const METAIS = ['Aço', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Plasma'];
export const W = 600, H = 840;
const PLASMA = ['#7df3ff', '#7a5cff', '#ff6be0', '#ffc46b', '#7dffcf'], TITULO = "'Chakra Petch',ui-sans-serif,system-ui,sans-serif", MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
export const num = (v) => v.toLocaleString(language());
export const grauDe = (v) => `${v.toLocaleString(language(), { maximumFractionDigits: v < 10 ? 1 : 0 })}×`;
const rgb = (c, k = 1, a = 1) => `rgba(${c.map((v) => Math.round(255 * Math.min(1, v * k))).join()},${a})`;
/** Letra de título: carregada uma vez, com espera curta. Sem ela, vale a do sistema. */
let letras;
export const comLetras = () => (letras ??= Promise.race([Promise.all(['600', '700'].map((p) => document.fonts.load(`${p} 40px 'Chakra Petch'`))), new Promise((r) => { setTimeout(r, 1500); })]).catch(() => {}));

let riscos;
/** Metal escovado: riscos finos, sempre os mesmos. */
function escovado() { if (riscos) return riscos; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); let s = 7; const r = () => (s = s * 48271 % 2147483647) / 2147483647; for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .08})`; g.fillRect(r() * W - 80, r() * H, 60 + r() * 260, .6 + r()); } return riscos = c; }
const metalDe = (x, d, x0 = 0, y0 = 0, x1 = W, y1 = H) => { const g = x.createLinearGradient(x0, y0, x1, y1); if (d.metal === 5) PLASMA.forEach((v, i) => g.addColorStop(i / 4, v)); else for (const [p, k] of [[0, 1.14], [.18, .46], [.4, 1.1], [.58, .36], [.78, .98], [1, .52]]) g.addColorStop(p, rgb(d.tom, k)); return g; };
const novo = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
function moldura(x, d) {
  x.fillStyle = metalDe(x, d); x.beginPath(); x.roundRect(0, 0, W, H, 34); x.fill(); x.save(); x.clip(); x.drawImage(escovado(), 0, 0); x.restore();
  x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 2; x.beginPath(); x.roundRect(3, 3, W - 6, H - 6, 32); x.stroke();
  const luz = `rgb(${d.cor.join()})`, f = x.createRadialGradient(300, 350, 20, 300, 380, 600); f.addColorStop(0, '#14171f'); f.addColorStop(1, '#050609'); x.fillStyle = f; x.beginPath(); x.roundRect(18, 18, W - 36, H - 36, 21); x.fill(); x.strokeStyle = 'rgba(0,0,0,.85)'; x.lineWidth = 4; x.stroke();
  x.strokeStyle = metalDe(x, d); x.globalAlpha = .75; x.lineWidth = 1.5; x.beginPath(); x.roundRect(30, 30, W - 60, H - 60, 13); x.stroke(); x.globalAlpha = 1; return luz;
}
const cabe = (x, texto, largura, maior, menor, peso = 700) => { let p = maior; do x.font = `${peso} ${p}px ${TITULO}`; while (x.measureText(texto).width > largura && p-- > menor); return p; };
const corDoMetal = (d) => (d.metal === 5 ? '#ff9ae9' : rgb(d.tom, 1.06));

/** A frente sem a peça: ela é uma camada à parte, para sair da moldura e girar. d: { h, hash, forma, metal, tom, cor, nivel, chance, forca }. */
export function frente(d) {
  const c = novo(), x = c.getContext('2d'), luz = moldura(x, d), m = corDoMetal(d);
  x.save(); x.beginPath(); x.roundRect(31, 31, W - 62, H - 62, 12); x.clip();
  const b = x.createRadialGradient(300, 345, 0, 300, 345, 330); b.addColorStop(0, `rgba(${d.cor.join()},.5)`); b.addColorStop(.55, `rgba(${d.cor.join()},.17)`); b.addColorStop(1, `rgba(${d.cor.join()},0)`); x.fillStyle = b; x.fillRect(0, 0, W, H);
  // o hash do bloco gravado no fundo, algarismo por algarismo: é dele que a peça sai
  x.font = `600 15px ${MONO}`; x.textBaseline = 'middle'; x.textAlign = 'center';
  for (let l = 0, i = 0; l < 25; l++) for (let k = 0; k < 24; k++, i++) { const px = 42 + k * 22.4, py = 122 + l * 21, r = Math.hypot(px - 300, py - 345) / 330, v = parseInt(d.hash[(i * 7 + l * 3) % 64], 16) / 15; x.fillStyle = `rgba(${d.cor.join()},${(.08 + .3 * v) * Math.max(0, 1 - Math.abs(r - .72) * 2.1)})`; x.fillText(d.hash[(i * 7 + l * 3) % 64], px, py); }
  const topo = x.createLinearGradient(0, 30, 0, 150); topo.addColorStop(0, 'rgba(5,6,9,.92)'); topo.addColorStop(1, 'rgba(5,6,9,0)'); x.fillStyle = topo; x.fillRect(0, 0, W, 150);
  const pe = x.createLinearGradient(0, 560, 0, 690); pe.addColorStop(0, 'rgba(5,6,9,0)'); pe.addColorStop(1, 'rgba(5,6,9,.96)'); x.fillStyle = pe; x.fillRect(0, 560, W, H); x.restore();
  x.textBaseline = 'alphabetic'; x.textAlign = 'left'; x.fillStyle = '#fff'; cabe(x, t(FORMAS[d.forma]), 372, 50, 28); x.fillText(t(FORMAS[d.forma]), 50, 92);
  x.textAlign = 'right'; x.fillStyle = m; x.font = `700 31px ${TITULO}`; x.fillText('#' + num(d.h), W - 50, 90); void luz; return c;
}
/** A faixa de baixo fica por cima da peça: raridade, metal e, maior que tudo, a força. */
export function legenda(d) {
  const c = novo(), x = c.getContext('2d'), m = corDoMetal(d); x.textBaseline = 'alphabetic';
  const um = 10000 / d.chance, chance = t('1 em {n}', { n: um.toLocaleString(language(), { maximumFractionDigits: um < 20 ? 1 : 0 }) });
  x.textAlign = 'left'; x.fillStyle = m; x.font = `700 27px ${TITULO}`; const nivel = t(d.nivel).toUpperCase(); x.fillText(nivel, 50, 664); const l = x.measureText(nivel).width; x.fillStyle = '#b9bdc8'; x.font = `500 21px ${TITULO}`; x.fillText(chance, 62 + l, 663);
  x.textAlign = 'right'; x.fillStyle = m; x.font = `700 27px ${TITULO}`; x.fillText(t(METAIS[d.metal]).toUpperCase(), W - 50, 664);
  // a força é o que mais aparece: é ela que decide o duelo, e ninguém escolhe, vem da mineração
  const Y = 684, A = 112, g = x.createLinearGradient(0, Y, W, Y + A); if (d.metal === 5) PLASMA.forEach((v, i) => g.addColorStop(i / 4, v)); else for (const [p, k] of [[0, 1.16], [.3, .76], [.52, 1.16], [.8, .7], [1, .98]]) g.addColorStop(p, rgb(d.tom, k));
  x.save(); x.shadowColor = `rgb(${d.cor.join()})`; x.shadowBlur = 26; x.beginPath(); x.roundRect(46, Y, W - 92, A, 14); x.fillStyle = g; x.fill(); x.restore(); x.save(); x.beginPath(); x.roundRect(46, Y, W - 92, A, 14); x.clip(); x.globalAlpha = .9; x.drawImage(escovado(), 0, 0); x.restore(); x.strokeStyle = 'rgba(255,255,255,.65)'; x.lineWidth = 2; x.stroke();
  const grava = (s_, px, py) => { x.fillStyle = 'rgba(255,255,255,.45)'; x.fillText(s_, px, py + 2); x.fillStyle = '#0b0d11'; x.fillText(s_, px, py); };
  x.save(); x.translate(60, Y + 24); x.scale(2.7, 2.7); x.fillStyle = '#0b0d11'; x.fill(new Path2D('M13.500 2.500L5 13.500h5.500L9.500 21.500 19 10h-6z')); x.restore();
  x.textAlign = 'left'; x.font = `700 27px ${TITULO}`; grava(t('Força').toUpperCase(), 124, Y + 66); x.textAlign = 'right'; const v = grauDe(d.forca); cabe(x, v, 300, 90, 56); grava(v, W - 66, Y + 88); return c;
}
/** O verso: a certidão. linhas: [[nome, valor]]. */
export function verso(d, linhas) {
  const c = novo(), x = c.getContext('2d'), m = corDoMetal(d); moldura(x, d); x.save(); x.beginPath(); x.roundRect(31, 31, W - 62, H - 62, 12); x.clip();
  const b = x.createRadialGradient(300, 190, 0, 300, 190, 300); b.addColorStop(0, `rgba(${d.cor.join()},.26)`); b.addColorStop(1, `rgba(${d.cor.join()},0)`); x.fillStyle = b; x.fillRect(0, 0, W, 520); x.restore();
  x.save(); x.translate(300 - 74, 72); x.scale(2.32, 2.32); for (const [, p, cor] of LOGO_OPEN.matchAll(/d="([^"]+)" fill="([^"]+)"/g)) { x.fillStyle = cor; x.fill(new Path2D(p)); } x.restore();
  x.textAlign = 'center'; x.fillStyle = '#fff'; x.font = `600 25px ${TITULO}`; x.letterSpacing = '12px'; x.fillText('BLOKUN', 306, 256); x.letterSpacing = '0px'; x.fillStyle = m; const titulo = `${t(FORMAS[d.forma])} #${num(d.h)}`; cabe(x, titulo, 480, 34, 22); x.fillText(titulo, 300, 304);
  linhas.forEach(([a, v], i) => { const y = 366 + i * 45; x.strokeStyle = 'rgba(255,255,255,.1)'; x.lineWidth = 1; x.beginPath(); x.moveTo(52, y + 15); x.lineTo(W - 52, y + 15); x.stroke(); x.textAlign = 'left'; x.fillStyle = '#9da2ae'; x.font = `500 22px ${TITULO}`; x.fillText(a, 52, y); x.textAlign = 'right'; x.fillStyle = '#f1f3f7'; cabe(x, v, 300, 23, 15, 600); x.fillText(v, W - 52, y); });
  x.textAlign = 'center'; x.fillStyle = m; x.globalAlpha = .8; x.font = `500 20px ${MONO}`; for (let i = 0; i < 2; i++) x.fillText(d.hash.slice(i * 32, i * 32 + 32).replace(/(.{8})/g, '$1 ').trim(), 300, H - 82 + i * 29); return c;
}
/** O verso fechado, igual em todos: é assim que uma peça nova chega. */
export function costas() {
  const c = novo(), x = c.getContext('2d'), d = { metal: 0, tom: [.93, .72, .38], cor: [231, 170, 49] }; moldura(x, d); x.save(); x.beginPath(); x.roundRect(31, 31, W - 62, H - 62, 12); x.clip(); x.lineWidth = 1.2;
  // cubos encaixados, a figura da marca
  const L = 52, a = L * Math.sqrt(3) / 2; for (let l = -1; l < 13; l++) for (let k = -1; k < 8; k++) { const cx = k * 2 * a + (l & 1 ? a : 0), cy = l * 1.5 * L + 30, r = Math.hypot(cx - 300, cy - 420) / 520; x.strokeStyle = `rgba(231,184,98,${.05 + .2 * Math.max(0, 1 - r)})`; x.beginPath(); for (let q = 0; q < 6; q++) x.lineTo(cx + L * Math.sin(q * Math.PI / 3), cy - L * Math.cos(q * Math.PI / 3)); x.closePath(); for (const q of [1, 3, 5]) { x.moveTo(cx, cy); x.lineTo(cx + L * Math.sin(q * Math.PI / 3), cy - L * Math.cos(q * Math.PI / 3)); } x.stroke(); }
  const b = x.createRadialGradient(300, 410, 40, 300, 410, 270); b.addColorStop(0, '#07080c'); b.addColorStop(.62, 'rgba(7,8,12,.92)'); b.addColorStop(1, 'rgba(7,8,12,0)'); x.fillStyle = b; x.fillRect(0, 0, W, H); x.restore();
  x.save(); x.translate(300 - 131, 410 - 150); x.scale(4.1, 4.1); for (const [, p, cor] of LOGO_OPEN.matchAll(/d="([^"]+)" fill="([^"]+)"/g)) { x.fillStyle = cor; x.fill(new Path2D(p)); } x.restore(); x.textAlign = 'center'; x.fillStyle = '#e9c98c'; x.font = `600 27px ${TITULO}`; x.letterSpacing = '14px'; x.fillText('BLOKUN ART', 307, 610); return c;
}
/** Enquanto o 3D da peça é calculado, o card mostra a forma no escuro, já desenhada. Fica assim se o aparelho não fizer o 3D. */
const vultos = new Map();
const vulto = (f) => { if (!vultos.has(f)) vultos.set(f, (async () => { const i = new Image(); i.src = `${document.documentElement.dataset.raiz ?? ''}previas/${f}-g.webp`; await i.decode(); return i; })().catch(() => { vultos.delete(f); return null; })); return vultos.get(f); };
/** Desenha o vulto com a borda apagada, para sumir no fundo do card. */
function poeVulto(x, i, a, b, l) { const c = document.createElement('canvas'); c.width = c.height = l; const q = c.getContext('2d'); q.drawImage(i, 0, 0, l, l); q.globalCompositeOperation = 'saturation'; q.fillStyle = '#888'; q.fillRect(0, 0, l, l); q.globalCompositeOperation = 'multiply'; q.fillStyle = '#5a6070'; q.fillRect(0, 0, l, l); q.globalCompositeOperation = 'destination-in'; const g = q.createRadialGradient(l / 2, l / 2, l * .3, l / 2, l / 2, l * .5); g.addColorStop(0, '#000'); g.addColorStop(1, 'transparent'); q.fillStyle = g; q.fillRect(0, 0, l, l); x.save(); x.globalCompositeOperation = 'lighter'; x.drawImage(c, a, b); x.restore(); }
/** Card parado, numa imagem só: para a coleção. */
export async function miniatura(alvo, d, img) {
  if (img) alvo.dataset.pronto = '1'; const v = img ? null : await vulto(d.forma); if (!img && alvo.dataset.pronto) return;
  alvo.width = W; alvo.height = H; const x = alvo.getContext('2d'); x.drawImage(frente(d), 0, 0); if (img) x.drawImage(img, 22, 66, 556, 556); else if (v) poeVulto(x, v, 22, 66, 556); x.drawImage(legenda(d), 0, 0); }

const calmo = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
/**
 * Card na mão: inclina com o dedo, o mouse ou o aparelho; a peça gira dentro dele; toque vira.
 * pedir(giro): imagem da peça nesse ângulo. fechado: chega de costas.
 */
export function cardVivo(d, linhas, { pedir, fechado = false, aoVirar = () => {} }) {
  const peca = h('canvas', { class: 'cb-peca', width: 640, height: 640 }), brilho = h('i', { class: 'cb-luz' }), filme = h('i', { class: 'cb-filme' }), certidao = h('div', { class: 'cb-face cb-verso' }), corpo = h('button', { type: 'button', class: `cb-corpo metal-${d.metal}`, 'aria-label': t('Virar o card') }, h('div', { class: 'cb-face cb-frente' }, frente(d), peca, legenda(d), filme, brilho), certidao), raiz = h('div', { class: 'cb' }, corpo);
  raiz.style.setProperty('--luz', d.cor.join()); const posta = () => certidao.replaceChildren(verso(d, linhas)); if (fechado) certidao.replaceChildren(costas()); else posta();
  let vivo = true, virada = fechado ? 180 : 0, alvo = virada, rx = 0, ry = 0, ax = 0, ay = 0, solto = true, desde = 0, atual = null; const quadros = new Map(), ANG = Array.from({ length: 15 }, (_, i) => +((i - 7) * .05).toFixed(2));
  const poe = (g) => { let melhor = null; for (const k of quadros.keys()) if (melhor === null || Math.abs(k - g) < Math.abs(melhor - g)) melhor = k; if (melhor === null || melhor === atual) return; atual = melhor; const x = peca.getContext('2d'); x.clearRect(0, 0, 640, 640); x.drawImage(quadros.get(melhor), 0, 0, 640, 640); };
  // primeiro a de frente; depois as dos lados, do centro para as pontas, enquanto o card já responde
  void vulto(d.forma).then((v) => { if (v && vivo && !quadros.size) { poeVulto(peca.getContext('2d'), v, 0, 0, 640); raiz.classList.add('acesa'); } }); let custo = 0;
  void (async () => { for (const g of [...ANG].sort((a, b) => Math.abs(a) - Math.abs(b))) { if (!vivo) return; const t0 = performance.now(), img = await pedir(g).catch(() => null); if (!vivo) return; custo = performance.now() - t0; if (img) { quadros.set(g, img); if (g === 0) { atual = null; poe(0); raiz.classList.add('acesa'); } raiz.classList.add('em3d'); } // aparelho lento fica com a peça de frente: ela ainda se move com o card, e a página segue leve
    if (calmo() || !img || (g !== 0 && custo > 260)) return; } })();
  const inclina = (px, py) => { ay = (px - .5) * 34; ax = (.5 - py) * 26; solto = false; };
  const move = (e) => { const r = raiz.getBoundingClientRect(); inclina(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))); }, larga = () => { solto = true; desde = performance.now(); };
  raiz.addEventListener('pointermove', move); raiz.addEventListener('pointerleave', larga); raiz.addEventListener('pointercancel', larga);
  const aparelho = (e) => { if (e.gamma === null || !solto || calmo()) return; ay = Math.max(-17, Math.min(17, e.gamma * .7)); ax = Math.max(-13, Math.min(13, (45 - e.beta) * .4)); desde = performance.now() + 4e3; }; addEventListener('deviceorientation', aparelho);
  const vira = () => { alvo += 180; if (fechado) { fechado = false; setTimeout(posta, 700); } aoVirar(); }; corpo.onclick = vira;
  const passo = (agora) => {
    if (!vivo) return; if (solto && agora > desde && !calmo()) { ay = 11 * Math.sin(agora / 1900); ax = 5 * Math.sin(agora / 2700); } else if (solto && calmo()) ax = ay = 0;
    rx += (ax - rx) * .11; ry += (ay - ry) * .11; virada += (alvo - virada) * (calmo() ? 1 : .085); const frenteAVista = Math.cos(virada * Math.PI / 180) >= 0;
    corpo.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${(ry + virada).toFixed(2)}deg)`; if (frenteAVista) poe(ry * .021);
    const e = corpo.style; e.setProperty('--mx', (50 + ry * 2.6).toFixed(1) + '%'); e.setProperty('--my', (50 - rx * 3).toFixed(1) + '%'); e.setProperty('--px', (ry * .5).toFixed(2) + 'px'); e.setProperty('--py', (-rx * .5).toFixed(2) + 'px'); e.setProperty('--forca', Math.min(1, Math.hypot(rx, ry) / 15).toFixed(2));
    requestAnimationFrame(passo);
  }; requestAnimationFrame(passo);
  return { element: raiz, vira, fechar() { vivo = false; removeEventListener('deviceorientation', aparelho); for (const q of quadros.values()) q.close?.(); quadros.clear(); } };
}
