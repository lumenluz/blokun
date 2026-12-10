import {blockTexture} from './block-material.js';
import {CORE_ART} from './core-art.js';
// Blokun — visuais gerados no próprio aparelho (canvas). Nenhuma imagem externa.
import { TONES, NUM_TONES } from '../transport/modem.js';
import { fromHex } from '../core/bytes.js';

const DPR = () => Math.min(2, window.devicePixelRatio || 1);
const REDUCED = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Gerador determinístico a partir de bytes (posições estáveis por nota). */
function seeded(bytes) {
  let s = (bytes[0] << 24 | bytes[1] << 16 | bytes[2] << 8 | bytes[3]) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// =====================================================================
// CONSTELAÇÃO — cada moeda sua é uma estrela: um ponto de luz, como no céu. Posição = ID.
// =====================================================================
export class Constellation {
  constructor(canvas, notes, onPick) {
    this.c = canvas; this.notes = notes; this.onPick = onPick; this.sel = null; this.t = 0;
    this.stars = notes.map((n) => {
      const rnd = seeded(fromHex(n.id.slice(0, 8)));
      const lmn = n.lmn ?? n.value / 1e8;
      // Estrela de verdade: um ponto. 1 BLUN ≈ 0,6 px · 50 BLUN ≈ 1,1 px · 1000 BLUN ≈ 1,6 px.
      return { n, a: rnd() * Math.PI * 2, d: Math.sqrt(0.04 + rnd() * 0.96), r: 0.5 + 0.36 * Math.log10(1 + lmn), ph: rnd() * 6.28, tw: 0.4 + rnd() * 0.8 };
    });
    canvas.addEventListener('click', (e) => this._click(e));
    this._raf = requestAnimationFrame(() => this._draw());
  }

  _pos(s, w, h) {
    const R = Math.min(w, h) * 0.48;
    const a = s.a + this.t * 0.00015; // deriva quase imperceptível, como o céu
    return [w / 2 + Math.cos(a) * R * s.d * (w > h ? w / h : 1) * 0.9, h / 2 + Math.sin(a) * R * s.d * 0.9];
  }

  _click(e) {
    const r = this.c.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 22;
    for (const s of this.stars) { const [sx, sy] = this._pos(s, r.width, r.height); const d = Math.hypot(sx - x, sy - y); if (d < bd) { bd = d; best = s; } }
    this.sel = best; this.onPick?.(best?.n || null);
  }

  _draw() {
    const c = this.c, d = DPR();
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== w * d) { c.width = w * d; c.height = h * d; }
    const g = c.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!REDUCED()) this.t++;
    for (const s of this.stars) {
      const [x, y] = this._pos(s, w, h);
      // cintilar: só o brilho oscila, de leve; o tamanho não muda
      const tw = 0.72 + 0.28 * Math.sin(this.t * 0.02 * s.tw + s.ph);
      const alpha = (s.n.dim ? 0.35 : 1) * tw;
      const gr = g.createRadialGradient(x, y, 0, x, y, s.r * 3.2);
      gr.addColorStop(0, `rgba(255,236,205,${0.22 * alpha})`); gr.addColorStop(1, 'rgba(255,236,205,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, s.r * 3.2, 0, 6.283); g.fill();
      g.fillStyle = `rgba(255,250,240,${alpha})`; g.beginPath(); g.arc(x, y, s.r, 0, 6.283); g.fill();
      if (this.sel === s) { g.strokeStyle = 'rgba(126,240,255,0.55)'; g.lineWidth = 0.6; g.beginPath(); g.arc(x, y, 7, 0, 6.283); g.stroke(); }
    }
    this._raf = requestAnimationFrame(() => this._draw());
  }

  destroy() { cancelAnimationFrame(this._raf); }
}

