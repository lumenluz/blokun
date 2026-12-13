import { t } from './i18n.js';
import {diag,packetKind,errorKind,diagnosticSnapshot} from '../transport/diagnostics.js';
import {packetArchive,ARCHIVE_MAX_BYTES} from '../transport/archive.js';
import {fragmentPacket, FragmentReceiver, isFragmentFrame, isRepairFrame, decodeRepair, FRAGMENT_BYTES, OFDM_FRAGMENT_BYTES, MAX_TRANSFER_BYTES} from '../transport/fragments.js';
import {materialIcon} from './material-icon.js';
// Blokun — transmissor e receptor (Som · Luz · Texto). Mínimo de palavras: o gesto explica.
import { h, svgIcon, toast, copyText, downloadBlob, pickFile, fmtDuration } from './dom.js';
import { PROFILES, estimateSeconds, bitrate } from '../transport/modem.js';
import { playPacket, packetToWav, decodeAudioFile, MicReceiver, unlockSound } from '../transport/audio.js';
import { animateQR, CameraReceiver, packetToText, textToPacket } from '../transport/optical.js';
import { Spectrum,emissionWave } from './visual.js';
import {ofdmSupported} from '../transport/ofdm-discovery.js';
import { encodeReceiveCode } from '../core/packets.js';
import { addressFromText } from '../core/address.js';

const prefs = (() => { try { return JSON.parse(localStorage.getItem('blokun.prefs') || '{}'); } catch { return {}; } })();
// v0.3.1: Luz (QR) é o canal principal; o som fica para códigos curtos. Migra uma vez.
// v0.4.4: o QR é SEMPRE o primeiro. 'outro jeito' vale só para aquela vez (antes ficava salvo e um
// teste com Som deixava o aparelho tocando som em vez de mostrar o QR para sempre).
if (prefs.v !== 4) { prefs.v = 4; delete prefs.txMode; delete prefs.rxMode; try { localStorage.setItem('blokun.prefs', JSON.stringify(prefs)); } catch { /* ok */ } }
const SOUND_MAX_SECONDS = 40; // threshold for individual frames, not a limit on the payment
const savePrefs = () => { try { localStorage.setItem('blokun.prefs', JSON.stringify(prefs)); } catch { /* ok */ } };

const PROFILE_NAMES = { rapido: t('Perto'), normal: t('Sala'), robusto: t('Rádio · K7') };
const profilesPanel=(children)=>h('details',{class:'audio-options'},h('summary',{'aria-label':t('Configurar áudio'),title:t('Configurar áudio')},materialIcon('stats',22)),children,h('small',{},t('O receptor detecta automaticamente o perfil do emissor.')));

/** Seletor de modos com ícones grandes. */
function modes(options, value, onChange) {
  const wrap = h('div', { class: 'modes' });
  const render = (v) => wrap.replaceChildren(...options.map((o) => h('button', {
    class: `mode material-command ${o.value === v ? 'on' : ''}`, title: o.label, 'aria-label':o.label,'data-channel':o.value,'aria-pressed':String(o.value===v),
    onclick: () => { if (o.value !== v) { render(o.value); onChange(o.value); } },
  }, materialIcon(o.icon, 26))));
  render(value);
  return wrap;
}

function pills(options, value, onChange) {
  const wrap = h('div', { class: 'pills' });
  const render = (v) => wrap.replaceChildren(...options.map((o) => h('button', {
    class: `pill-b ${o.value === v ? 'on' : ''}`, onclick: () => { render(o.value); onChange(o.value); },
  }, o.label)));
  render(value);
  return wrap;
}

// ------------------------------------------------------------------ TRANSMISSOR

