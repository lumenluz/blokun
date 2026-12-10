// Blokun — identidade visual: a marca (bloco isométrico de 3 camadas) e o fundo vivo
// (os blocos reais da cadeia enfileirados em perspectiva).

/**
 * Marca: o bloco 3×3×3 do Universo, em aço, com o cubo dourado de dentro aparecendo
 * no centro do topo — o bloco guarda um cubo; minerar é revelá-lo.
 * core: 'raised' (marca) · 'hidden' (bloco fechado, cubo escondido) · glow: halo suave.
 */
export function logoSVG(size = 40, { id = 'bk' + Math.random().toString(36).slice(2, 7), core = 'raised', glow = false } = {}) {
  const gold = core === 'raised' ? `
  <path d="M32.00 16.00 L39.00 20.00 L32.00 24.00 L25.00 20.00 Z" fill="#07080b"/>
  <path d="M25.00 15.80 L32.00 19.80 L32.00 24.00 L25.00 20.00 Z" fill="url(#${id}gl)"/>
  <path d="M32.00 19.80 L39.00 15.80 L39.00 20.00 L32.00 24.00 Z" fill="url(#${id}gr)"/>
  <path d="M32.00 11.80 L39.00 15.80 L32.00 19.80 L25.00 15.80 Z" fill="url(#${id}gt)"/>` : '';
  return `<svg class="logo" width="${size}" height="${size}" viewBox="0 0 64 64" role="img" aria-label="Blokun" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="${id}t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e4e7eb"/><stop offset="1" stop-color="#99a0a8"/></linearGradient>
    <linearGradient id="${id}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#868d95"/><stop offset="1" stop-color="#474c52"/></linearGradient>
    <linearGradient id="${id}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5f656c"/><stop offset="1" stop-color="#2b2f34"/></linearGradient>
    <linearGradient id="${id}gt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe6ad"/><stop offset="1" stop-color="#e2a446"/></linearGradient>
    <linearGradient id="${id}gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c98d34"/><stop offset="1" stop-color="#8a5a1a"/></linearGradient>
    <linearGradient id="${id}gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a5702a"/><stop offset="1" stop-color="#6b4413"/></linearGradient>
    <radialGradient id="${id}h"><stop offset="0" stop-color="#e8cf9a" stop-opacity=".22"/><stop offset="1" stop-color="#e8cf9a" stop-opacity="0"/></radialGradient>
  </defs>
  ${glow ? `<circle cx="32" cy="32" r="31" fill="url(#${id}h)"/>` : ''}
  <path d="M32 8 L53 20 L32 32 L11 20 Z" fill="url(#${id}t)"/>
  <path d="M11 20 L32 32 L32 56 L11 44 Z" fill="url(#${id}l)"/>
  <path d="M32 32 L53 20 L53 44 L32 56 Z" fill="url(#${id}r)"/>
  <path d="M39.00 12.00 L18.00 24.00 M25.00 12.00 L46.00 24.00 M18.00 24.00 L18.00 48.00 M11.00 28.00 L32.00 40.00 M39.00 28.00 L39.00 52.00 M32.00 40.00 L53.00 28.00 M46.00 16.00 L25.00 28.00 M18.00 16.00 L39.00 28.00 M25.00 28.00 L25.00 52.00 M11.00 36.00 L32.00 48.00 M46.00 24.00 L46.00 48.00 M32.00 48.00 L53.00 36.00" stroke="#0a0c0f" stroke-width=".9" stroke-opacity=".75" fill="none"/>
  <path d="M32 32 L32 56 M11 20 L32 32 L53 20" stroke="#0a0c0f" stroke-width="1" stroke-opacity=".8" fill="none"/>
  <path d="M32 8 L53 20 L32 32 L11 20 Z" fill="none" stroke="#ffffff" stroke-width=".6" stroke-opacity=".35"/>${gold}
</svg>`;
}

