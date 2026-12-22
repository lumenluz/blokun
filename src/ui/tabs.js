import { t, messageParts } from './i18n.js';
import { languagePicker } from './language-picker.js';
import { parsePaymentInput, formatPaymentAmount, formatPaymentInput, paymentPlaceholder } from './payment-locale.js';
import {diag} from '../transport/diagnostics.js';
import {AcousticLink,readLink} from '../transport/link.js';
import {ofdmEnabled,fullOfdmEnabled,transportLab,OFDM_FRAME_BYTES} from '../transport/ofdm-discovery.js';
import {acousticPayment,handlePacket,paymentFunding,paymentEnvelope,paymentLocator} from '../transport/delivery.js';
import {createReceiptKey,signReceipt,verifyReceipt} from '../transport/payment-session.js';
import {materialIcon} from './material-icon.js';
import {radioStation} from './radio-station.js';
// Blokun v0.2 — as cinco telas sobre a Cadeia de Luz. Pouca palavra, dado preciso.
import { h, svgIcon, toast, copyText, downloadBlob, pickFile, fmtTime, fmtDuration } from './dom.js';
import { makeTransmitter, makeReceiver } from './channels.js';
import {unlockSound,playPacket,retainAudio} from '../transport/audio.js';
import { drawNoteSeal, Constellation, MinerOrb, logoSVG, celebrate,emissionWave } from './visual.js';
import { RECOVERY_GAP } from '../core/keys.js';
import { addressToText, shortHex } from '../core/address.js';
import { decodePacket, encodeReceiveCode, encodePayment, encodeLocator, encodeBlocks, encodeAck, encodePair, encodeSessionHello, encodeSessionOffer, encodeSessionAckSeen, encodeSessionQR, PKT } from '../core/packets.js';
import { decodeTx } from '../core/tx.js';
import { toHex, fromBase64, textDecoder, bytesEqual, randomBytes } from '../core/bytes.js';
import { COIN, NET, blockReward } from '../core/params.js';
import { issuancePanel } from './issuance.js';
import { internetReceive, internetSend } from './online-payment.js';
import { officialFooter } from './official.js';
import { buildBackupCardBlob } from './card.js';
import { WORD_COUNT, WORD_LETTERS, isWord, phraseWords, findPhraseFixes } from '../core/seed.js';
import { targetZeroBits, compactToTarget } from '../core/block.js';
import { Miner } from '../core/miner.js';
import { drawQR, animateQR, CameraReceiver } from '../transport/optical.js';

/**
 * Olho: câmera pequena que fica lendo enquanto a tela mostra o QR. Tela com tela, os dois
 * aparelhos conversam pela luz nos dois sentidos, sem ninguém tocar em nada.
 */
function eyeCam(onPacket, idle) {
  const video = h('video', { class: 'eye-video', muted: true, playsinline: true });
  const note = h('span', {}, t('ligando a câmera…'));
  const swap = h('button', { class: 'link eye-swap' }, t('trocar câmera'));
  // prévia de verdade, com o quadrado-guia: dá para ver o QR do outro entrando e acertar a distância
  const el = h('div', { class: 'eye' },
    h('button', { class: 'eye-lens', title: t('câmera') }, video, h('i', { class: 'eye-guide' })),
    h('div', { class: 'eye-txt' }, note, h('small', {}, t('aproxime o QR do outro aparelho até preencher o quadrado')), swap));
  let cam = null;
  const prefs = () => { try { return JSON.parse(localStorage.getItem('blokun.prefs') || '{}'); } catch { return {}; } };
  const start = async (devId = prefs().camId) => {
    cam?.stop();
    cam = new CameraReceiver({ video, onPacket, onProgress: (k, t) => { note.textContent = `recebendo ${k}/${t}`; } });
    try {
      try { await cam.start(devId); } catch { await cam.start(); }
      note.textContent = idle;
      el.classList.add('live');
    } catch { cam = null; note.textContent = t('toque para ligar a câmera'); el.classList.remove('live'); }
  };
  el.querySelector('.eye-lens').onclick = () => { if (!cam) start(); };
  swap.onclick = async () => {
    const list = await CameraReceiver.cameras();
    if (list.length < 2) return;
    const i = list.findIndex((d) => d.deviceId === cam?.deviceId);
    const id = list[(i + 1) % list.length].deviceId;
    const p = prefs(); p.camId = id; try { localStorage.setItem('blokun.prefs', JSON.stringify(p)); } catch { /* ok */ }
    start(id);
  };
  requestAnimationFrame(() => start());
  return { el, stop: () => { cam?.stop(); cam = null; }, say: (t) => { note.textContent = t; } };
}

export const burst = (color) => window.dispatchEvent(new CustomEvent('blokun:burst', { detail: color }));
export const go = (tab) => window.dispatchEvent(new CustomEvent('blokun:go', { detail: tab }));
const FEE = 10_000; // 0,0001 BLUN por transação
const n = (v) => v.toLocaleString('pt-BR');

function hashView(hex, zeros) {
  const z = Math.max(0, Math.min(hex.length, zeros ?? hex.match(/^0*/)[0].length));
  return h('span', { class: 'hash' }, h('b', {}, hex.slice(0, z)), hex.slice(z));
}

function seal(id, size) {
  const c = h('canvas', { class: 'seal' });
  requestAnimationFrame(() => drawNoteSeal(c, id.padEnd(64, '0').slice(0, 64), size));
  return c;
}

function steps(active, labels) {
  return h('div', { class: 'steps', 'aria-label':t('Etapas da transferência') }, ...labels.map((l, i) => h('span', { class: i === active ? 'on' : i < active ? 'done' : '', title:t(l), 'aria-label':t(l),'aria-current':i===active?'step':null }, materialIcon(i<active?'check':['wallet','shield','send'][i],25))));
}

function needWallet() {
  return h('div', { class: 'screen center-msg' }, h('button', { class: 'cta', onclick: () => go('luz') }, t('acender uma carteira')));
}

/** Trata qualquer pacote que chegue por som/luz/texto/arquivo. */
// ================================================================= SENHA

/**
 * Teclado de senha: 6 pontos e teclas grandes (também aceita o teclado físico).
 * onSubmit(pin) → true (ok) ou texto de erro.
 */
export function pinPad({ title, sub = '', onSubmit, keyTarget = window }) {
  let pin = '';
  let busy = false;
  const dots = h('div', { class: 'pin-dots' }, ...Array.from({ length: 6 }, () => h('i')));
  const msg = h('p', { class: 'pin-msg', 'aria-live': 'polite' }, sub);
  const paint = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < pin.length));
  const press = async (k) => {
    if (busy) return;
    if (k === '⌫') pin = pin.slice(0, -1);
    else if (pin.length < 6) pin += k;
    paint();
    if (pin.length === 6) {
      busy = true; el.classList.add('busy');
      let r;
      try { r = await onSubmit(pin); }
      catch { r = t('Não foi possível verificar a senha. Tente de novo.'); }
      finally { busy = false; el.classList.remove('busy'); }
      if (r !== true) { msg.textContent = r || t('senha errada'); el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); pin = ''; paint(); }
    }
  };
  const keys = h('div', { class: 'pin-keys', dir: 'ltr', translate: 'no' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) =>
    k ? h('button', { class: 'pin-key', onclick: () => press(k) }, k) : h('span')));
  const onKey = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('⌫'); };
  keyTarget.addEventListener('keydown', onKey);
  const el = h('div', { class: 'pin' }, h('p', { class: 'pin-title' }, title), dots, msg, keys);
  return { el, destroy: () => { pin = ''; keyTarget.removeEventListener('keydown', onKey); } };
}

/** Pede a senha numa folha por cima da tela (para assinar, mostrar a frase, sair). */
export function askPin(wallet, title, cleanup) {
  return new Promise((resolve) => {
    let finished=false;
    const cancel=()=>close(false,true);
    const close=(ok,immediate=false)=>{if(finished)return;finished=true;cleanup?.delete(cancel);pad.destroy();sheet.classList.remove('open');if(immediate)sheet.remove();else setTimeout(()=>sheet.remove(),250);resolve(ok);};
    const pad = pinPad({ title, onSubmit: async (p) => { if (await wallet.checkPin(p)) { close(true); return true; } return t('senha errada'); } });
    const sheet = h('div', { class: 'sheet', onclick: (e) => { if (e.target === sheet) close(false); } }, h('div', { class: 'sheet-in pin-sheet' }, pad.el,
      h('button', { class: 'link', onclick: () => close(false) }, t('cancelar'))));
    document.body.append(sheet);
    cleanup?.add(cancel);
    requestAnimationFrame(() => {if(!finished)sheet.classList.add('open');});
  });
}

/** Tela de trancado: só a marca e a senha. */
export function lockScreen(ctx, onOpen, cleanup) {
  const { wallet } = ctx;
  const KEY = 'blokun.pin.fails';
  let closed = false;
  const close = () => { closed = true; pad.destroy(); cleanup?.delete(close); };
  const fails = () => {
    try {
      const f = JSON.parse(localStorage.getItem(KEY));
      if (Number.isSafeInteger(f?.n) && f.n >= 0 && Number.isSafeInteger(f.t) && f.t >= 0) return f;
    } catch { /* registro indisponível ou ilegível */ }
    return { n: 0, t: 0 };
  };
  const pad = pinPad({
    title: t('digite sua senha'),
    onSubmit: async (p) => {
      const f = fails();
      const wait = f.n >= 5 ? Math.min(3600, 30 * 2 ** (f.n - 5)) * 1000 - (Date.now() - f.t) : 0;
      if (wait > 0) return t('muitas tentativas · espere {seconds} s', { seconds: Math.ceil(wait / 1000) });
      try { await wallet.unlock(p); }
      catch (error) {
        if (closed) return true;
        if (error.name === 'TimeoutError') return t('A verificação da senha demorou. Tente de novo.');
        try { localStorage.setItem(KEY, JSON.stringify({ n: f.n + 1, t: Date.now() })); } catch { /* armazenamento indisponível */ }
        return f.n + 1 >= 5 ? t('senha errada · próximas tentativas com espera') : t('senha errada');
      }
      if (closed) { wallet.closeSession(); return true; }
      try { localStorage.removeItem(KEY); } catch { /* armazenamento indisponível */ }
      close();
      onOpen();
      return true;
    },
  });
  cleanup?.add(close);
  return h('div', { class: 'screen genesis locked' }, h('div', { class: 'brand-big', html: logoSVG(54) }), pad.el,
    h('button', { class: 'link', onclick: () => { if (confirm(t('Esqueceu a senha? Você pode apagar a carteira deste aparelho e restaurar com as {count} palavras. Sem as palavras, as moedas se perdem. Continuar?', { count: WORD_COUNT }))) { wallet.wipe(); localStorage.removeItem(KEY); close(); onOpen(); } } }, t('esqueci a senha')));
}

/** Criar a senha (obrigatória): logo depois de acender, ou na primeira abertura de carteira antiga. */
export function pinSetup(ctx, onDone) {
  const { wallet } = ctx;
  const root = h('div', { class: 'screen genesis' });
  let first = null, pad = null;
  const ask = () => {
    pad?.destroy();
    pad = pinPad({
      title: first ? t('repita a senha') : t('crie uma senha de 6 números'),
      sub: first ? '' : t('ela tranca esta carteira neste aparelho · ninguém assina nada sem ela'),
      onSubmit: async (p) => {
        if (!first) { first = p; ask(); return true; }
        if (p !== first) { first = null; setTimeout(ask, 700); return t('não bateu · vamos de novo'); }
        await wallet.setPin(p); pad.destroy(); onDone(); return true;
      },
    });
    root.replaceChildren(h('div', { class: 'brand-big', html: logoSVG(54) }), pad.el);
  };
  ask();
  return root;
}

