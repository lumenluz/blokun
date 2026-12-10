// Blokun — ponte entre o modem (puro) e a Web Audio API do navegador.
import { modulate, AutoDemodulator, Demodulator } from './modem.js';
import {diag,packetKind,errorKind} from './diagnostics.js';
import {ofdmSupported,encodeOfdmDiscovery,createOfdmDiscoveryDecoder} from './ofdm-discovery.js';

let sharedCtx = null, audioUsers = 0, audioIdleTimer;
export function retainAudio() {
  clearTimeout(audioIdleTimer);
  audioUsers++;
  return () => {
    if (--audioUsers !== 0) return;
    audioIdleTimer = setTimeout(() => {
      if (audioUsers) return;
      if (sharedCtx?.state === 'running') sharedCtx.suspend().catch(() => {});
      try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch { /* unsupported */ }
    }, 1500);
  };
}
// Safari/iOS can change audio routing when the microphone opens. This is a hint, not a guarantee.
function duplexSession(){try{if(navigator.audioSession)navigator.audioSession.type='play-and-record';}catch{/* unsupported */}}
function audioContext() {
  if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new (window.AudioContext || window.webkitAudioContext)();
  return sharedCtx;
}

// Resume in the original click, and fail visibly instead of waiting forever for autoplay.
async function runningContext(ctx, timeout = 4000) {
  if (ctx.state === 'running') return;
  let timer;
  try { await Promise.race([ctx.resume(), new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Áudio bloqueado pelo navegador. Toque em Ativar som.')),timeout);})]);
    if(ctx.state!=='running')throw new Error('Áudio interrompido. Toque em Ativar som.');
  } finally { clearTimeout(timer); }
}
export async function unlockSound() {
  const release = retainAudio();
  try { duplexSession();await runningContext(audioContext());return true; }
  catch { return false; }
  finally { release(); }
}
export function microphoneError(e) {
  if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) return 'Microfone indisponível neste arquivo/navegador. Abra o Blokun em HTTPS no Chrome ou Safari.';
  if (e?.name==='NotAllowedError' || e?.name==='PermissionDeniedError') return 'Microfone não autorizado. Permita nas configurações do site e toque em Ativar microfone.';
  if (e?.name==='NotFoundError') return 'Nenhum microfone encontrado.';
  if (e?.name==='NotSupportedError') return 'Captura de áudio não suportada neste navegador. Abra no Chrome ou Safari com microfone disponível.';
  if (e?.name==='OverconstrainedError') return 'Microfone incompatível com o modo de áudio. Use outro aparelho ou QR.';
  if (e?.name==='NotReadableError') return 'Microfone ocupado. Feche outros aplicativos que o utilizam.';
  return e?.message || 'Não foi possível iniciar o microfone.';
}

/** Toca um pacote no alto-falante. Retorna { done: Promise, stop(), seconds }. */
export async function playPacket(bytes, profileId, options = {}) {
  const release = retainAudio();
  try {
    const player = await startPacket(bytes, profileId, options);
    player.done = player.done.finally(release);
    return player;
  } catch (error) { release(); throw error; }
}

async function startPacket(bytes, profileId, { volume = 0.7, repeat = 1, onProgress, onWave, strictOfdm = false }) {
  if (strictOfdm && !['ofdm', 'ofdm-full'].includes(profileId)) throw Error('Perfil de som incompatível');
  const ctx = audioContext();
  await runningContext(ctx);
  let samples,actual=profileId;
  if (profileId === 'ofdm' || profileId === 'ofdm-full') {
    try {
      const frame = encodeOfdmDiscovery(bytes, ctx.sampleRate, volume, profileId === 'ofdm-full');
      samples = frame;
      if (repeat > 1) {
        samples = new Float32Array(frame.length * repeat);
        for (let copy = 0; copy < repeat; copy++) samples.set(frame, copy * frame.length);
      }
    } catch (error) {
      if (strictOfdm) throw error;
      actual = 'normal';
      diag('fallback',{codec:profileId,actual,reason:'encode',sampleRate:ctx.sampleRate,bytes:bytes.length,kind:packetKind(bytes)});
      samples = modulate(bytes, actual, ctx.sampleRate, { volume });
    }
  } else samples = modulate(bytes, profileId, ctx.sampleRate, { volume, repeat });
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.copyToChannel(samples, 0);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  const seconds = samples.length / ctx.sampleRate;
  const t0 = ctx.currentTime;
  diag('emit-start',{codec:profileId,actual,kind:packetKind(bytes),bytes:bytes.length,sampleRate:ctx.sampleRate,seconds});
  let raf = 0,lastWave=-Infinity,stopped=false;
  const showWave=(pcm,rate)=>{try{onWave?.(pcm,rate);}catch{/* visuals never interrupt transport */}};
  const tick = () => {if(stopped)return;const elapsed=Math.max(0,ctx.currentTime-t0);onProgress?.(Math.min(1,elapsed/seconds));if(onWave&&elapsed-lastWave>=1/30){lastWave=elapsed;const offset=Math.min(samples.length,Math.floor(elapsed*ctx.sampleRate));showWave(samples.subarray(offset,offset+1024),ctx.sampleRate);}raf=requestAnimationFrame(tick);};
  const done = new Promise((resolve) => { src.onended = () => { cancelAnimationFrame(raf);showWave(null,ctx.sampleRate); if(!stopped)onProgress?.(1); try{src.disconnect();}catch{} diag('emit-end',{actual,kind:packetKind(bytes),ok:!stopped,seconds});resolve(!stopped); }; });
  src.start();
  tick();
  return { done, seconds, profile: actual, stop: () => { stopped=true;cancelAnimationFrame(raf);showWave(null,ctx.sampleRate);try { src.stop(); } catch { /* já parou */ } } };
}

/** Gera um WAV PCM 16-bit mono — para gravar em fita, mandar por rádio ou arquivar. */
export function packetToWav(bytes, profileId, { volume = 0.7, repeat = 2, sampleRate = 44100 } = {}) {
  const samples = modulate(bytes, profileId, sampleRate, { volume, repeat });
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); data.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true); data.setUint32(28, sampleRate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  str(36, 'data'); data.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([data.buffer], { type: 'audio/wav' });
}