// =====================================================================
// ORBE — o núcleo da mineração. Gira mais rápido quanto mais hashes.
// =====================================================================
export class MinerOrb {
  constructor(canvas) {
    this.c=canvas;this.g=canvas.getContext('2d');this.target=0;this.energy=0;this.last=0;this.t=0;this.sats=[];this.dead=false;
    this.art=new Image();this.art.src=CORE_ART;this._raf=requestAnimationFrame(t=>this._draw(t));
  }
  set running(v){this.target=v?1:0;}
  found(seedHex=''){
    // Only the actual accepted block callback creates a materialized block.
    if(!seedHex||this.sats.some(b=>b.id===seedHex))return;
    this.sats.unshift({id:seedHex,image:blockTexture(seedHex,false),born:this.t});
    this.sats.length=Math.min(7,this.sats.length);
  }
  _draw(t){
    if(this.dead)return;this._raf=requestAnimationFrame(v=>this._draw(v));
    if(document.hidden||!this.g||t-this.last<1000/30)return;
    const c=this.c,w=c.clientWidth,h=c.clientHeight;if(w<2||h<2)return;
    const delta=Math.min(.1,(t-(this.last||t))/1000);this.last=t;this.t+=delta;
    const d=Math.min(DPR(),1.5,Math.sqrt(500000/(w*h))),bw=Math.round(w*d),bh=Math.round(h*d);
    if(c.width!==bw||c.height!==bh){c.width=bw;c.height=bh;}
    const g=this.g;g.setTransform(bw/w,0,0,bh/h,0,0);g.clearRect(0,0,w,h);
    this.energy+= (this.target-this.energy)*.12;
    const R=Math.min(w,h)*.47,cx=w/2,cy=h/2;
    g.save();g.translate(cx,cy);
    const size=Math.min(w*1.08,h*1.65);
    if(this.art.complete&&this.art.naturalWidth){g.globalAlpha=.82+.18*this.energy;g.drawImage(this.art,-size/2,-size/2,size,size);}
    g.restore();
    this.sats.forEach((b,i)=>{
      const phase=i*2.399963+(REDUCED()?0:this.t*.14*this.energy);
      const age=REDUCED()?1:Math.min(1,(this.t-b.born)*2.5),r=R*(.69+.035*i),scale=Math.max(.1,age)*R*.49;
      g.globalAlpha=age;g.drawImage(b.image,cx+Math.cos(phase)*r-scale/2,cy+Math.sin(phase)*r*.65-scale/2,scale,scale);
    });g.globalAlpha=1;
  }
  destroy(){this.dead=true;cancelAnimationFrame(this._raf);this.sats=[];}
}

