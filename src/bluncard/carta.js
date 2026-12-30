// A carta do jogo, desenhada uma vez e usada na mesa, no combate e na coleção. O que decide a jogada é o que mais aparece:
// a força, que é o grau de mineração do bloco.
import { forca } from './regras.js';
export const EN = typeof document !== 'undefined' && document.documentElement.lang === 'en', L = (p, e) => EN ? e : p;
export const COR = ['#ff7a4d', '#57b9ff', '#c08bff'];
/** Espada, escudo e as duas setas em círculo. `cheio`: desenho preenchido; os outros são traço. */
export const ICO = {
  ataque: { cheio: true, d: 'M21.500 2.500l-1.100 5.600-9.600 9.600-4.500-4.500 9.600-9.600zM3.900 12.500l1.700-1.700 7.600 7.600-1.700 1.700zM6.800 15.700l1.500 1.500-3.200 3.200-1.500-1.500zM3.300 19.200a1.500 1.500 0 1 0 1.500 1.500 1.500 1.500 0 0 0-1.500-1.500z' },
  escudo: { cheio: true, d: 'M12 1.800l8.700 3.100v6.600c0 5.400-3.700 9-8.700 10.700-5-1.700-8.700-5.300-8.700-10.700V4.900z' },
  reverte: { d: 'M4.300 11.200a7.800 7.800 0 0 1 13.500-4.400L20.200 9.200M20.400 3.600v5.800h-5.800M19.700 12.800a7.800 7.800 0 0 1-13.500 4.400L3.800 14.800M3.600 20.400v-5.800h5.800' },
  forca: { d: 'M13.500 2.500L5 13.500h5.500L9.500 21.500 19 10h-6z' },
};
const icone = (x, k, cor, w) => { const p = new Path2D(ICO[k].d); if (ICO[k].cheio) { x.fillStyle = cor; x.fill(p); } else { x.strokeStyle = cor; x.lineWidth = w; x.lineCap = x.lineJoin = 'round'; x.stroke(p); } };
export const FORMA = EN ? ['The Core', 'Monolith', 'Event Horizon', 'Merkle Tree', 'Supernova', 'Astrolabe', 'Fractal', 'Minimal Surface', 'Quantum Bloom', 'Torus Knot', 'Crystal', 'Twisted Tower'] : ['Núcleo', 'Monolito', 'Horizonte', 'Árvore', 'Supernova', 'Astrolábio', 'Fractal', 'Superfície Mínima', 'Flor', 'Nó', 'Cristal', 'Torre'];
export const METAL = EN ? ['Steel', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Plasma'] : ['Aço', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Plasma'];
/** O grau como a pessoa lê: 8,96× · 20,7× · 1.654× */
export const poder = (v) => v.toLocaleString(EN ? 'en-US' : 'pt-BR', v < 10 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 1 }) + '×';
export const num = (v) => Math.round(v).toLocaleString(EN ? 'en-US' : 'pt-BR');
const rgb = (c, k = 1, a = 1) => `rgba(${c.map((v) => Math.round(255 * Math.min(1, v * k))).join()},${a})`;
const PLASMA = ['#7df3ff', '#7a5cff', '#ff6be0', '#ffc46b', '#7dffcf'];
let ruido;
function escovado() { if (ruido) return ruido; const c = document.createElement('canvas'); c.width = 600; c.height = 800; const g = c.getContext('2d'); let s = 7; const r = () => (s = s * 48271 % 2147483647) / 2147483647; for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < .5 ? '255,255,255' : '0,0,0'},${r() * .075})`; g.fillRect(r() * 600 - 80, r() * 800, 60 + r() * 260, .6 + r()); } return ruido = c; }
export const W = 600, H = 800;
/** Desenha a carta inteira num canvas de 600 por 800. */
export function pintar(c, g = document.createElement('canvas')) {
  const cv = g; cv.width = W; cv.height = H; const x = cv.getContext('2d'), m = c.art.metal, luz = c.art.cor, borda = x.createLinearGradient(0, 0, W, H);
  if (c.m === 5) PLASMA.forEach((v, i) => borda.addColorStop(i / 4, v)); else for (const [p, k] of [[0, 1.12], [.2, .5], [.42, 1.08], [.6, .38], [.8, .95], [1, .55]]) borda.addColorStop(p, rgb(m, k));
  x.fillStyle = borda; x.beginPath(); x.roundRect(0, 0, W, H, 34); x.fill(); x.save(); x.clip(); x.drawImage(escovado(), 0, 0); x.restore();
  x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 2; x.beginPath(); x.roundRect(3, 3, W - 6, H - 6, 32); x.stroke();
  const f = x.createRadialGradient(300, 330, 30, 300, 360, 560); f.addColorStop(0, '#171a22'); f.addColorStop(1, '#06070a');
  x.fillStyle = f; x.beginPath(); x.roundRect(17, 17, W - 34, H - 34, 22); x.fill(); x.strokeStyle = 'rgba(0,0,0,.8)'; x.lineWidth = 4; x.stroke();
  x.save(); x.beginPath(); x.roundRect(19, 19, W - 38, H - 38, 20); x.clip();
  const br = x.createRadialGradient(300, 335, 0, 300, 335, 300); br.addColorStop(0, luz + '55'); br.addColorStop(1, luz + '00'); x.fillStyle = br; x.fillRect(0, 0, W, 700);
  if (c.arte) { x.globalCompositeOperation = 'screen'; x.drawImage(c.arte, 38, 72, 524, 524); x.globalCompositeOperation = 'source-over'; }
  const pe = x.createLinearGradient(0, 480, 0, 640); pe.addColorStop(0, 'rgba(6,7,10,0)'); pe.addColorStop(1, 'rgba(6,7,10,.97)'); x.fillStyle = pe; x.fillRect(0, 480, W, 320);
  const to = x.createLinearGradient(0, 0, 0, 120); to.addColorStop(0, 'rgba(6,7,10,.9)'); to.addColorStop(1, 'rgba(6,7,10,0)'); x.fillStyle = to; x.fillRect(0, 0, W, 120); x.restore();
  // cabeçalho: nome e metal
  x.textBaseline = 'alphabetic'; x.fillStyle = '#fff'; let t = 50; const nome = FORMA[c.f]; do x.font = `700 ${t}px 'Chakra Petch',sans-serif`; while (x.measureText(nome).width > 400 && t-- > 30); x.fillText(nome, 44, 82);
  x.textAlign = 'right'; x.font = "600 30px 'Chakra Petch',sans-serif"; x.fillStyle = c.m === 5 ? '#ff9ae9' : rgb(m, 1.05); x.fillText('#' + num(c.h), W - 42, 66); x.font = "600 23px 'Chakra Petch',sans-serif"; x.fillText(METAL[c.m], W - 42, 95); x.textAlign = 'left';
  // a força: o grau de mineração do bloco
  const Y = 646, p = x.createLinearGradient(0, Y, 0, Y + 120); p.addColorStop(0, c.m === 5 ? '#ff9ae9' : rgb(m, 1.12)); p.addColorStop(1, c.m === 5 ? '#6d5cff' : rgb(m, .62));
  x.beginPath(); x.moveTo(60, Y); x.lineTo(566, Y); x.lineTo(540, Y + 120); x.lineTo(34, Y + 120); x.closePath(); x.shadowColor = luz; x.shadowBlur = 24; x.fillStyle = p; x.fill(); x.shadowBlur = 0; x.strokeStyle = 'rgba(255,255,255,.6)'; x.lineWidth = 2.5; x.stroke();
  x.save(); x.translate(72, Y + 28); x.scale(2.7, 2.7); icone(x, 'forca', '#0b0d11', 2); x.restore(); x.fillStyle = '#0b0d11'; x.textAlign = 'center'; x.font = "700 88px 'Chakra Petch',sans-serif"; x.fillText(poder(c.g), 332, Y + 91); x.textAlign = 'left';
  return cv;
}
/** A carta deitada na mesa: moldura de luz, projetor no centro e os dois números grandes na borda de baixo. */
export function campo(c) {
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 640; const x = cv.getContext('2d'), m = c.art.metal, luz = c.art.cor, aro = x.createLinearGradient(0, 0, 480, 640);
  if (c.m === 5) PLASMA.forEach((v, i) => aro.addColorStop(i / 4, v)); else for (const [p, k] of [[0, 1.12], [.25, .5], [.5, 1.05], [.75, .42], [1, .8]]) aro.addColorStop(p, rgb(m, k));
  x.fillStyle = aro; x.beginPath(); x.roundRect(0, 0, 480, 640, 26); x.fill(); const f = x.createRadialGradient(240, 300, 20, 240, 320, 430); f.addColorStop(0, luz + '4a'); f.addColorStop(.42, '#0b0f17'); f.addColorStop(1, '#04060a'); x.fillStyle = '#05070b'; x.beginPath(); x.roundRect(11, 11, 458, 618, 18); x.fill(); x.fillStyle = f; x.fill();
  x.save(); x.shadowColor = luz; x.shadowBlur = 26; x.strokeStyle = luz; x.lineWidth = 5; for (let i = 0; i < 2; i++) { x.beginPath(); x.roundRect(22, 22, 436, 596, 14); x.stroke(); } x.restore();
  x.save(); x.translate(240, 292); for (const [r, w, d, o] of [[74, 2, [], 'aa'], [98, 7, [3, 9], '66'], [124, 2, [70, 22], 'cc'], [150, 1.5, [], '55'], [172, 9, [2, 16], '55']]) { x.strokeStyle = luz + o; x.lineWidth = w; x.setLineDash(d); x.beginPath(); x.arc(0, 0, r, 0, 7); x.stroke(); } x.restore();
  x.fillStyle = '#fff'; x.textBaseline = 'alphabetic'; let t = 40; const n = FORMA[c.f]; do x.font = `700 ${t}px 'Chakra Petch',sans-serif`; while (x.measureText(n).width > 290 && t-- > 24); x.fillText(n, 44, 74); x.textAlign = 'right'; x.font = "600 26px 'Chakra Petch',sans-serif"; x.fillStyle = c.m === 5 ? '#ff9ae9' : rgb(m, 1.05); x.fillText('#' + num(c.h), 438, 72);
  return cv;
}
/** As três jogadas possíveis, uma sobre a outra: a escolha acende uma. Na Defesa a força aparece dobrada. */
export function placas(c) {
  const cv = document.createElement('canvas'); cv.width = 412; cv.height = 384; const x = cv.getContext('2d');
  ['ataque', 'escudo', 'reverte'].forEach((k, p) => { const cor = COR[p], Y = p * 128, g = x.createLinearGradient(0, Y, 0, Y + 128); g.addColorStop(0, cor); g.addColorStop(1, cor + 'b0'); x.fillStyle = '#05070b'; x.fillRect(0, Y, 412, 128); x.fillStyle = g; x.beginPath(); x.roundRect(4, Y + 4, 404, 120, 16); x.fill(); x.save(); x.translate(16, Y + 26); x.scale(3.1, 3.1); icone(x, k, '#0a0c10', 2.6); x.restore(); x.fillStyle = '#0a0c10'; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; let t = 104; const v = poder(forca({ g: c.g, p })); do x.font = `700 ${t}px 'Chakra Petch',sans-serif`; while (x.measureText(v).width > 296 && t-- > 60); x.fillText(v, 250, Y + 100); });
  return cv;
}
/** O símbolo da tecla: gravado no metal (apagado) ou só o sulco com luz (aceso). */
export function sulco(p, aceso) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; const x = cv.getContext('2d'), k = ['ataque', 'escudo', 'reverte'][p], poe = (cor, dx, dy) => { x.save(); x.translate(44 + dx, 44 + dy); x.scale(7, 7); icone(x, k, cor, 2.1); x.restore(); };
  if (aceso) { x.shadowColor = COR[p]; x.shadowBlur = 26; poe(COR[p], 0, 0); } else { poe('rgba(225,236,250,.5)', 0, 4); poe('rgba(0,0,0,.85)', 0, -3); poe('#10141b', 0, 0); }
  return cv;
}
/** O verso: dourado no baralho de quem joga, vermelho nas cartas do rival. */
export function verso(rival) {
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 640; const x = cv.getContext('2d'), o = x.createLinearGradient(0, 0, 480, 640); for (const [p, c] of rival ? [[0, '#ff9aa8'], [.3, '#7a1f2e'], [.55, '#f2566f'], [.8, '#6a1826'], [1, '#e04a62']] : [[0, '#f3d79a'], [.3, '#7a5a26'], [.55, '#e2b668'], [.8, '#6d4f20'], [1, '#d9ab5b']]) o.addColorStop(p, c);
  x.fillStyle = o; x.beginPath(); x.roundRect(0, 0, 480, 640, 26); x.fill(); const f = x.createRadialGradient(240, 320, 20, 240, 320, 420); f.addColorStop(0, rival ? '#3a1220' : '#1b2a45'); f.addColorStop(1, rival ? '#10050a' : '#070b14'); x.fillStyle = f; x.beginPath(); x.roundRect(11, 11, 458, 618, 18); x.fill(); x.save(); x.clip(); x.strokeStyle = rival ? 'rgba(255,110,130,.14)' : 'rgba(110,150,215,.13)'; x.lineWidth = 1.5; for (let i = -640; i < 1120; i += 30) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 370, 640); x.moveTo(i + 370, 0); x.lineTo(i, 640); x.stroke(); } x.restore();
  x.strokeStyle = o; x.lineJoin = 'round'; x.lineWidth = 3; x.beginPath(); x.roundRect(32, 32, 416, 576, 10); x.stroke(); const los = (r, w) => { x.lineWidth = w; x.beginPath(); x.moveTo(240, 320 - r * 1.35); x.lineTo(240 + r, 320); x.lineTo(240, 320 + r * 1.35); x.lineTo(240 - r, 320); x.closePath(); x.stroke(); }; los(172, 4); los(146, 2); x.fillStyle = '#0a101c'; x.fill();
  x.save(); x.shadowColor = rival ? '#ff4d68' : '#ffbf5a'; x.shadowBlur = 22; x.lineWidth = 7; x.beginPath(); for (let k = 0; k < 6; k++) x.lineTo(240 + 66 * Math.sin(k * Math.PI / 3), 320 - 66 * Math.cos(k * Math.PI / 3)); x.closePath(); for (const a of [1, 3, 5]) { x.moveTo(240, 320); x.lineTo(240 + 66 * Math.sin(a * Math.PI / 3), 320 - 66 * Math.cos(a * Math.PI / 3)); } x.stroke(); x.restore(); return cv;
}
