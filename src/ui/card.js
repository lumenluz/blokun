import { t } from './i18n.js';
// Blokun — cartões em PNG no formato de cartão de crédito (85,6 × 54 mm), black, com a marca
// do bloco aberto e a rede de blocos ao fundo. Dois modelos:
//  · backup: as palavras secretas + endereço e QR (guardar em segredo)
//  · endereço: só o endereço e o QR (pode compartilhar para receber)
import { drawQR } from '../transport/optical.js';
import { logoSVG } from './brand.js';
import { BlockNetwork } from './block-network.js';

const W = 1712, H = 1080, R = 64;              // proporção ISO/IEC 7810 ID-1, 20 px/mm
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function loadImage(src) {
  return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = reject; im.src = src; });
}
function rounded(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function silver(g, y0, y1) {
  const s = g.createLinearGradient(0, y0, 0, y1);
  s.addColorStop(0, '#f4f5f7'); s.addColorStop(0.55, '#b9bec6'); s.addColorStop(1, '#8a9099');
  return s;
}

async function base(kind) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  rounded(g, 0, 0, W, H, R); g.save(); g.clip();
  // black com profundidade: grafite no alto, quase preto embaixo
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1c1f24'); bg.addColorStop(0.45, '#0d0f12'); bg.addColorStop(1, '#050607');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // escovado fino (linhas horizontais muito sutis)
  g.globalAlpha = 0.035; g.fillStyle = '#ffffff';
  for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
  g.globalAlpha = 1;
  // rede de blocos, discreta, à direita
  g.save(); g.globalAlpha = 0.32; new BlockNetwork(30, 0xca4d).draw(g, W, H, 9100, { scale: 1.6 }); g.restore();
  // brilho dourado atrás da marca
  const glow = g.createRadialGradient(170, 170, 10, 170, 170, 520);
  glow.addColorStop(0, 'rgba(255,196,110,0.16)'); glow.addColorStop(1, 'rgba(255,196,110,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  // reflexo diagonal
  const sheen = g.createLinearGradient(0, 0, W, H * 0.6);
  sheen.addColorStop(0, 'rgba(255,255,255,0)'); sheen.addColorStop(0.42, 'rgba(255,255,255,0.05)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.fillStyle = sheen; g.fillRect(0, 0, W, H);
  // marca + nome
  const logo = await loadImage('data:image/svg+xml,' + encodeURIComponent(logoSVG(512, { id: 'card' })));
  g.drawImage(logo, 84, 70, 170, 170);
  g.fillStyle = silver(g, 110, 180); g.font = `600 76px ${SANS}`;
  g.fillText('B L O K U N', 280, 178);
  g.fillStyle = '#d9b06a'; g.font = `600 26px ${MONO}`;
  g.fillText(kind, 284, 222);
  g.textAlign = 'right'; g.fillStyle = 'rgba(220,224,230,0.55)'; g.font = `500 24px ${MONO}`;
  g.fillText(t('PÓS-QUÂNTICO'), W - 84, 112);
  g.fillText('W-OTS+ · SHA-256', W - 84, 148);
  g.textAlign = 'left';
  return { c, g };
}

function finish(c, g) {
  g.restore();
  // borda fina metálica
  rounded(g, 1.5, 1.5, W - 3, H - 3, R - 1);
  const edge = g.createLinearGradient(0, 0, W, H);
  edge.addColorStop(0, 'rgba(255,255,255,0.28)'); edge.addColorStop(0.5, 'rgba(255,255,255,0.06)'); edge.addColorStop(1, 'rgba(217,176,106,0.25)');
  g.strokeStyle = edge; g.lineWidth = 3; g.stroke();
  return new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(new Error(t('Falha ao gerar imagem'))), 'image/png'));
}

function qrPanel(g, text, x, y, size) {
  rounded(g, x, y, size, size, 28); g.fillStyle = '#f2f3f5'; g.fill();
  const q = document.createElement('canvas'); drawQR(q, text, size - 56);
  g.imageSmoothingEnabled = false; g.drawImage(q, x + 28, y + 28, size - 56, size - 56); g.imageSmoothingEnabled = true;
}