/** Decodifica um arquivo de áudio gravado (WAV/MP3/OGG...) procurando pacotes Blokun. */
export async function decodeAudioFile(file, handlers) {
  const ctx = audioContext();
  const audio = await ctx.decodeAudioData(await file.arrayBuffer());
  const ch = audio.getChannelData(0);
  const demod = new AutoDemodulator(audio.sampleRate, handlers);
  demod.setSensitivity(0.0005);
  for (let i = 0; i < ch.length; i += 4096) {
    demod.push(ch.subarray(i, i + 4096));
    if (i % (4096 * 64) === 0) await new Promise((r) => setTimeout(r)); // não trava a interface
  }
  demod.push(new Float32Array(Math.round(audio.sampleRate * 0.5))); // silêncio final
  return audio.duration;
}

// AudioWorklet carregado a partir de um Blob — funciona até num HTML único offline.
const WORKLET_SRC = `
class LumenTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.pos = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.pos++] = ch[i];
      if (this.pos === this.buf.length) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(1024); this.pos = 0; }
    }
    return true;
  }
}
registerProcessor('lumen-tap', LumenTap);
`;

/**
 * Escuta o microfone e entrega pacotes decodificados.
 * Desliga cancelamento de eco, supressão de ruído e ganho automático — eles destroem os tons.
 */
const workletModules = new WeakMap();
async function prepareWorklet(ctx) {
  let pending = workletModules.get(ctx);
  if (!pending) {
    const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
    pending = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    workletModules.set(ctx, pending);
    pending.catch(() => { if (workletModules.get(ctx) === pending) workletModules.delete(ctx); });
  }
  return pending;
}
export class MicReceiver {
  constructor(handlers) { this.h = handlers; this.running = false; this.generation = 0; }

