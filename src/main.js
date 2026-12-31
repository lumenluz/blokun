import { language, t, applyDocumentLanguage } from './ui/i18n.js';
import { NOBLE_ARGON2_SRC } from './vendor/noble-argon2-src.js';
import {shouldLock,transferDeadline,TASK_LIMIT} from './ui/session-lock.js';
// Blokun — ponto de entrada (protocolo P2P pós-quântico).
import { h, svgIcon } from './ui/dom.js';
import { logoSVG, celebrate } from './ui/visual.js';
import { universeView } from './ui/universe.js';
import {installProductArt,confirmationsTab,transactionRecordTab} from './ui/product-shell.js';
import { askPin, walletTab, welcomeScreen, sendTab, receiveTab, chainTab, vaultTab, getMiner, lockScreen, pinSetup } from './ui/tabs.js';
import { Chain, memoryChainStore } from './core/chain.js';
import { indexedDbChainStore } from './core/store.js';
import { KeyWallet, localKeyStore } from './core/keys.js';
import { watchWalletBalance } from './core/wallet-sync.js';
import { cuidarDasRaizes } from './ui/raizes.js';
import { watchRelease } from './ui/release-update.js';
import { TAXA_RAIZES } from './pool/taxa.js';
import { PROJECT_PAYMENT_BATCHES } from './ui/project-addresses.js';
import { phraseToSeed } from './core/seed.js';
import { NET, fmtLMN } from './core/params.js';
import { Mercado, provasDoRelay } from './monolito/mercado.js';
import { NostrSync } from './transport/nostr.js';
import {networkOptIn} from './transport/net-preference.js';
import { clearDiagnostic } from './transport/diagnostics.js';
import { publicIssuance } from './ui/issuance.js';
import { guideTab, guideView } from './ui/guide.js';
import { transparencyView } from './ui/transparency.js';
import { lerRota } from './ui/scan-route.js';
import { installVerifyPool } from './core/verify-pool.js';

// Conferência de assinaturas em vários núcleos (blocos cheios no celular).
installVerifyPool();
applyDocumentLanguage();

// Only transfers and technical inspection leave the universe.
const HOME_ALIASES=new Set(['luz','universo','minerar','cofre','conectar']);
const fromHash=location.hash.slice(1);
let current=['enviar','receber','cadeia','confirmacoes','guia'].includes(fromHash)?fromHash:'universo';
let homeIntent=HOME_ALIASES.has(fromHash)?fromHash:'universo';
const TABS=[
  {id:'luz',view:walletTab},
  {id:'universo',view:(ctx,refresh,cleanup)=>universeView(ctx,getMiner(ctx),show,cleanup,local=>activeTransfer?{overview:h('p',{class:'whisper'},t('Encerre a transferência antes de alterar as chaves da carteira.'))}:vaultTab(ctx,refresh,local))},
  {id:'enviar',view:sendTab},{id:'receber',view:receiveTab},{id:'transacao',view:transactionRecordTab},{id:'guia',view:guideTab},
  {id:'cadeia',view:(ctx,refresh,cleanup)=>{
    const hex=ctx.scanBlock;ctx.scanBlock=null;
    return transparencyView(ctx,cleanup,{start:hex?{kind:'block',hex}:null});
  }}
];
const cleanup = new Set();
let activeTransfer=null;
const transferHost=h('div',{class:'transfer-background',hidden:true,inert:true,'aria-hidden':'true'});
function endTransfer(){if(!activeTransfer)return;const old=activeTransfer;activeTransfer=null;for(const fn of old.cleanup){try{fn();}catch{}}old.view?.remove();transferHost.replaceChildren();}
function transferNotice(){const transfer=activeTransfer;if(!transfer)return null;const status=h('span',{});const update=()=>{status.textContent=transfer.view.querySelector('.conversation-title')?.textContent||t('Transferência aberta');};update();const observer=new MutationObserver(update);observer.observe(transfer.view,{childList:true,subtree:true,characterData:true});cleanup.add(()=>observer.disconnect());return h('aside',{class:'transfer-notice'},h('span',{role:'status','aria-live':'polite'},status),h('button',{class:'link',onclick:()=>show(transfer.id)},t('Retomar')),h('button',{class:'link',onclick:()=>{if(window.confirm(t('Encerrar a comunicação? Uma transação já assinada continua no histórico.'))){endTransfer();deadline=0;render();}}},t('Encerrar')));}
const navHost = h('div',{class:'product-nav-host',hidden:true});
installProductArt();
const startupStatus = h('p', { role: 'status' }, t('Abrindo o Blokun…'));
const startupRetry = h('button', { class: 'link', type: 'button', hidden: true, onclick: (event) => {
  event.currentTarget.disabled = true;
  event.currentTarget.textContent = t('Abrindo…');
  location.reload();
} }, t('Tentar novamente'));
const startupBack = h('button', { class: 'link', type: 'button', onclick: () => {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  location.reload();
} }, t('Voltar'));
const startup = h('div', { class: 'startup' }, startupStatus, h('div', { class: 'startup-actions' }, startupBack, startupRetry));
const main = h('main', { class: 'view' }, startup);
const heightEl = h('span', { class: 'net' });
const menuBtn=h('span',{class:'hidden','aria-hidden':'true'});
const brandBtn = h('button', { class: 'brand', disabled: true, 'aria-label':t('Voltar ao universo'), onclick: () => show('universo'), html: `${logoSVG(28)}<b>Blokun</b>` });
let ctx = null, pageLeaving = false, bootWallet = null;
let stallTimer;
let releaseIdle = false;
const releaseNotice = h('aside', { class: 'release-notice', role: 'status', hidden: true });

