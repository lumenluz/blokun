// Blokun — ponto de entrada. Rede online, pós-quântica, bloco a bloco.
import { h, svgIcon, toast } from './ui/dom.js';
import { logoSVG, BlockField } from './ui/brand.js';
import { welcome, lockScreen, pinSetup, home, receiveView, sendView, explorer, blockView, txView, addressView, vault, networkView, UNIT } from './ui/screens.js';
import { shouldLock } from './ui/session-lock.js';
import { Chain, memoryChainStore } from './core/chain.js';
import { indexedDbChainStore } from './core/store.js';
import { KeyWallet, localKeyStore } from './core/keys.js';
import { Miner } from './core/miner.js';
import { NET, fmtLMN } from './core/params.js';
import { NostrSync } from './transport/nostr.js';
import { networkOptIn } from './transport/net-preference.js';

const ROUTES = {
  inicio: home, receber: receiveView, enviar: sendView, explorador: explorer,
  bloco: blockView, tx: txView, endereco: addressView, cofre: vault, rede: networkView,
};
// O explorador é público: abre sem carteira (blokun.org/#explorador).
const PUBLIC = new Set(['explorador', 'bloco', 'tx', 'endereco', 'rede']);
const MENU = [
  { id: 'explorador', label: 'explorador', sub: 'blocos, transações, endereços e emissão', icon: 'audit' },
  { id: 'rede', label: 'rede', sub: 'internet, relays e sincronização', icon: 'chain' },
  { id: 'cofre', label: 'cofre', sub: 'suas 9 palavras, backup e sair', icon: 'vault' },
  { id: 'trancar', label: 'trancar', sub: 'pede a senha para abrir de novo', icon: 'shield' },
];

const cleanup = new Set();
let ctx = null, route = 'inicio', arg = null, locking = false;

// ---------------------------------------------------------------- moldura
const field = h('canvas', { class: 'field', 'aria-hidden': 'true' });
const heightEl = h('button', { type: 'button', class: 'net', onclick: () => nav('rede') });
const menuBtn = h('button', { type: 'button', class: 'menu-btn', 'aria-label': 'mais', onclick: () => openMenu() }, h('i'), h('i'), h('i'));
const brandBtn = h('button', { type: 'button', class: 'brand', 'aria-label': 'início', onclick: () => nav('inicio'), html: `${logoSVG(30)}<b>BLOKUN</b>` });
const main = h('main', { class: 'view' }, h('div', { class: 'startup' }, h('div', { class: 'startup-mark', html: logoSVG(72) }), h('p', { role: 'status', id: 'boot' }, 'abrindo a cadeia…')));
document.getElementById('app').replaceChildren(field, h('header', { class: 'top' }, brandBtn, h('div', { class: 'top-r' }, heightEl, menuBtn)), main);

function updateHeader() {
  if (!ctx) return;
  const st = ctx.netStatus;
  const on = st?.running, live = on && st.connected > 0;
  const confirming = ctx.miner.running && ctx.miner.auto;
  heightEl.replaceChildren(h('i', { class: live ? 'live' : on ? 'wait' : 'off' }), `#${ctx.chain.height.toLocaleString('pt-BR')}`, confirming ? h('span', { class: 'confirming' }, ' · confirmando') : '');
  heightEl.title = live ? `conectado a ${st.connected} de ${st.relays.length} relays · tudo é conferido neste aparelho` : on ? 'conectando à internet…' : 'internet do Blokun desligada';
  const authed = ctx.wallet.ready && ctx.wallet.protected;
  menuBtn.hidden = !authed && !PUBLIC.has(route);
}

function openMenu() {
  const close = () => { sheet.classList.remove('open'); setTimeout(() => sheet.remove(), 250); };
  const authed = ctx.wallet.ready && ctx.wallet.protected;
  const items = MENU.filter((it) => authed || PUBLIC.has(it.id));
  const sheet = h('div', { class: 'sheet', onclick: (e) => { if (e.target === sheet) close(); } },
    h('div', { class: 'sheet-in' }, ...items.map((it) => h('button', { type: 'button', class: 'sheet-item', onclick: () => { close(); it.id === 'trancar' ? lockNow() : nav(it.id); } },
      svgIcon(it.icon, 20), h('span', {}, h('b', {}, it.label), h('small', {}, it.sub))))));
  document.body.append(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
}

// ---------------------------------------------------------------- navegação
function nav(to, a = null) {
  route = ROUTES[to] ? to : 'inicio'; arg = a;
  const hash = route === 'inicio' ? '' : `#${route}${a ? '/' + encodeURIComponent(a) : ''}`;
  if (location.hash !== hash) history.pushState(null, '', hash || location.pathname);
  render();
  scrollTo({ top: 0 });
}
function fromHash() {
  const [r, a] = location.hash.slice(1).split('/');
  route = ROUTES[r] ? r : 'inicio'; arg = a ? decodeURIComponent(a) : null;
}
addEventListener('popstate', () => { fromHash(); render(); });

function render() {
  if (!ctx || locking) return;
  for (const fn of cleanup) { try { fn(); } catch { /* ok */ } }
  cleanup.clear();
  const w = ctx.wallet;
  const shell = (el) => main.replaceChildren(h('div', { class: 'enter' }, el));
  brandBtn.classList.toggle('away', route !== 'inicio');
  updateHeader();
  if (PUBLIC.has(route)) return shell(ROUTES[route](ctx, nav, cleanup, arg));
  if (w.exists && w.locked) return shell(lockScreen(ctx, () => { resumeInternet(); render(); }, cleanup));
  if (!w.exists) return shell(welcome(ctx, () => render()));
  if (w.ready && !w.protected) return shell(pinSetup(ctx, () => { resumeInternet(); render(); }, cleanup));
  shell(ROUTES[route](ctx, nav, cleanup, arg));
}

// ---------------------------------------------------------------- trava automática
let hiddenAt = 0, lastTouch = Date.now();
async function lockNow() {
  if (!ctx?.wallet.protected || ctx.wallet.locked) return;
  locking = true;
  try { await ctx.wallet.lock(); } finally { locking = false; }
  route = 'inicio'; render();
}
document.addEventListener('visibilitychange', () => { hiddenAt = document.hidden ? Date.now() : 0; check(); });
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true });
function check() {
  if (!ctx?.wallet.ready || !ctx.wallet.protected || locking) return;
  if (shouldLock({ now: Date.now(), lastTouch, hiddenAt, route, visible: !document.hidden })) lockNow();
}
setInterval(check, 10_000);