  async start(profileId = 'auto') {
    this.stop();
    const token = this.generation;
    if(!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error(microphoneError());
    // Request the operating-system microphone immediately, from the original tap.
    // AudioContext setup must not prevent the permission prompt.
    duplexSession();
    const request=navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1}});
    this.releaseAudio=retainAudio();
    let ctx, woke;
    try {ctx=audioContext();woke=runningContext(ctx);woke.catch(()=>{});}catch(e){this.stop();request.then(s=>s.getTracks().forEach(t=>t.stop()),()=>{});throw e;}
    let stream;
    const check = () => { if (token !== this.generation) throw new Error('Escuta cancelada'); };
    try {
      stream = await request;
      check(); this.stream = stream;
      // Permission dialogs may interrupt the audio session. Resume again after granting.
      await woke.catch(()=>{}); check();
      await runningContext(ctx);
      check();
      this.source = ctx.createMediaStreamSource(stream);
      const newDemod=()=>{if(this.h.strictOfdm)return null;const d=profileId==='auto'?new AutoDemodulator(ctx.sampleRate,this.h):new Demodulator(ctx.sampleRate,profileId,this.h);if(this.sensitivity)d.setSensitivity(this.sensitivity);return d;};
      this.demod=newDemod();
      const resetOfdm=()=>{
        this.ofdm?.destroy(); this.ofdm=null;
        if (this.h.discovery && ofdmSupported(ctx.sampleRate)) {
          try {
            this.ofdm=createOfdmDiscoveryDecoder(ctx.sampleRate,this.h.onPacket,{full:this.h.fullOfdm===true,onlyFull:this.h.strictOfdm===true});
            diag('decoder',{state:'ready',codec:this.h.fullOfdm?'ofdm-full':'ofdm',sampleRate:ctx.sampleRate});
          } catch { diag('decoder',{state:'failed',reason:'decoder',sampleRate:ctx.sampleRate}); }
        }
      };
      resetOfdm();
      if (this.h.strictOfdm && !this.ofdm) throw Error('Som indisponível neste aparelho. Tente por QR.');
      const raw=stream.getAudioTracks()[0]?.getSettings?.()||{};
      const settings={echoCancellation:raw.echoCancellation,noiseSuppression:raw.noiseSuppression,autoGainControl:raw.autoGainControl,channelCount:raw.channelCount};
      let total=0,lastReport=0,lastLog=-Infinity,energy=0,count=0,paused=false,first;
      const captured=new Promise(resolve=>{first=resolve;});
      const feed=samples=>{
        if(!this.running||token!==this.generation||!samples.length)return;
        first();total+=samples.length;for(const x of samples){energy+=x*x;count++;}
        if(total-lastReport>=ctx.sampleRate/4){const rms=Math.sqrt(energy/Math.max(1,count));this.h.onCapture?.({samples:total,sampleRate:ctx.sampleRate,rms,settings});if(total-lastLog>=ctx.sampleRate*3){lastLog=total;diag('capture',{samples:total,sampleRate:ctx.sampleRate,rms,...settings});}lastReport=total;energy=count=0;}
        if(this.h.suspendDecoding?.()){if(!paused)diag('decoder',{state:'paused'});paused=true;return;}
        if(paused){paused=false;diag('decoder',{state:'resumed'});this.demod=newDemod();resetOfdm();}
        this.demod?.push(samples);
        try { this.ofdm?.push(samples); }
        catch {
          diag('decoder',{state:'failed',reason:'decoder'});this.ofdm?.destroy();this.ofdm=null;
          if(this.h.strictOfdm){this.stop();this.h.onFatal?.('Som interrompido. Tente novamente.');}
        }
      };
      try {
        if (!ctx.audioWorklet) throw new Error('sem AudioWorklet');
        await prepareWorklet(ctx); check();
        this.node = new AudioWorkletNode(ctx, 'lumen-tap');
        this.node.port.onmessage = e => feed(e.data);diag('mic',{state:'worklet',sampleRate:ctx.sampleRate});
      } catch {
        check();
        this.node = ctx.createScriptProcessor(2048, 1, 1);
        this.node.onaudioprocess = e => feed(e.inputBuffer.getChannelData(0).slice(0));diag('mic',{state:'processor',sampleRate:ctx.sampleRate});
      }
      check();
      this.source.connect(this.node);
      this.mute = ctx.createGain(); this.mute.gain.value = 0;
      this.node.connect(this.mute); this.mute.connect(ctx.destination);
      this.running=true;
      let captureTimer;try{await Promise.race([captured,new Promise((_,reject)=>{captureTimer=setTimeout(()=>reject(Error('Microfone autorizado, mas sem amostras de áudio. Tente novamente.')),5000);})]);}finally{clearTimeout(captureTimer);}
      check();return ctx.sampleRate;
    } catch (e) {
      if (token === this.generation) this.stop();
      else stream?.getTracks().forEach(t => t.stop());
      diag('mic',{state:'error',reason:errorKind(microphoneError(e))});throw new Error(microphoneError(e));
    }
  }

  setSensitivity(v) { this.sensitivity = v; this.demod?.setSensitivity(v); }

  stop() {
    this.generation++;
    this.running = false;this.ofdm?.destroy();this.ofdm=null;
    if (this.node?.port) this.node.port.onmessage = null;
    if (this.node && 'onaudioprocess' in this.node) this.node.onaudioprocess = null;
    for (const n of [this.source, this.node, this.mute]) { try { n?.disconnect(); } catch { /* ok */ } }
    this.stream?.getTracks().forEach(t => t.stop());
    this.releaseAudio?.();this.releaseAudio=null;
    this.stream = this.source = this.node = this.mute = this.demod = null;
  }
}
