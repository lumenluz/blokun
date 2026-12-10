// Blokun — Modem acústico 17-FSK diferencial (puro JS, sem Web Audio aqui dentro).
//
// Por que esse desenho?
//  • 17 tons entre ~1,0 e ~2,7 kHz: cabe na banda de voz de rádios AM/FM, walkie-talkies,
//    telefones e fitas K7 (300–3000 Hz), e alto-falantes de celular reproduzem bem.
//  • Espaçamento logarítmico (6,5% entre tons): tolera variação de velocidade de fita
//    (wow/flutter) de até ~±3% sem confundir tons vizinhos.
//  • Codificação DIFERENCIAL: cada símbolo de 4 bits escolhe o próximo tom em relação ao
//    anterior — tom = (anterior + 1 + valor) mod 17. Assim dois símbolos seguidos NUNCA usam
//    o mesmo tom, e o receptor não precisa de relógio: ele só detecta "o tom mudou".
//    Isso torna o modem imune a variações de velocidade da fita e a jitter do áudio.
//  • Detector Goertzel (um "FFT de 17 caixas") em janelas deslizantes.
//  • Quadro: portadora (acorda VOX de rádios) + palavra de sincronismo + tamanho + dados + CRC-32.
//
// Quadro em bytes: tamanho u16 | dados | CRC-32(tamanho||dados)
// Quadro em tons:  [portadora...] SYNC(0,16,0,16,5,11) [nibbles diferenciais] [cauda]

import { crc32, concatBytes, u16be, u32be, readU32be } from '../core/bytes.js';

export const NUM_TONES = 17;
export const TONE_BASE = 1000;
export const TONE_RATIO = 1.065;
export const TONES = Array.from({ length: NUM_TONES }, (_, i) => TONE_BASE * TONE_RATIO ** i);
export const CARRIER_TONE = 8;
export const SYNC = [0, 16, 0, 16, 5, 11];
export const MAX_FRAME_BYTES = 16384;

export const PROFILES = {
  rapido: { id: 'rapido', label: 'Rápido', hint: 'alto-falante → microfone, a curta distância', sym: 0.025, win: 0.015, hop: 0.005, lead: 0.2 },
  normal: { id: 'normal', label: 'Normal', hint: 'ambiente com ruído, celular a celular', sym: 0.04, win: 0.025, hop: 0.005, lead: 0.3 },
  robusto: { id: 'robusto', label: 'Robusto', hint: 'rádio, walkie-talkie, fita K7', sym: 0.08, win: 0.05, hop: 0.01, lead: 0.7 },
};

/** Bits por segundo úteis de um perfil (4 bits por símbolo). */
export function bitrate(profileId) {
  return 4 / PROFILES[profileId].sym;
}

function bytesToNibbles(u8) {
  const out = [];
  for (const b of u8) out.push(b >> 4, b & 15);
  return out;
}

/** Sequência de tons de um quadro. */
export function frameTones(payload, profileId) {
  if (payload.length > MAX_FRAME_BYTES) throw new Error('Pacote grande demais para o modem');
  const p = PROFILES[profileId];
  const body = concatBytes(u16be(payload.length), payload);
  const frame = concatBytes(body, u32be(crc32(body)));
  const leadSyms = Math.max(1, Math.round(p.lead / p.sym));
  const tones = new Array(leadSyms).fill(CARRIER_TONE); // tom contínuo (um único símbolo longo)
  tones.push(...SYNC);
  let prev = SYNC[SYNC.length - 1];
  for (const nib of bytesToNibbles(frame)) {
    const t = (prev + 1 + nib) % NUM_TONES;
    tones.push(t); prev = t;
  }
  tones.push((prev + 1) % NUM_TONES, (prev + 2) % NUM_TONES); // cauda
  return tones;
}

/** Duração estimada (segundos) de uma transmissão. */
export function estimateSeconds(payloadLen, profileId, repeat = 1) {
  const p = PROFILES[profileId];
  const syms = Math.round(p.lead / p.sym) + SYNC.length + (payloadLen + 6) * 2 + 2;
  return repeat * (syms * p.sym + 0.25);
}

/**
 * Modula um pacote em amostras de áudio (Float32, mono).
 * Fase contínua entre símbolos (CPFSK) para não gerar estalos.
 */
export function modulate(payload, profileId, sampleRate, { volume = 0.7, repeat = 1, gap = 0.25 } = {}) {
  const p = PROFILES[profileId];
  const tones = frameTones(payload, profileId);
  const symN = Math.round(p.sym * sampleRate);
  const gapN = Math.round(gap * sampleRate);
  const oneN = tones.length * symN;
  const out = new Float32Array(repeat * (oneN + gapN) + gapN);
  const fade = Math.round(0.004 * sampleRate);
  let o = gapN;
  for (let r = 0; r < repeat; r++) {
    let phase = 0;
    const start = o;
    for (const t of tones) {
      const w = (2 * Math.PI * TONES[t]) / sampleRate;
      for (let i = 0; i < symN; i++) { out[o++] = volume * Math.sin(phase); phase += w; }
      phase %= 2 * Math.PI;
    }
    for (let i = 0; i < fade; i++) { const g = i / fade; out[start + i] *= g; out[o - 1 - i] *= g; }
    o += gapN;
  }
  return out;
}