/** Selo generativo (guilhoché) — impressão digital visual de cada nota. */
export function drawNoteSeal(canvas, idHex, size = 96) {
  const dpr = DPR();
  canvas.width = size * dpr; canvas.height = size * dpr;
  canvas.style.width = `${size}px`; canvas.style.height = `${size}px`;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  const b = fromHex(idHex.slice(0, 64));
  const cx = size / 2, cy = size / 2;
  const hue = (b[4] / 255) * 28 + 24;
  const petals = 5 + (b[5] % 9);
  const turns = 2 + (b[6] % 5);
  const inner = 0.18 + (b[7] / 255) * 0.25;
  g.lineWidth = 0.55;
  for (let ring = 0; ring < 4; ring++) {
    g.strokeStyle = `hsla(${hue + ring * 10}, 95%, ${66 - ring * 6}%, ${0.85 - ring * 0.15})`;
    g.beginPath();
    const R = size * (0.46 - ring * 0.07);
    const phase = (b[8 + ring] / 255) * Math.PI * 2;
    for (let i = 0; i <= 720; i++) {
      const t = (i / 720) * Math.PI * 2 * turns;
      const r = R * (1 - inner + inner * Math.cos(petals * t / turns + phase) * Math.sin(t * (1 + ring * 0.5)));
      const x = cx + r * Math.cos(t), y = cy + r * Math.sin(t);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  }
  g.fillStyle = `hsl(${hue}, 100%, 80%)`;
  g.beginPath(); g.arc(cx, cy, 1.8, 0, Math.PI * 2); g.fill();
}

/** Escada de 17 tons + cascata do que o microfone ouve. */
export class Spectrum {
  constructor(canvas){
    this.canvas=canvas;this.g=canvas.getContext('2d');this.levels=new Float32Array(NUM_TONES);this.smooth=new Float32Array(NUM_TONES);
    this.sr=48000;this.last=0;this.lastSignal=0;this.dead=false;this._raf=0;
  }
  feed(mag,rms,frac,best){
    if(!mag?.length)return;this.lastSignal=performance.now();
    const nfft=mag.length*2,ref=(nfft*.7/4)**2;
    for(let k=0;k<NUM_TONES;k++){
      const bin=Math.round(TONES[k]*nfft/this.sr);let m=0;
      for(let j=Math.max(0,bin-1);j<=Math.min(mag.length-1,bin+1);j++)if(mag[j]>m)m=mag[j];
      const db=10*Math.log10(m/ref+1e-12);
      this.levels[k]=Math.max(0,Math.min(1,(db+75)/70));
    }
    if(this.levels.some(level=>level>=.015))this.redraw();
  }
  redraw(){if(!this.dead&&!document.hidden&&!this._raf)this._raf=requestAnimationFrame(t=>this._draw(t));}
  _draw(t){
    this._raf=0;
    if(this.dead||document.hidden||!this.g)return;
    if(t-this.last<50){this.redraw();return;}this.last=t;
    const c=this.canvas,w=c.clientWidth,h=c.clientHeight;if(w<2||h<2)return;
    const d=Math.min(DPR(),1.5,Math.sqrt(250000/(w*h))),bw=Math.round(w*d),bh=Math.round(h*d);
    if(c.width!==bw||c.height!==bh){c.width=bw;c.height=bh;}
    const g=this.g;g.setTransform(bw/w,0,0,bh/h,0,0);g.clearRect(0,0,w,h);
    let energy=0;for(let k=0;k<NUM_TONES;k++){const v=t-this.lastSignal>350?0:this.levels[k];this.smooth[k]+=(v-this.smooth[k])*.28;energy=Math.max(energy,this.smooth[k]);}
    if(energy<.015)return;
    this.redraw();
    const cy=h*.5,span=w*.92,left=(w-span)/2,dx=span/(NUM_TONES-1);
    for(let layer=3;layer>=0;layer--){
      const amp=h*(.12+layer*.065),gr=g.createLinearGradient(0,cy-amp,0,cy+amp);
      gr.addColorStop(0,'rgba(211,202,184,.20)');gr.addColorStop(.5,'rgba(133,129,119,.05)');gr.addColorStop(1,'rgba(211,202,184,.13)');
      g.beginPath();g.moveTo(left,cy);
      for(let k=0;k<NUM_TONES;k++){const x=left+k*dx,y=cy-this.smooth[k]*amp*Math.sin(Math.PI*k/(NUM_TONES-1));if(k===0)g.lineTo(x,y);else{const prev=cy-this.smooth[k-1]*amp*Math.sin(Math.PI*(k-1)/(NUM_TONES-1));g.bezierCurveTo(x-dx*.65,prev,x-dx*.35,y,x,y);}}
      for(let k=NUM_TONES-1;k>=0;k--){const x=left+k*dx,y=cy+this.smooth[k]*amp*Math.sin(Math.PI*k/(NUM_TONES-1));g.lineTo(x,y);}
      g.closePath();g.fillStyle=gr;g.fill();
    }
  }
  destroy(){this.dead=true;cancelAnimationFrame(this._raf);}
}

// Same material waveform as reception, driven by outgoing PCM, not synthetic pulses.
// No microphone, analyser node or extra output connection is created.
export function emissionWave(){
  const canvas=document.createElement('canvas');canvas.className='spectrum emission-wave';canvas.setAttribute('aria-hidden','true');
  let spectrum=null,rate=0,coeff=null;
  const stop=()=>{if(spectrum){spectrum.destroy();spectrum=null;}canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height);canvas.dataset.emitting='false';};
  const feed=(pcm,sr)=>{
    if(!pcm?.length){stop();return;}
    if(!canvas.isConnected){stop();return;}
    if(!spectrum)spectrum=new Spectrum(canvas);
    if(sr!==rate){rate=sr;coeff=TONES.map(f=>2*Math.cos(2*Math.PI*f/sr));}
    let sum=0;for(const x of pcm)sum+=x*x;
    const rms=Math.sqrt(sum/pcm.length),ref=pcm.length*.7/4;
    for(let k=0;k<NUM_TONES;k++){
      let a=0,b=0;for(let i=0;i<pcm.length;i++){const v=pcm[i]+coeff[k]*a-b;b=a;a=v;}
      const mag=Math.max(0,a*a+b*b-coeff[k]*a*b),db=10*Math.log10(mag/(ref*ref)+1e-12);
      spectrum.levels[k]=rms<.0001?0:Math.max(0,Math.min(1,(db+75)/70));
    }
    spectrum.lastSignal=performance.now();if(rms>.0001)spectrum.redraw();canvas.dataset.emitting=String(rms>.0001);
  };
  return {canvas,feed,stop};
}