document.getElementById('app').replaceChildren(
  h('header', { class: 'top' },
    brandBtn,
    h('div', { class: 'top-r' }, heightEl, menuBtn)),
  main,navHost,transferHost,releaseNotice);


function updateHeader() {
  if (!ctx || pageLeaving || locking) return;
  const { chain, wallet } = ctx;
  menuBtn.classList.add('hidden');
  const ns = ctx.netStatus;
  const on = ns?.running;
  heightEl.replaceChildren(h('i'), `#${chain.height.toLocaleString(language())}`, h('span', {}, on ? t(' · internet {connected}/{total}', { connected: ns.connected, total: ns.relays.length }) : t(' · offline')));
  heightEl.className = `net ${on && ns.connected ? 'live' : on ? '' : 'off'}`;
  heightEl.classList.toggle('hidden',current==='transacao'||!(wallet.ready&&wallet.protected));
  heightEl.title = on ? t('Sincronizando pela internet (relays Nostr). Tudo o que chega é validado neste aparelho.') : t('Internet desligada no Blokun. Ative para buscar blocos e publicar pagamentos pela internet.');
}

function clearView() {
  for (const fn of cleanup) { try { fn(); } catch { /* ok */ } }
  cleanup.clear();
  navHost.hidden=true;navHost.replaceChildren();
}

function renderPin(wallet, onUnlock = () => {
  current = 'universo';
  render(true);
  ctx.resumeInternet();
}) {
  const pin = lockScreen({ wallet }, onUnlock, cleanup);
  main.replaceChildren(h('div', { class: 'enter' }, pin));
}

function bootMessage(message) {
  startupStatus.textContent = message;
}

function trackStartup() {
  clearTimeout(stallTimer);
  stallTimer = setTimeout(() => {
    if (pageLeaving || !startupRetry.hidden) return;
    bootMessage(t('A abertura dos dados locais está demorando.'));
    startupRetry.hidden = false;
  }, 12000);
}

function startupProgress(message) {
  startupRetry.textContent = t('Tentar novamente');
  startupBack.textContent = t('Voltar');
  brandBtn.setAttribute('aria-label', t('Voltar ao universo'));
  startupRetry.hidden = true;
  bootMessage(message);
  trackStartup();
}

const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));

