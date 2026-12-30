// A carta do jogo, desenhada uma vez e usada na mesa, no combate e na coleção. O que decide a jogada é o que mais aparece:
// Ataque e Defesa. O maior dos dois acende.
export const EN = typeof document !== 'undefined' && document.documentElement.lang === 'en', L = (p, e) => EN ? e : p;
export const COR = ['#ff7a4d', '#57b9ff'];
export const ICO = {
  ataque: 'M20.6 3.4l-.9 5L11 17.1 6.9 13 15.6 4.3zM5.2 13.3l5.5 5.5M7.6 16.4l-4 4M2.7 19.5l1.8 1.8',
  escudo: 'M12 2.6l8 2.9v6.2c0 5-3.3 8.4-8 9.9-4.7-1.5-8-4.9-8-9.9V5.5zM12 6.2v11.4M8 9.5h8',
};
export const FORMA = EN ? ['The Core', 'Monolith', 'Event Horizon', 'Merkle Tree', 'Supernova', 'Astrolabe', 'Fractal', 'Minimal Surface', 'Quantum Bloom', 'Torus Knot', 'Crystal', 'Twisted Tower'] : ['Núcleo', 'Monolito', 'Horizonte', 'Árvore', 'Supernova', 'Astrolábio', 'Fractal', 'Superfície Mínima', 'Flor', 'Nó', 'Cristal', 'Torre'];
export const METAL = EN ? ['Steel', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Plasma'] : ['Aço', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Plasma'];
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
  // as duas placas
  for (const [i, v, k, cor] of [[0, c.a, 'ataque', COR[0]], [1, c.d, 'escudo', COR[1]]]) {
    const forte = i ? c.d >= c.a : c.a >= c.d, X = i ? 306 : 34, Y = 652, w = 260, h = 114;
    x.beginPath(); if (!i) { x.moveTo(X + 16, Y); x.lineTo(X + w, Y); x.lineTo(X + w - 26, Y + h); x.lineTo(X + 16, Y + h); x.arcTo(X, Y + h, X, Y + h - 16, 16); x.lineTo(X, Y + 16); x.arcTo(X, Y, X + 16, Y, 16); }
    else { x.moveTo(X + 26, Y); x.lineTo(X + w - 16, Y); x.arcTo(X + w, Y, X + w, Y + 16, 16); x.lineTo(X + w, Y + h - 16); x.arcTo(X + w, Y + h, X + w - 16, Y + h, 16); x.lineTo(X, Y + h); } x.closePath();
    const p = x.createLinearGradient(0, Y, 0, Y + h); if (forte) { p.addColorStop(0, cor); p.addColorStop(1, cor + '8c'); } else { p.addColorStop(0, '#1d212a'); p.addColorStop(1, '#101319'); }
    if (forte) { x.shadowColor = cor; x.shadowBlur = 26; } x.fillStyle = p; x.fill(); x.shadowBlur = 0; x.strokeStyle = forte ? 'rgba(255,255,255,.65)' : cor + '70'; x.lineWidth = 2.5; x.stroke();
    const tinta = forte ? '#0b0d11' : '#e8edf3'; x.save(); x.translate(X + (i ? 40 : 20), Y + 31); x.scale(2.2, 2.2); x.strokeStyle = forte ? tinta : cor; x.lineWidth = 2.1; x.lineCap = x.lineJoin = 'round'; x.stroke(new Path2D(ICO[k])); x.restore();
    x.fillStyle = tinta; x.textAlign = 'center'; x.font = "700 70px 'Chakra Petch',sans-serif"; x.fillText(num(v), X + (i ? 172 : 150), Y + 81); x.textAlign = 'left';
  }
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
/** As duas placas possíveis, uma sobre a outra: o sorteio escolhe qual acende. */
export function placas(c) {
  const cv = document.createElement('canvas'); cv.width = 412; cv.height = 256; const x = cv.getContext('2d');
  [[c.a, 'ataque', COR[0]], [c.d, 'escudo', COR[1]]].forEach(([v, k, cor], i) => { const Y = i * 128, g = x.createLinearGradient(0, Y, 0, Y + 128); g.addColorStop(0, cor); g.addColorStop(1, cor + 'b0'); x.fillStyle = '#05070b'; x.fillRect(0, Y, 412, 128); x.fillStyle = g; x.beginPath(); x.roundRect(4, Y + 4, 404, 120, 16); x.fill(); x.save(); x.translate(16, Y + 26); x.scale(3.1, 3.1); x.strokeStyle = '#0a0c10'; x.lineWidth = 2.1; x.lineCap = x.lineJoin = 'round'; x.stroke(new Path2D(ICO[k])); x.restore(); x.fillStyle = '#0a0c10'; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.font = "700 104px 'Chakra Petch',sans-serif"; x.fillText(num(v), 250, Y + 100); });
  return cv;
}
export function verso() {
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 640; const x = cv.getContext('2d'), o = x.createLinearGradient(0, 0, 480, 640); for (const [p, c] of [[0, '#f3d79a'], [.3, '#7a5a26'], [.55, '#e2b668'], [.8, '#6d4f20'], [1, '#d9ab5b']]) o.addColorStop(p, c);
  x.fillStyle = o; x.beginPath(); x.roundRect(0, 0, 480, 640, 26); x.fill(); const f = x.createRadialGradient(240, 320, 20, 240, 320, 420); f.addColorStop(0, '#1b2a45'); f.addColorStop(1, '#070b14'); x.fillStyle = f; x.beginPath(); x.roundRect(11, 11, 458, 618, 18); x.fill(); x.save(); x.clip(); x.strokeStyle = 'rgba(110,150,215,.13)'; x.lineWidth = 1.5; for (let i = -640; i < 1120; i += 30) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 370, 640); x.moveTo(i + 370, 0); x.lineTo(i, 640); x.stroke(); } x.restore();
  x.strokeStyle = o; x.lineJoin = 'round'; x.lineWidth = 3; x.beginPath(); x.roundRect(32, 32, 416, 576, 10); x.stroke(); const los = (r, w) => { x.lineWidth = w; x.beginPath(); x.moveTo(240, 320 - r * 1.35); x.lineTo(240 + r, 320); x.lineTo(240, 320 + r * 1.35); x.lineTo(240 - r, 320); x.closePath(); x.stroke(); }; los(172, 4); los(146, 2); x.fillStyle = '#0a101c'; x.fill();
  x.save(); x.shadowColor = '#ffbf5a'; x.shadowBlur = 22; x.lineWidth = 7; x.beginPath(); for (let k = 0; k < 6; k++) x.lineTo(240 + 66 * Math.sin(k * Math.PI / 3), 320 - 66 * Math.cos(k * Math.PI / 3)); x.closePath(); for (const a of [1, 3, 5]) { x.moveTo(240, 320); x.lineTo(240 + 66 * Math.sin(a * Math.PI / 3), 320 - 66 * Math.cos(a * Math.PI / 3)); } x.stroke(); x.restore(); return cv;
}