export function makeTransmitter(packet, { filename = 'blokun', onState, onMode, guided=false, initialProfile, maxRepairs=4, onRequestSound, initialMode='som',fullTransport=false, soundPacket=packet, fullFrameBytes=360, strictOfdm=false, allowSound=true } = {}) {
  const options = [{ value: 'luz', label: 'QR', icon: 'light' }, { value: 'som', label: t('Som'), icon: 'sound' }, { value: 'texto', label: t('Texto'), icon: 'text' }]
    .filter(option => allowSound || option.value !== 'som');
  let mode = options.some(option => option.value === initialMode) ? initialMode : allowSound ? 'som' : 'luz';
  let profile = PROFILES[initialProfile]?initialProfile:PROFILES[prefs.profile] ? prefs.profile : 'normal';
  let player = null, qr = null, wave=null, epoch=0, playing=false, startSound=null, destroyed=false, transfer=null, repairRounds=0;
  let fast=fullTransport===true, useFragments=false;
  const segmented=()=>useFragments||soundPacket.length>(fast?fullFrameBytes:360)||(!fast&&estimateSeconds(soundPacket.length,profile)>SOUND_MAX_SECONDS);
  const chunkSize=()=>fast?OFDM_FRAGMENT_BYTES:FRAGMENT_BYTES;
  const duration=()=>fast?(segmented()?Math.ceil(soundPacket.length/chunkSize()):1)*4:segmented()?Array.from({length:Math.ceil(soundPacket.length/FRAGMENT_BYTES)},(_,i)=>estimateSeconds(Math.min(FRAGMENT_BYTES,soundPacket.length-i*FRAGMENT_BYTES)+42,profile)+.25).reduce((a,b)=>a+b,0):estimateSeconds(soundPacket.length,profile)+.25;
  const repair=async frame=>{if(destroyed||playing||!transfer||repairRounds>=maxRepairs)return false;const missing=decodeRepair(frame,transfer);if(!missing?.length)return false;repairRounds++;return startSound(missing);};
  const body = h('div', { class: 'tx-body' });
  const stopAll = () => { epoch++;playing=false;player?.stop();player=null;wave?.stop();qr?.stop();qr=null; };

  const renderSom = () => {
    const info = h('div', { class: 'meta' });
    const upd = () => {
      const sec=duration();
      const big=soundPacket.length>MAX_TRANSFER_BYTES;
      info.textContent=big?t('Limite de áudio · use QR ou texto'):segmented()?`${Math.ceil(soundPacket.length/chunkSize())} partes · até ${fmtDuration(sec)}`:fmtDuration(sec);
      info.classList.toggle('warn', big);
    };
    upd();
    const emission=wave=emissionWave();
    const ring = h('button', { class: 'emit', title: t('Tocar'),'aria-label':t('Tocar') }, h('i', { class: 'emit-ring' }), h('i', { class: 'emit-core' }, svgIcon('play', 26)));
    const mark = () => ring.classList.toggle('off', soundPacket.length>MAX_TRANSFER_BYTES);
    mark();
    startSound=async(indices=null)=>{
      if(destroyed||playing||mode!=='som')return false;
      if(soundPacket.length>MAX_TRANSFER_BYTES){info.textContent=t('Limite de áudio · use QR ou texto');info.classList.add('warn');return false;}
      if(!indices)repairRounds=0;
      const token=++epoch;playing=true;let result=false;onState?.('sending');
      try{
        const ready=unlockSound();
        info.textContent=t('Preparando som…');
        if(!await ready){if(token===epoch)info.textContent=t('Som bloqueado · toque para ativar');return false;}if(token!==epoch)return false;
        if((segmented()||indices)&&!transfer)transfer=await fragmentPacket(soundPacket,{chunkBytes:chunkSize()});
        if(token!==epoch||destroyed)return false;
        const frames=transfer?(indices||transfer.frames.map((_,i)=>i)).map(i=>transfer.frames[i]):[soundPacket];
        ring.classList.add('live');ring.querySelector('.emit-core').replaceChildren(svgIcon('stop',22));
        for(let i=0;i<frames.length;i++){
          if(token!==epoch||destroyed)return false;
          const p=await playPacket(frames[i],fast?'ofdm-full':profile,{volume:.8,strictOfdm,onWave:(pcm,sr)=>{if(token===epoch)emission.feed(pcm,sr);},onProgress:v=>{if(token===epoch){const progress=(i+v)/frames.length;ring.style.setProperty('--p',progress);info.textContent='Transmitindo · '+Math.round(progress*100)+'%';onState?.('progress',progress);}}});
          if(token!==epoch||destroyed){p.stop();return false;}
          player=p;const ok=await p.done;if(token!==epoch||!ok)return false;
          if(player===p)player=null;
        }
        info.textContent=t('Som transmitido · aguardando resposta');result=true;
        return true;
      }catch(e){if(token===epoch){info.textContent=strictOfdm?t('Som indisponível'):e.message;if(!strictOfdm)toast(e.message,'err');}return false;}
      finally{if(token===epoch){emission.stop();playing=false;player=null;ring.classList.remove('live');ring.querySelector('.emit-core').replaceChildren(svgIcon('play',26));onState?.(result?'sent':'interrupted');}}
    };
    ring.onclick=()=>{if(playing){stopAll();ring.classList.remove('live');ring.querySelector('.emit-core').replaceChildren(svgIcon('play',26));info.textContent=t('Transmissão interrompida');onState?.('interrupted');}else if(onRequestSound)onRequestSound();else void startSound();};
    return h('div', { class: 'tx-sound' },
      h('div',{class:'spectrum-wrap emission-panel'},emission.canvas,ring),
      strictOfdm ? null : profilesPanel(pills(Object.keys(PROFILES).map((id) => ({ value: id, label: t(PROFILE_NAMES[id]) })), profile, (v) => { stopAll();fast=false;profile = v; prefs.profile = v; savePrefs(); upd(); mark(); })),
      h('div', { class: 'row center' }, info,
        strictOfdm ? null : h('button',{class:'icon-btn',title:t('Baixar gravação WAV para rádio ou fita'),'aria-label':t('Baixar gravação WAV'),onclick:async e=>{
          if(playing||destroyed)return;
          const button=e.currentTarget,token=epoch;button.disabled=true;
          try{
            const result=await packetArchive(packet,{profile,repeat:2,cancelled:()=>destroyed||token!==epoch||playing,onProgress:v=>{info.textContent='Preparando gravação · '+Math.round(v*100)+'%';}});
            if(destroyed||token!==epoch)return;
            downloadBlob(result.blob,filename+'-'+profile+'.wav');
            info.textContent='Gravação pronta · '+fmtDuration(result.seconds)+' · entrega não confirmada';
          }catch(err){if(!destroyed&&token===epoch)info.textContent=err.message;}
          finally{button.disabled=false;}
        }},svgIcon('download',18))));
  };

  const renderLuz = () => {
    const canvas = h('canvas', { class: 'qr' });
    const counter = h('span', { class: 'meta' });
    const stage = h('div', { class: 'qr-stage' }, canvas);
    requestAnimationFrame(() => { if(destroyed||mode!=='luz'||!canvas.isConnected)return;qr = animateQR(canvas, packet, { fps: 8, onFrame: (i, n) => { counter.textContent = n > 1 ? `${i + 1} / ${n}` : ''; } }); });
    return h('div', { class: 'tx-light' }, stage,
      h('div', { class: 'row center' }, counter, h('button', { class: 'icon-btn', title: t('Tela cheia'), onclick: () => stage.requestFullscreen?.() }, svgIcon('expand', 18))));
  };

  const renderTexto = () => {
    const text = packetToText(packet);
    return h('div', { class: 'tx-text' },
      h('textarea', { class: 'code', readonly: true, rows: 5 }, text),
      h('div', { class: 'row center' }, h('button', { class: 'icon-btn', title: t('Copiar'), onclick: () => copyText(text) }, svgIcon('copy', 18))));
  };

  const render = () => { stopAll(); body.replaceChildren(mode === 'som' ? renderSom() : mode === 'luz' ? renderLuz() : renderTexto()); };
  // Um canal na tela (o escolhido); os outros só aparecem em "outro jeito".
  const picker = modes(options, mode,
    (v) => { mode = v; render();onMode?.(v); });
  const el = h('div', { class: 'tx'+(guided?' guided-channel':'') }, body, guided?h('details',{class:'channel-alternatives'},h('summary',{},t('Outros meios')),picker):picker);
  render();
  return { el, repair, destroy:()=>{destroyed=true;stopAll();}, startSound:()=>mode==='som'&&startSound?startSound():Promise.resolve(false), isPlaying:()=>playing, mode:()=>mode, duration, pause:stopAll, useNative:()=>{fast=false;}, useFragments:()=>{useFragments=true;}, selectQR:()=>{if(!destroyed)picker.querySelector('[aria-label="QR"]')?.click();} };
}

