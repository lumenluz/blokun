// Blokun — canal óptico: QR Code animado (tela → câmera) e canal de texto.
//
// O pacote é fatiado em quadros pequenos (QR de baixa densidade = leitura fácil, mesmo
// com câmera ruim e tela suja). Os quadros passam em carrossel até o receptor juntar todos.
// Quadro: "LQ:" + base64( índice u8 | total u8 | CRC-32 do pacote (4) | fatia )
//
// Geração: qrcode-generator (MIT, vendorizado). Leitura: BarcodeDetector nativo quando
// existe (Chrome/Android), senão jsQR (Apache-2.0, vendorizado). Nenhuma rede envolvida.

import { crc32, u32be, readU32be, concatBytes, toBase64, fromBase64 } from '../core/bytes.js';

export const CHUNK_BYTES = 180; // equilíbrio entre leitura rápida e menos quadros no carrossel
const MAX_CHUNK_BYTES = 260; // permite pacotes grandes (até ~66 KB) sem estourar 255 quadros

export function packetToFrames(packet) {
  const chunkBytes = Math.ceil(packet.length / CHUNK_BYTES) <= 255 ? CHUNK_BYTES : Math.ceil(packet.length / 255);
  if (chunkBytes > MAX_CHUNK_BYTES) throw new Error('Pacote grande demais para QR animado');
  const total = Math.ceil(packet.length / chunkBytes);
  const crc = u32be(crc32(packet));
  const frames = [];
  for (let i = 0; i < total; i++) {
    const chunk = packet.subarray(i * chunkBytes, (i + 1) * chunkBytes);
    frames.push('LQ:' + toBase64(concatBytes(Uint8Array.of(i, total), crc, chunk)));
  }
  return frames;
}

/** Junta quadros lidos em qualquer ordem, com repetições. */
export class FrameAssembler {
  constructor(onPacket, onProgress) { this.onPacket = onPacket; this.onProgress = onProgress; this.reset(); }

  reset() { this.crc = null; this.total = 0; this.parts = new Map(); }

  push(text) {
    if (typeof text !== 'string' || !text.startsWith('LQ:')) return false;
    let raw;
    try { raw = fromBase64(text.slice(3)); } catch { return false; }
    if (raw.length < 7 || raw.length > 6 + MAX_CHUNK_BYTES) return false;
    const idx = raw[0], total = raw[1], crc = readU32be(raw, 2);
    if (idx >= total) return false;
    if (crc === this.done) return true; // já recebido: o carrossel continua girando, a tela não volta a contar
    if (crc !== this.crc) { this.reset(); this.crc = crc; this.total = total; }
    if (!this.parts.has(idx)) this.parts.set(idx, raw.slice(6));
    this.onProgress?.(this.parts.size, this.total);
    if (this.parts.size === this.total) {
      const packet = concatBytes(...Array.from({ length: total }, (_, i) => this.parts.get(i)));
      const ok = crc32(packet) === crc;
      this.reset();
      if (ok) { this.done = crc; this.onPacket(packet); }
      return ok;
    }
    return true;
  }
}

/** Desenha um QR num canvas com zona de silêncio branca e módulos pretos (alto contraste). */
export function drawQR(canvas, text, size = 360) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const cell = Math.floor(size / (count + quiet * 2));
  const px = cell * (count + quiet * 2);
  canvas.width = px; canvas.height = px;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, px, px);
  g.fillStyle = '#000';
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) {
    if (qr.isDark(r, c)) g.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
  }
}

/** Carrossel de quadros QR num canvas. Retorna stop(). */
export function animateQR(canvas, packet, { fps = 8, onFrame } = {}) {
  const frames = packetToFrames(packet);
  let i = 0;
  const show = () => { const w = canvas.parentElement?.clientWidth || 360; drawQR(canvas, frames[i], Math.max(260, Math.min(520, w))); onFrame?.(i, frames.length); i = (i + 1) % frames.length; };
  show();
  if (frames.length === 1) {
    addEventListener('resize', show);
    return { frames: 1, stop: () => removeEventListener('resize', show) };
  }
  const id = setInterval(show, 1000 / fps);
  return { frames: frames.length, stop: () => clearInterval(id) };
}

