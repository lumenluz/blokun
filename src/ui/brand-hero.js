// Blokun — a marca no centro da tela inicial (arte aprovada pelo Batista em 26/12/2026): moldura de grafite, cubo dourado,
// anéis de luz e raízes que terminam em pequenos cubos. O que não se mexe é pintado uma vez e reaproveitado; a cada
// quadro só entram o cubo, a luz e os pontos que correm pelas raízes. Medidas em raios da moldura (1 = centro à ponta).
import { isoCube } from './block-network.js';

const TAU = Math.PI * 2, H = Math.sqrt(3) / 2;
const mix = (a, b, k) => a + (b - a) * k;
/** Pontas de um hexágono em pé: topo, direita alta, direita baixa, base, esquerda baixa, esquerda alta. */
const hexagono = (r) => [[0, -r], [H * r, -r / 2], [H * r, r / 2], [0, r], [-H * r, r / 2], [-H * r, -r / 2]];
const FORA = hexagono(1), MEIO = hexagono(.63), DENTRO = hexagono(.545), FRESTA = .058;

/** Raízes laterais: saem retas da moldura, abrem na diagonal e seguem até a ponta. y, abertura, comprimento e tipo da ponta. */
const RAIZES = [
  { y: -.12, sobe: -.32, x: 1.98, ponta: 'cheia' }, { y: -.12, sobe: -.15, x: 1.52, ponta: 'aro', dobra: .16 },
  { y: -.05, sobe: -.19, x: 2.34, ponta: 'cheia' }, { y: .02, sobe: 0, x: 1.72, ponta: 'cubo' },
  { y: .09, sobe: .2, x: 2.26, ponta: 'cheia' }, { y: .16, sobe: .15, x: 1.5, ponta: 'aro', dobra: .16 }, { y: .16, sobe: .34, x: 1.94, ponta: 'aroGrande' },
];
/** Galhos diagonais: das quinas da moldura até um cubo cercado de cubos menores. */
const GALHOS = [{ x: -1.58, y: -.92, simples: true }, { x: 1.6, y: -.94 }, { x: -1.6, y: .96 }, { x: 1.62, y: .97 }];
/** Tela estreita: os galhos sobem e descem quase retos, longe do menu lateral. */
const GALHOS_EM_PE = [{ x: -.99, y: -1.3, simples: true }, { x: .99, y: -1.3 }, { x: -.99, y: 1.3 }, { x: .99, y: 1.3 }], EM_PE = .62;

const caminho = (raiz, lado, alcance) => {
  const aperto = Math.min(1, alcance / .5), x0 = H, x1 = H + (.2 + (raiz.dobra ?? 0) * .3) * aperto, x2 = x1 + Math.abs(raiz.sobe) * .95 * aperto, fim = Math.max(x2 + .08, H + (raiz.x - H) * alcance);
  return [[x0, raiz.y], [x1, raiz.y], [x2, raiz.y + raiz.sobe], [fim, raiz.y + raiz.sobe]].map(([x, y]) => [x * lado, y]);
};
/** Ponto a uma fração k (0 a 1) do caminho. */
export function aoLongo(pontos, k) {
  const trechos = pontos.slice(1).map((p, i) => Math.hypot(p[0] - pontos[i][0], p[1] - pontos[i][1])), total = trechos.reduce((s, x) => s + x, 0);
  let falta = Math.max(0, Math.min(1, k)) * total;
  for (const [i, t] of trechos.entries()) { if (falta <= t || i === trechos.length - 1) { const f = t ? Math.min(1, falta / t) : 0; return [mix(pontos[i][0], pontos[i + 1][0], f), mix(pontos[i][1], pontos[i + 1][1], f)]; } falta -= t; }
  return pontos.at(-1);
}

/** isoCube trabalha em pixels e ignora o que é menor que 0,6: aqui a medida é em raios. */
const cubinho = (g, x, y, s, tom, alfa, ouro = false) => { g.save(); g.translate(x, y); g.scale(.01, .01); isoCube(g, 0, 0, s * 100, tom, alfa, ouro); g.restore(); };
const traco = (g, pontos, fecha = false) => { g.beginPath(); pontos.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); if (fecha) g.closePath(); };
const degrade = (g, a, b, cores) => { const d = g.createLinearGradient(a[0], a[1], b[0], b[1]); cores.forEach(([k, c]) => d.addColorStop(k, c)); return d; };
const brilho = (g, x, y, r, cor, forca) => { const d = g.createRadialGradient(x, y, 0, x, y, r); d.addColorStop(0, `rgba(${cor},${forca})`); d.addColorStop(.45, `rgba(${cor},${forca * .32})`); d.addColorStop(1, `rgba(${cor},0)`); g.fillStyle = d; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };

function pintarRaizes(g, alcance) {
  g.lineJoin = 'round'; g.lineCap = 'round';
  for (const lado of [-1, 1]) for (const r of RAIZES) {
    const p = caminho(r, lado, alcance), [x, y] = p.at(-1);
    const luz = degrade(g, p[0], [x, p[0][1]], [[0, 'rgba(255,214,140,.95)'], [.35, 'rgba(214,170,98,.8)'], [1, 'rgba(196,154,90,.62)']]);
    g.strokeStyle = 'rgba(232,176,86,.1)'; g.lineWidth = .045; traco(g, p); g.stroke();
    g.strokeStyle = luz; g.lineWidth = .0125; traco(g, p); g.stroke();
    if (r.ponta === 'cheia') { brilho(g, x, y, .13, '244,190,104', .5); g.fillStyle = '#e2b670'; g.beginPath(); g.arc(x, y, .031, 0, TAU); g.fill(); }
    else if (r.ponta === 'cubo') cubinho(g, x + .05 * lado, y, .062, .95, .95, true);
    else { g.fillStyle = '#0b0d11'; g.strokeStyle = '#d3a865'; g.lineWidth = .013; g.beginPath(); g.arc(x, y, r.ponta === 'aroGrande' ? .036 : .021, 0, TAU); g.fill(); g.stroke(); }
  }
}
function pintarGalhos(g, alcance) {
  const emPe = alcance < EM_PE;
  for (const b of emPe ? GALHOS_EM_PE : GALHOS) {
    const lado = Math.sign(b.x), cima = Math.sign(b.y), x = emPe ? b.x : lado * (H + (Math.abs(b.x) - H) * alcance), y = b.y, de = [lado * H, cima * .5], raio = emPe ? .165 : .2;
    const dist = Math.hypot(x - de[0], y - de[1]), ate = [mix(x, de[0], raio * .9 / dist), mix(y, de[1], raio * .9 / dist)];
    g.strokeStyle = 'rgba(232,176,86,.12)'; g.lineWidth = .05; traco(g, [de, ate]); g.stroke();
    g.strokeStyle = degrade(g, de, ate, [[0, 'rgba(255,214,140,.9)'], [1, 'rgba(206,166,98,.75)']]); g.lineWidth = .014; traco(g, [de, ate]); g.stroke();
    brilho(g, x, y, raio * 1.7, '226,178,98', .13);
    const h = hexagono(raio).map(([a, c]) => [x + a, y + c]);
    g.strokeStyle = 'rgba(198,176,140,.62)'; g.lineWidth = .0085; traco(g, h, true); g.stroke();
    for (const q of h) { g.strokeStyle = 'rgba(190,170,138,.28)'; traco(g, [[x, y], q]); g.stroke(); }
    cubinho(g, x, y, raio * .46, .8, 1); if (!b.simples) for (const [a, c] of h) cubinho(g, a, c, raio * .19, .95, 1);
    else { g.strokeStyle = 'rgba(214,196,160,.5)'; traco(g, hexagono(raio * .68).map(([a, c]) => [x + a, y + c]), true); g.stroke(); }
  }
}
function pintarMoldura(g) {
  // sombra embaixo e luz dourada atrás
  brilho(g, 0, 0, 1.75, '214,160,72', .3);
  const corte = (lado) => { // a fresta de baixo: cada metade termina reta, como na marca
    const f = FRESTA * lado; return [[f, 1 - Math.abs(f) / H / 2], [f, .63 - Math.abs(f) / H / 2]]; };
  const peca = (pontos, a, b, cores) => { traco(g, pontos, true); g.fillStyle = degrade(g, a, b, cores); g.fill(); };
  const [t, da, db, , eb, ea] = FORA, [mt, mda, mdb, , meb, mea] = MEIO, dir = corte(1), esq = corte(-1);
  peca([ea, t, mt, mea], ea, mt, [[0, '#6d6f74'], [.55, '#8f9196'], [1, '#77797e']]);
  peca([t, da, mda, mt], t, mda, [[0, '#7b7d82'], [.6, '#5d5f64'], [1, '#4a4c51']]);
  peca([ea, mea, meb, eb], ea, meb, [[0, '#55575d'], [.6, '#3d3f45'], [1, '#2f3136']]);
  peca([da, db, mdb, mda], da, mdb, [[0, '#45474c'], [.55, '#2f3136'], [1, '#26282c']]);
  peca([eb, meb, esq[1], esq[0]], eb, esq[1], [[0, '#3b3d43'], [.7, '#303238'], [1, '#26282d']]);
  peca([db, mdb, dir[1], dir[0]], db, dir[1], [[0, '#2b2d31'], [.7, '#232529'], [1, '#1c1e22']]);
  // quinas: um fio de luz em cima, sombra entre as faces
  g.lineJoin = 'round'; g.lineWidth = .008;
  g.strokeStyle = 'rgba(12,13,16,.75)'; for (const [a, b] of [[t, mt], [da, mda], [db, mdb], [eb, meb], [ea, mea]]) { traco(g, [a, b]); g.stroke(); }
  g.strokeStyle = 'rgba(255,240,214,.4)'; traco(g, [ea, t, da]); g.stroke();
  g.strokeStyle = 'rgba(255,206,128,.2)'; traco(g, [ea, eb, esq[0]]); g.stroke(); traco(g, [da, db, dir[0]]); g.stroke();
  // chanfro de dentro: aço claro que pega a luz do cubo
  const [it, ida, idb, , ieb, iea] = DENTRO, cd = [FRESTA, .545 - FRESTA / H / 2], ce = [-FRESTA, .545 - FRESTA / H / 2];
  peca([mea, mt, it, iea], mea, mt, [[0, '#8b8984'], [1, '#56555a']]); peca([mt, mda, ida, it], mt, mda, [[0, '#4c4c50'], [1, '#76736d']]);
  peca([mea, iea, ieb, meb], mea, meb, [[0, '#c0a878'], [.5, '#6d6655'], [1, '#a08a60']]); peca([mda, ida, idb, mdb], mda, mdb, [[0, '#b99f6c'], [.5, '#5f594b'], [1, '#927d56']]);
  peca([meb, ieb, ce, esq[1]], meb, ce, [[0, '#cdb27c'], [1, '#6f6652']]); peca([mdb, idb, cd, dir[1]], mdb, cd, [[0, '#b99c66'], [1, '#5d5646']]);
  // vão escuro
  traco(g, [it, ida, idb, cd, [FRESTA, .5], [-FRESTA, .5], ce, ieb, iea], true); g.fillStyle = degrade(g, [0, -.55], [0, .55], [[0, '#0c0b0b'], [.55, '#17120b'], [1, '#0d0b09']]); g.fill();
  g.strokeStyle = 'rgba(255,209,128,.75)'; g.lineWidth = .0075; traco(g, [ce, ieb, iea, it, ida, idb, cd]); g.stroke();
}