// ================================================================= LUZ (início)
// Uma tela, dois botões, um gesto: o céu é o minerador (toque para minerar), Receber e Enviar
// abrem fluxos de uma etapa por vez. O resto (cadeia, cofre, passar o app) mora no menu ⋯.

// Wallet creation is the only entry screen; the authorized wallet lives in the universe.
export function walletTab(ctx,refresh){return onboarding(ctx,refresh);}

// ================================================================= COFRE (frase e backup)

export function vaultTab(ctx, refresh, cleanup=new Set()) {
  const {wallet}=ctx;if(!wallet.ready)return { overview: needWallet() };
  let closed=false,shown=false;const phrase=h('div',{class:'phrase blur',hidden:true,dir:'ltr',translate:'no'});
  const downloadCard=async()=>{
    const recoveryPhrase = wallet.phrase;
    if (closed || wallet.locked || !recoveryPhrase) return;
    try{
      const blob = await buildBackupCardBlob(recoveryPhrase);
      if (closed || wallet.locked || wallet.phrase !== recoveryPhrase) return;
      downloadBlob(blob,'blokun-cartao-backup.png');
      toast(t('Cartão de backup salvo (PNG)'),'ok');
    }catch(e){toast(e.message||t('Não foi possível gerar o cartão'),'err');}
  };
  const hide=()=>{shown=false;phrase.replaceChildren();phrase.hidden=true;phrase.classList.add('blur');reveal.hidden=false;doneRow.hidden=true;};
  const revealLabel=h('span',{},wallet.state.backedUp?t('Frase secreta'):t('Guardar minhas palavras'));
  const reveal=h('button',{class:'material-command wallet-key-action',title:t('Mostrar frase secreta'),onclick:async()=>{
    if(closed||!(await askPin(wallet,t('senha para mostrar as palavras'),cleanup))||closed||wallet.locked)return;
    phrase.replaceChildren(...(wallet.phrase||'').split(' ').filter(Boolean).map((w,i)=>h('span',{},h('i',{},i+1),w)));
    shown=true;phrase.hidden=false;phrase.classList.remove('blur');reveal.hidden=true;doneRow.hidden=false;
  }},materialIcon('shield',26),revealLabel);
  const cardBtn=h('button',{class:'link',type:'button',onclick:()=>{if(shown)void downloadCard();}},svgIcon('download',16),t('Baixar cartão de backup ({count} palavras)', { count: WORD_COUNT }));
  const done=h('button',{class:'cta',onclick:()=>{if(!shown)return;wallet.state.backedUp=true;wallet.save();revealLabel.textContent=t('Frase secreta');hide();toast(t('Frase guardada'),'ok');}},t('Anotei no papel'));
  const doneRow=h('div',{class:'row center wrap',hidden:true},done,cardBtn);
  const deepLimit=10000;
  const canContinue=()=>{const upTo=wallet.state.rescannedUpTo||0;return upTo>0&&upTo<deepLimit&&wallet.state.rescannedTip===ctx.chain?.tipHex;};
  const idleRescanText=()=>canContinue()?t('Procurar mais fundo (a partir de #{index})',{index:n(wallet.state.rescannedUpTo)}):t('Procurar moedas na cadeia (re-escanear)');
  const rescanLabel=h('span',{},idleRescanText());
  const rescanBtn=h('button',{class:'wallet-menu-action',type:'button',onclick:async()=>{
    if(closed||wallet.locked||rescanBtn.disabled)return;
    if(!ctx.chain||ctx.chain.height===0){toast(t('Aguarde a cadeia sincronizar antes de procurar moedas'),'err');return;}
    rescanBtn.disabled=true;
    const continuar=canContinue();
    const start=continuar?wallet.state.rescannedUpTo:0;
    const minIndex=continuar?start+1500:Math.max(1600,wallet.state.rescannedUpTo||0);
    let lastPaint=0;
    rescanLabel.textContent=t('Procurando moedas ({current}/{target})…',{current:n(start),target:n(Math.min(deepLimit,minIndex))});
    try{
      const beforeCount=Object.keys(wallet.state.keys).length;
      const { net }=ctx;
      if(navigator.onLine&&net?.running&&!net.applyingBlocks&&!net.blockQueue.length&&!net.parentRequest)net.reconnect();
      const tip=ctx.chain.tipHex;
      await wallet.rescan(ctx.chain,deepLimit,wallet.state.needsRescan?RECOVERY_GAP:600,{
        start,minIndex,markSynced:ctx.walletChainCaughtUp,
        onProgress:({index,target})=>{
          if(closed)return;
          const now=performance.now();
          if(now-lastPaint<150)return;
          lastPaint=now;
          rescanLabel.textContent=t('Procurando moedas ({current}/{target})…',{current:n(index),target:n(target)});
        },
      });
      if(closed||wallet.locked)return;
      if(tip!==ctx.chain.tipHex||!ctx.walletChainCaughtUp()){
        toast(t('Busca local concluída. Aguardando a rede para completar a atualização.'),'ok');
        dispatchEvent(new Event('blokun:balance'));
        return;
      }
      const added=Object.keys(wallet.state.keys).length-beforeCount;
      const bal=wallet.balance(ctx.chain);
      const total=bal.spendable+bal.immature+bal.incoming;
      toast(ctx.balanceHidden ? t('Busca na cadeia concluída') : added>0
        ? t('Busca até #{index} · {count} endereço(s) recuperado(s) · {amount} BLUN',{index:n(wallet.state.rescannedUpTo||0),count:added,amount:formatPaymentAmount(total)})
        : t('Busca até #{index} · {amount} BLUN na carteira',{index:n(wallet.state.rescannedUpTo||0),amount:formatPaymentAmount(total)}),'ok');
      dispatchEvent(new Event('blokun:balance'));
    }catch(e){if(!closed)toast(e.message||t('Não foi possível procurar moedas'),'err');}
    finally{if(!closed){rescanBtn.disabled=false;rescanLabel.textContent=idleRescanText();}}
  }},svgIcon('chain',16),' ',rescanLabel);
  const security = h('div', { class: 'wallet-menu-stack' },
    h('button', { class: 'wallet-menu-action', type: 'button', onclick: async () => {
      if (!closed && await askPin(wallet, t('senha para copiar as palavras'), cleanup) && !closed && !wallet.locked) copyText(wallet.phrase || '');
    } }, svgIcon('copy', 18), t('Copiar frase')),
    h('button', { class: 'wallet-menu-action', type: 'button', onclick: async () => {
      if (!closed && await askPin(wallet, t('senha para gerar o cartão de backup'), cleanup) && !closed && !wallet.locked) await downloadCard();
    } }, svgIcon('light', 18), t('Baixar cartão de backup (PNG)')),
    h('button', { class: 'wallet-menu-action', type: 'button', onclick: async () => {
      if (!closed && await askPin(wallet, t('senha para exportar chaves'), cleanup) && !closed && !wallet.locked) {
        downloadBlob(new Blob([wallet.exportBackup()], { type: 'application/json' }), 'blokun-chaves-' + Date.now() + '.json');
      }
    } }, svgIcon('download', 18), t('Exportar chaves (backup)')),
    h('button', { class: 'wallet-menu-action', type: 'button', onclick: async () => {
      const f = await pickFile('.json,application/json');
      if (!f || closed) return;
      try {
        if (!(await askPin(wallet, t('senha para importar chaves'), cleanup)) || closed) return;
        const data = await f.text();
        if (closed || wallet.locked) return;
        wallet.importBackup(data);
        ctx.balanceSync?.resume();
        toast(t('Chaves restauradas'), 'ok');
        refresh();
      } catch (e) { toast(e.message, 'err'); }
    } }, svgIcon('upload', 18), t('Importar chaves')),
    h('button', { class: 'wallet-menu-action danger', type: 'button', onclick: async () => {
      if (closed || !(await askPin(wallet, t('senha para sair da carteira'), cleanup)) || closed) return;
      if (!confirm(t('Sair apaga as chaves DESTE aparelho. Sem as {count} palavras, você pode perder acesso às moedas. Continuar?', { count: WORD_COUNT }))) return;
      wallet.wipe();
      go('luz');
    } }, svgIcon('trash', 18), t('Remover carteira deste aparelho')));
  cleanup.add(()=>{closed=true;hide();});
  // Carteira recém-criada (a senha acabou de ser definida): já abre as palavras e o botão do cartão.
  if(ctx.revealPhraseOnce&&!wallet.state.backedUp){ctx.revealPhraseOnce=false;
    phrase.replaceChildren(...(wallet.phrase||'').split(' ').filter(Boolean).map((w,i)=>h('span',{},h('i',{},i+1),w)));
    shown=true;phrase.hidden=false;phrase.classList.remove('blur');reveal.hidden=true;doneRow.hidden=false;
    setTimeout(()=>phrase.scrollIntoView({block:'center',behavior:'smooth'}),400);}
  const phraseCard = h('div', { class: 'vault-page wallet-security' }, reveal, h('p', { class: 'whisper wallet-secret-warning' },
    t('Guarde suas {count} palavras em papel. Nunca compartilhe. Use a carteira em um aparelho por vez (regra W-OTS+: cada chave assina uma vez só).', { count: WORD_COUNT })), phrase, doneRow);
  // Onboarding still displays the recovery phrase before asking the user to write it down.
  if (wallet.state.backedUp) security.prepend(phraseCard);
  return { overview: wallet.state.backedUp ? null : phraseCard, security, rescan: rescanBtn, hidePhrase: hide };
}

function onboarding(ctx, refresh) {
  const { chain, wallet } = ctx;
  return welcomeScreen(async () => {
    await wallet.createNew();
    refresh();
  }, async phrase => {
    await wallet.restore(phrase, chain);
    wallet.state.backedUp = true;
    wallet.save();
    ctx.balanceSync?.resume();
    refresh();
  });
}

function oldNetworkWallet() {
  try {
    const mine = 'blokun.keys.' + NET.id;
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('blokun.keys.') && k !== mine) return true; }
  } catch {}
  return false;
}