function addressLines(g, address, x, y, width, font, lh = 46) {
  g.font = font;
  const lines = []; let line = '';
  for (const ch of address) { if (g.measureText(line + ch).width > width) { lines.push(line); line = ''; } line += ch; }
  if (line) lines.push(line);
  lines.forEach((l, i) => g.fillText(l, x, y + i * lh));
  return lines.length;
}

/** Cartão de backup: as palavras (como os números de um cartão) + endereço e QR. */
export async function buildBackupCardBlob(phrase, address) {
  const { c, g } = await base(t('CARTÃO DE BACKUP'));
  const words = (phrase || '').trim().split(/\s+/).filter(Boolean);
  const many = words.length > 9;
  const x0 = 96, y0 = many ? 318 : 340, colW = many ? 360 : 340, rowH = many ? 96 : 132, size = many ? 42 : 50;
  words.forEach((w, i) => {
    const x = x0 + (i % 3) * colW, y = y0 + Math.floor(i / 3) * rowH;
    g.fillStyle = 'rgba(217,176,106,0.85)'; g.font = `600 24px ${MONO}`; g.fillText(String(i + 1).padStart(2, '0'), x, y);
    g.fillStyle = silver(g, y + 8, y + 62); g.font = `600 ${size}px ${MONO}`; g.fillText(w.toUpperCase(), x, y + size + 8);
  });
  qrPanel(g, address, W - 84 - 380, 300, 380);
  g.fillStyle = 'rgba(220,224,230,0.6)'; g.font = `500 22px ${MONO}`; g.fillText(t('ENDEREÇO'), W - 84 - 380, 724);
  g.fillStyle = '#e8d3a8'; addressLines(g, address, W - 84 - 380, 764, 380, `500 26px ${MONO}`, 36);
  g.fillStyle = '#ff9ba5'; g.font = `600 26px ${SANS}`;
  g.fillText(t('SECRETO · QUEM TEM ESTAS {count} PALAVRAS CONTROLA O SALDO', { count: words.length }), 96, H - 128);
  g.fillStyle = 'rgba(220,224,230,0.5)'; g.font = `400 24px ${SANS}`;
  g.fillText(t('Guarde impresso, longe de fotos e nuvem. Nunca envie para ninguém.'), 96, H - 88);
  g.textAlign = 'right'; g.fillStyle = 'rgba(220,224,230,0.7)'; g.font = `600 26px ${MONO}`; g.fillText('blokun.org', W - 84, H - 88); g.textAlign = 'left';
  return finish(c, g);
}

/** Cartão do endereço: pode ser compartilhado para receber BLUN. */
export async function buildAddressCardBlob(address) {
  const { c, g } = await base(t('ENDEREÇO DE USO ÚNICO'));
  g.fillStyle = 'rgba(220,224,230,0.6)'; g.font = `500 24px ${MONO}`; g.fillText(t('ENDEREÇO DA CARTEIRA'), 96, 380);
  g.fillStyle = silver(g, 400, 640);
  const n = addressLines(g, address, 96, 440, 860, `600 40px ${MONO}`, 56);
  g.fillStyle = 'rgba(220,224,230,0.55)'; g.font = `400 26px ${SANS}`;
  g.fillText(t('Leia o QR ou copie o endereço no app Blokun para enviar BLUN.'), 96, 440 + n * 56 + 40);
  g.fillStyle = 'rgba(231,194,127,0.9)'; g.font = `600 26px ${SANS}`;
  g.fillText(t('Vale para UM pagamento. Depois, peça um endereço novo.'), 96, 440 + n * 56 + 92);
  qrPanel(g, address, W - 84 - 460, 300, 460);
  g.fillStyle = 'rgba(220,224,230,0.7)'; g.font = `600 26px ${MONO}`; g.fillText('blokun.org', 96, H - 88);
  return finish(c, g);
}