let guardado = null;
/** A arte parada, pintada uma vez por tamanho. meia: metade da largura, em raios. */
function camadaParada(R, dpr, alcance, meiaLargura, simples) {
  const px = Math.max(1, Math.round(R * dpr)), chave = `${px}:${alcance.toFixed(2)}:${meiaLargura.toFixed(2)}:${simples}`;
  if (guardado?.chave === chave) return guardado;
  const meiaAltura = 1.8, c = document.createElement('canvas'); c.width = Math.ceil(meiaLargura * 2 * px); c.height = Math.ceil(meiaAltura * 2 * px);
  const g = c.getContext('2d'); g.setTransform(px, 0, 0, px, c.width / 2, c.height / 2);
  brilho(g, 0, 0, Math.min(1.8, meiaLargura), '196,146,66', .22);
  if (!simples) {
    g.strokeStyle = 'rgba(226,178,98,.16)'; g.lineWidth = .045; g.beginPath(); g.arc(0, 0, 1.2, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(232,190,116,.72)'; g.lineWidth = .0105; g.beginPath(); g.arc(0, 0, 1.2, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(214,176,112,.34)'; g.lineWidth = .0065; g.beginPath(); g.arc(0, 0, 1.4, 0, TAU); g.stroke();
    pintarGalhos(g, alcance); pintarRaizes(g, alcance);
  }
  pintarMoldura(g);
  return guardado = { chave, c, w: meiaLargura * 2 * R, h: meiaAltura * 2 * R };
}

/** Cubo dourado isométrico, girado de leve em torno do eixo em pé (giro em radianos, pequeno). */
function cuboDourado(g, s, giro, calor) {
  const v = []; const cg = Math.cos(Math.PI / 4 + giro), sg = Math.sin(Math.PI / 4 + giro), incl = Math.asin(Math.tan(Math.PI / 6)), ci = Math.cos(incl), si = Math.sin(incl), k = s / Math.SQRT2 / ci * .82;
  for (const y of [-1, 1]) for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { const x = a * cg - b * sg, z = a * sg + b * cg; v.push([x * k * .866, (y * ci + z * si) * k * .866, z]); }
  const face = (is, a, b, cores) => { traco(g, is.map((i) => v[i]), true); g.fillStyle = degrade(g, v[a], v[b], cores); g.fill(); g.strokeStyle = 'rgba(255,238,196,.55)'; g.lineWidth = .006; g.stroke(); };
  const c = (r, gg, b) => `rgb(${Math.round(mix(r, 255, calor * .35))},${Math.round(mix(gg, 238, calor * .35))},${Math.round(mix(b, 190, calor * .35))})`;
  // lados visíveis: os que ficam de frente para quem olha
  const lados = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b]) => ({ a, b, z: v[a][2] + v[b][2], x: v[a][0] + v[b][0] })).filter((f) => f.z > .02).sort((p, q) => p.z - q.z);
  for (const f of lados) { const esq = f.x < 0; face([f.a, f.b, f.b + 4, f.a + 4], f.a, f.b + 4, esq ? [[0, c(236, 190, 104)], [1, c(204, 146, 62)]] : [[0, c(196, 138, 58)], [1, c(160, 104, 38)]]); }
  face([0, 1, 2, 3], 2, 0, [[0, c(246, 206, 128)], [1, c(255, 232, 172)]]);
}