function render(animate = false) {
  if (pageLeaving || locking) return;
  clearView();
  document.body.classList.remove('universe-open','product-shell','auth-shell','single-return');
  const w = ctx.wallet;
  const authorized=w.ready&&w.protected&&!w.locked;
  if(!authorized)endTransfer();
  brandBtn.disabled=!authorized;
  brandBtn.classList.toggle('away',authorized&&current!=='universo');
  if(!authorized)document.body.classList.add('product-shell','auth-shell');
  // Trancada: só a senha. Carteira sem senha (nova ou antiga): criar a senha antes de tudo.
  if (w.exists && w.locked) { menuBtn.classList.add('hidden'); heightEl.classList.add('hidden'); renderPin(w); return; }
  if (w.ready && !w.protected) { menuBtn.classList.add('hidden'); main.replaceChildren(h('div', { class: 'enter' }, pinSetup(ctx, () => { ctx.resumeInternet(); if (!w.state.backedUp) { ctx.revealPhraseOnce = true; homeIntent = 'cofre'; } current = 'universo'; render(true); }))); return; }
  if(!w.ready)current='luz';else if(current!=='confirmacoes'&&!HOME_ALIASES.has(current)&&!TABS.some(t=>t.id===current))current='universo';
  if(w.ready&&authorized&&HOME_ALIASES.has(current)){homeIntent=current==='universo'?homeIntent:current;current='universo';}
  const tab = TABS.find((t) => t.id === (current==='confirmacoes'?'cadeia':current));
  if(current==='universo')document.body.classList.add('universe-open');
  let view;
  if(current==='enviar'||current==='receber'){
    if(activeTransfer?.id===current)view=activeTransfer.view;
    else{endTransfer();const own=new Set();view=tab.view(ctx,render,own);activeTransfer={id:current,view,cleanup:own};}
  }else{if(activeTransfer)transferHost.append(activeTransfer.view);view=tab.view(ctx,render,cleanup);}
  if(current==='universo'){const notice=transferNotice();if(notice)view.append(notice);}
  main.replaceChildren(h('div',{class:animate&&current!=='universo'?'enter':''},view));
  if(current==='universo'){view.blokunOpen?.(homeIntent);homeIntent='universo';}
  else if(w.ready&&w.protected)document.body.classList.add('product-shell','single-return');
  updateHeader();
}

function clearSessionView() {
  endTransfer();
  clearView();
  ctx.transferRecord = null;
  document.querySelector('.notices')?.replaceChildren();
  clearDiagnostic();
  brandBtn.disabled = true;
  heightEl.classList.add('hidden');
  main.replaceChildren();
}

function pauseMining() {
  if (!ctx?.wallet) return;
  const miner = getMiner(ctx);
  if (miner.running) miner.stop();
}

async function lockNow() {
  if (locking || !ctx?.wallet.protected || ctx.wallet.locked) return;
  locking = true;
  deadline = 0; taskUntil = 0;
  const mining = getMiner(ctx).running;
  clearSessionView();
  // Minerando: tranca as chaves, mas mantém a rede ligada. Sem ela o aparelho minera em cima de
  // um bloco velho e o bloco que achar não chega a ninguém. A carteira trancada não guarda segredo aberto.
  if (!mining) ctx.net.stop();
  if (mining) await ctx.wallet.lock();
  else ctx.wallet.closeSession();
  locking = false;
  current = 'luz'; homeIntent = 'universo';
  history.replaceState(null, '', location.pathname + location.search);
  render(true);
  releaseIdle = !mining;
  void appRelease?.check(true);
}
// Explicit locally started transfer: finite foreground allowance; never renewed by packets.
let hiddenAt=0,lastTouch=Date.now(),deadline=0,taskUntil=0,locking=false;
/** Liga só com um toque do dono; ao terminar, volta a contar os 5 minutos. */
function segurarAberta(liga){taskUntil=liga&&!document.hidden?Date.now()+TASK_LIMIT:0;if(!liga)lastTouch=Date.now();}
function checkLock(){
  if(pageLeaving||locking||!ctx?.wallet.ready||!ctx.wallet.protected||ctx.wallet.locked)return;
  if(shouldLock({now:Date.now(),lastTouch,hiddenAt,deadline,taskUntil,route:activeTransfer?.id||current,visible:!document.hidden})){
    void lockNow();
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){hiddenAt=Date.now();checkLock();}
  else{checkLock();hiddenAt=0;}
});
for(const ev of ['pointerdown','keydown'])addEventListener(ev,e=>{if(e.isTrusted){lastTouch=Date.now();releaseIdle=false;}},{passive:true});
setInterval(checkLock,5000);