/** Imagem do bloco fechado (cubo escondido) como data URL, para fundos em CSS. */
export function blockHeroURL() {
  return 'data:image/svg+xml,' + encodeURIComponent(logoSVG(512, { id: 'hero', core: 'hidden', glow: true }));
}

/** Bloco grande do minerador: as 3 camadas acendem em sequência enquanto procura o próximo bloco. */
export function minerBlockSVG() {
  const id = 'mb';
  const slab = (i) => {
    const a = 18.5 + 27 * (i / 3), b = 18.5 + 27 * ((i + 1) / 3);
    const a2 = 32 + 27 * (i / 3), b2 = 32 + 27 * ((i + 1) / 3);
    return `<g class="slab s${i}"><path d="M8 ${a} L32 ${a2} L32 ${b2} L8 ${b} Z" fill="url(#${id}l)"/><path d="M32 ${a2} L56 ${a} L56 ${b} L32 ${b2} Z" fill="url(#${id}r)"/></g>`;
  };
  return `<svg class="miner-block" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="${id}t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe2a0"/><stop offset="1" stop-color="#f3a531"/></linearGradient>
    <linearGradient id="${id}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c7832a"/><stop offset="1" stop-color="#7c4c12"/></linearGradient>
    <linearGradient id="${id}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e29a34"/><stop offset="1" stop-color="#9c6216"/></linearGradient>
  </defs>
  ${[0, 1, 2].map(slab).join('')}
  <path class="top" d="M32 5 L56 18.5 L32 32 L8 18.5 Z" fill="url(#${id}t)"/>
  <path d="M8 ${18.5 + 9} L32 ${32 + 9} L56 ${18.5 + 9} M8 ${18.5 + 18} L32 ${32 + 18} L56 ${18.5 + 18}" fill="none" stroke="#07080b" stroke-width="1.4"/>
  <path class="edge" d="M32 5 L56 18.5 L56 45.5 L32 59 L8 45.5 L8 18.5 Z M8 18.5 L32 32 L56 18.5 M32 32 L32 59" fill="none" stroke="#ffd98c" stroke-width=".7" opacity=".55"/>
</svg>`;
}

/**
 * Fundo vivo: os últimos blocos da cadeia, em fila e em perspectiva — o mais novo à frente e
 * dourado, os antigos somem ao longe. Um bloco novo cai no lugar. Leve: só redesenha quando
 * algo muda ou enquanto anima.
 */
export class BlockField {
  constructor(canvas, chain) {
    this.c = canvas; this.chain = chain; this.drop = 0; this.mining = false; this.t = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.height = chain.height;
    this.off = chain.onChange(() => {
      if (chain.height > this.height) { this.drop = 1; this.height = chain.height; }
      this.kick();
    });
    this.onResize = () => this.kick();
    addEventListener('resize', this.onResize);
    this.kick();
  }

  setMining(on) { this.mining = on; this.kick(); }

  kick() { if (!this.raf) this.raf = requestAnimationFrame(() => this.frame()); }

  frame() {
    this.raf = null;
    const c = this.c, d = Math.min(2, devicePixelRatio || 1);
    const w = innerWidth, h = innerHeight;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const g = c.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, w, h);

    // grade isométrica muito discreta
    g.strokeStyle = 'rgba(150,165,190,0.045)'; g.lineWidth = 1;
    const step = 46;
    g.beginPath();
    for (let x = -h; x < w + h; x += step) { g.moveTo(x, 0); g.lineTo(x + h * 1.73, h); g.moveTo(x, h); g.lineTo(x + h * 1.73, 0); }
    g.stroke();