/** Leitor de QR pela câmera. */
export class CameraReceiver {
  constructor({ video, onPacket, onProgress, onText }) {
    this.video = video;
    this.assembler = onPacket ? new FrameAssembler(onPacket, onProgress) : null;
    this.onText = onText;
    this.running = false;
    this.generation=0;
    this.canvas = document.createElement('canvas');
  }

  /** Câmeras disponíveis (depois da primeira permissão os nomes aparecem). */
  static async cameras() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch { return []; }
  }

  /**
   * Padrão: câmera FRONTAL. Os dois aparelhos ficam tela com tela e cada um lê a tela do outro
   * ao mesmo tempo (é o que deixa o pagamento chegar sem segundo passo). 'trocar câmera' muda.
   */
  async start(deviceId, facing = 'user') {
    this.stop();const token=this.generation;
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } };
    const stream=await navigator.mediaDevices.getUserMedia({ video });
    if(token!==this.generation){stream.getTracks().forEach(t=>t.stop());throw Error('Câmera cancelada');}
    this.stream=stream;
    this.deviceId = this.stream.getVideoTracks()[0]?.getSettings?.().deviceId;
    // foco contínuo onde o aparelho deixar (celulares Android)
    try { await this.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* ok */ }
    if(token!==this.generation)throw Error('Câmera cancelada');
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', '');
    await this.video.play();
    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) this.detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch { /* usa jsQR */ }
    }
    if(token!==this.generation)throw Error('Câmera cancelada');
    this.running = true;
    this._loop(token);
  }

  async _scan() {
    const v = this.video;
    if (!v.videoWidth) return null;
    if (this.detector) {
      const codes = await this.detector.detect(v);
      return codes[0]?.rawValue || null;
    }
    // Recorta o quadrado central (onde a moldura pede o QR) em resolução alta, em vez de
    // encolher a imagem inteira: mais pixels por módulo, leitura mais rápida e mais firme.
    // Quase sempre o quadrado central em resolução cheia (é onde o guia pede o QR); a cada 4
    // leituras, a imagem inteira (QR fora do guia). Imagem inteira em 1280 px é lenta e, com o QR
    // pequeno, quase nunca lê — medido numa webcam real.
    this.k = (this.k || 0) + 1;
    this.flip = this.k % 4 !== 0;
    const g = this.canvas.getContext('2d', { willReadFrequently: true });
    let w, h;
    if (this.flip) {
      const side = Math.round(Math.min(v.videoWidth, v.videoHeight) * 0.8);
      const sx = (v.videoWidth - side) / 2, sy = (v.videoHeight - side) / 2;
      w = h = Math.min(side, 640);
      this.canvas.width = w; this.canvas.height = h;
      g.drawImage(v, sx, sy, side, side, 0, 0, w, h);
    } else {
      const k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
      w = Math.round(v.videoWidth * k); h = Math.round(v.videoHeight * k);
      this.canvas.width = w; this.canvas.height = h;
      g.drawImage(v, 0, 0, w, h);
    }
    const img = g.getImageData(0, 0, w, h);
    const res = window.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
    return res?.data || null;
  }

  async _loop(token) {
    while (this.running&&token===this.generation) {
      try {
        const text = await this._scan();
        if (text&&this.running&&token===this.generation) { this.onText?.(text); this.assembler?.push(text); }
      } catch (e) { console.warn(e); }
      // ~25 leituras por segundo para acompanhar o carrossel rápido (8 fps)
      await new Promise((r) => setTimeout(r, 35));
    }
  }

  stop() {
    this.generation++;this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    if(this.video.srcObject===this.stream)this.video.srcObject=null;
    this.stream = null;
  }
}

// ---------- Canal de texto (copiar/colar, SMS, papel, ditado) ----------

export function packetToText(packet) {
  return 'blokun:' + toBase64(concatBytes(packet, u32be(crc32(packet))));
}

export function textToPacket(text) {
  const t = text.trim().replace(/^blokun:/i, '');
  const raw = fromBase64(t);
  if (raw.length < 5) throw new Error('Texto curto demais');
  const packet = raw.subarray(0, raw.length - 4);
  if (crc32(packet) !== readU32be(raw, raw.length - 4)) throw new Error('Texto corrompido (CRC não confere)');
  return packet.slice();
}