export function welcomeScreen(start, restoreWallet = null) {
  const root = h('div', { class: 'screen genesis' });
  let running = false;
  const picker = languagePicker(() => {
    const next = welcomeScreen(start, restoreWallet);
    root.replaceWith(next);
    next.querySelector('.language-button').focus();
  });
  const languageButton = picker.querySelector('.language-button');
  const action = async (button, perform, onError = (error) => toast(error.message, 'err')) => {
    if (running) return;
    running = button.disabled = languageButton.disabled = true;
    try { await perform(); }
    catch (error) { onError(error); }
    finally { running = button.disabled = languageButton.disabled = false; }
  };
  const brand = [
    h('div', { class: 'brand-big', html: logoSVG(64) }),
    h('h1', { class: 'wordmark' }, 'Blokun'),
    h('p', { class: 'tagline' }, t('protocolo monetário pós-quântico')),
  ];
  if (NET.hrp !== 'blk1') {
    brand.push(h('p', { class: 'net-reset-note' }, t('Rede de testes · BLUN sem valor')));
  }
  const keepTip = storageTip();

  // Já existe carteira neste aparelho: só entrar (PIN).
  if (!restoreWallet) {
    const enter = h('button', { class: 'ignite', type: 'button', onclick: () => action(enter, start) }, h('i'), h('span', {}, t('entrar')));
    root.append(picker, ...brand, enter, officialFooter());
    return root;
  }

  // Aparelho sem carteira: a pessoa escolhe.
  const chooser = h('div', { class: 'wallet-choice' });
  const create = h('button', { class: 'choice-main', type: 'button', onclick: () => action(create, start) }, t('Criar carteira nova'));
  const have = h('button', { class: 'choice-alt', type: 'button', onclick: () => {
    picker.hidden = true; chooser.classList.add('hidden'); panel.classList.remove('hidden'); boxes[0].focus();
  } }, t('Já tenho uma carteira'));
  chooser.append(create, have);
  if (oldNetworkWallet()) chooser.append(h('p', { class: 'net-reset-note' },
    t('A rede oficial começou. Carteiras da rede de testes não valem aqui: crie uma nova e guarde o cartão de backup outra vez.')));
  if (keepTip) chooser.append(keepTip);

  // Restaurar: uma caixa por palavra.
  const boxes = [];
  const grid = h('div', { class: 'word-grid', dir: 'ltr' });
  const msg = h('p', { class: 'word-msg', role: 'status' }, '');
  const confirm = h('button', { class: 'choice-main', type: 'button', disabled: true, onclick: () => action(confirm, () => restoreWallet(boxes.map((b) => clean(b.value)).join(' ')), (error) => {
    msg.classList.add('bad');
    if (!/checksum/i.test(error.message)) {
      msg.textContent = /^Palavra inválida:/i.test(error.message) ? t('Alguma palavra da frase é inválida. Confira seu cartão.')
        : t('Não foi possível restaurar a carteira. Confira o cartão e tente novamente.');
      return;
    }
    msg.textContent = t('As palavras existem, mas não formam a sua carteira. Procurando a palavra errada…');
    void suggestFix();
  }) }, t('Restaurar carteira'));
  // Checksum falhou: acha a letra trocada ou as duas palavras invertidas e mostra onde está.
  async function suggestFix() {
    const fixes = await findPhraseFixes(boxes.map((b) => clean(b.value)).join(' '));
    for (const b of boxes) b.parentElement.classList.remove('suspect');
    if (fixes.length !== 1) {
      msg.textContent = t('As palavras existem, mas não formam a sua carteira. Confira cada caixa com o mesmo número do cartão, letra por letra.');
      return;
    }
    const f = fixes[0], n = f.index + 1;
    const apply = h('button', { class: 'link', type: 'button', onclick: () => {
      if (f.kind === 'letra') boxes[f.index].value = f.to;
      else { boxes[f.index].value = f.to; boxes[f.index + 1].value = f.from; }
      for (const b of boxes) b.parentElement.classList.remove('suspect');
      refresh();
    } }, t('Corrigir'));
    if (f.kind === 'letra') {
      boxes[f.index].parentElement.classList.add('suspect');
      // Mostra a letra que muda em destaque, para a pessoa enxergar a diferença.
      const k = [...f.from].findIndex((c, j) => c !== f.to[j]);
      const mark = (w) => h('b', { class: 'mono', dir: 'ltr', translate: 'no' },
        w.slice(0, k), h('u', { style: 'color:#f0d28f' }, w[k].toUpperCase()), w.slice(k + 1));
      msg.replaceChildren(...messageParts('A palavra {word} pode ter uma letra trocada. Você digitou {from}. Uma correção possível é {to} (letra {letter}: {old} → {next}). Confira no cartão. ',
        { word: n, from: mark(f.from), to: mark(f.to), letter: k + 1,
          old: h('bdi', { translate: 'no' }, f.from[k].toUpperCase()), next: h('bdi', { translate: 'no' }, f.to[k].toUpperCase()) }), apply);
    } else {
      boxes[f.index].parentElement.classList.add('suspect'); boxes[f.index + 1].parentElement.classList.add('suspect');
      msg.replaceChildren(t('As palavras {first} e {second} parecem estar invertidas. Confira no cartão. ', { first: n, second: n + 1 }), apply);
    }
  }
  const refresh = () => {
    let filled = 0, wrong = 0;
    for (const b of boxes) {
      const v = clean(b.value);
      b.parentElement.classList.toggle('ok', isWord(v));
      b.parentElement.classList.toggle('bad', v.length === WORD_LETTERS && !isWord(v));
      if (isWord(v)) filled++; else if (v.length === WORD_LETTERS) wrong++;
    }
    confirm.disabled = filled !== WORD_COUNT;
    msg.classList.toggle('bad', wrong > 0);
    msg.textContent = wrong ? t('Alguma palavra está diferente do cartão. Confira as marcadas em vermelho.')
      : filled === WORD_COUNT ? t('Tudo certo. Toque em restaurar.')
      : t('{filled} de {total} palavras', { filled, total: WORD_COUNT });
  };
  // Lê a caixa sem mexer nela: maiúscula, acento e espaço solto não importam.
  const clean = (v) => phraseWords(v).join('');
  const spread = (from, text) => {
    const words = phraseWords(text);
    if (!words.length) { boxes[from].value = ''; return; }
    let i = from;
    for (const w of words) { if (i >= WORD_COUNT) break; boxes[i++].value = w; }
    const next = boxes.findIndex((b, k) => k >= from && b.value.length < WORD_LETTERS);
    (boxes[next >= 0 ? next : Math.min(i, WORD_COUNT) - 1]).focus();
  };
  for (let i = 0; i < WORD_COUNT; i++) {
    const box = h('input', { class: 'mono', dir: 'ltr', translate: 'no', inputmode: 'text', autocomplete: 'off', autocapitalize: 'none',
      autocorrect: 'off', spellcheck: 'false', 'aria-label': t('Palavra {word}', { word: i + 1 }) });
    box.addEventListener('input', (e) => {
      // No iPhone, reescrever o texto da caixa enquanto o teclado ainda está compondo a palavra
      // (sugestões, maiúscula automática) pode duplicar ou mover letras. Só mexe quando precisa:
      // texto colado, separador digitado ou mais de 5 letras.
      if (e.isComposing) return;
      const v = box.value;
      if (/^[A-Za-zÀ-ÿ]{0,5}$/.test(v)) {
        if (clean(v).length === WORD_LETTERS && i + 1 < WORD_COUNT && !boxes[i + 1].value) boxes[i + 1].focus();
      } else spread(i, v);
      refresh();
    });
    box.addEventListener('compositionend', () => { if (!/^[A-Za-zÀ-ÿ]{0,5}$/.test(box.value)) spread(i, box.value); refresh(); });
    box.addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text'); if (t) { e.preventDefault(); spread(i, t); refresh(); } });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && i > 0) { e.preventDefault(); boxes[i - 1].focus(); }
      if (e.key === ' ' || e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        if (e.key === 'Enter' && !confirm.disabled) { confirm.click(); return; }
        // A caixa vazia é a que acabou de receber o foco sozinha (a palavra anterior completou 5 letras):
        // o espaço só confirma a palavra, não pula outra caixa.
        if (box.value && i + 1 < WORD_COUNT) boxes[i + 1].focus();
      }
    });
    boxes.push(box);
    grid.append(h('label', { class: 'word-box' }, h('b', {}, String(i + 1)), box));
  }
  const panel = h('div', { class: 'restore-panel hidden' },
    h('h2', {}, t('Digite as {count} palavras do seu cartão de backup', { count: WORD_COUNT })),
    h('p', { class: 'word-hint' }, t('Uma palavra em cada caixa, na ordem do cartão. Cada palavra tem 5 letras. Pode digitar sem espaço, ou colar a frase inteira na primeira caixa: o app separa sozinho.')),
    grid, msg, confirm,
    h('button', { class: 'link', type: 'button', onclick: () => {
      panel.classList.add('hidden'); chooser.classList.remove('hidden'); picker.hidden = false; have.focus();
    } }, t('voltar')));
  refresh();
  chooser.append(h('a', { class: 'link device-link', href: '#aparelho', onclick: () => setTimeout(() => location.reload(), 0) }, t('testar este aparelho')));
  chooser.append(h('a', { class: 'link device-link', href: '#mercado', onclick: () => setTimeout(() => location.reload(), 0) }, t('Mercado P2P')));
  root.append(picker, ...brand, chooser, panel, officialFooter());
  return root;
}

/** No iPhone, fora da Tela de Início, o Safari pode apagar os dados do site. */
function storageTip() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  if (!ios || installed) return null;
  return h('p', { class: 'keep-tip' }, t('No iPhone, para a carteira não sumir: toque em Compartilhar e depois em "Adicionar à Tela de Início", e abra o Blokun por lá.'));
}

// ================================================================= ENVIAR

const STAGE_BUSY = new Set(['prepare', 'discover', 'pairing', 'announce', 'send', 'listen', 'payment', 'repair', 'validate', 'ack', 'receipt-wait', 'receipt-return']);
const STAGE_PROGRESS = {
  prepare: 14, discover: 26, pairing: 38, announce: 38, manual: 34, retry: 24,
  amount: 58, payment: 64, choice: 60,
  send: 78, repair: 80, validate: 84, listen: 88, ack: 92, 'receipt-wait': 95, 'receipt-return': 100,
};
const STAGE_GUIDE = {
  prepare: 'Preparando sinal…',
  discover: 'Aproxime o outro aparelho',
  pairing: 'Mantenha os aparelhos próximos',
  announce: 'Transmitindo sua carteira',
  amount: 'Digite o valor para continuar',
  send: 'Mantenha próximo até concluir',
  listen: 'Aguardando confirmação',
  payment: 'Conectado · aguardando valor',
  repair: 'Ajustando sinal automaticamente',
  validate: 'Verificando autenticidade',
  ack: 'Enviando recibo de confirmação',
  'receipt-wait': 'Finalizando confirmação',
  'receipt-return': 'Transferência confirmada',
  retry: 'Toque abaixo para tentar novamente',
};
function conversationStage(root){
  const isSend = root.classList.contains('product-send');
  const railFill = h('i', { class: 'stage-rail-fill' });
  const rail = h('div', { class: 'stage-rail', 'aria-hidden': 'true' }, railFill);
  const heading = h('h2', { class: 'conversation-title', role: 'status', 'aria-live': 'polite' });
  const note = h('p', { class: 'conversation-note' });
  const content = h('div', { class: 'conversation-content' });
  const extra = h('div', { class: 'conversation-extra' });
  root.replaceChildren(rail, heading, note, content, extra);
  const mount = (...panels) => { content.replaceChildren(...panels); };
  const show = (stage, title, description, panel) => {
    diag('phase', { role: isSend ? 'send' : 'receive', phase: stage, online: navigator.onLine });
    root.dataset.phase = stage;
    heading.textContent = t(title);
    const busy = STAGE_BUSY.has(stage);
    root.classList.toggle('stage-is-busy', busy);
    root.classList.toggle('stage-is-retry', stage === 'retry');
    const pct = STAGE_PROGRESS[stage] || 0;
    rail.hidden = stage === 'internet' || !pct;
    railFill.style.width = `${pct}%`;
    note.textContent = t(description || STAGE_GUIDE[stage] || '');
    for (const el of content.children) el.hidden = el !== panel;
  };
  return { mount, show, extra };
}

function outgoingSignal(){const wave=emissionWave();return {...wave,el:h('div',{class:'link-pulse spectrum-wrap emission-panel pure-wave'},wave.canvas)};}
function quickAudio(){return !transportLab();}
function directAudio(){return transportLab()?.direct === true;}
function directFull(){return directAudio()&&fullOfdmEnabled();}
const audioGuard = () => new Promise(resolve => setTimeout(resolve, 500));
const SOUND_START_DELAY = 2000;
const SOUND_RECEIPT_ECHO_DELAY = 2100;
const SOUND_RECEIPT_RETRY_DELAY = 5000;
const SOUND_RECEIPT_WAIT = 17000;
function channelChoice(onChoose){
 const options=[['mic',t('Som'),'sound'],['cam','QR','light'],['file',t('Gravação'),'file'],['text',t('Texto'),'text'],['radio',t('Rádio'),'radio']];
 return h('div',{class:'channel-choice',role:'group','aria-label':t('Meios de conexão')},...options.map(([mode,label,icon])=>h('button',{class:'material-command channel-choice-symbol',type:'button',title:t(label),'aria-label':t(label),'data-channel':mode,onclick:()=>mode==='radio'?go('radio'):onChoose(mode)},materialIcon(icon,42))));
}
function paymentMethods(online) {
  return h('div', { class: 'payment-methods' }, online);
}
function paymentRecord(ctx, record) {
  ctx.transferRecord = record;
  go('transacao');
}
function changeChannel(onChoose){return h('button',{class:'material-command channel-shortcut',title:t('Trocar meio de conexão'),'aria-label':t('Trocar meio de conexão'),onclick:onChoose},svgIcon('chain',26));}
function retrySound(onRetry){return h('button',{class:'material-command channel-shortcut',title:t('Tentar novamente'),'aria-label':t('Tentar novamente'),hidden:true,onclick:onRetry},materialIcon('retry',27));}

