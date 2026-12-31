// Pede os desenhos em 3D ao quadro isolado (arte/peca.html). Ele só recebe o hash e a força; não vê carteira nem rede.
import { h } from './dom.js';

/** Um quadro só, fora da vista, desenha uma peça por vez; cada desenho fica guardado. */
export function desenhista(url = 'arte/peca.html') {
  const pedidos = new Map(), prontos = new Map(); let quadro = null, pronto = null, n = 0;
  const ouve = (e) => { if (!quadro || e.source !== quadro.contentWindow) return; const d = e.data; if (d?.blokita === 'pronto') return pronto(); const p = pedidos.get(d?.blokita); if (p) { pedidos.delete(d.blokita); p(d); } };
  const liga = () => { if (!quadro) { addEventListener('message', ouve); const ok = new Promise((r) => { pronto = r; }); quadro = h('iframe', { class: 'blokita-quadro', src: url, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', tabindex: '-1', 'aria-hidden': 'true', title: '' }); document.body.append(quadro); quadro.ok = ok; } return quadro.ok; };
  return {
    /** Quadros do giro não ficam guardados: são muitos, e valem só enquanto o card está na mão. */
    solta(hash, lado) { for (const k of prontos.keys()) if (k.startsWith(`${hash}:${lado}:`)) prontos.delete(k); },
    peca(hash, forca, lado, giro = 0) { const k = `${hash}:${lado}:${giro}`; if (!prontos.has(k)) prontos.set(k, liga().then(() => new Promise((ok) => { const id = ++n; pedidos.set(id, ok); quadro.contentWindow.postMessage({ blokita: id, hash, forca, lado, giro }, '*'); }))); return prontos.get(k); },
    fechar() { removeEventListener('message', ouve); quadro?.remove(); quadro = null; prontos.clear(); pedidos.clear(); },
  };
}