    // a fila de blocos: do mais antigo (longe, em cima à direita) ao mais novo (perto, embaixo)
    const n = 14;
    // fila na borda direita, longe do conteúdo (coluna central); em tela estreita, quase invisível
    const wide = w > 900;
    const ax = wide ? w * 0.95 : w * 1.02, ay = h * 0.08;  // ponto de fuga
    const bx = wide ? w * 0.8 : w * 0.9, by = h * 0.94;    // posição do bloco mais novo
    const k0 = wide ? 0.55 : 0.16;                           // intensidade geral do fundo
    const ease = (x) => 1 - Math.pow(1 - x, 3);
    const top = this.chain.height;
    for (let i = n - 1; i >= 0; i--) {
      const k = i / (n - 1);                // 0 = novo, 1 = antigo
      const p = Math.pow(k, 0.75);
      let x = bx + (ax - bx) * p, y = by + (ay - by) * p;
      const s = (wide ? 30 : 22) * (1 - 0.8 * p);
      let alpha = (0.9 * (1 - k) + 0.06) * k0;
      if (i === 0 && this.drop > 0) { y -= 140 * ease(this.drop); alpha *= 1 - this.drop * 0.6; }
      if (top - i < 0) continue;
      this.cube(g, x, y, s, i === 0 ? 1 : 0.35 + 0.5 * (1 - k), alpha);
      if (wide && i < 4 && s > 14) {
        g.fillStyle = `rgba(255,226,160,${0.5 * alpha})`;
        g.font = `${Math.round(9 + s * 0.12)}px ui-monospace, Menlo, monospace`;
        g.textAlign = 'center';
        g.fillText(`#${(top - i).toLocaleString('pt-BR')}`, x, y + s * 1.25);
      }
    }
    // próximo bloco sendo minerado: contorno que pulsa à frente da fila
    if (this.mining && top >= 0 && wide) {
      const s = 30, x = bx - (ax - bx) * 0.09, y = by + (by - ay) * 0.09 - 6;
      const a = (0.35 + 0.25 * Math.sin(this.t / 9)) * k0;
      this.cube(g, x, y, s, 0, a, true);
    }
    this.t++;
    if (this.drop > 0) this.drop = Math.max(0, this.drop - (this.reduced ? 1 : 0.035));
    if ((this.drop > 0 || this.mining) && !this.reduced) this.kick();
  }

  /** Cubo isométrico centrado em (x, y) com aresta s. glow 0..1 puxa para o dourado. */
  cube(g, x, y, s, glow, alpha, wire = false) {
    const hx = s * 0.87, hy = s * 0.5;
    const T = [[x, y - s], [x + hx, y - s + hy], [x, y - s + 2 * hy], [x - hx, y - s + hy]];
    const L = [[x - hx, y - s + hy], [x, y], [x, y + s], [x - hx, y + hy]];
    const R = [[x, y], [x + hx, y - s + hy], [x + hx, y + hy], [x, y + s]];
    const poly = (pts) => { g.beginPath(); g.moveTo(...pts[0]); for (const p of pts.slice(1)) g.lineTo(...p); g.closePath(); };
    const mix = (a, b) => a.map((v, i) => Math.round(v + (b[i] - v) * glow));
    const steel = [[52, 58, 70], [34, 38, 48], [42, 47, 58]];
    const gold = [[248, 196, 104], [150, 96, 26], [205, 136, 44]];
    if (wire) {
      g.strokeStyle = `rgba(255,214,140,${alpha})`; g.lineWidth = 1.2; g.setLineDash([4, 4]);
      for (const f of [T, L, R]) { poly(f); g.stroke(); }
      g.setLineDash([]);
      return;
    }
    [[T, 0], [L, 1], [R, 2]].forEach(([f, i]) => {
      const [r, gg, b] = mix(steel[i], gold[i]);
      g.fillStyle = `rgba(${r},${gg},${b},${alpha})`; poly(f); g.fill();
    });
    g.strokeStyle = `rgba(7,8,11,${alpha})`; g.lineWidth = 1;
    for (const t of [1 / 3, 2 / 3]) { // as 3 camadas da marca
      g.beginPath(); g.moveTo(x - hx, y - s + hy + s * t); g.lineTo(x, y + s * t); g.lineTo(x + hx, y - s + hy + s * t); g.stroke();
    }
  }

  destroy() { cancelAnimationFrame(this.raf); this.off?.(); removeEventListener('resize', this.onResize); }
}