export function radioTab(ctx, refresh, cleanup) {
  return radioStation(ctx, cleanup, { fee: FEE, authorize: title => askPin(ctx.wallet, title, cleanup), openRecord: () => go('transacao') });
}

export function sendTab(ctx, refresh, cleanup) {
  const { chain, wallet } = ctx;
  if (!wallet.ready) return needWallet();
  let dest = null, destLoc = null, destOrigin=null,destFast=false, receiptSession=null, closed=false, epoch=0,pairPlayer=null,pairReady=Promise.resolve(),discoveryRx=null,stopDiscovery=null;
  cleanup.add(()=>{closed=true;epoch++;pairPlayer?.stop();});
  const root = h('div', { class: 'screen flow product-send conversation-flow' });
  const labels = [t('Destino'), t('Valor'), t('Entrega')];

  const onlineCleanup = new Set();
  const stopOnline = () => { for (const stop of onlineCleanup) stop(); onlineCleanup.clear(); };
  cleanup.add(stopOnline);
  const chooseDest = () => {
    epoch++; stopDiscovery?.(); discoveryRx?.destroy(); pairPlayer?.stop(); stopOnline();
    delete root.dataset.keepTransfer; delete root.dataset.linkPhase;
    const stage = conversationStage(root);
    const online = internetSend(ctx, onlineCleanup, { fee: FEE,
      authorize: title => askPin(wallet, title, onlineCleanup), openRecord: record => paymentRecord(ctx, record) });
    const panel = paymentMethods(online, stepDest);
    stage.mount(panel); stage.show('internet', t('Enviar'), '', panel);
    const pending = pendingSends();
    if (pending) stage.extra.append(h('details', { class: 'conversation-pending' }, h('summary', {}, t('Pagamentos anteriores')), pending));
  };
  const stepDest=(channel='mic', retryNonce=null)=>{
    stopOnline();
    const startAt = performance.now() + SOUND_START_DELAY;
    destFast=false;receiptSession=null;
    if(channel==='mic')void unlockSound();
    delete root.dataset.keepTransfer;const token=++epoch;let paired=false,link,player=null,playing=false,discoveryTimer=null,probeTimer=null;stopDiscovery?.();discoveryRx?.destroy();pairPlayer?.stop();pairPlayer=null;pairReady=Promise.resolve();
    // Uma nova tentativa pode recuperar a resposta já preparada pelo destinatário.
    const quick = channel === 'mic' && quickAudio(), nonce = quick ? retryNonce ?? randomBytes(8) : null;
    const stage=conversationStage(root),wave=outgoingSignal(),signal=wave.el,retry=quick?retrySound():h('button',{class:'cta',hidden:true},t('Tentar novamente'));
    const live=()=>!closed&&token===epoch&&!paired;
    const finish=(p,origin)=>{if(!live())return;paired=true;root.dataset.keepTransfer='true';clearTimeout(discoveryTimer);clearTimeout(probeTimer);dest=p.addrs[0];destLoc=p.locator?.length?p.locator:null;destOrigin=origin;link?.stop();rx.destroy();void stepValue();};
    const rx=makeReceiver({guided:true,initialMode:channel,hidePicker:true,discovery:quick||(channel==='mic'&&(!directAudio()||directFull())&&ofdmEnabled()),fullOfdm:quick||fullOfdmEnabled(),strictOfdm:quick,ignoreSound:()=>playing,
      onState:event=>{if(quick&&event==='error'&&probeTimer!==null)discoveryFailed();},
      onPacket:async(bytes,origin,profile)=>{
        if(!live())return;
        if (quick && origin === 'som') {
          if (profile !== 'ofdm-full' || readLink(bytes)) return;
          const p = decodePacket(bytes);
          if (p.type !== PKT.SESSION_OFFER || !bytesEqual(nonce, p.nonce)) return;
          receiptSession = { nonce, address: p.addrs[0], publicKey: p.publicKey };
          destFast = true;
          root.dataset.paymentCodec = 'ofdm-full';
          root.dataset.linkPhase = 'connected';
          root.dataset.ofdmReceived = 'true';
          pairReady = audioGuard();
          finish(p, origin);
          return;
        }
        if(origin==='som'&&!directAudio()&&readLink(bytes)){
          clearTimeout(probeTimer);link.receive(bytes,profile);
          if(profile?.startsWith('ofdm'))root.dataset.ofdmReceived='true';return;
        }
        if(readLink(bytes))return;
        const p=decodePacket(bytes);
        if(p.type!==PKT.RECEIVE)return;
        // QR/text and legacy audio remain usable. The new acoustic path requires READY.
        if(origin==='som'&&directAudio()){if(directFull()&&profile!=='ofdm-full'){toast(t('Sinal incompatível com este modo.'),'err');return;}destFast=directFull();root.dataset.paymentCodec=destFast?'ofdm-full':'fsk';if(destFast)root.dataset.ofdmReceived='true';pairReady=new Promise(resolve=>setTimeout(resolve,2500));}
        if(origin==='som'&&!directAudio()){link.stop();pairReady=(async()=>{await new Promise(r=>setTimeout(r,900));if(closed||token!==epoch)return;try{const p2=await playPacket(encodePair(p.addrs[0]),'normal',{volume:.8});if(closed||token!==epoch){p2.stop();return;}pairPlayer=p2;await p2.done;}catch{}})();}
        finish(p,origin);
      }});
    if(channel==='mic'&&!quick)link=new AcousticLink({role:'send',preferred:fullOfdmEnabled()?'ofdm-full':ofdmEnabled()?'ofdm':'normal',quality:()=>rx.quality(),
      emit:async(bytes,profile)=>{if(!live())return false;playing=true;try{const p=await playPacket(bytes,profile,{volume:.85,onWave:(pcm,sr)=>{if(live())wave.feed(pcm,sr);}});if(!live()){p.stop();return false;}player=p;return await p.done;}finally{wave.stop();playing=false;player=null;}},
      onState:(phase,detail)=>{if(!live())return;diag('link',{role:root.classList.contains('product-send')?'send':'receive',link:phase,codec:detail?.profile});root.dataset.linkPhase=phase;retry.hidden=phase!=='retry';const talk=['reply','accept'].includes(phase);stage.show(phase==='retry'?'retry':talk?'pairing':'discover',phase==='retry'?t('Não conectou'):talk?t('Respondendo ao sinal'):phase==='discover'?t('Procurando carteira'):t('Confirmando conexão'),phase==='retry'?(detail?.reason||t('Aproxime os aparelhos.')):t('Aproxime os aparelhos e mantenha o som ligado.'),talk?signal:rx.el);},
      onConnected:(p,profile)=>{destFast=profile==='ofdm-full'&&fullOfdmEnabled();root.dataset.paymentCodec=destFast?'ofdm-full':'fsk';pairReady=new Promise(resolve=>setTimeout(resolve,1200));finish(p,'som');}});
    const probe = async (attempt = 0) => {
      if (!live()) return;
      if (attempt === 2) {
        rx.pause(); retry.hidden = false;
        stage.show('retry', t('Som sem resposta'), '', rx.el);
        return;
      }
      playing = true;
      try {
        stage.show('pairing', t('Conectando'), '', signal);
        const sound = await playPacket(encodeSessionHello(nonce), 'ofdm-full', { strictOfdm: true, onWave: (pcm, rate) => live() && wave.feed(pcm, rate) });
        if (!live()) { sound.stop(); return; }
        player = sound;
        if (!await sound.done) { discoveryFailed(); return; }
      } finally { playing = false; wave.stop(); }
      if (!live()) return;
      stage.show('discover', t('Ouvindo resposta'), '', rx.el);
      probeTimer = setTimeout(() => void probe(attempt + 1).catch(discoveryFailed), 4000);
    };
    const discoveryFailed = () => { if (live()) { rx.pause(); retry.hidden = false; stage.show('retry', t('Som interrompido'), '', rx.el); } };
    retry.onclick=()=>{if(link&&live()&&!link.closed){void rx.startListening().then(ok=>{if(ok&&live()){retry.hidden=true;link.retry();}});}else stepDest(channel,nonce);};
    discoveryRx=rx;stopDiscovery=()=>{clearTimeout(discoveryTimer);clearTimeout(probeTimer);link?.stop();player?.stop();wave.stop();rx.destroy();};cleanup.add(stopDiscovery);stage.mount(rx.el,signal);stage.show(channel==='mic'?'discover':'manual',channel==='mic'?t('Procurando carteira'):channel==='cam'?t('Aponte para o QR'):t('Ler destino'),channel==='mic'&&!quick?t('Aproxime o aparelho que vai receber.'):channel==='cam'?t('Leia o QR de recebimento no outro aparelho.'):'',rx.el);stage.extra.append(retry,changeChannel(chooseDest));
    const pending=pendingSends();if(pending)stage.extra.append(h('details',{class:'conversation-pending'},h('summary',{},t('Pagamentos anteriores')),pending));
    if(channel!=='mic')return;
    discoveryTimer=setTimeout(()=>{if(live()){epoch++;link?.stop();player?.stop();rx.pause();retry.hidden=false;stage.show('retry',t('Carteira não detectada'),t('Aproxime os aparelhos e tente novamente.'),rx.el);}},120000);
    void rx.startListening().then(ok=>{if(!live())return;if(ok&&quick)probeTimer=setTimeout(()=>void probe().catch(discoveryFailed),Math.max(0,startAt-performance.now()));else if(!ok){retry.hidden=false;stage.show('retry',t('Ative o microfone'),'',rx.el);}});
  };

  const stepValue = async () => {
    const bal = wallet.balance(chain);
    const avail = bal.spendable + bal.incoming;
    const token=epoch;
    const destText = await addressToText(dest);
    if(closed||token!==epoch)return;
    const shared=v=>paymentFunding(chain,wallet,destLoc,v+FEE)?.keys||null;
    let authorizing=false,signed=false;
    const input = h('input', { class: 'amount', dir: 'ltr', inputmode: 'decimal', placeholder: paymentPlaceholder(), autocomplete: 'off' });
    const sign = h('button', { class: 'cta reveal' }, svgIcon('shield', 18), t('Enviar'));
    sign.setAttribute('aria-label',t('assinar'));
    const after = h('div', { class: 'meta' });
    const read = () => { try { return parsePaymentInput(input.value || '0'); } catch { return -1; } };
    const upd = () => {
      const v = read();
      const ok = v > 0 && v + FEE <= avail;
      sign.classList.toggle('shown', ok); // o botão só aparece quando há o que assinar
      after.textContent = v > 0 && !ok ? t('você tem {amount} BLUN', { amount: formatPaymentAmount(avail) }) : v > 0 ? t('sobra {amount} BLUN', { amount: formatPaymentAmount(Math.max(0, avail - v - FEE)) }) : t('você tem {amount} BLUN', { amount: formatPaymentAmount(avail) });
    };
    input.oninput = upd;
    const quick = (v, label) => h('button', { class: 'pill-b', onclick: () => { input.value = formatPaymentInput(v); upd(); } }, label || formatPaymentAmount(v));
    sign.onclick = async () => {
      const v = read();
      if (closed||authorizing||signed||!(v > 0 && v + FEE <= avail)) return;
      authorizing=true;sign.disabled=true;
      const release = destOrigin === 'som' ? retainAudio() : null;
      if (release) void unlockSound();
      try{
        if (!(await askPin(wallet, t('Enviar {amount} BLUN', { amount: formatPaymentAmount(v) }),cleanup))||closed||token!==epoch)return;
        sign.classList.add('busy'); sign.replaceChildren(h('i', { class: 'spinner' }), t('assinando'));
        const { bytes, txidHex } = await wallet.pay(chain, dest, v, FEE,{eligibleKeys:shared(v)});
        signed=true;
        const saved=wallet.state.sent.find(x=>x.txidHex===txidHex);if(saved&&destLoc){saved.locator=destLoc.map(toHex);wallet.save();}
        const result=await chain.addTx(bytes);
        if(!['aceita','duplicada','confirmada'].includes(result.status))throw Error(result.reason||t('Pagamento assinado ainda não aceito'));
        if(!closed)transmit(bytes, v, txidHex, destOrigin==='som',destOrigin,destFast,receiptSession);
      } catch (e) { toast(e.message, 'err'); sign.classList.remove('busy'); sign.replaceChildren(svgIcon('shield', 18), signed?t('Pagamento assinado'):t('assinar')); }finally{release?.();authorizing=false;sign.disabled=signed;}
    };
    upd();
    const stage=conversationStage(root);
    const panel=h('div', { class: 'center-panel' },
        h('div', { class: 'amount-wrap' }, input, h('span', {}, 'BLUN')),
        h('div', { class: 'pills' }, ...[5, 10].map((x) => x * COIN).filter((x) => x + FEE <= avail).map((x) => quick(x)), avail > FEE ? quick(avail - FEE, t('tudo')) : null),
        after,
        sign,
        h('div', { class: 'dest' }, t('para '), h('code', { title: destText }, shortHex(destText, 6)), h('button', { class: 'link', onclick: () => { if(!authorizing&&!signed){dest = null; chooseDest();} } }, 'trocar')));
    stage.mount(panel);stage.show('amount',t('Carteira detectada'),t('Quanto deseja enviar?'),panel);
    input.focus();
  };

  const transmit=(bytes,value,txidHex,automatic=false,origin=null,fast=false,session=null)=>{
    root.dataset.keepTransfer='true';
    const {packet,proof}=paymentEnvelope(chain,destLoc,txidHex,bytes);
    const soundPacket=session?acousticPayment(chain,txidHex,bytes):packet;
    const allowSound = !!session || !quickAudio();
    diag('session',{role:'send',kind:'payment',bytes:soundPacket.length,proofBlocks:session?0:proof.blocks.length,chainHeight:chain.height,codec:fast?'ofdm-full':'fsk'});const amount=formatPaymentAmount(value)+' LMN';
    const stage=conversationStage(root);
    let ended=false,arrived=false,waitTimer=null,absoluteTimer=null,starting=false,tx,ackRx,allowLong=false,autoRetried=false,echoPlayer=null,echoTimer=null;
    const endMedia=()=>{clearTimeout(waitTimer);clearTimeout(absoluteTimer);clearTimeout(echoTimer);waitTimer=null;absoluteTimer=null;echoPlayer?.stop();tx?.pause();ackRx?.pause();};
    const record=(receipt)=>{if(ended||closed)return;ended=true;endMedia();tx.destroy();ackRx.destroy();ctx.transferRecord={txid:txidHex,value,kind:'enviado',receipt,channel:session?'som':undefined};go('transacao');};
    const retry=h('button',{class:'cta',hidden:true,onclick:()=>{void unlockSound();void start(allowLong);}},t('Reenviar mesmo pagamento'));
    const native=h('button',{class:'link',hidden:true,onclick:()=>{tx.useNative();fast=false;void start(false);}},t('Tentar som compatível'));
    const qr=h('button',{class:'link',onclick:()=>{endMedia();tx.selectQR();stage.show('manual',t('Mostre o QR'),t('O outro aparelho deve escolher Receber por QR.'),tx.el);long.hidden=true;retry.hidden=true;}},t('Enviar por QR'));
    const long=h('button',{class:'link',hidden:true,onclick:()=>void start(true)},t('Enviar por som (mais lento)'));
    const view=h('button',{class:'link',onclick:()=>record(arrived?'signal':'unknown')},t('Ver registro'));
    const failure=(why)=>{if(ended||closed)return;endMedia();stage.show('retry',t('Entrega não confirmada'),session?t('Toque abaixo para reenviar por som.'):why,tx.el);retry.hidden=false;qr.hidden=!!session;view.hidden=false;native.hidden=!fast||!!session;long.hidden=!!session||tx.duration()<=45;};
    const wait = () => {
      if (ended || closed || arrived) return;
      stage.show('listen', t('Aguardando resposta'), amount, ackRx.el);
      clearTimeout(waitTimer);
      const short = session && fast && tx.duration() <= 4;
      waitTimer = setTimeout(() => {
        if (short && !autoRetried) {
          autoRetried = true;
          endMedia();
          tx.useFragments();
          void start();
        } else failure(t('Nenhum recibo chegou. Você pode reenviar o mesmo pagamento.'));
      }, short ? SOUND_RECEIPT_WAIT : session && fast ? 25000 : 70000);
    };
    tx=makeTransmitter(packet,{filename:'blokun-pagamento',guided:true,initialMode:origin==='texto'?'texto':origin==='luz'||!allowSound?'luz':'som',initialProfile:'rapido',fullTransport:fast,strictOfdm:!!session,allowSound,maxRepairs:2,soundPacket,fullFrameBytes:session?OFDM_FRAME_BYTES:360,onRequestSound:()=>void start(allowLong),
      onState:event=>{if(ended||closed||arrived)return;if(event==='sending'){clearTimeout(waitTimer);stage.show('send',t('Enviando pagamento'),amount,tx.el);}if(event==='sent')wait();if(event==='interrupted')failure(t('O som foi interrompido.'));},
      onMode:mode=>{endMedia();stage.show('manual',t('Entregar pagamento'),mode==='luz'?t('Mostre o QR ao destinatário.'):amount,tx.el);}});
    ackRx=makeReceiver({guided:true,discovery:fast,fullOfdm:fast,strictOfdm:!!session,ignoreSound:()=>tx.isPlaying(),onRepair:async frame=>{await new Promise(r=>setTimeout(r,1100));if(!ended&&!closed&&absoluteTimer)await tx.repair(frame);},onPacket:async ackBytes=>{
      if(ended||closed||arrived)return;
      try{const p=decodePacket(ackBytes);
        const allowed=session?p.type===PKT.SESSION_ACK:[PKT.ACK,PKT.PENDING_ACK].includes(p.type);
        if(!allowed||toHex(p.txid)!==txidHex||(session&&!await verifyReceipt(session,p))){diag('receipt',{role:'send',matched:false});return;}
        if(ended||closed||arrived)return;
        const pending=p.pending||p.type===PKT.PENDING_ACK;
        diag('receipt',{role:'send',matched:true,result:pending?'pending':'signal'});
        arrived=true;
        if (!session) { record(pending?'pending-signal':'signal'); return; }
        const receipt = pending ? 'pending-session' : 'validated-session';
        clearTimeout(waitTimer);
        clearTimeout(absoluteTimer);
        stage.show('receipt-return', t('Recibo validado'), amount, ackRx.el);
        // The first copy can decode while the recipient is still playing the second.
        echoTimer = setTimeout(async () => {
          echoTimer = setTimeout(() => record(receipt), 4500);
          try {
            const player = await playPacket(encodeSessionAckSeen(p.signature), 'ofdm-full', { strictOfdm: true, volume: .8 });
            if (ended || closed) { player.stop(); return; }
            echoPlayer = player;
            await player.done;
          } catch { /* The signed receipt is already validated. */ }
          finally { record(receipt); }
        }, SOUND_RECEIPT_ECHO_DELAY);
      }catch{}
    }});
    const start=async(extended=false)=>{
      if(ended||closed||arrived||starting||tx.isPlaying())return;
      if(tx.mode()!=='som'){failure(t('Escolha Som em Outros meios para reenviar.'));return;}
      if(session&&tx.duration()>45){
        // Pagamento grande demais para som: avisa o outro aparelho por som (1 s) para abrir a câmera QR automaticamente.
        endMedia();
        stage.show('send',t('Mudando para QR Code'),t('Avisando o outro aparelho para abrir a câmera…'),tx.el);
        try {
          const p = await playPacket(encodeSessionQR(session.nonce), 'ofdm-full', { strictOfdm: true, volume: .85 });
          if (!ended && !closed) await p.done;
        } catch { /* mesmo sem áudio, mostra o QR */ }
        if (ended || closed) return;
        tx.selectQR();
        stage.show('manual',t('Mostre o QR Code'),t('O outro aparelho abriu a câmera. Aproxime para concluir.'),tx.el);
        retry.hidden=true;qr.hidden=true;view.hidden=false;
        // Mantém o microfone ouvindo o recibo sonoro (SESSION_ACK) que o receptor envia ao terminar de ler o QR.
        void ackRx.startListening();
        return;
      } else if(!extended&&tx.duration()>45){
        endMedia();stage.show('choice',t('Pagamento com blocos adicionais'),'Áudio estimado: '+fmtDuration(tx.duration())+'. Use QR para agilizar ou autorize o áudio longo.',tx.el);retry.hidden=true;long.hidden=false;qr.hidden=false;view.hidden=false;return;
      }
      allowLong=extended;starting=true;clearTimeout(absoluteTimer);native.hidden=true;retry.hidden=true;long.hidden=true;qr.hidden=true;view.hidden=true;
      try{await pairReady;if(ended||closed)return;const listening=await ackRx.startListening();if(ended||closed)return;
        if(!listening){failure(t('Ative o microfone para receber o retorno.'));return;}
        absoluteTimer=setTimeout(()=>failure(t('Tempo máximo da tentativa atingido.')),Math.min(600000,Math.max(120000,(tx.duration()*2+100)*1000)));
        const ok=await tx.startSound();if(!ok&&!ended&&!closed)failure(t('Não foi possível concluir a emissão.'));
      }finally{starting=false;}
    };
    stage.mount(tx.el,ackRx.el);stage.extra.append(qr,retry,view);
    if(!quickAudio())stage.extra.append(long,native);
    if(!session&&!proof.complete)stage.extra.append(h('p',{class:'conversation-warning'},t('O destino pode precisar de mais blocos no Scan.')));
    if(automatic){qr.hidden=true;view.hidden=true;stage.show('send',t('Preparando envio'),amount,tx.el);void start();}else{const isQR=tx.mode()==='luz';qr.hidden=isQR;stage.show('manual',isQR?t('Mostre o QR Code'):t('Entregar pagamento'),isQR?`${amount} · Peça para o outro aparelho ler este QR.`:amount,tx.el);long.hidden=tx.mode()!=='som';}
    cleanup.add(()=>{ended=true;endMedia();tx.destroy();ackRx.destroy();});
  };

  // pagamentos assinados que ainda não confirmaram: dá para entregar de novo
  const pendingSends = () => {
    const sent = wallet.state.sent.filter((s) => chain.mempool.has(s.txidHex)||chain.txLoc.has(s.txidHex)).slice(0, 3);
    if (!sent.length) return '';
    return h('div', { class: 'ledger-mini' }, h('p', { class: 'whisper' }, t('Reentregar pagamentos assinados (sem assinar novamente)')), ...sent.map((s) =>
      h('div', { class: 'lm-row' }, h('b', {}, `−${formatPaymentAmount(s.amount)}`), h('span', {}, fmtTime(s.t)),
        h('button', { class: 'link', onclick: () => {epoch++;stopOnline();stopDiscovery?.();discoveryRx?.destroy();destLoc=s.locator?.map(fromHexStr)||null;transmit(fromBase64(s.bytes), s.amount, s.txidHex,false);} }, t('entregar de novo')))));
  };

  chooseDest();
  return root;
}