/** Marca Blokun: ponto de luz + ondas (som) + raio (luz). */
export function logoSVG(size = 28) {
  // Marca geométrica Blokun: bloco isométrico central envolto por anéis concêntricos em âmbar fosco.
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="26" stroke="#d49b38" stroke-opacity=".75" stroke-width="2.2" stroke-dasharray="28 12.8" stroke-dashoffset="6"/><circle cx="32" cy="32" r="19" stroke="#d49b38" stroke-opacity=".9" stroke-width="2" stroke-dasharray="20 9.8" stroke-dashoffset="4"/><polygon points="32,18 44,25 32,32 20,25" fill="#f5d08a"/><polygon points="20,25 32,32 32,46 20,39" fill="#b57d24"/><polygon points="44,25 32,32 32,46 44,39" fill="#d49b38"/></svg>`;
}


// =====================================================================
// COMPROVANTE — confirmação sóbria, como um instrumento de precisão:
// um cartão discreto no topo, check desenhado em traço fino, o valor e uma linha de prova.
// =====================================================================
const KIND = {
  recebido: { label: 'recebido', sign: '+' },
  enviado: { label: 'assinado', sign: '−' },
  minerado: { label: 'minerado', sign: '+' },
  confirmado: { label: 'confirmado', sign: '' },
};

let noticeHost = null;
/**
 * Aviso de sucesso: uma linha só, discreta, acima do menu. Sem desfoque, sem cobrir a tela,
 * sem animação de desenho. Aparece, fica 3,5 s e some. Clique fecha.
 */
export function celebrate({ kind = 'recebido', amount = '', title, sub = '', proof = '', duration = 8000, sound = true, onDetails = null } = {}) {
  const k = KIND[kind] || KIND.recebido;
  if (!noticeHost) { noticeHost = document.createElement('div'); noticeHost.className = 'notices'; document.body.append(noticeHost); }
  const el = document.createElement('div');
  el.className = `notice notice-card n-${kind}`;
  el.setAttribute('role', 'status');

  const head = document.createElement('div');
  head.className = 'notice-head';
  const dot = document.createElement('i');
  const label = document.createElement('small'); label.textContent = title || k.label;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'notice-close';
  closeBtn.setAttribute('aria-label', 'Fechar aviso');
  closeBtn.textContent = '×';
  head.append(dot, label, closeBtn);

  const body = document.createElement('div');
  body.className = 'notice-body';
  const val = document.createElement('b'); val.textContent = amount ? `${k.sign}${amount} BLUN` : '';
  const det = document.createElement('span'); det.textContent = proof || sub;
  if (sub) el.title = sub;
  body.append(val, det);

  el.append(head, body);

  let timer = null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  };

  if (typeof onDetails === 'function') {
    const actions = document.createElement('div');
    actions.className = 'notice-actions';
    const detailsBtn = document.createElement('button');
    detailsBtn.type = 'button';
    detailsBtn.className = 'notice-details-btn';
    detailsBtn.textContent = 'Ver detalhes ›';
    detailsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
      onDetails();
    });
    actions.append(detailsBtn);
    el.append(actions);
  }

  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  noticeHost.replaceChildren(el); // nunca empilha: um aviso por vez
  requestAnimationFrame(() => el.classList.add('show'));
  if (sound && kind !== 'minerado') chime(kind);
  timer = setTimeout(close, duration);
  return close;
}

// Som satisfatório de confirmação (Web Audio API, zero arquivos externos).
let chimeCtx = null;
export function chime(kind = 'recebido') {
  try {
    chimeCtx = chimeCtx || new (window.AudioContext || window.webkitAudioContext)();
    const ctx = chimeCtx;
    if (ctx.state === 'suspended') ctx.resume();
    const now = ctx.currentTime + 0.015;
    const notes = kind === 'enviado'
      ? [{ f: 523.25, t: 0, d: 0.28, v: 0.07 }, { f: 783.99, t: 0.085, d: 0.42, v: 0.085 }]
      : kind === 'confirmado'
        ? [{ f: 880, t: 0, d: 0.32, v: 0.07 }, { f: 1318.51, t: 0.09, d: 0.55, v: 0.09 }]
        : [
            { f: 659.25, t: 0, d: 0.26, v: 0.075 },     // E5
            { f: 830.61, t: 0.07, d: 0.30, v: 0.08 },   // G#5
            { f: 987.77, t: 0.14, d: 0.38, v: 0.085 },  // B5
            { f: 1318.51, t: 0.21, d: 0.65, v: 0.095 }, // E6 (brilho de moeda recebida)
          ];
    for (const n of notes) {
      const t0 = now + n.t;
      const osc = ctx.createOscillator();
      const harm = ctx.createOscillator();
      const gain = ctx.createGain();
      const hGain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f, t0);
      harm.type = 'triangle';
      harm.frequency.setValueAtTime(n.f * 2, t0);
      hGain.gain.setValueAtTime(0.14, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(n.v, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0004, t0 + n.d);
      osc.connect(gain);
      harm.connect(hGain);
      hGain.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      harm.start(t0);
      osc.stop(t0 + n.d + 0.04);
      harm.stop(t0 + n.d + 0.04);
    }
  } catch { /* sem áudio: tudo bem */ }
}