/** FFT radix-2 in-place (re, im). Tabelas pré-computadas por tamanho. */
const FFT_CACHE = new Map();
function fftTables(n) {
  if (FFT_CACHE.has(n)) return FFT_CACHE.get(n);
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  const t = { rev, cos, sin };
  FFT_CACHE.set(n, t);
  return t;
}

function fft(re, im) {
  const n = re.length;
  const { rev, cos, sin } = fftTables(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cos[k] - im[b] * sin[k];
        const ti = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

const LOG_RATIO = Math.log(TONE_RATIO);

/**
 * Demodulador em fluxo. Alimente com push(Float32Array) na taxa `sampleRate`.
 * Detecção: FFT com janela de Hann → frequência do pico (interpolação parabólica) →
 * posição na escala logarítmica dos tons. Um desvio global de velocidade (fita K7 mais
 * rápida/lenta) é rastreado continuamente e compensado.
 * Eventos: onPacket(bytes, perfil), onStatus({ state, progress }), onError(msg), onFrame(espectro, rms, ...)
 */
export class Demodulator {
  constructor(sampleRate, profileId, handlers = {}) {
    this.sr = sampleRate;
    this.profile = PROFILES[profileId];
    this.h = handlers;
    this.N = Math.round(this.profile.win * sampleRate);
    this.H = Math.round(this.profile.hop * sampleRate);
    this.NFFT = 2 ** Math.ceil(Math.log2(this.N));
    this.win = Float64Array.from({ length: this.N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.N - 1)));
    this.re = new Float64Array(this.NFFT);
    this.im = new Float64Array(this.NFFT);
    this.mag = new Float64Array(this.NFFT / 2);
    this.kLo = Math.floor((TONES[0] * 0.94 * this.NFFT) / sampleRate);
    this.kHi = Math.ceil((TONES[NUM_TONES - 1] * 1.06 * this.NFFT) / sampleRate);
    this.lobe = Math.ceil((2 * this.NFFT) / this.N); // meia-largura do lóbulo principal (Hann)
    const inside = Math.floor((this.profile.sym - this.profile.win) / this.profile.hop) + 1;
    this.minRun = Math.max(2, inside - 1);
    this.gapLimit = Math.ceil((3 * this.profile.sym) / this.profile.hop);
    this.buf = new Float32Array(Math.max(this.N * 8, 16384));
    this.len = 0;
    this.minRms = 0.0015;
    this.minFrac = 0.45;
    this.tolerance = 0.42;  // erro máximo (em "tons") para aceitar a classificação
    this.offset = 0;        // desvio de velocidade rastreado, em unidades de tom
    this._resetRuns();
    this._hunt();
  }

  /** Desvio de velocidade estimado, em % (positivo = sinal mais agudo/rápido). */
  get speedPercent() { return (Math.exp(this.offset * LOG_RATIO) - 1) * 100; }

  setSensitivity(minRms) { this.minRms = minRms; }

  _resetRuns() { this.curTone = -1; this.curLen = 0; this.lastEmitted = -1; this.gap = 0; this.offset *= 0.5; }

  _hunt() { this.state = 'hunt'; this.history = []; this.nibbles = []; this.need = 0; this.prev = -1; }

  push(samples) {
    if (this.len + samples.length > this.buf.length) {
      const nb = new Float32Array(Math.max(this.buf.length * 2, this.len + samples.length));
      nb.set(this.buf.subarray(0, this.len));
      this.buf = nb;
    }
    this.buf.set(samples, this.len);
    this.len += samples.length;
    let pos = 0;
    while (pos + this.N <= this.len) {
      this._frame(pos);
      pos += this.H;
    }
    this.buf.copyWithin(0, pos, this.len);
    this.len -= pos;
  }

  _frame(pos) {
    const { N, NFFT, buf, re, im, mag, win } = this;
    let energy = 0;
    for (let i = 0; i < N; i++) { const x = buf[pos + i]; energy += x * x; re[i] = x * win[i]; im[i] = 0; }
    re.fill(0, N); im.fill(0, N);
    const rms = Math.sqrt(energy / N);
    let best = -1;
    let frac = 0, u = 0;
    if (rms >= this.minRms) {
      fft(re, im);
      let total = 0, kMax = -1, mMax = 0;
      for (let k = 1; k < NFFT / 2; k++) {
        const m = re[k] * re[k] + im[k] * im[k];
        mag[k] = m; total += m;
        if (k >= this.kLo && k <= this.kHi && m > mMax) { mMax = m; kMax = k; }
      }
      if (kMax > 0 && total > 0) {
        let peak = 0;
        for (let k = Math.max(1, kMax - this.lobe); k <= Math.min(NFFT / 2 - 1, kMax + this.lobe); k++) peak += mag[k];
        frac = peak / total;
        // interpolação parabólica no log da magnitude → frequência sub-bin
        const a = Math.log(mag[kMax - 1] + 1e-20), b = Math.log(mag[kMax] + 1e-20), c = Math.log(mag[kMax + 1] + 1e-20);
        const den = a - 2 * b + c;
        const delta = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
        const freq = ((kMax + delta) * this.sr) / NFFT;
        u = Math.log(freq / TONE_BASE) / LOG_RATIO - this.offset;
        const t = Math.round(u);
        const tol = this.state === 'hunt' ? 0.49 : this.tolerance; // na portadora aceitamos desvio maior para travar
        if (t >= 0 && t < NUM_TONES && Math.abs(u - t) <= tol && frac >= this.minFrac) best = t;
      }
    }
    this.h.onFrame?.(mag, rms, frac, best);
    if (best < 0) {
      if (++this.gap > this.gapLimit && (this.curTone >= 0 || this.state !== 'hunt')) {
        if (this.state === 'data') this.h.onError?.('Sinal perdido no meio do pacote');
        this._resetRuns();
        this._hunt();
        this.h.onStatus?.({ state: 'hunt', progress: 0 });
      }
      return;
    }
    this.gap = 0;
    // Rastreia o desvio de velocidade com frames bem centrados (fita que acelera/freia).
    if (frac > 0.6) this.offset = Math.max(-0.5, Math.min(0.5, this.offset + 0.08 * (u - best)));
    if (best === this.curTone) {
      this.curLen++;
    } else {
      this.curTone = best; this.curLen = 1;
    }
    if (this.curLen === this.minRun && best !== this.lastEmitted) {
      this.lastEmitted = best;
      this._symbol(best);
    }
  }

  _symbol(t) {
    if (this.state === 'hunt') {
      this.history.push(t);
      if (this.history.length > SYNC.length) this.history.shift();
      if (this.history.length === SYNC.length && this.history.every((v, i) => v === SYNC[i])) {
        this.state = 'data'; this.prev = t; this.nibbles = []; this.need = 4;
        this.h.onStatus?.({ state: 'sync', progress: 0 });
      }
      return;
    }
    const s = (t - this.prev - 1 + NUM_TONES) % NUM_TONES;
    this.prev = t;
    if (s > 15) { this.h.onError?.('Símbolo inválido (ruído)'); this._hunt(); return; }
    this.nibbles.push(s);
    if (this.nibbles.length === 4) {
      const len = (this.nibbles[0] << 12) | (this.nibbles[1] << 8) | (this.nibbles[2] << 4) | this.nibbles[3];
      if (len === 0 || len > MAX_FRAME_BYTES) { this.h.onError?.('Cabeçalho inválido'); this._hunt(); return; }
      this.need = (2 + len + 4) * 2;
    }
    if (this.need > 4) this.h.onStatus?.({ state: 'data', progress: this.nibbles.length / this.need, bytes: (this.need / 2) - 6 });
    if (this.nibbles.length === this.need) {
      const bytes = new Uint8Array(this.need / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = (this.nibbles[2 * i] << 4) | this.nibbles[2 * i + 1];
      const body = bytes.subarray(0, bytes.length - 4);
      const ok = crc32(body) === readU32be(bytes, bytes.length - 4);
      this._hunt();
      if (ok) this.h.onPacket?.(body.slice(2), this.profile.id);
      else this.h.onError?.('CRC não confere — pacote corrompido por ruído');
      this.h.onStatus?.({ state: 'hunt', progress: 0 });
    }
  }
}

/** Roda os três perfis em paralelo: o receptor não precisa saber qual perfil o emissor usou. */
export class AutoDemodulator {
  constructor(sampleRate, handlers = {}) {
    this.recent=new Map();this.active=null;
    const wrap=id=>({
      onFrame:id==='normal'?handlers.onFrame:undefined,
      onStatus:s=>{
        if(s.state==='sync'&&!this.active)this.active=id;
        if(this.active!==id)return;
        handlers.onStatus?.(s);
        if(s.state==='hunt')this.active=null;
      },
      onError:e=>{if(this.active===id){handlers.onError?.(e);this.active=null;}},
      onPacket:(bytes,profile)=>{
        const key=crc32(bytes),now=Date.now();
        for(const [k,t] of this.recent)if(now-t>5000)this.recent.delete(k);
        if(!this.recent.has(key)){this.recent.set(key,now);handlers.onPacket?.(bytes,profile);}
        if(this.active===id)this.active=null;
      }
    });
    this.demods=Object.keys(PROFILES).map(id=>new Demodulator(sampleRate,id,wrap(id)));
  }
  setSensitivity(v){for(const d of this.demods)d.setSensitivity(v);}
  push(samples){for(const d of this.demods)d.push(samples);}
}