// ================================================================= RECEBER
// Uma tela só: o QR do seu código e, embaixo, a câmera já esperando o pagamento. Tela com
// tela com quem paga, o pagamento chega sozinho. Depois, o "recebido" volta pela luz.

export function receiveTab(ctx, refresh, cleanup) {
  const { chain, wallet } = ctx;
  if (!wallet.ready) return needWallet();
  const root = h('div', { class: 'screen flow product-receive conversation-flow' });
  let stage=null;
  const seen = new Set();
  let codeTx = null, rx = null, eye = null, ackTx = null, done = false, closed=false, generation=0, processing=0,announceTimer=null,announceAddress=null,paired=false,link=null,linkPlayer=null,linkPlaying=false,receiveTimer=null,receiveAbsolute=null;
  let receiptSession = null, onReceiptReturn = null;
  cleanup.add(()=>{closed=true;generation++;});
  const stopAll = () => { clearTimeout(receiveTimer);clearTimeout(receiveAbsolute);link?.stop();link=null;linkPlayer?.stop();linkPlayer=null;linkPlaying=false;receiptSession=null;onReceiptReturn=null;clearTimeout(announceTimer);announceTimer=null;announceAddress=null;paired=false;root.dataset.peerDetected='false';codeTx?.destroy(); codeTx = null; rx?.destroy(); rx = null; eye?.stop(); eye = null; ackTx?.destroy(); ackTx = null; };
  cleanup.add(stopAll);

  const accept = async (bytes, origin, profile) => {
    if(done||closed||(origin==='som'&&(codeTx?.isPlaying()||linkPlaying)))return;
    if(origin==='som'&&link?.receive(bytes,profile)){if(profile?.startsWith('ofdm'))root.dataset.ofdmReceived='true';return;}
    if(readLink(bytes))return;
    if(origin==='som'){
      const p=decodePacket(bytes);
      if(p.type===PKT.PAIR){if(announceAddress&&toHex(p.addr)===toHex(announceAddress)){paired=true;root.dataset.keepTransfer='true';root.dataset.peerDetected='true';clearTimeout(announceTimer);announceTimer=null;if(stage&&rx)stage.show('payment',t('Conectado'),t('Aguardando pagamento'),rx.el);}return;}
      if(p.type===PKT.PAYMENT||p.type===PKT.TX){link?.stop();paired=true;root.dataset.peerDetected='true';clearTimeout(announceTimer);announceTimer=null;if(stage&&rx)stage.show('validate',t('Validando pagamento'),'',rx.el);}
    }
    const token=generation, session=receiptSession;
    processing++;let r;try{r=await handlePacket(ctx,bytes,origin,{retainFor:id=>wallet.isMine(id),expectedAddress:session?.address});diag('validation',{role:'receive',origin,codec:profile,result:r.status,chainHeight:chain.height});}catch(e){if(token===generation&&rx)stage.show('payment',t('Pagamento ainda não registrado'),e.message,rx.el);diag('validation',{role:'receive',result:'invalid'});throw e;}finally{processing--;}
    if(closed||done||token!==generation)return;
    if (r.kind === 'code') { toast(t('código de recebimento detectado · use Enviar no outro aparelho'), 'info'); return; }
    if (r.kind === 'blocks') { toast(`blocos: ${Object.entries(r.counts).map(([k, v]) => `${v} ${k}`).join(' · ')}`, 'ok'); return; }
    if (r.kind !== 'tx') return;
    const key = `${r.txidHex}:${r.status}`;
    if (seen.has(key)) return; // a câmera lê o mesmo pagamento várias vezes
    seen.add(key);
    let mine = 0;
    for (const o of r.outputs || []) if (wallet.isMine(toHex(o.addr))) mine += o.value;
    if (mine && (r.status === 'aceita' || r.status === 'duplicada' || r.status === 'confirmada')) { success(mine, r.txidHex,origin==='som',profile==='ofdm-full',false,session); return; }
    if (mine && r.status === 'pendente' && r.stored) { success(mine,r.txidHex,origin==='som',profile==='ofdm-full',true,session); return; }
    const why = {
      aceita: t('pagamento válido, mas não é para esta carteira'),
      pendente: t('A validação ainda precisa dos dados de origem.'),
      conflito: t('recusado: essas moedas já foram gastas (gasto duplo)'),
    }[r.status] || `recusado: ${r.reason || r.status}`;
    if(stage&&rx)stage.show('payment',t('Pagamento ainda não aceito'),why,rx.el);
    toast(why, r.status === 'pendente' ? 'info' : 'err', 7000);
  };

  const onlineCleanup = new Set();
  const stopOnline = () => { for (const stop of onlineCleanup) stop(); onlineCleanup.clear(); };
  cleanup.add(stopOnline);
  const chooseReceive = () => {
    generation++; stopAll(); stopOnline();
    delete root.dataset.keepTransfer; delete root.dataset.linkPhase;
    stage = conversationStage(root);
    const panel = paymentMethods(internetReceive(ctx, onlineCleanup, record => paymentRecord(ctx, record)), mode => {
      stopOnline();
      void (mode === 'mic' ? stepWait() : stepManual(mode)).catch(e => { if (!closed) toast(e.message, 'err'); });
    });
    stage.mount(panel); stage.show('internet', t('Receber'), '', panel);
  };
  const stepQuick = async () => {
    const startAt = performance.now() + SOUND_START_DELAY;
    void unlockSound();
    stopAll();
    const token = ++generation;
    const live = () => !closed && !done && token === generation;
    stage = conversationStage(root);
    const wave = outgoingSignal();
    const retry = retrySound(() => void stepQuick());
    const expire = () => {
      if (!live()) return;
      generation++;
      const panel = rx.el;
      stopAll();
      retry.hidden = false;
      stage.show('retry', t('Recebimento interrompido'), '', panel);
    };
    const arm = () => { clearTimeout(receiveTimer); receiveTimer = setTimeout(expire, 120000); };
    let address, keys;
    const answer = async packet => {
      if (!address || (receiptSession && !bytesEqual(packet.nonce, receiptSession.nonce))) return;
      const session = { ...keys, nonce: packet.nonce, address };
      receiptSession = session;
      root.dataset.keepTransfer = 'true';
      root.dataset.linkPhase = 'connected';
      arm();
      const hints = paymentLocator(chain);
      const locator = hints.length > 6 ? [...hints.slice(0, 4), hints[Math.floor(hints.length / 2)], hints.at(-1)] : hints;
      linkPlaying = true;
      try {
        await new Promise(resolve => setTimeout(resolve, Math.max(500, startAt - performance.now())));
        if (!live()) return;
        stage.show('announce', t('Conectando carteiras'), '', wave.el);
        const bytes = encodeSessionOffer(session.nonce, session.publicKey, address, locator);
        const player = await playPacket(bytes, 'ofdm-full', { strictOfdm: true, onWave: (pcm, rate) => live() && wave.feed(pcm, rate) });
        if (!live()) { player.stop(); return; }
        linkPlayer = player;
        await player.done;
      } catch {
        if (live()) expire();
      } finally {
        wave.stop();
        if (live()) {
          linkPlaying = false;
          linkPlayer = null;
          root.dataset.peerDetected = 'true';
          stage.show('payment', t('Aguardando pagamento'), '', rx.el);
        }
      }
    };
    rx = makeReceiver({ guided: true, hidePicker: true, discovery: true, fullOfdm: true, strictOfdm: true,
      autoRepair: true, maxRepairs: 2, ignoreSound: () => linkPlaying,
      onState: (event, progress) => {
        if (!live()) return;
        if (event === 'error') { expire(); return; }
        if (!receiptSession) return;
        if (event === 'fragment') { arm(); stage.show('payment', t('Recebendo pagamento'), Math.round(progress * 100) + '%', rx.el); }
        if (event === 'repair') stage.show('repair', t('Recuperando sinal'), '', rx.el);
      },
      onPacket: async (bytes, origin, profile) => {
        if (closed || token !== generation || origin !== 'som' || profile !== 'ofdm-full' || readLink(bytes)) return;
        const packet = decodePacket(bytes);
        if (done) { if (packet.type === PKT.SESSION_ACK_SEEN) onReceiptReturn?.(packet.tag); return; }
        if (packet.type === PKT.SESSION_HELLO) await answer(packet);
        if (packet.type === PKT.SESSION_QR && receiptSession && bytesEqual(packet.nonce, receiptSession.nonce)) {
          clearTimeout(receiveTimer);
          rx.destroy();
          rx = makeReceiver({ guided: true, initialMode: 'cam', hidePicker: true, onPacket: (b, o, p) => live() && accept(b, o, p) });
          stage.mount(rx.el, wave.el);
          stage.show('payment', t('Aponte para o QR'), t('O pagador mudou para QR Code. Aponte a câmera para concluir.'), rx.el);
          return;
        }
        if (receiptSession && (packet.type === PKT.TX || packet.type === PKT.PAYMENT)) await accept(bytes, origin, profile);
      }
    });
    cleanup.add(wave.stop);
    stage.mount(rx.el, wave.el);
    stage.extra.append(retry, changeChannel(chooseReceive));
    stage.show('prepare', t('Preparando recebimento'), '', rx.el);
    const listening = rx.startListening();
    try {
      [address] = await wallet.receiveAddresses(chain, 1);
      keys = createReceiptKey();
      if (!await listening) { expire(); return; }
      if (!live()) return;
      arm();
      receiveAbsolute = setTimeout(expire, 300000);
      if (!receiptSession) stage.show('listen', t('Pronto para receber'), '', rx.el);
    } catch (error) {
      if (live()) { expire(); toast(error.message, 'err'); }
    }
  };
  const stepWait=async()=>{
    if(quickAudio())return stepQuick();
    if(directAudio())return stepDirect();
    void unlockSound();
    delete root.dataset.keepTransfer;stopAll();const token=++generation;stage=conversationStage(root);
    const live=()=>!closed&&!done&&token===generation;
    const wave=outgoingSignal(),signal=wave.el,retry=h('button',{class:'cta',hidden:true},t('Tentar novamente'));
    const expire=()=>{if(!live())return;generation++;clearTimeout(receiveTimer);clearTimeout(receiveAbsolute);link?.stop();linkPlayer?.stop();rx?.pause();retry.hidden=false;stage.show('retry',t('Recebimento interrompido'),t('Não chegou um pagamento válido. Tente novamente.'),rx.el);};
    const arm=(ms)=>{clearTimeout(receiveTimer);receiveTimer=setTimeout(expire,ms);};
    rx=makeReceiver({guided:true,hidePicker:true,discovery:ofdmEnabled(),fullOfdm:fullOfdmEnabled(),onPacket:accept,autoRepair:true,maxRepairs:2,ignoreSound:()=>linkPlaying||!!codeTx?.isPlaying(),
      onState:(event,progress)=>{if(!live()||!paired)return;if(event==='repair')stage.show('repair',t('Recuperando sinal'),'',rx.el);if(event==='fragment'){link?.stop();arm(90000);stage.show('payment',t('Recebendo pagamento'),Math.round(progress*100)+'%',rx.el);}}});
    stage.mount(rx.el);stage.show('prepare',t('Preparando recebimento'),'',rx.el);
    const listening=rx.startListening(),addrs=await wallet.receiveAddresses(chain,1),text=await addressToText(addrs[0]);if(!live())return;
    announceAddress=addrs[0].slice();
    codeTx=makeTransmitter(encodeReceiveCode(addrs,chain.locator(4)),{filename:'blokun-endereco',guided:true});
    link=new AcousticLink({role:'receive',preferred:fullOfdmEnabled()?'ofdm-full':ofdmEnabled()?'ofdm':'normal',address:addrs[0],locator:chain.locator(4),quality:()=>rx.quality(),
      emit:async(bytes,profile)=>{if(!live())return false;linkPlaying=true;try{const p=await playPacket(bytes,profile,{volume:.85,onWave:(pcm,sr)=>{if(live())wave.feed(pcm,sr);}});if(!live()){p.stop();return false;}linkPlayer=p;return await p.done;}finally{wave.stop();linkPlaying=false;linkPlayer=null;}},
      onState:(phase,detail)=>{if(!live())return;diag('link',{role:root.classList.contains('product-send')?'send':'receive',link:phase,codec:detail?.profile});root.dataset.linkPhase=phase;retry.hidden=phase!=='retry';root.dataset.peerDetected=String(phase==='connected');const talk=['announce','offer','ready'].includes(phase);stage.show(phase==='retry'?'retry':talk?'announce':phase==='connected'?'payment':'listen',phase==='retry'?t('Não conectou'):phase==='connected'?t('Conectado'):talk?t('Emitindo sinal'):t('Ouvindo resposta'),phase==='retry'?(detail?.reason||t('Aproxime os aparelhos.')):phase==='connected'?t('Aguardando pagamento'):'',talk?signal:rx.el);},
      onConnected:()=>{paired=true;root.dataset.keepTransfer='true';root.dataset.peerDetected='true';arm(120000);}});
    stage.mount(signal,rx.el,codeTx.el);stage.show('prepare',t('Preparando recebimento'),'',rx.el);
    retry.onclick=()=>{if(live()&&!link.closed&&!paired){void rx.startListening().then(ok=>{if(ok&&live()){retry.hidden=true;arm(120000);link.retry();}});}else void stepWait();};
    stage.extra.append(retry,changeChannel(chooseReceive));
    const ready=await listening;if(live()){if(ready){arm(120000);receiveAbsolute=setTimeout(expire,600000);link.start();}else{stage.show('prepare',t('Ative o microfone'),'',rx.el);retry.hidden=false;}}
  };

  // Explicit half-duplex baseline: one address emission per gesture, then listen.
  // No PROBE/REPLY/OFFER/ACCEPT/READY, no autonomous announcement loop.
  const stepDirect=async()=>{
    void unlockSound();stopAll();delete root.dataset.keepTransfer;
    const token=++generation;stage=conversationStage(root);
    const live=()=>!closed&&!done&&token===generation;
    const wave=outgoingSignal(),signal=wave.el;
    const announce=h('button',{class:'cta',hidden:true},t('Emitir endereço'));
    const retryListen=h('button',{class:'link',hidden:true},t('Ativar escuta'));
    let addressPacket=null,busy=false;
    const listen=async()=>{if(!live())return false;stage.show('prepare',t('Preparando recebimento'),'',rx.el);
      const ok=rx.isListening()||await rx.startListening();if(!live())return false;
      retryListen.hidden=ok;announce.hidden=!addressPacket;
      stage.show(ok?'payment':'retry',ok?t('Aguardando pagamento'):t('Ative o microfone'),'',rx.el);return ok;};
    rx=makeReceiver({guided:true,hidePicker:true,discovery:directFull(),fullOfdm:directFull(),onPacket:accept,autoRepair:true,maxRepairs:2,
      ignoreSound:()=>busy,onState:(event,progress)=>{if(!live())return;if(event==='fragment')stage.show('payment',t('Recebendo pagamento'),Math.round(progress*100)+'%',rx.el);if(event==='repair')stage.show('repair',t('Recuperando sinal'),'',rx.el);}});
    stage.mount(signal,rx.el);stage.show('prepare',t('Preparando recebimento'),'',rx.el);
    stage.extra.append(announce,retryListen,changeChannel(chooseReceive));
    cleanup.add(()=>wave.stop());retryListen.onclick=()=>void listen();
    announce.onclick=async()=>{if(!live()||busy||!addressPacket)return;
      busy=true;announce.hidden=true;retryListen.hidden=true;if(!directFull())rx.pause();stage.show('announce',t('Emitindo endereço'),'',signal);
      try{const p=await playPacket(addressPacket,directFull()?'ofdm-full':'normal',{volume:.8,onWave:(pcm,sr)=>{if(live())wave.feed(pcm,sr);}});
        if(!live()){p.stop();return;}linkPlayer=p;await p.done;
      }catch{if(live())toast(t('Não foi possível emitir o endereço'),'err');}
      finally{wave.stop();if(live()){busy=false;linkPlayer=null;await listen();}}
    };
    const listening=rx.startListening(),addrs=await wallet.receiveAddresses(chain,1);
    if(!live())return;announceAddress=addrs[0].slice();addressPacket=encodeReceiveCode(addrs,directFull()?paymentLocator(chain):chain.locator(4));
    const ready=await listening;if(!live())return;
    root.dataset.keepTransfer='true';root.dataset.linkPhase='direct';
    announce.hidden=false;retryListen.hidden=ready;
    stage.show('payment',t('Endereço pronto'),t('Emita quando o outro aparelho estiver escutando.'),rx.el);
  };

  const stepManual=async(mode)=>{
    generation++;stopAll();delete root.dataset.keepTransfer;const token=generation;
    stage=conversationStage(root);
    const live=()=>!closed&&!done&&token===generation;
    const panel=h('div',{class:'manual-channel-panel'});
    stage.mount(panel);stage.show('manual',t('Receber'),'',panel);stage.extra.append(changeChannel(chooseReceive));
    const addrs=await wallet.receiveAddresses(chain,1);if(!live())return;
    const text=await addressToText(addrs[0]);if(!live())return;
    const locator = paymentLocator(chain);
    // O código ocupa 26 + 8 bytes por hash, com até 110 bytes por quadro QR.
    if (mode === 'cam' && locator.length > 10) locator.splice(2, 1);
    codeTx=makeTransmitter(encodeReceiveCode(addrs,locator),{filename:'blokun-endereco',guided:true,initialMode:mode==='cam'?'luz':mode==='file'?'som':'texto'});
    const code=codeTx.el;code.querySelector('.channel-alternatives')?.remove();
    if(mode==='cam')stage.show('manual',t('Mostre seu QR'),t('Mostre este QR para quem vai pagar. Depois toque na câmera abaixo.'),panel);
    const scan=h('button',{class:'material-command channel-shortcut',title:mode==='cam'?t('Ler pagamento por QR'):mode==='file'?t('Ler gravação'):t('Colar pagamento'),'aria-label':mode==='cam'?t('Ler pagamento por QR'):mode==='file'?t('Ler gravação'):t('Colar pagamento')},materialIcon(mode==='cam'?'camera':mode==='file'?'file':'text',32));
    scan.onclick=()=>{
      if(!live())return;codeTx?.destroy();codeTx=null;rx?.destroy();
      rx=makeReceiver({guided:true,initialMode:mode,hidePicker:true,onPacket:(bytes,origin,profile)=>{if(live())return accept(bytes,origin,profile);}});
      if(mode==='cam')stage.show('payment',t('Aponte para o QR'),t('Leia o QR Code de pagamento no outro aparelho.'),panel);
      panel.replaceChildren(rx.el);
    };
    panel.replaceChildren(code,scan);
    if(mode!=='cam')panel.append(h('button',{class:'material-command channel-shortcut',title:t('Copiar endereço'),'aria-label':t('Copiar endereço'),onclick:()=>copyText(text)},svgIcon('copy',22)));
  };

  const receiveSoundReceipt = (value, txidHex, pending, session) => {
    clearTimeout(receiveTimer);
    clearTimeout(receiveAbsolute);
    stage = conversationStage(root);
    const wave = outgoingSignal();
    const title = pending ? t('Pagamento guardado') : t('Pagamento recebido');
    stage.mount(wave.el);
    stage.show('ack', title, t('Enviando recibo'), wave.el);
    let active = true, retryTimer;
    const stop = () => { active = false; clearTimeout(deadline); clearTimeout(retryTimer); wave.stop(); };
    const finish = receipt => {
      if (!active || closed) return;
      stop();
      stopAll();
      diag('receipt', { role: 'receive', result: receipt === 'heard' ? 'sent' : 'local' });
      ctx.transferRecord = { txid: txidHex, value, kind: 'recebido', receipt, channel: 'som' };
      go('transacao');
    };
    const deadline = setTimeout(() => finish('receipt-unanswered'), 24000);
    cleanup.add(stop);
    void (async () => {
      try {
        const ack = await signReceipt(session, fromHexStr(txidHex), pending);
        const tag = decodePacket(ack).signature.subarray(0, 16);
        onReceiptReturn = returned => { if (bytesEqual(returned, tag)) finish('heard'); };
        const send = async (retry) => {
          if (!active) return;
          linkPlaying = true;
          stage.show('ack', title, retry ? t('Reenviando recibo') : t('Enviando recibo'), wave.el);
          try {
            const player = await playPacket(ack, 'ofdm-full', { volume: .8, strictOfdm: true, repeat: 2, onWave: (pcm, rate) => active && wave.feed(pcm, rate) });
            if (!active) { player.stop(); return; }
            linkPlayer = player;
            await player.done;
          } catch { /* Leave room for another attempt if this playback fails. */ }
          if (!active) return;
          linkPlaying = false;
          linkPlayer = null;
          stage.show('receipt-wait', title, t('Aguardando retorno'), wave.el);
          retryTimer = setTimeout(() => {
            if (retry) finish('receipt-unanswered');
            else void send(true);
          }, SOUND_RECEIPT_RETRY_DELAY);
        };
        await audioGuard();
        await send(false);
      } catch { finish('receipt-unanswered'); }
    })();
  };

  const success=(value,txidHex,automatic=false,fast=false,pending=false,session=null)=>{
    if(closed||done)return;root.dataset.keepTransfer='true';done=true;
    if (session) { receiveSoundReceipt(value, txidHex, pending, session); return; }
    stopAll();
    stage=conversationStage(root);
    const finish=receipt=>{if(closed)return;diag('receipt',{role:'receive',result:receipt});ackTx?.destroy();ackTx=null;ctx.transferRecord={txid:txidHex,value,kind:'recebido',receipt:pending?'pending-local':receipt};go('transacao');};
    if(!automatic){finish('local');return;}
    const wave=outgoingSignal(),signal=wave.el;
    stage.mount(signal);stage.show('ack',pending?t('Pagamento guardado'):t('Pagamento recebido'),t('Enviando recibo'),signal);
    let player=null,cancelled=false;
    const timer=setTimeout(()=>{if(!closed&&!cancelled)finish('local');},10000);
    cleanup.add(()=>{cancelled=true;clearTimeout(timer);player?.stop();wave.stop();});
    void (async()=>{try{
      const ack=encodeAck(fromHexStr(txidHex),pending);
      await new Promise(r=>setTimeout(r,1000));if(closed||cancelled)return;
      player=await playPacket(ack,fast?'ofdm-full':'rapido',{volume:.8,onWave:(pcm,sr)=>{if(!closed&&!cancelled)wave.feed(pcm,sr);}});
      if(closed||cancelled){player.stop();return;}
      const ok=await player.done;if(!closed&&!cancelled){clearTimeout(timer);finish(ok?'sent':'local');}
    }catch{if(!closed&&!cancelled){clearTimeout(timer);finish('local');}}})();
  };

  chooseReceive();
  return root;
}

