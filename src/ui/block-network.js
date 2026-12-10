// Blokun — fundo vivo: blocos interligados (a cadeia) que de tempos em tempos se
// fragmentam em 8 cubos menores e se juntam de novo. Tons de aço; elos em ouro quando
// o aparelho está minerando. Determinístico e leve (uma camada de canvas 2D).

const TAU = Math.PI * 2;
function rng(seed) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
const wrap = (v, m) => ((v % m) + m) % m;
const ease = (t) => t * t * (3 - 2 * t);

// cubo isométrico (topo claro, esquerda média, direita escura) centrado em (x, y)
export function isoCube(g, x, y, s, tone, alpha, gold = false) {
  if (s < 0.6 || alpha < 0.01) return;
  const h = s * 0.5, base = gold ? [222, 178, 98] : [176, 182, 190];
  const c = (k) => `rgba(${Math.round(base[0] * k * tone)},${Math.round(base[1] * k * tone)},${Math.round(base[2] * k * tone)},${alpha})`;
  y += h * 0.5;
  g.fillStyle = c(1);
  g.beginPath(); g.moveTo(x, y - 2 * h); g.lineTo(x + s, y - h); g.lineTo(x, y); g.lineTo(x - s, y - h); g.closePath(); g.fill();
  g.fillStyle = c(0.6);
  g.beginPath(); g.moveTo(x - s, y - h); g.lineTo(x, y); g.lineTo(x, y + s); g.lineTo(x - s, y + s - h); g.closePath(); g.fill();
  g.fillStyle = c(0.38);
  g.beginPath(); g.moveTo(x + s, y - h); g.lineTo(x, y); g.lineTo(x, y + s); g.lineTo(x + s, y + s - h); g.closePath(); g.fill();
}

// os 8 pedaços (2×2×2) em direções isométricas
const SHARDS = [];
for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) SHARDS.push({ dx: (a - b) * 0.5, dy: (a + b) * 0.25 - c * 0.5, depth: a + b + c });
SHARDS.sort((p, q) => p.depth - q.depth);

export class BlockNetwork {
  constructor(count = 46, seed = 0xb10c) {
    const r = rng(seed);
    this.nodes = Array.from({ length: count }, (_, i) => ({
      x: r(), y: r(), z: 0.35 + r() * 0.65,           // z = proximidade (tamanho e paralaxe)
      period: 11000 + r() * 12000, phase: r() * 30000,
      drift: r() * TAU, gold: r() < 0.08, i,
    }));
    // cada bloco se liga aos 2 vizinhos mais próximos (sem repetir elos)
    const seen = new Set(); this.links = [];
    for (const a of this.nodes) {
      const near = this.nodes.filter((b) => b !== a).map((b) => ({ b, d: Math.hypot(a.x - b.x, a.y - b.y) })).sort((p, q) => p.d - q.d).slice(0, 2);
      for (const { b, d } of near) { const k = a.i < b.i ? a.i + ':' + b.i : b.i + ':' + a.i; if (d < 0.32 && !seen.has(k)) { seen.add(k); this.links.push([a, b, r()]); } }
    }
  }
  /** px/py: deslocamento do arrasto; zoom: escala da camada; active: minerando. */
  draw(g, w, h, now, { px = 0, py = 0, scale = 1, opacity = 1, active = false, still = false } = {}) {
    if (opacity < 0.01) return;
    const t = still ? 0 : now, unit = Math.min(w, h) * 0.017 * scale, cx = w / 2, cy = h / 2;
    const pos = new Map();
    for (const n of this.nodes) {
      const f = 0.08 + n.z * 0.2;
      const bx = wrap(n.x * w * 1.2 + px * f + Math.sin(t * 0.00006 + n.drift) * 14, w * 1.2) - w * 0.1;
      const by = wrap(n.y * h * 1.2 + py * f + Math.cos(t * 0.00005 + n.drift) * 10, h * 1.2) - h * 0.1;
      pos.set(n, { x: cx + (bx - cx) * scale, y: cy + (by - cy) * scale });
    }
    g.save(); g.globalAlpha = opacity; g.lineWidth = 0.7;
    // elos da cadeia
    for (const [a, b, ph] of this.links) {
      const p = pos.get(a), q = pos.get(b);
      if (Math.hypot(p.x - q.x, p.y - q.y) > Math.max(w, h) * 0.45 * scale) continue;  // elo que cruzaria a tela pela borda
      const z = (a.z + b.z) / 2;
      g.strokeStyle = `rgba(160,168,176,${(0.05 + z * 0.09).toFixed(3)})`;
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
      if (active && !still) {                       // dado correndo pelo elo enquanto minera
        const k = wrap(now / 2600 + ph, 1), x = p.x + (q.x - p.x) * k, y = p.y + (q.y - p.y) * k;
        g.fillStyle = `rgba(226,186,110,${(0.25 + z * 0.4).toFixed(3)})`; g.fillRect(x - 1, y - 1, 2, 2);
      }
    }
    // blocos: inteiros ou fragmentados
    const order = [...this.nodes].sort((a, b) => a.z - b.z);
    for (const n of order) {
      const p = pos.get(n), s = unit * (0.35 + n.z * 0.75), tone = 0.55 + n.z * 0.45, alpha = 0.16 + n.z * 0.34;
      const cyc = still ? 0 : wrap(t + n.phase, n.period) / n.period;
      // 0–0,70 inteiro · 0,70–0,85 se fragmenta · 0,85–1 se junta de novo
      let split = 0;
      if (cyc > 0.7 && cyc <= 0.85) split = ease((cyc - 0.7) / 0.15);
      else if (cyc > 0.85) split = 1 - ease((cyc - 0.85) / 0.15);
      if (split < 0.02) { isoCube(g, p.x, p.y, s, tone, alpha, n.gold); continue; }
      const spread = s * (0.55 + split * 1.6), sub = s * 0.5 * (1 - split * 0.25);
      for (const sh of SHARDS) isoCube(g, p.x + sh.dx * spread, p.y + sh.dy * spread, sub, tone, alpha * (1 - split * 0.45), n.gold);
    }
    g.restore();
  }
}
