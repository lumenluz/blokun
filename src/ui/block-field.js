// Blokun — fundo "galáxia de blocos": a mesma composição da nebulosa (braços em espiral,
// núcleo claro, poeira nas bordas), só que feita de blocos minerados em vez de gás.
// Gerado uma vez no aparelho (sem imagem baixada), determinístico, e reaproveitado
// pelo Universo (camadas com zoom/paralaxe) e pelo fundo das outras telas.

function rng(seed) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
function gauss(r) { return (r() + r() + r() + r() - 2) / 2; }

// Cubo isométrico: topo claro, esquerda média, direita escura — luz vindo de cima/esquerda,
// igual ao cubo 3D do Universo.
function cube(g, x, y, s, tone, alpha, gold) {
  const h = s * 0.5, c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const base = gold ? [224, 176, 92] : [168, 174, 182];
  const shade = (k) => `rgba(${c(base[0] * k * tone)},${c(base[1] * k * tone)},${c(base[2] * k * tone)},${alpha})`;
  g.fillStyle = shade(1.05);
  g.beginPath(); g.moveTo(x, y - 2 * h); g.lineTo(x + s, y - h); g.lineTo(x, y); g.lineTo(x - s, y - h); g.closePath(); g.fill();
  g.fillStyle = shade(0.62);
  g.beginPath(); g.moveTo(x - s, y - h); g.lineTo(x, y); g.lineTo(x, y + s); g.lineTo(x - s, y + s - h); g.closePath(); g.fill();
  g.fillStyle = shade(0.4);
  g.beginPath(); g.moveTo(x + s, y - h); g.lineTo(x, y); g.lineTo(x, y + s); g.lineTo(x + s, y + s - h); g.closePath(); g.fill();
}

let cached = null;
/** Imagem quadrada (canvas) com a galáxia de blocos. */
export function blockGalaxy(size = 1024) {
  if (cached && cached.width === size) return cached;
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d'); if (!g) return cv;
  const r = rng(0x0b10c0de), C = size / 2;
  // brilho difuso do núcleo e dos braços (dá profundidade sob os blocos)
  const glow = g.createRadialGradient(C, C, 0, C, C, C);
  glow.addColorStop(0, 'rgba(196,190,176,0.14)'); glow.addColorStop(0.35, 'rgba(120,124,130,0.05)'); glow.addColorStop(1, 'rgba(8,10,13,0)');
  g.fillStyle = glow; g.fillRect(0, 0, size, size);
  const pts = [];
  // dois braços em espiral logarítmica + um halo esparso
  for (let arm = 0; arm < 2; arm++) {
    for (let i = 0; i < 2600; i++) {
      const t = Math.pow(r(), 0.8);                      // 0 = núcleo, 1 = ponta do braço
      const theta = arm * Math.PI + t * 3.4 * Math.PI * 0.62;
      const rad = C * (0.05 + t * 0.86);
      const spread = C * (0.03 + t * 0.11);
      const x = C + Math.cos(theta) * rad + gauss(r) * spread;
      const y = C + Math.sin(theta) * rad * 0.82 + gauss(r) * spread;
      pts.push({ x, y, t });
    }
  }
  for (let i = 0; i < 900; i++) { const a = r() * Math.PI * 2, d = C * Math.sqrt(r()) * 0.95; pts.push({ x: C + Math.cos(a) * d, y: C + Math.sin(a) * d * 0.85, t: 1 }); }
  for (let i = 0; i < 420; i++) { const d = Math.abs(gauss(r)) * C * 0.12, a = r() * Math.PI * 2; pts.push({ x: C + Math.cos(a) * d, y: C + Math.sin(a) * d, t: 0 }); }
  // névoa: o "gás" da nebulosa, agora poeira de mineração — manchas suaves ao longo dos braços
  for (let i = 0; i < pts.length; i += 9) {
    const p = pts[i], rad = size * (0.025 + 0.05 * r()) * (1.2 - p.t * 0.5);
    const m = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
    const a = 0.007 + (1 - p.t) * 0.012;
    m.addColorStop(0, `rgba(176,178,180,${a})`); m.addColorStop(1, 'rgba(176,178,180,0)');
    g.fillStyle = m; g.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
  }
  pts.sort((a, b) => a.y - b.y);                          // de trás para frente na isometria
  for (const p of pts) {
    const near = 1 - p.t;
    const s = size * (0.0011 + 0.0034 * Math.pow(r(), 2.6) * (0.5 + near));
    const tone = 0.6 + near * 0.4 + r() * 0.2;
    const alpha = Math.min(0.48, 0.05 + near * 0.2 + r() * 0.12);
    cube(g, p.x, p.y, s, tone, alpha, r() < 0.012 + near * 0.012);
  }
  // vinheta suave para as bordas não cortarem a textura ao girar
  const v = g.createRadialGradient(C, C, C * 0.55, C, C, C);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,1)');
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = v; g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'source-over';
  cached = cv;
  return cv;
}

let url = null;
export function blockGalaxyURL() {
  if (url) return url;
  try { const cv = blockGalaxy(1024); url = cv.toDataURL('image/webp', 0.86); if (!url.startsWith('data:image/webp')) url = cv.toDataURL('image/png'); }
  catch { url = ''; }
  return url;
}