// ------------------------------------------------------------------ RECEPTOR

export function makeReceiver({ onPacket,onRepair,autoRepair=false,ignoreSound,onSignal,onMode,onState,guided=false,maxRepairs=4,discovery=false,fullOfdm=false,strictOfdm=false,initialMode='mic',hidePicker=false,micLabel=t('Ouvir') }) {
  let mode = ['mic','cam','file','text'].includes(initialMode)?initialMode:'mic';
  let profile = PROFILES[prefs.profile] ? prefs.profile : 'normal',repairProfile=profile;
  const fragments=new FragmentReceiver();let repairTimer=null,repairPlayer=null,repairCount=0,destroyed=false,queue=Promise.resolve(),starting=null;
  let mic = null, cam = null, spectrum = null, startListening=null, generation=0;
  let measured={rms:0,toneFraction:0,samples:0,sampleRate:0},lastTone=0;
  const body = h('div', { class: 'rx-body' });
  const status = h('div', { class: 'status' });
  const bar = h('div', { class: 'line' }, h('i'));
  const setStatus = (msg, kind = '') => { const c=`status ${kind}`;if(status.className!==c)status.className=c;if(status.textContent!==msg)status.textContent=msg;measured.status=msg;if(kind==='err'||kind==='warn')measured.lastError=msg; };
  const setProg = (p) => { bar.firstChild.style.width = `${(p * 100).toFixed(1)}%`; };
  const setMicState=value=>{body.dataset.micState=value;diag('mic',{state:value,discovery,full:fullOfdm});onState?.(value);};
  const stopAll = () => { generation++;clearTimeout(repairTimer);repairPlayer?.stop();repairPlayer=null;starting=null;mic?.stop();mic=null;cam?.stop();cam=null;spectrum?.destroy();spectrum=null;setMicState('off'); };
  const scheduleRepair=(key,delay)=>{
    clearTimeout(repairTimer);if(!autoRepair||!mic?.running||repairCount>=maxRepairs)return;
    const token=generation;
    repairTimer=setTimeout(async()=>{
      if(destroyed||token!==generation||!mic?.running||repairCount>=maxRepairs)return;
      const request=fragments.repair(key);if(!request)return;
      if(ignoreSound?.()){scheduleRepair(key,3000);return;}
      repairCount++;diag('repair',{attempt:repairCount,codec:repairProfile,bytes:request.length});
      try{onState?.('repair');setStatus(t('Recuperando partes…'),'live');const p=await playPacket(request,repairProfile,{volume:.8,strictOfdm});
        if(destroyed||token!==generation){p.stop();return;}repairPlayer=p;await p.done;if(repairPlayer===p)repairPlayer=null;
        if(token===generation){onState?.('active');scheduleRepair(key,repairProfile==='ofdm-full'?12000:45000);}
      }catch(e){if(token===generation)setStatus(t('Reenvie o pagamento'),'warn');}
    },delay);
  };
  const deliver=(bytes,origin,receivedProfile)=>{
    if(destroyed||(origin==='som'&&(ignoreSound?.()||repairPlayer)))return;
    if(strictOfdm && origin==='som' && receivedProfile!=='ofdm-full'){setStatus(t('Sinal FSK ignorado no modo OFDM estrito'),'warn');return;}
    diag('packet',{kind:packetKind(bytes),bytes:bytes.length,origin,codec:receivedProfile});
    const token=generation;
    queue=queue.then(async()=>{
      if(destroyed||token!==generation)return;
      if(isRepairFrame(bytes)){await onRepair?.(bytes,origin);return;}
      if(isFragmentFrame(bytes)){
        repairProfile=receivedProfile==='ofdm-full'?'ofdm-full':profile;
        const r=await fragments.push(bytes);if(destroyed||token!==generation||r.duplicate)return;diag('fragment',{received:r.received,count:r.count,ok:!!r.packet,codec:receivedProfile});
        setProg(r.received/r.count);setStatus(r.received+' / '+r.count+' partes','live');onState?.('fragment',r.received/r.count);
        if(!r.packet){if(origin==='som')scheduleRepair(r.key,r.last?1600:repairProfile==='ofdm-full'?9000:45000);return;}
        clearTimeout(repairTimer);repairCount=0;bytes=r.packet;
      }
      await onPacket(bytes,origin,receivedProfile);
    }).catch(e=>{if(!destroyed&&token===generation){diag('error',{reason:errorKind(e.message)});setStatus(e.message,'err');toast(e.message,'err');}});
  };

  const renderMic = () => {
    const canvas = h('canvas', { class: 'spectrum' });
    const btn = h('button', { class: 'listen', title: micLabel, 'aria-label':micLabel }, materialIcon('mic', 30));
    startListening=async()=>{
      if(destroyed||mode!=='mic')return false;
      if(mic)return !!mic.running;
      const token=generation;
      setMicState('requesting');setStatus(t('Permita o microfone'),'live');
      const receiver=new MicReceiver({
        discovery,fullOfdm,strictOfdm,
        suspendDecoding:()=>!!(ignoreSound?.()||repairPlayer),
        onCapture:({samples,sampleRate,rms,settings})=>{if(token===generation){measured={...measured,samples,sampleRate,rms,settings};body.dataset.samples=String(samples);body.dataset.sampleRate=String(sampleRate);body.dataset.rms=rms.toFixed(5);}},
        onFrame:(mag,rms,frac,best)=>{if(token===generation){if(best>=0&&frac>.35){measured.toneFraction=frac;measured.rms=rms;lastTone=performance.now();}spectrum?.feed(mag,rms,frac,best);}},
        onStatus:s=>{if(token!==generation)return;if(ignoreSound?.()||repairPlayer)return;if(s.state==='sync'){onSignal?.();onState?.('signal');setStatus(t('Sinal detectado'),'live');}if(s.state==='data'){setProg(s.progress);setStatus(t('Recebendo · {percent}', { percent: Math.round(s.progress*100) + '%' }),'live');}},
        onError:msg=>{if(token===generation){diag('decoder',{state:'error',reason:errorKind(msg)});setProg(0);setStatus(msg,'warn');}},
        onFatal:msg=>{if(token===generation){mic=null;spectrum?.destroy();spectrum=null;btn.classList.remove('live');btn.title=micLabel;btn.setAttribute('aria-label',micLabel);setStatus(msg,'err');setMicState('error');}},
        onPacket:(bytes,p)=>{if(token===generation&&!ignoreSound?.()&&!repairPlayer){measured.profile=p;measured.packets=(measured.packets||0)+1;setProg(1);setStatus(t('Dados recebidos · verificando'),'live');deliver(bytes,'som',p);}},
      });
      mic=receiver;receiver.setSensitivity(.0004);
      try{
        const sr=await receiver.start('auto');
        if(token!==generation||mic!==receiver){receiver.stop();return false;}
        spectrum=new Spectrum(canvas);spectrum.sr=sr;
        btn.classList.add('live');btn.title=t('Parar escuta');btn.setAttribute('aria-label',t('Parar escuta'));setMicState('active');setStatus(t('Microfone ativo'),'live');return true;
      }catch(e){if(token===generation){mic=null;setMicState('error');setStatus(e.message,'err');}return false;}
    };
    btn.onclick=()=>{if(mic){stopAll();btn.classList.remove('live');btn.title=micLabel;btn.setAttribute('aria-label',micLabel);setStatus(t('Microfone desligado'));setProg(0);}else void startListening();};
    return h('div', { class: 'rx-mic' },
      h('div', { class: 'spectrum-wrap' }, canvas, btn),
      h('small',{class:'whisper'},t('Detecção automática')));
  };

  const renderCam = () => {
    const video = h('video', { class: 'cam', muted: true, playsinline: true });
    const btn = h('button', { class: 'listen cam-btn', title: t('Câmera') }, svgIcon('camera', 24));
    const swap = h('button', { class: 'cam-swap', title: t('Trocar câmera') }, t('trocar câmera'));
    swap.style.display = 'none';
    let facing = prefs.camFacing === 'user' ? 'user' : 'environment';
    let devId = null;
    swap.onclick = async () => {
      facing = facing === 'environment' ? 'user' : 'environment';
      prefs.camFacing = facing;
      devId = null;
      savePrefs();
      stopAll();
      btn.classList.remove('live');
      await new Promise((r) => setTimeout(r, 150));
      if (!destroyed && video.isConnected) btn.click();
    };
    btn.onclick = async () => {
      if (cam) { stopAll(); btn.classList.remove('live'); return; }
      const token=generation;let candidate;
      try {
        cam = candidate = new CameraReceiver({
          video,
          onProgress: (n, t) => { setProg(n / t); setStatus(`${n} / ${t}`, 'live'); },
          onPacket: (bytes) => { setProg(1); setStatus(t('recebido por luz · completo'), 'ok'); deliver(bytes, 'luz'); },
        });
        try { await candidate.start(devId, facing); } catch { if(destroyed||token!==generation||cam!==candidate){candidate.stop();return;}await candidate.start(null, facing === 'environment' ? 'user' : 'environment'); }
        if(destroyed||token!==generation||cam!==candidate){candidate.stop();return;}
        btn.classList.add('live');
        setStatus('', 'live');
        swap.style.display = (await CameraReceiver.cameras()).length > 1 ? '' : 'none';
      } catch (e) { candidate?.stop();if(token===generation&&cam===candidate){cam = null; btn.classList.remove('live'); setStatus(`toque para ligar a câmera · ${e.message}`, 'warn');} }
    };
    // Liga sozinha (um toque a menos). Se o navegador exigir toque, o botão continua ali.
    requestAnimationFrame(() => { if (!destroyed&&video.isConnected && !cam) btn.click(); });
    return h('div', {}, h('div', { class: 'cam-wrap' }, video, h('div', { class: 'cam-frame' }), btn), h('div', { class: 'row center' }, swap));
  };

  const renderFile = () => {
    const btn = h('button', { class: 'drop' }, svgIcon('file', 28), h('span', {}, '.wav · .mp3 · gravação'));
    btn.onclick = async () => {
      const f = await pickFile('audio/*,.wav');
      if(!f||destroyed)return;
      if(f.size>64*1024*1024){setStatus(t('Arquivo maior que 64 MB'),'err');return;}
      const token=generation;
      setStatus(t('Lendo gravação…'),'live');
      let found = 0;
      try {
        const dur=await decodeAudioFile(f,{onPacket:bytes=>{if(!destroyed&&token===generation){found++;deliver(bytes,'arquivo');}}});
        await queue;if(!destroyed&&token===generation)setStatus(found?t('{count} quadros lidos · {seconds} s · verifique a validação', { count: found, seconds: dur.toFixed(1) }):t('Nenhum sinal válido encontrado'),found?'ok':'warn');
      } catch (e) { setStatus(e.message, 'err'); }
    };
    return btn;
  };

  const renderText = () => {
    const ta = h('textarea', { class: 'code', rows: 4, placeholder: 'blokun:…  ou  tblk1…' });
    const btn = h('button', { class: 'icon-btn wide', title: 'Ler' }, svgIcon('check', 18));
    btn.onclick = async () => {
      const v = ta.value.trim();
      try {
        if (/^lm1/i.test(v)) deliver(encodeReceiveCode([await addressFromText(v)]), 'texto');
        else deliver(textToPacket(v), 'texto');
        ta.value = ''; setStatus('ok', 'ok');
      } catch (e) { setStatus(e.message, 'err'); }
    };
    return h('div', { class: 'tx-text' }, ta, h('div', { class: 'row center' }, btn));
  };

  const render = () => {
    stopAll(); setStatus(''); setProg(0);
    body.replaceChildren(mode === 'mic' ? renderMic() : mode === 'cam' ? renderCam() : mode === 'file' ? renderFile() : renderText());
  };

  const picker = modes([
    { value: 'mic', label: t('Som'), icon: 'mic' },
    { value: 'cam', label: 'QR', icon: 'camera' },
    { value: 'file', label: t('Gravação'), icon: 'file' },
    { value: 'text', label: t('Texto'), icon: 'text' },
  ], mode, (v) => { mode = v; render();onMode?.(v); });
  const reading=h('pre',{class:'audio-diagnostic-reading'});
  const snapshot=()=>({sampleRate:measured.sampleRate,samples:measured.samples,levelDbfs:measured.rms>0?Math.round(20*Math.log10(measured.rms)):null,toneFraction:performance.now()-lastTone<2500?Number(measured.toneFraction.toFixed(2)):null,profile:measured.profile||null,packets:measured.packets||0,settings:measured.settings||{},status:measured.status||'',lastError:measured.lastError||''});
  const refreshDiagnostic=()=>{
    const d=snapshot();
    reading.textContent=[
      t('Amostras: {samples} · {rate} Hz', { samples: d.samples, rate: d.sampleRate }),
      t('Nível: {level}', { level: d.levelDbfs===null ? t('sem sinal') : d.levelDbfs+' dBFS' }),
      t('Perfil: {profile}', { profile: d.profile || t('não detectado') }),
      t('Pacotes válidos: {packets}', { packets: d.packets }),
      d.lastError || d.status,
    ].join('\n');
  };
  const diagnostic=h('details',{class:'audio-diagnostic',ontoggle:()=>{if(diagnostic.open)refreshDiagnostic();}},h('summary',{},t('Diagnóstico de áudio')),reading,h('button',{class:'link',onclick:refreshDiagnostic},t('Atualizar leitura')),h('button',{class:'link',onclick:()=>downloadBlob(new Blob([JSON.stringify({reading:snapshot(),journal:diagnosticSnapshot()},null,2)],{type:'application/json'}),'blokun-diagnostico.json')},t('Exportar diagnóstico')));
  const el = h('div', { class: 'rx'+(guided?' guided-channel':'') }, body, bar, status, hidePicker?diagnostic:guided?h('details',{class:'channel-alternatives'},h('summary',{},t('Outros meios')),picker,diagnostic):picker);
  render();
  return { el, destroy:()=>{destroyed=true;stopAll();}, startListening:()=>mode==='mic'&&startListening?startListening():Promise.resolve(false), isListening:()=>!!mic?.running,pause:()=>{stopAll();body.querySelector('.listen')?.classList.remove('live');},selectFile:()=>{if(!destroyed)picker.querySelector('[data-channel="file"]')?.click();},quality:()=>({...measured,toneFraction:performance.now()-lastTone<2500?measured.toneFraction:0}) };
}