function show(id) {
  if (!ctx || pageLeaving || locking) return;
  if(id==='trancar'){deadline=0;void lockNow();return;}
  if(activeTransfer&&id!==activeTransfer.id){
    if(id==='transacao'&&ctx.transferRecord?.receipt!=='history')endTransfer();
    else if(!activeTransfer.view.dataset.keepTransfer)endTransfer();
    else if(!HOME_ALIASES.has(id)){show(activeTransfer.id);return;}
  }
  if(id!==current&&!activeTransfer)deadline=transferDeadline(id,Date.now(),!!navigator.userActivation?.isActive&&!document.hidden);
  if(ctx?.wallet.ready&&ctx.wallet.protected&&!ctx.wallet.locked&&HOME_ALIASES.has(id)){
    const existing=main.querySelector('.universe-live');current='universo';history.replaceState(null,'','#universo');
    if(existing?.blokunOpen){existing.blokunOpen(id);return;}
    homeIntent=id;render(true);return;
  }
  current = id;
  history.replaceState(null, '', `#${id}`);
  render(true);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

addEventListener('online', updateHeader);
addEventListener('offline', updateHeader);
addEventListener('storage', event => {
  // Internet sempre ligada: o Blokun só funciona pela rede pública.
});
addEventListener('blokun:go', (e) => show(e.detail));
addEventListener('pagehide', () => {
  pageLeaving = true;
  if (!ctx) { clearView(); bootWallet?.closeSession(); return; }
  clearSessionView();
  ctx.balanceSync?.stop();
  ctx.pararRaizes?.();
  ctx.wallet.closeSession();
  ctx.net.destroy();
  const miner = getMiner(ctx);
  if (miner.running) miner.stop();
});
addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

async function boot() {
  clearDiagnostic();
  if (fromHash === 'guia') {
    document.body.classList.add('product-shell');
    heightEl.classList.add('hidden');
    main.replaceChildren(guideView({ publicMode: true }));
    return;
  }
  if (fromHash === 'aparelho') {
    document.body.classList.add('product-shell');
    heightEl.classList.add('hidden');
    main.replaceChildren(deviceCheckView());
    return;
  }
  let chain;
  // Transparência pública, com link direto: #scan, #scan/bloco/123, #scan/tx/<txid>, #scan/endereco/<endereço>.
  const scanRoute = lerRota(location.hash);
  const publicScan = scanRoute !== undefined;
  const wallet = publicScan ? null : new KeyWallet(localKeyStore(), { projectBatches: PROJECT_PAYMENT_BATCHES, raizesDaTaxa: TAXA_RAIZES });
  // Pede ao navegador para não apagar os dados do site (carteira) por falta de espaço ou inatividade.
  try { navigator.storage?.persist?.(); } catch { /* sem suporte */ }
  bootWallet = wallet;
  let request;
  if (wallet) {
    document.body.classList.add('product-shell','auth-shell');
    heightEl.classList.add('hidden');
    request = await new Promise(resolve => {
      const start = () => {
        releaseIdle = false;
        if (wallet.locked) renderPin(wallet, () => resolve({}));
        else resolve({ create: !wallet.exists });
      };
      const restore = wallet.exists ? null : async phrase => {
        await phraseToSeed(phrase);
        releaseIdle = false;
        if (!pageLeaving) resolve({ phrase });
      };
      // Neither the welcome screen nor the PIN waits for IndexedDB, chain replay or relays.
      main.replaceChildren(welcomeScreen(start, restore));
      releaseIdle = true;
    });
    if (pageLeaving) return;
    current = 'universo';
    main.replaceChildren(startup);
  }
  startupProgress(t('Lendo dados deste aparelho…'));
  await nextTask();
  if (pageLeaving) return;
  const store = indexedDbChainStore(`blokun-${NET.id}`, { onBlocked() {
    bootMessage(t('Feche as outras abas ou janelas do Blokun para concluir a atualização. Esta tela continua sozinha.'));
    startupRetry.hidden = false;
  } });
  const chainStore = publicScan ? { ...memoryChainStore(), loadBlocks: store.loadBlocks } : store;
  let lastProgress = -Infinity, lastYield = performance.now(), lastPhase;
  const progress = (checked, total, phase) => {
    const now = performance.now();
    if (phase !== lastPhase || now - lastProgress >= 350 || checked === total) {
      lastPhase = phase;
      lastProgress = now;
      const label = phase === 'storage' ? t('Lendo blocos salvos') : phase === 'blocks' ? t('Verificando blocos') : t('Verificando pagamentos');
      const count = total ? ` · ${checked.toLocaleString(language())}/${total.toLocaleString(language())}` : '…';
      startupProgress(label + count);
    }
    if (phase !== 'storage' && now - lastYield >= 45) {
      lastYield = now;
      return nextTask();
    }
  };
  try { chain = await new Chain(chainStore).init({ onProgress: progress }); }
  catch (error) {
    if (location.protocol !== 'file:') throw error;
    chain = await new Chain(memoryChainStore()).init();
  }
  if (pageLeaving) return;
  if (publicScan) {
    document.body.classList.add('product-shell');
    const pub = { chain };
    // A rede liga antes da tela: um link direto para algo ainda não baixado espera a cadeia chegar.
    try { pub.net = new NostrSync(chain, { store: { get: () => null, set: () => {} } }); } catch { /* só os blocos guardados */ }
    main.replaceChildren(transparencyView(pub, new Set(), { start: scanRoute, publico: true }));
    try { pub.net?.start(); } catch { /* só os blocos guardados */ }
    return;
  }
  if (request.create) await wallet.createNew();
  if (request.phrase) {
    startupProgress(t('Procurando sua carteira…'));
    await wallet.restore(request.phrase);
    wallet.state.backedUp = true;
    wallet.save();
  }
  const pendingSends = [...(wallet.state.sent || [])].reverse().filter(payment => !chain.txLoc.has(payment.txidHex));
  if (pendingSends.length) await progress(0, pendingSends.length, 'sent');
  for (const [index, payment] of pendingSends.entries()) {
    try {
      const bytes = wallet.sentTx(payment.txidHex);
      if (bytes) await chain.addTx(bytes, { quiet: true });
    } catch (error) { console.error(error); }
    await progress(index + 1, pendingSends.length, 'sent');
    if (pageLeaving) return;
  }
  if (pageLeaving) return;
  const kv = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ok */ } } };
  ctx = { chain, wallet, netStatus: null, balanceHidden: kv.get('blokun.balance.hidden') === '1' };
  ctx.segurarAberta = segurarAberta;
  ctx.checkForRelease = appRelease ? () => appRelease.check(true) : null;
  ctx.retryWalletSync = () => {
    if (!navigator.onLine || activeTransfer || pageLeaving || locking || wallet.locked) return;
    if (ctx.net.running && !ctx.net.applyingBlocks && !ctx.net.blockQueue.length && !ctx.net.parentRequest) {
      ctx.net.reconnect();
    }
    ctx.resumeInternet();
    ctx.balanceSync.refresh();
  };
  ctx.toggleBalanceVisibility = () => {
    ctx.balanceHidden = !ctx.balanceHidden;
    kv.set('blokun.balance.hidden', ctx.balanceHidden ? '1' : '0');
    dispatchEvent(new Event('blokun:balance'));
  };
  ctx.net = new NostrSync(chain, {
    store: kv,
    retainFor: address => wallet.isMine(address),
    onStatus: st => { ctx.netStatus = st; ctx.balanceSync?.resume(); updateHeader(); dispatchEvent(new CustomEvent('blokun:net', { detail: st })); },
  });
  ctx.walletChainCaughtUp = () => ctx.net.hasSyncedRelay && !ctx.net.applyingBlocks
    && !ctx.net.blockQueue.length && chain.height >= ctx.net.reportedHeight && chain.trabalhoSuficiente;
  ctx.balanceSync = watchWalletBalance(wallet, chain, {
    isActive: () => !pageLeaving && !locking,
    isCaughtUp: ctx.walletChainCaughtUp,
    onChange: () => {
      if (pageLeaving || locking) return;
      dispatchEvent(new Event('blokun:balance'));
      scheduleHistory();
    },
  });
  ctx.pararRaizes = cuidarDasRaizes(ctx, { isActive: () => !pageLeaving && !locking && wallet.protected });
  // Blokitas: uma leitura por bloco novo, só com a carteira aberta e a cadeia em dia.
  ctx.mercado = new Mercado({ wallet, chain, taxa: 10_000, provas: provasDoRelay(chain.net.id), mudou: () => dispatchEvent(new Event('blokun:blokitas')) });
  ctx.pedirSenha = (titulo, cleanup) => askPin(wallet, titulo, cleanup);
  let lendoPecas = null;
  const lerPecas = () => { if (lendoPecas || pageLeaving || locking || !wallet.ready || wallet.locked || !chain.net.raiz) return; lendoPecas = setTimeout(() => { lendoPecas = null; if (!pageLeaving && !locking && ctx.walletChainCaughtUp()) void ctx.mercado.atualizar().then(() => ctx.mercado.cuidar()).catch(() => { /* tenta de novo no próximo bloco */ }); }, 400); };
  chain.onChange(lerPecas); addEventListener('blokun:net', lerPecas);
  ctx.setInternet = (enabled) => {
    if (pageLeaving || locking || !wallet.ready || !wallet.protected || wallet.locked) return;
    kv.set('blokun.net.on', enabled ? '1' : '0');
    if (enabled) { ctx.net.start(); ctx.balanceSync.resume(); }
    else ctx.net.stop();
  };
  ctx.resumeInternet = () => {
    // A internet é o único meio do Blokun: sempre ligada (o próprio aparelho cuida do sinal).
    kv.set('blokun.net.on', '1');
    if (wallet.ready && wallet.protected && !wallet.locked) { ctx.net.start(); ctx.balanceSync.resume(); }
  };
  // Avisos da carteira: pagamento que chega (pendente ou já dentro de um bloco) e confirmação.
  const seenRecv = new Set();
  const pendingSeen = new Map();
  let primed = false;
  const watchWallet = () => {
    if (pageLeaving || locking || !wallet.ready || !chain.trabalhoSuficiente) return;
    const announce = primed && !activeTransfer && !ctx.naArena; // na arena, o aviso contaria o resultado antes do combate
    const items = wallet.history(chain, 25);
    for (const it of items) {
      if (it.kind === 'minerado' || !it.value) continue; // anúncio de Blokita: não entrou nem saiu valor
      if (it.height == null) { pendingSeen.set(it.txid, it); }
      if (it.kind === 'recebido' && !seenRecv.has(it.txid)) {
        seenRecv.add(it.txid);
        const openTx = () => {
          ctx.transferRecord = { txid: it.txid, value: it.value, kind: it.kind, receipt: 'history' };
          show('transacao');
        };
        if (announce && it.height != null && !pendingSeen.has(it.txid)) {
          celebrate({ kind: 'recebido', amount: fmtLMN(it.value, 4), title: t('Recebido'), sub: `tx ${it.txid.slice(0, 16)}`, proof: `Confirmado no bloco #${it.height.toLocaleString(language())}`, onDetails: openTx });
        } else if (announce && it.height == null) {
          celebrate({ kind: 'recebido', amount: fmtLMN(it.value, 4), title: t('Pagamento chegando'), sub: `tx ${it.txid.slice(0, 16)}`, proof: t('Aguardando confirmação em bloco'), onDetails: openTx });
        }
      }
    }
    for (const [txid, it] of pendingSeen) {
      const height = chain.txLoc.get(txid);
      if (height === undefined) continue;
      pendingSeen.delete(txid);
      // anúncio, desafio e jogada só gastam a taxa: não são um envio, e a aba Blokitas já mostra o andamento
      if (announce && !(it.kind === 'enviado' && it.value <= 2)) celebrate({
        kind: 'confirmado',
        amount: fmtLMN(it.value, 4),
        title: `${it.kind === 'enviado' ? t('Envio') : t('Recebimento')} confirmado`,
        sub: `tx ${txid.slice(0, 16)}`,
        proof: `Bloco #${height.toLocaleString(language())}`,
        onDetails: () => {
          ctx.transferRecord = { txid, value: it.value, kind: it.kind, receipt: 'history' };
          show('transacao');
        },
      });
    }
    primed = true;
  };
  let historyTimer;
  const scheduleHistory = () => {
    if (historyTimer || pageLeaving) return;
    historyTimer = setTimeout(() => { historyTimer = null; watchWallet(); }, 180);
  };
  scheduleHistory();

  chain.onChange(() => {
    updateHeader();
    scheduleHistory();
  });
  render();
  ctx.resumeInternet();

  // Minerando: pede ao aparelho para não apagar a tela (senão o celular/notebook dorme e a mineração para).
  let wakeLock = null;
  setInterval(async () => {
    const running = getMiner(ctx).running && !document.hidden;
    try {
      if (running && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else if (!getMiner(ctx).running && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch { /* sem suporte ou bateria fraca: segue sem */ }
  }, 3000);

  // Confirmação automática: com um pagamento seu (enviado ou recebido) esperando bloco, o app
  // minera sozinho com 1 núcleo até ele entrar na cadeia. Ninguém precisa ficar minerando 24 h.
  let autoMining = false, autoPaused = false;
  const hex = (u8) => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
  setInterval(async () => {
    if (pageLeaving || locking || !wallet.ready || !wallet.protected || wallet.locked || document.hidden) return;
    const miner = getMiner(ctx);
    const sent = new Set((wallet.state.sent || []).map(s => s.txidHex));
    const waiting = [...chain.mempool.values()].some(m => sent.has(m.txidHex) || m.tx.outputs.some(o => wallet.isMine(hex(o.addr))));
    if (autoMining && !miner.running) { autoMining = false; autoPaused = true; }   // a pessoa pausou: respeita
    if (!waiting) { autoPaused = false; if (autoMining) { autoMining = false; miner.stop(); } return; }
    if (!miner.running && !autoPaused) {
      autoMining = true;
      try { await miner.start({ threads: 1 }); } catch { autoMining = false; }
    }
  }, 5000);
}

const appRelease = watchRelease({
  canApply: () => releaseIdle && !document.hidden && !pageLeaving && !locking && !activeTransfer
    && !bootWallet?.ready && (!ctx || (ctx.wallet.locked && !getMiner(ctx).running)),
  onAvailable(available) {
    releaseNotice.hidden = !available;
    releaseNotice.replaceChildren(svgIcon('download', 16), h('span', {},
      h('b', {}, t('Nova versão disponível')),
      h('small', {}, t('Tranque a carteira para atualizar. Se estiver minerando, pause primeiro.'))));
  },
});

boot().catch((error) => {
  console.error('[Blokun] falha ao abrir:', error);
  bootWallet?.closeSession();
  clearView();
  ctx = null;
  if (pageLeaving) return;
  startupStatus.textContent = t('Não foi possível abrir os dados locais do Blokun.');
  startupRetry.hidden = false;
  main.replaceChildren(startup);
}).finally(() => {
  clearTimeout(stallTimer);
  bootWallet = null;
});

// PWA: servido por HTTPS (GitHub Pages), guarda o app no aparelho para abrir em modo avião.
if ('serviceWorker' in navigator && isSecureContext && /^https?:$/.test(location.protocol)) {
  const link = document.createElement('link');
  link.rel = 'manifest'; link.href = 'manifest.webmanifest';
  document.head.append(link);
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { /* o arquivo único segue funcionando */ });
}

// blokun.org/#aparelho — confere se este aparelho calcula o Argon2id igual à rede e mede a velocidade de mineração.
function deviceCheckView() {
  const EXPECTED = 'cd3d4f6bd9bc70c7df4484f9428108768f36018b5d4e48aa8eb30db86a7749fe';
  const status = h('p', { class: 'word-hint' }, 'Conferindo…');
  const speed = h('strong', { class: 'mono' }, '…');
  // Onde a carteira fica guardada neste aparelho (sem ler nada dela).
  const storageList = h('ul', { class: 'device-facts' });
  const fact = (ok, text) => storageList.append(h('li', { class: ok ? 'ok' : 'bad' }, (ok ? '✓ ' : '✗ ') + text));
  (async () => {
    const standalone = matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
    let writable = false;
    try { localStorage.setItem('blokun.teste', '1'); writable = localStorage.getItem('blokun.teste') === '1'; localStorage.removeItem('blokun.teste'); } catch {}
    let persisted = null;
    try { persisted = await navigator.storage?.persisted?.(); if (!persisted) persisted = await navigator.storage?.persist?.(); } catch {}
    let wallet = false;
    try { wallet = !!localStorage.getItem('blokun.keys.' + NET.id); } catch {}
    fact(standalone, standalone ? t('Aberto como app da Tela de Início') : t('Aberto no navegador (não como app da Tela de Início)'));
    fact(writable, writable ? t('O navegador deixa guardar a carteira') : t('O navegador está BLOQUEANDO guardar dados: no iPhone, Ajustes › Apps › Safari › desligue "Bloquear Todos os Cookies"'));
    if (persisted !== null && persisted !== undefined) fact(!!persisted, persisted ? t('Dados protegidos contra limpeza automática') : t('O navegador pode apagar os dados sozinho'));
    fact(wallet, wallet ? t('Há uma carteira guardada aqui') : t('Nenhuma carteira guardada aqui'));
  })();
  const view = h('div', { class: 'screen genesis' },
    h('div', { class: 'brand-big', html: logoSVG(54) }),
    h('h1', { class: 'wordmark' }, 'Blokun'),
    h('p', { class: 'tagline' }, t('teste deste aparelho')),
    h('div', { class: 'universe-launch', style: 'position:static;transform:none;margin-top:28px' }, h('small', {}, t('tentativas por segundo')), speed, h('small', {}, t('mineração Argon2id · 4 MiB'))),
    status, storageList,
    h('a', { class: 'link device-link', href: '#', onclick: (e) => { e.preventDefault(); location.hash = ''; location.reload(); } }, t('voltar')));
  const work = `${NOBLE_ARGON2_SRC};
    const salt = new TextEncoder().encode('blokun/pow/v1');
    const o = { t: 1, m: 4096, p: 1, dkLen: 32 };
    const hx = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
    const base = new Uint8Array(81).map((_, i) => (i * 7) & 255);
    const first = hx(NobleArgon2.argon2id(base, salt, o));
    const t0 = performance.now(); let n = 0;
    while (performance.now() - t0 < 4000) { base[80] = n & 255; NobleArgon2.argon2id(base, salt, o); n++; }
    postMessage({ first, rate: n / ((performance.now() - t0) / 1000) });`;
  try {
    const url = URL.createObjectURL(new Blob([work], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = ({ data }) => {
      speed.textContent = data.rate.toFixed(0);
      const same = data.first === EXPECTED;
      status.textContent = same ? t('✓ Este aparelho calcula exatamente igual à rede. Pode minerar na abertura.') : t('✗ Este aparelho calculou diferente da rede. Mande um print para o suporte.');
      status.style.color = same ? '#9fd8a8' : '#f09486';
      w.terminate(); URL.revokeObjectURL(url);
    };
    w.onerror = (e) => { status.textContent = t('✗ O minerador não abriu neste navegador: {reason}', { reason: e.message || '—' }); status.style.color = '#f09486'; };
  } catch (e) { status.textContent = '✗ ' + e.message; }
  return view;
}