const fromHexStr = (hex) => Uint8Array.from(hex.match(/../g).map((x) => parseInt(x, 16)));

// ================================================================= MINERAR

let miner = null;
/** Um único minerador por aparelho (a aba Minerar e a confirmação automática usam o mesmo). */
export function getMiner(ctx) { return (miner = miner || new Miner(ctx.chain, ctx.wallet, {})); }
// ================================================================= CADEIA

export function chainTab(ctx, refresh, cleanup) {
  const { chain } = ctx;
  const detail = h('div', { class: 'chain-view' });
  const syncBox = h('div', { class: 'panel' });
  const list = h('div', { class: 'rows' });

  const renderList = () => {
    const rows = [];
    for (let hh = chain.height; hh >= Math.max(0, chain.height - 24); hh--) {
      const e = chain.entryAt(hh);
      const zeros = targetZeroBits(e.target);
      rows.push(h('button', { class: 'nrow', onclick: () => inspect(e) },
        h('span', { class: `dot ${hh === chain.height ? 'mine' : ''}` }),
        h('code', {}, hashView(e.hex.slice(0, 20))),
        h('b', {}, `#${n(hh)}`),
        h('span', {}, `${e.txs.length} tx`)));
    }
    list.replaceChildren(...rows);
  };

  const inspect = async (e) => {
    const block = (cls, head, rows) => h('div', { class: `block ${cls}` }, h('header', {}, head), h('dl', { class: 'facts' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
    const txBlocks = [];
    for (const item of e.txs) {
      const outs = await Promise.all(item.tx.outputs.map(async (o) => `${formatPaymentAmount(o.value)} → ${shortHex(await addressToText(o.addr), 6)}${ctx.wallet.isMine(toHex(o.addr)) ? t(' (você)') : ''}`));
      txBlocks.push(block('b-link', h('span', {}, h('i'), item.tx.coinbase ? t('coinbase · recompensa') : `transação · ${item.tx.inputs.length} entrada(s)`), [
        ['txid', `${item.txidHex.slice(0, 24)}…`],
        ...(item.tx.coinbase ? [['texto', textDecoder.decode(item.tx.coinbase.extra) || '—']] : [['assinaturas', `${item.tx.inputs.length} × W-OTS+ (304 B)`]]),
        [t('saídas'), h('span', {}, ...outs.map((o) => h('div', {}, o)))],
      ]));
    }
    const zeros = targetZeroBits(e.target);
    detail.replaceChildren(
      h('div', { class: 'verdict ok' }, svgIcon('shield', 18), `bloco #${n(e.height)} · validado neste aparelho · ${e.hex === chain.tipHex ? t('ponta da cadeia') : `${n(chain.height - e.height)} bloco(s) acima`}`),
      block('b-genesis', h('span', {}, h('i'), e.height === 0 ? t('bloco 0 · gênese') : `bloco ${n(e.height)}`), [
        ['hash', hashView(e.hex)],
        ['anterior', e.prevHex ? `${e.prevHex.slice(0, 24)}…` : '—'],
        ['alvo', `${zeros} bits zero`],
        ['nonce', toHex(e.header.nonce)],
        ['tempo', new Date(e.header.time * 1000).toLocaleString('pt-BR')],
        ['tamanho', `${n(e.bytes.length)} bytes`],
      ]),
      ...txBlocks);
    detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ---- internet opcional (relays Nostr customizáveis)
  const netBox = h('div', { class: 'panel net-panel' });
  const renderNet = () => {
    const st = ctx.netStatus || { running: false, relays: [], received: 0, published: 0, connected: 0 };
    const sw = h('button', { hidden: true, class: `switch ${st.running ? 'on' : ''}`, role: 'switch', 'aria-label': t('Internet do Blokun'),
      'aria-checked': String(st.running), onclick: () => ctx.setInternet(!ctx.net.running) }, h('i'));
    const relayInput = h('input', { type: 'url', placeholder: 'wss://seu-relay.com', autocomplete: 'off', spellcheck: 'false' });
    const addBtn = h('button', { type: 'button', class: 'icon-btn', title: t('Adicionar relay'), 'aria-label': t('Adicionar relay'), onclick: () => {
      try {
        if (ctx.net.addRelay(relayInput.value)) { relayInput.value = ''; toast(t('Relay adicionado'), 'ok'); renderNet(); }
      } catch (e) { toast(e.message, 'err'); }
    } }, '+');
    const relayRows = (st.relays.length ? st.relays : ctx.net.relays.map(url => ({ url, state: 'desligado' }))).map((r) =>
      h('div', { class: `relay ${r.state}` },
        h('i'),
        h('code', {}, r.url.replace('wss://', '')),
        h('span', {}, r.state),
        ctx.net.relays.length > 1
          ? h('button', { type: 'button', class: 'link', title: t('Remover relay'), 'aria-label': t('Remover relay'), onclick: () => { try { ctx.net.removeRelay(r.url); renderNet(); } catch (e) { toast(e.message, 'err'); } } }, '×')
          : null));
    netBox.replaceChildren(
      h('div', { class: 'row between' }, h('p', { class: 'cue' }, t('internet · opcional')), sw),
      st.running
        ? h('div', { class: 'relays' }, ...relayRows,
          h('div', { class: 'meta' }, `${st.received} recebidos · ${st.published} publicados · tudo validado aqui`))
        : h('p', { class: 'whisper' }, t('desligada · o Blokun funciona sem internet')),
      h('div', { class: 'row' }, relayInput, addBtn),
      h('div', { class: 'row center' }, h('button', { type: 'button', class: 'link', onclick: () => { ctx.net.resetRelays(); toast(t('Relays padrão restaurados'), 'ok'); renderNet(); } }, t('restaurar relays padrão'))));
  };
  const onNet = () => renderNet();
  addEventListener('blokun:net', onNet);
  cleanup.add(() => removeEventListener('blokun:net', onNet));
  renderNet();

  // ---- sincronização: "meu ponto" ↔ blocos que faltam
  let syncTx = null;
  const renderSync = () => {
    syncTx?.destroy();
    const rx = makeReceiver({
      onPacket: async (bytes, origin) => {
        const r = await handlePacket(ctx, bytes, origin);
        if (r.kind === 'locator') {
          const { blocks, complete, fork } = chain.blocksAfterLocator(r.packet.hashes, 12_000);
          if (!blocks.length) { toast(t('o outro aparelho já tem tudo que você tem'), 'ok'); return; }
          rx.destroy();
          syncTx = makeTransmitter(encodeBlocks(blocks), { filename: 'blokun-blocos' });
          cleanup.add(syncTx.destroy);
          syncBox.replaceChildren(h('p', { class: 'cue' }, `envie ${blocks.length} bloco(s) a partir do #${n(fork + 1)}${complete ? '' : t(' · repita para o resto')}`), syncTx.el,
            h('div', { class: 'row center' }, h('button', { class: 'link', onclick: renderSync }, t('voltar'))));
          return;
        }
        if (r.kind === 'blocks') { toast(`blocos: ${Object.entries(r.counts).map(([k, v]) => `${v} ${k}`).join(' · ')}`, r.counts.aceito ? 'ok' : 'info', 6000); renderList(); return; }
        if (r.kind === 'tx') { toast(`transação ${r.status}`, r.status === 'aceita' ? 'ok' : 'info'); return; }
        toast(t('pacote não usado aqui'), 'err');
      },
    });
    cleanup.add(rx.destroy);
    syncTx = makeTransmitter(encodeLocator(chain.locator()), { filename: 'blokun-meu-ponto' });
    cleanup.add(syncTx.destroy);
    syncBox.replaceChildren(
      h('p', { class: 'cue' }, t('sincronizar com outro aparelho')),
      h('div', { class: 'duo-in' },
        h('div', {}, h('p', { class: 'whisper' }, t('1 · mostre seu ponto')), syncTx.el),
        h('div', {}, h('p', { class: 'whisper' }, t('2 · receba ponto ou blocos')), rx.el)),
      h('div', { class: 'row center wrap' },
        h('button', { class: 'icon-btn', title: t('Exportar a cadeia inteira (arquivo)'), onclick: () => downloadBlob(new Blob([encodeBlocks(chain.allBlocks())]), `blokun-cadeia-${chain.net.id}-${chain.height}.blokun`) }, svgIcon('download', 18)),
        h('button', { class: 'icon-btn', title: t('Importar cadeia de arquivo'), onclick: async () => {
          const f = await pickFile('.blokun,application/octet-stream'); if (!f) return;
          try { const r = await handlePacket(ctx, new Uint8Array(await f.arrayBuffer()), 'arquivo'); toast(`blocos: ${Object.entries(r.counts || {}).map(([k, v]) => `${v} ${k}`).join(' · ')}`, 'ok', 6000); renderList(); } catch (e) { toast(e.message, 'err'); }
        } }, svgIcon('upload', 18))));
  };

  const off = chain.onChange(() => { renderList(); stats.replaceWith(stats = renderStats()); issuance.replaceWith(issuance = issuancePanel(chain)); });
  cleanup.add(off);
  const renderStats = () => {
    const zeros = targetZeroBits(compactToTarget(chain.nextBits(chain.tip)));
    return h('div', { class: 'stats' },
      h('div', {}, h('b', {}, zeros), h('span', {}, t('bits de alvo'))),
      h('div', {}, h('b', {}, chain.mempool.size), h('span', {}, t('a confirmar'))));
  };
  let stats = renderStats();
  let issuance = issuancePanel(chain);
  renderList();
  renderSync();
  if(ctx.scanBlock){const entry=chain.entries.get(ctx.scanBlock);ctx.scanBlock=null;if(entry)void inspect(entry);}

  // PASSAR O Blokun para quem não tem: QR do endereço (quem tem internet) ou o próprio app como
  // arquivo único, pela folha de compartilhar do aparelho (Quick Share, Bluetooth, AirDrop) —
  // funciona offline. Aberto direto do arquivo, o Blokun roda sem site nenhum.
  const SITE = 'https://blokun.org/';
  const qrSite = h('canvas', { class: 'qr site-qr' });
  requestAnimationFrame(() => { try { drawQR(qrSite, SITE, 220); } catch { /* sem QR */ } });
  const shareApp = async () => {
    try {
      if (location.protocol === 'file:') { toast(t('Você abriu o Blokun de um arquivo: mande esse mesmo arquivo pelo compartilhar do aparelho'), 'ok', 7000); return; }
      const html = await (await fetch('./index.html')).text(); // vem do cache do aparelho, sem internet
      const file = new File([html], 'Blokun.html', { type: 'text/html' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Blokun' });
      else downloadBlob(file, 'Blokun.html');
    } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'err'); }
  };
  const passBox = h('div', { class: 'panel pass' },
    h('p', { class: 'cue' }, t('passar o Blokun para outra pessoa')),
    h('div', { class: 'pass-row' }, qrSite,
      h('div', {},
        h('p', { class: 'whisper' }, t('com internet: a pessoa aponta a câmera e abre')),
        h('p', { class: 'whisper' }, t('sem internet: mande o app como arquivo (Quick Share, Bluetooth, AirDrop). No computador e no Android abre direto; no iPhone o arquivo não roda')),
        h('button', { class: 'link', onclick: shareApp }, t('enviar o app como arquivo')))));

  return h('div', { class: 'screen chain' },
    h('h2',{class:'title'},'Blokun Scan'),
    stats,
    issuance,
    h('div',{class:'panel'},h('p',{class:'cue'},t('Últimos blocos')),list),detail,
    h('details',{class:'scan-option'},h('summary',{},'Internet'),netBox),
    h('details',{class:'scan-option'},h('summary',{},t('Sincronizar blocos')),syncBox),
    h('details',{class:'scan-option'},h('summary',{},t('Compartilhar Blokun')),passBox));
}
