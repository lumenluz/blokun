// Blokun — fundo das outras telas: um quadro fixo da mesma rede de blocos do Universo
// (blocos interligados, alguns se fragmentando). Gerado no aparelho, sem imagem baixada.
import { BlockNetwork } from './block-network.js';

let url = null;
export function blockGalaxyURL() {
  if (url !== null) return url;
  try {
    const W = 1600, H = 1000, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const glow = g.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, W * 0.6);
    glow.addColorStop(0, 'rgba(150,146,136,0.10)'); glow.addColorStop(1, 'rgba(8,10,13,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    // instante escolhido para que alguns blocos apareçam no meio da fragmentação
    new BlockNetwork(64, 0xb10c5).draw(g, W, H, 9100, { scale: 1 });
    url = cv.toDataURL('image/webp', 0.85);
    if (!url.startsWith('data:image/webp')) url = cv.toDataURL('image/png');
  } catch { url = ''; }
  return url;
}