// ---------------------------------------------------------------- internet
const kv = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ok */ } } };
function resumeInternet() { if (networkOptIn(kv)) ctx.net.start(); }

// ---------------------------------------------------------------- avisos discretos
function notice(text, kind = 'ok') {
  let host = document.querySelector('.notices');
  if (!host) { host = h('div', { class: 'notices' }); document.body.append(host); }
  const el = h('button', { type: 'button', class: `notice n-${kind}` }, h('i'), text);
  host.replaceChildren(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); };
  el.onclick = close; setTimeout(close, 4200);
}

// ---------------------------------------------------------------- abertura
async function boot() {
  const boot = document.getElementById('boot');
  const say = (t) => { if (boot) boot.textContent = t; };
  let chain;
  try { chain = await new Chain(indexedDbChainStore(`blokun-${NET.id}`)).init({ onProgress: (i, total) => say(`conferindo blocos guardados · ${i}/${total}`) }); }
  catch (e) { console.error(e); chain = await new Chain(memoryChainStore()).init(); toast('armazenamento indisponível: a cadeia fica só nesta sessão', 'err', 7000); }
  const wallet = new KeyWallet(localKeyStore(`blokun.keys.${NET.id}`));
  ctx = { chain, wallet, netStatus: null };
  ctx.miner = new Miner(chain, wallet, {});
  ctx.field = new BlockField(field, chain);
  ctx.net = new NostrSync(chain, {
    store: kv,
    retainFor: (address) => wallet.isMine(address),
    onStatus: (st) => { ctx.netStatus = st; updateHeader(); dispatchEvent(new CustomEvent('blokun:net', { detail: st })); },
  });
  ctx.setInternet = (on) => { kv.set('blokun.net.on', on ? '1' : '0'); on ? ctx.net.start() : ctx.net.stop(); };
  // O explorador público sincroniza mesmo sem carteira; a carteira trancada também acompanha a cadeia.
  resumeInternet();

  // confirmação automática: pagamento esperando bloco e ninguém minerando → minera devagar
  let lastPool = 0;
  setInterval(() => {
    const m = ctx.miner, pool = chain.mempool.size;
    if (!wallet.exists) return;
    if (pool > lastPool) m.optOut = false;
    lastPool = pool;
    const syncing = ctx.net.running && ctx.net.connected > 0 && !ctx.net.synced;
    if (pool > 0 && !m.running && !m.optOut && !syncing) { m.auto = true; m.start({ threads: 1 }).catch(() => { m.auto = false; }); updateHeader(); }
    else if (pool === 0 && m.running && m.auto) { m.stop(); m.auto = false; updateHeader(); }
  }, 4000);

  // avisos de recebimento e confirmação
  const seen = new Set(), waiting = new Map();
  let primed = false;
  const watch = () => {
    if (!wallet.ready) return;
    for (const it of wallet.history(chain, 30)) {
      if (it.kind === 'minerado') continue;
      if (it.height == null) waiting.set(it.txid, it);
      if (it.kind === 'recebido' && !seen.has(it.txid)) {
        seen.add(it.txid);
        if (primed) notice(`recebido +${fmtLMN(it.value, 4)} ${UNIT}${it.height == null ? ' · confirmando' : ''}`);
      }
    }
    for (const [txid, it] of waiting) {
      const height = chain.txLoc.get(txid);
      if (height === undefined) continue;
      waiting.delete(txid);
      if (primed) notice(`${it.kind} ${fmtLMN(it.value, 4)} ${UNIT} · confirmado no bloco #${height.toLocaleString('pt-BR')}`);
    }
    primed = true;
  };
  chain.onChange(() => { updateHeader(); watch(); });

  fromHash();
  render();
  watch();
}
boot();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { /* segue sem cache offline */ });
}
