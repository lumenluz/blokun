// Marca da tela inicial: moldura de grafite e cubo dourado. A moldura é reaproveitada entre quadros.
const TAU = Math.PI * 2, H = Math.sqrt(3) / 2;
const mix = (a, b, k) => a + (b - a) * k;
/** Pontas de um hexágono em pé: topo, direita alta, direita baixa, base, esquerda baixa, esquerda alta. */
const hexagono = (r) => [[0, -r], [H * r, -r / 2], [H * r, r / 2], [0, r], [-H * r, r / 2], [-H * r, -r / 2]];
const FORA = hexagono(1), MEIO = hexagono(.63), DENTRO = hexagono(.545), FRESTA = .058;

const traco = (g, pontos, fecha = false) => { g.beginPath(); pontos.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); if (fecha) g.closePath(); };
const degrade = (g, a, b, cores) => { const d = g.createLinearGradient(a[0], a[1], b[0], b[1]); cores.forEach(([k, c]) => d.addColorStop(k, c)); return d; };
const brilho = (g, x, y, r, cor, forca) => { const d = g.createRadialGradient(x, y, 0, x, y, r); d.addColorStop(0, `rgba(${cor},${forca})`); d.addColorStop(.45, `rgba(${cor},${forca * .32})`); d.addColorStop(1, `rgba(${cor},0)`); g.fillStyle = d; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };

function pintarMoldura(g) {
  brilho(g, 0, 0, 1.45, '214,160,72', .15);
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

const LADO_DA_CAMADA = 3;
let guardado = null;
function camadaParada(R, dpr) {
  const px = Math.max(1, Math.round(R * dpr));
  if (guardado?.px === px) return guardado.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LADO_DA_CAMADA * px;
  const g = canvas.getContext('2d');
  g.setTransform(px, 0, 0, px, canvas.width / 2, canvas.height / 2);
  pintarMoldura(g);
  guardado = { px, canvas };
  return canvas;
}

/** Cubo dourado isométrico com brilho variável. */
function cuboDourado(g, s, calor) {
  const v = []; const cg = Math.SQRT1_2, sg = Math.SQRT1_2, incl = Math.asin(Math.tan(Math.PI / 6)), ci = Math.cos(incl), si = Math.sin(incl), k = s / Math.SQRT2 / ci * .82;
  for (const y of [-1, 1]) for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { const x = a * cg - b * sg, z = a * sg + b * cg; v.push([x * k * .866, (y * ci + z * si) * k * .866, z]); }
  const face = (is, a, b, cores) => { traco(g, is.map((i) => v[i]), true); g.fillStyle = degrade(g, v[a], v[b], cores); g.fill(); g.strokeStyle = 'rgba(255,238,196,.55)'; g.lineWidth = .006; g.stroke(); };
  const c = (r, gg, b) => `rgb(${Math.round(mix(r, 255, calor * .35))},${Math.round(mix(gg, 238, calor * .35))},${Math.round(mix(b, 190, calor * .35))})`;
  // lados visíveis: os que ficam de frente para quem olha
  const lados = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b]) => ({ a, b, z: v[a][2] + v[b][2], x: v[a][0] + v[b][0] })).filter((f) => f.z > .02).sort((p, q) => p.z - q.z);
  for (const f of lados) { const esq = f.x < 0; face([f.a, f.b, f.b + 4, f.a + 4], f.a, f.b + 4, esq ? [[0, c(236, 190, 104)], [1, c(204, 146, 62)]] : [[0, c(196, 138, 58)], [1, c(160, 104, 38)]]); }
  face([0, 1, 2, 3], 2, 0, [[0, c(246, 206, 128)], [1, c(255, 232, 172)]]);
}

export function desenharMarca(g, { x, y, R, dpr = 1, agora = 0, minerando = 0, achou = 0, parado = false }) {
  if (!(R > 8)) return;
  const lado = LADO_DA_CAMADA * R;
  const base = camadaParada(R, dpr);
  const pulso = parado ? .5 : (1 + Math.sin(agora * TAU / 3400)) / 2;
  const calor = Math.min(1, minerando * (.16 + .32 * pulso) + achou * .55);
  g.save();
  g.translate(x, y);
  g.drawImage(base, -lado / 2, -lado / 2, lado, lado);
  g.scale(R, R);
  g.globalCompositeOperation = 'lighter';
  brilho(g, 0, 0, .62, '255,190,92', .28 + calor * .28);
  g.globalCompositeOperation = 'source-over';
  cuboDourado(g, .4, calor);
  g.restore();
}