/**
 * @param {CanvasRenderingContext2D} g
 * @param {object} o { x, y, R, dpr, largura: espaço livre para cada lado em px, agora, minerando: 0 a 1, achou: 0 a 1, parado, simples: só a marca, sem anéis nem raízes }
 */
export function desenharMarca(g, { x, y, R, dpr = 1, largura, agora = 0, minerando = 0, achou = 0, parado = false, simples = false }) {
  if (!(R > 8)) return;
  const livre = Math.min(2.6, largura / R), meia = Math.max(1.6, livre), alcance = Math.max(.22, Math.min(1, (livre - .1 - H) / (2.34 - H)));
  const base = camadaParada(R, dpr, alcance, meia, simples), t = parado ? 0 : agora, pulso = parado ? .5 : (1 + Math.sin(t * TAU / 4200)) / 2, batida = parado ? 0 : Math.pow(Math.max(0, Math.sin(t * TAU / 1600)), 3);
  g.save(); g.translate(x, y); g.drawImage(base.c, -base.w / 2, -base.h / 2, base.w, base.h); g.scale(R, R);
  // cubinhos que passeiam pelos anéis
  if (!simples) for (const [i, [raio, passo]] of [[1.2, 52_000], [1.4, 74_000], [1.4, 74_000]].entries()) { const a = (parado ? 0 : t / passo * TAU) * (i ? -1 : 1) + [3.9, .8, 5.4][i]; if (raio < meia) cubinho(g, Math.cos(a) * raio, Math.sin(a) * raio, i ? .042 : .046, 1, .95, i < 2); }
  // luz do cubo no vão, mais viva minerando
  const luz = .34 + .1 * pulso + minerando * (.16 + .3 * batida) + achou * .5;
  g.globalCompositeOperation = 'lighter'; brilho(g, 0, 0, .62 + minerando * .1 * batida, '255,190,92', Math.min(.95, luz)); if (achou > 0) brilho(g, 0, 0, 1.5, '255,208,120', achou * .55); g.globalCompositeOperation = 'source-over';
  // o cubo: parado, quieto; minerando, balança, sobe e desce de leve e respira
  const giro = minerando * .3 * Math.sin(t * TAU / 5200), sobe = minerando * -.028 * Math.sin(t * TAU / 2600), escala = 1 + minerando * .045 * batida + achou * .1;
  g.save(); g.translate(0, sobe); g.scale(escala, escala); cuboDourado(g, .4, parado ? 0 : giro, Math.min(1, minerando * batida * .7 + achou)); g.restore();
  // minerando: pontos de luz saem da marca e correm pelas raízes
  if (minerando > .02 && !parado && !simples) for (const lado of [-1, 1]) for (const [i, r] of RAIZES.entries()) {
    const k = ((t / (2300 + i * 170) + i * .37 + (lado > 0 ? .5 : 0)) % 1), [a, b] = aoLongo(caminho(r, lado, alcance), k);
    brilho(g, a, b, .06, '255,222,150', minerando * .85 * Math.sin(k * Math.PI)); }
  g.restore();
}
