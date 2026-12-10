// Blokun — telas. Poucos botões; cada opção aparece na etapa em que é usada.
import { h, svgIcon, toast, copyText, downloadBlob, pickFile } from './dom.js';
import { fmtLMN, NET, COIN } from '../core/params.js';
import { logoSVG, minerBlockSVG } from './brand.js';
import { internetSend, internetReceive } from './online-payment.js';
import { issuancePanel } from './issuance.js';
import { confirmationLabel } from './payment-record.js';
import { addressToText, addressFromText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { compactToTarget, targetZeroBits } from '../core/block.js';

export const UNIT = 'BLUN';
export const FEE = 10_000; // 0,0001 BLUN por transação (rede de testes)
const n = (x) => Number(x).toLocaleString('pt-BR');
const ago = (t) => {
  const s = Math.max(0, Math.round(Date.now() / 1000 - t));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return new Date(t * 1000).toLocaleDateString('pt-BR');
};
const short = (hex, k = 8) => (hex.length <= k * 2 ? hex : `${hex.slice(0, k)}…${hex.slice(-k)}`);

// ================================================================= SENHA

/** Teclado de senha: 6 pontos, teclas grandes, aceita o teclado físico. onSubmit → true | texto de erro. */
export function pinPad({ title, sub = '', onSubmit, cleanup }) {
  let pin = '', busy = false;
  const dots = h('div', { class: 'pin-dots' }, ...Array.from({ length: 6 }, () => h('i')));
  const msg = h('p', { class: 'pin-msg', role: 'status' }, sub);
  const paint = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < pin.length));
  const press = async (k) => {
    if (busy) return;
    if (k === '⌫') pin = pin.slice(0, -1); else if (pin.length < 6) pin += k;
    paint();
    if (pin.length < 6) return;
    busy = true; el.classList.add('busy');
    const r = await onSubmit(pin);
    busy = false; el.classList.remove('busy');
    if (r !== true) { msg.textContent = r || 'senha errada'; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); pin = ''; paint(); }
  };
  const keys = h('div', { class: 'pin-keys' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) =>
    k ? h('button', { type: 'button', class: 'pin-key', 'aria-label': k === '⌫' ? 'apagar' : k, onclick: () => press(k) }, k) : h('span')));
  const onKey = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('⌫'); };
  addEventListener('keydown', onKey);
  cleanup?.add(() => removeEventListener('keydown', onKey));
  const el = h('div', { class: 'pin' }, h('p', { class: 'pin-title' }, title), dots, msg, keys);
  return { el, destroy: () => removeEventListener('keydown', onKey) };
}

/** Pede a senha numa folha por cima da tela (assinar, mostrar as palavras, sair). */
export function askPin(wallet, title) {
  return new Promise((resolve) => {
    const close = (ok) => { pad.destroy(); sheet.classList.remove('open'); setTimeout(() => sheet.remove(), 250); resolve(ok); };
    const pad = pinPad({ title, onSubmit: async (p) => { if (await wallet.checkPin(p)) { close(true); return true; } return 'senha errada'; } });
    const sheet = h('div', { class: 'sheet', onclick: (e) => { if (e.target === sheet) close(false); } },
      h('div', { class: 'sheet-in pin-sheet' }, pad.el, h('button', { type: 'button', class: 'link', onclick: () => close(false) }, 'cancelar')));
    document.body.append(sheet);
    requestAnimationFrame(() => sheet.classList.add('open'));
  });
}

export function lockScreen(ctx, onOpen, cleanup) {
  const { wallet } = ctx;
  const KEY = 'blokun.pin.falhas';
  const fails = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{"n":0,"t":0}'); } catch { return { n: 0, t: 0 }; } };
  const pad = pinPad({
    title: 'digite sua senha', cleanup,
    onSubmit: async (p) => {
      const f = fails();
      const wait = f.n >= 5 ? Math.min(3600, 30 * 2 ** (f.n - 5)) * 1000 - (Date.now() - f.t) : 0;
      if (wait > 0) return `muitas tentativas · espere ${Math.ceil(wait / 1000)} s`;
      try { await wallet.unlock(p); localStorage.removeItem(KEY); pad.destroy(); onOpen(); return true; }
      catch { localStorage.setItem(KEY, JSON.stringify({ n: f.n + 1, t: Date.now() })); return f.n + 1 >= 5 ? 'senha errada · próximas tentativas com espera' : 'senha errada'; }
    },
  });
  return h('div', { class: 'screen gate' }, h('div', { class: 'gate-mark', html: logoSVG(64) }), pad.el,
    h('button', { type: 'button', class: 'link', onclick: () => {
      if (confirm('Esqueceu a senha? Dá para apagar a carteira deste aparelho e restaurar com as 9 palavras. Sem as palavras, as moedas se perdem. Continuar?')) { wallet.wipe(); localStorage.removeItem(KEY); onOpen(); }
    } }, 'esqueci a senha'));
}

export function pinSetup(ctx, onDone, cleanup) {
  const { wallet } = ctx;
  const root = h('div', { class: 'screen gate' });
  let first = null, pad = null;
  const ask = () => {
    pad?.destroy();
    pad = pinPad({
      cleanup,
      title: first ? 'repita a senha' : 'crie uma senha de 6 números',
      sub: first ? '' : 'ela tranca esta carteira neste aparelho · ninguém assina nada sem ela',
      onSubmit: async (p) => {
        if (!first) { first = p; ask(); return true; }
        if (p !== first) { first = null; setTimeout(ask, 700); return 'não bateu · vamos de novo'; }
        await wallet.setPin(p); pad.destroy(); onDone(); return true;
      },
    });
    root.replaceChildren(h('div', { class: 'gate-mark', html: logoSVG(56) }), pad.el);
  };
  ask();
  return root;
}

// ================================================================= ENTRADA

export function welcome(ctx, onDone) {
  const { chain, wallet } = ctx;
  const words = h('textarea', { class: 'mono', rows: 3, placeholder: 'suas 9 palavras, separadas por espaço', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const restore = h('div', { class: 'restore', hidden: true }, words,
    h('button', { type: 'button', class: 'cta ghost', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { toast('procurando suas moedas na cadeia…'); await wallet.restore(words.value, chain); onDone(); }
      catch (err) { toast(err.message, 'err'); e.currentTarget.disabled = false; }
    } }, 'restaurar carteira'));
  const create = h('button', { type: 'button', class: 'cta big', onclick: async () => {
    create.disabled = true; create.textContent = 'criando…';
    await wallet.createNew();
    onDone();
  } }, 'criar minha carteira');
  return h('div', { class: 'screen welcome' },
    h('div', { class: 'welcome-mark', html: logoSVG(92) }),
    h('h1', { class: 'wordmark' }, 'BLOKUN'),
    h('p', { class: 'tagline' }, 'dinheiro pós-quântico · bloco a bloco'),
    create,
    h('ul', { class: 'promises' },
      h('li', {}, 'assinaturas que computador quântico não falsifica'),
      h('li', {}, 'sem banco, sem dono: cada aparelho confere a cadeia inteira'),
      h('li', {}, 'toda operação pública, conferível no explorador')),
    h('button', { type: 'button', class: 'link', onclick: () => { restore.hidden = !restore.hidden; if (!restore.hidden) words.focus(); } }, 'já tenho uma carteira'),
    restore,
    h('p', { class: 'testnet-note' }, `rede pública de testes · ${NET.id} · as moedas daqui não têm valor`));
}

// ================================================================= INÍCIO

export function home(ctx, nav, cleanup) {
  const { chain, wallet, miner } = ctx;
  const cores = navigator.hardwareConcurrency || 2;
  const threads = Math.max(1, Math.min(cores - 1, 6));
  const balB = h('b', {}), balSub = h('small', { class: 'bal-sub' }), reminder = h('div', {});
  const block = h('button', { type: 'button', class: 'miner', 'aria-label': 'minerar', html: minerBlockSVG() });
  const status = h('p', { class: 'miner-status', role: 'status' });
  const found = h('div', { class: 'found-log' });
  const hist = h('section', { class: 'history' });
  let showAll = false, rate = 0;
  const mining = () => miner.running && !miner.auto;

  const paint = () => {
    const bal = wallet.balance(chain);
    balB.textContent = fmtLMN(bal.spendable + bal.immature + bal.incoming, 4);
    const sub = [];
    if (bal.immature) {
      const next = Math.min(...bal.coins.immature.map((c) => c.height + chain.net.coinbaseMaturity - (chain.height + 1)));
      sub.push(`${fmtLMN(bal.immature, 4)} amadurecendo · libera em ${Math.max(1, next)} ${next <= 1 ? 'bloco' : 'blocos'}`);
    }
    if (bal.incoming) sub.push(`${fmtLMN(bal.incoming, 4)} a confirmar`);
    balSub.textContent = sub.join(' · ');
    const total = bal.spendable + bal.immature + bal.incoming;
    reminder.replaceChildren(total > 0 && !wallet.state.backedUp
      ? h('button', { type: 'button', class: 'hint', onclick: () => nav('cofre') }, svgIcon('vault', 16), 'guarde suas 9 palavras: são a chave das suas moedas') : '');
    block.classList.toggle('on', mining());
    ctx.field?.setMining(mining());
    if (mining()) {
      const target = compactToTarget(chain.nextBits(chain.tip));
      const eta = rate ? Math.round(2 ** targetZeroBits(target) / rate) : null;
      status.replaceChildren(h('b', {}, `${n(Math.round(rate))} hash/s`), eta ? ` · próximo bloco ≈ ${eta < 90 ? `${eta} s` : `${Math.round(eta / 60)} min`}` : ' · aquecendo', h('br'), h('span', {}, 'toque no bloco para parar'));
    } else {
      status.textContent = total ? 'toque no bloco para minerar' : 'toque no bloco para minerar seus primeiros BLUN';
    }
    paintHistory();
  };

  const paintHistory = () => {
    const items = wallet.history(chain, 50);
    if (!items.length) { hist.replaceChildren(); return; }
    const icon = { minerado: 'mine', recebido: 'receive', enviado: 'send' };
    const shown = showAll ? items : items.slice(0, 3);
    hist.replaceChildren(h('h2', { class: 'label' }, 'movimentos'),
      ...shown.map((it) => h('button', { type: 'button', class: `h-row h-${it.kind}${it.height == null ? ' pending' : ''}`, onclick: () => nav('tx', it.txid) },
        h('span', { class: 'h-ico' }, svgIcon(icon[it.kind] || 'chain', 18)),
        h('span', { class: 'h-main' }, h('b', {}, it.kind), h('small', {}, it.height == null ? 'a confirmar' : `bloco #${n(it.height)}`)),
        h('span', { class: 'h-val' }, h('b', {}, `${it.kind === 'enviado' ? '−' : '+'}${fmtLMN(it.value, 4)}`), h('small', {}, it.time ? ago(it.time) : '')))),
      items.length > 3 ? h('button', { type: 'button', class: 'link', onclick: () => { showAll = !showAll; paintHistory(); } }, showAll ? 'menos' : `ver todos (${items.length})`) : '');
  };

  miner.h = {
    onTemplate: () => paint(),
    onRate: (r) => { if (r) rate = r; if (mining()) paint(); },
    onFound: (r, tpl) => {
      if (r.status !== 'aceito' || !mining()) return;
      block.classList.remove('hit'); void block.offsetWidth; block.classList.add('hit');
      found.prepend(h('div', { class: 'found' }, h('b', {}, `#${n(tpl.height)}`), h('code', {}, short(r.hex, 6)), h('span', {}, `+${fmtLMN(tpl.reward + tpl.fees, 4)} ${UNIT}`)));
      while (found.childNodes.length > 3) found.lastChild.remove();
    },
    onStop: () => paint(),
  };

  block.onclick = async () => {
    if (mining()) { miner.stop(); miner.optOut = true; paint(); return; }
    miner.auto = false; miner.optOut = false;
    if (miner.running) miner.stop();
    if (ctx.net?.running && ctx.net.connected > 0 && !ctx.net.synced) {
      status.textContent = 'baixando a cadeia antes de minerar…';
      for (let i = 0; i < 40 && !ctx.net.synced; i++) await new Promise((r) => setTimeout(r, 500));
    }
    await miner.start({ threads });
    paint();
  };

  cleanup.add(chain.onChange(() => paint()));
  paint();
  return h('div', { class: 'screen home' },
    h('section', { class: 'balance' }, h('small', {}, 'saldo'), h('div', { class: 'bal-line' }, balB, h('span', {}, UNIT)), balSub, reminder),
    h('div', { class: 'miner-wrap' }, block, status, found),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'act', onclick: () => nav('receber') }, svgIcon('receive', 22), h('span', {}, 'receber')),
      h('button', { type: 'button', class: 'act', onclick: () => nav('enviar') }, svgIcon('send', 22), h('span', {}, 'enviar'))),
    hist);
}

// ================================================================= RECEBER / ENVIAR

export function receiveView(ctx, nav, cleanup) {
  return h('div', { class: 'screen flow' }, h('h1', { class: 'title' }, 'receber'),
    h('p', { class: 'lead' }, 'Mostre o QR ou envie o endereço para quem vai pagar. O pagamento chega pela internet e aparece aqui.'),
    internetReceive(ctx, cleanup, (r) => nav('tx', r.txid)));
}

export function sendView(ctx, nav, cleanup) {
  return h('div', { class: 'screen flow' }, h('h1', { class: 'title' }, 'enviar'),
    internetSend(ctx, cleanup, { fee: FEE, authorize: (title) => askPin(ctx.wallet, title), openRecord: (r) => nav('tx', r.txid) }));
}

// ================================================================= EXPLORADOR PÚBLICO
// Tudo o que a cadeia guarda, aberto: blocos, transações, endereços, emissão e a rede.

function stat(value, label) { return h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label)); }

function networkStats(chain) {
  const tip = chain.tip;
  const span = Math.min(20, chain.height - 1); // sem o gênese (data fixa, distorce a média)
  let avg = null, hashrate = null;
  if (span >= 2) {
    const old = chain.entryAt(chain.height - span);
    avg = (tip.header.time - old.header.time) / span;
    const work = Number(tip.work - old.work);
    hashrate = avg > 0 ? work / (avg * span) : null;
  }
  const bits = targetZeroBits(compactToTarget(chain.nextBits(tip)));
  return h('div', { class: 'stats-grid' },
    stat(`#${n(chain.height)}`, 'altura'),
    stat(avg ? `${Math.round(avg)} s` : '—', `tempo médio entre blocos (alvo ${chain.net.blockTime} s)`),
    stat(`${bits} bits`, 'dificuldade do próximo bloco'),
    stat(hashrate ? `${n(Math.round(hashrate))} H/s` : '—', 'poder de mineração estimado'),
    stat(n(chain.mempool.size), 'transações esperando bloco'),
    stat(chain.tip ? ago(tip.header.time) : '—', 'último bloco'));
}

function blockRow(e, nav) {
  const txs = e.txs.length - 1;
  return h('button', { type: 'button', class: 'b-row', onclick: () => nav('bloco', e.hex) },
    h('span', { class: 'b-h' }, `#${n(e.height)}`),
    h('code', {}, short(e.hex, 6)),
    h('span', {}, txs ? `${txs} ${txs === 1 ? 'transação' : 'transações'}` : 'só recompensa'),
    h('small', {}, ago(e.header.time)));
}

export function explorer(ctx, nav, cleanup) {
  const { chain } = ctx;
  const q = h('input', { class: 'search', placeholder: `altura, hash, txid ou endereço ${NET.hrp}…`, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const go = async () => {
    const v = q.value.trim().toLowerCase();
    if (!v) return;
    if (/^#?\d+$/.test(v)) { const e = chain.entryAt(Number(v.replace('#', ''))); return e ? nav('bloco', e.hex) : toast('altura ainda não existe', 'err'); }
    if (/^[0-9a-f]{64}$/.test(v)) {
      if (chain.entries.has(v)) return nav('bloco', v);
      if (chain.txLoc.has(v) || chain.mempool.has(v)) return nav('tx', v);
      return toast('hash não encontrado nesta cadeia', 'err');
    }
    if (v.startsWith(NET.hrp)) { try { await addressFromText(v); return nav('endereco', v); } catch (e) { return toast(e.message, 'err'); } }
    toast('busca não reconhecida', 'err');
  };
  q.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  const list = h('div', { class: 'b-list' });
  const statsHost = h('div', {});
  const issuanceHost = h('div', {});
  const paint = () => {
    statsHost.replaceChildren(networkStats(chain));
    issuanceHost.replaceChildren(issuancePanel(chain));
    const rows = [];
    for (let i = chain.height; i >= Math.max(0, chain.height - 24); i--) rows.push(blockRow(chain.entryAt(i), nav));
    list.replaceChildren(...rows);
  };
  cleanup.add(chain.onChange(paint));
  paint();
  return h('div', { class: 'screen explorer' },
    h('h1', { class: 'title' }, 'explorador'),
    h('p', { class: 'lead' }, 'A cadeia Blokun inteira, conferida neste aparelho bloco a bloco. Nada aqui depende de confiar em servidor.'),
    h('div', { class: 'search-row' }, q, h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'buscar', onclick: go }, svgIcon('audit', 18))),
    statsHost,
    h('h2', { class: 'label' }, 'últimos blocos'), list,
    h('h2', { class: 'label' }, 'emissão'), issuanceHost);
}

export function blockView(ctx, nav, cleanup, hex) {
  const { chain } = ctx;
  const e = chain.entries.get(hex);
  if (!e) return h('div', { class: 'screen' }, h('p', { class: 'lead' }, 'Bloco não encontrado nesta cadeia.'));
  const inBest = chain.best[e.height] === hex;
  const conf = inBest ? chain.height - e.height + 1 : 0;
  const reward = e.txs[0].tx.outputs.reduce((s, o) => s + o.value, 0);
  const txRows = e.txs.map((t, i) => h('button', { type: 'button', class: 'b-row', onclick: () => nav('tx', t.txidHex) },
    h('span', { class: 'b-h' }, i === 0 ? 'recompensa' : `tx ${i}`), h('code', {}, short(t.txidHex, 6)),
    h('span', {}, `${fmtLMN(t.tx.outputs.reduce((s, o) => s + o.value, 0), 4)} ${UNIT}`), h('small', {}, `${t.tx.inputs?.length || 0} → ${t.tx.outputs.length}`)));
  const nav2 = h('div', { class: 'row center' },
    e.height > 0 ? h('button', { type: 'button', class: 'link', onclick: () => nav('bloco', e.prevHex) }, `← #${n(e.height - 1)}`) : '',
    inBest && chain.best[e.height + 1] ? h('button', { type: 'button', class: 'link', onclick: () => nav('bloco', chain.best[e.height + 1]) }, `#${n(e.height + 1)} →`) : '');
  return h('div', { class: 'screen explorer' },
    h('h1', { class: 'title' }, `bloco #${n(e.height)}`),
    h('dl', { class: 'kv' },
      h('dt', {}, 'hash'), h('dd', {}, h('code', {}, e.hex)),
      h('dt', {}, 'anterior'), h('dd', {}, h('code', {}, e.prevHex)),
      h('dt', {}, 'horário'), h('dd', {}, new Date(e.header.time * 1000).toLocaleString('pt-BR')),
      h('dt', {}, 'confirmações'), h('dd', {}, inBest ? n(conf) : 'fora da cadeia principal'),
      h('dt', {}, 'dificuldade'), h('dd', {}, `${targetZeroBits(e.target)} bits zero`),
      h('dt', {}, 'nonce'), h('dd', {}, h('code', {}, toHex(e.header.nonce))),
      h('dt', {}, 'raiz das transações'), h('dd', {}, h('code', {}, toHex(e.header.merkle))),
      h('dt', {}, 'recompensa + taxas'), h('dd', {}, `${fmtLMN(reward, 8)} ${UNIT}`),
      h('dt', {}, 'tamanho'), h('dd', {}, `${n(e.bytes.length)} bytes`)),
    nav2,
    h('h2', { class: 'label' }, `transações (${e.txs.length})`), h('div', { class: 'b-list' }, ...txRows));
}

export function txView(ctx, nav, cleanup, txid) {
  const { chain, wallet } = ctx;
  let tx = null, height = chain.txLoc.get(txid), where = 'confirmada';
  if (height !== undefined) {
    const e = chain.entryAt(height);
    tx = e?.txs.find((t) => t.txidHex === txid)?.tx;
  } else if (chain.mempool.has(txid)) { tx = chain.mempool.get(txid).tx; where = 'esperando bloco'; }
  if (!tx) return h('div', { class: 'screen explorer' }, h('h1', { class: 'title' }, 'transação'), h('code', { class: 'wrap' }, txid),
    h('p', { class: 'lead' }, 'Ainda não está nesta cadeia nem na fila. Se acabou de ser enviada, espere a internet entregar.'));
  const outs = h('div', { class: 'io' });
  const ins = h('div', { class: 'io' });
  (async () => {
    outs.replaceChildren(...await Promise.all(tx.outputs.map(async (o, i) => {
      const text = await addressToText(o.addr);
      const mine = wallet.ready && wallet.isMine(toHex(o.addr));
      return h('div', { class: `io-row${mine ? ' mine' : ''}` }, h('small', {}, `saída ${i}`),
        h('button', { type: 'button', class: 'addr-link', onclick: () => nav('endereco', text) }, short(text, 10)),
        h('b', {}, `${fmtLMN(o.value, 8)} ${UNIT}`));
    })));
    if (tx.coinbase) { ins.replaceChildren(h('div', { class: 'io-row' }, h('small', {}, 'entrada'), h('span', {}, `moeda nova do bloco #${n(tx.coinbase.height)}`))); return; }
    ins.replaceChildren(...tx.inputs.map((inp, i) => {
      const prev = toHex(inp.prevTxid);
      const o = chain.allOutputs.get(prev)?.[inp.prevIndex];
      return h('div', { class: 'io-row' }, h('small', {}, `entrada ${i}`),
        h('button', { type: 'button', class: 'addr-link', onclick: () => nav('tx', prev) }, `${short(prev, 6)}:${inp.prevIndex}`),
        h('b', {}, o ? `${fmtLMN(o.value, 8)} ${UNIT}` : '—'));
    }));
  })();
  const sumIn = tx.coinbase ? null : tx.inputs.reduce((s, inp) => s + (chain.allOutputs.get(toHex(inp.prevTxid))?.[inp.prevIndex]?.value || 0), 0);
  const sumOut = tx.outputs.reduce((s, o) => s + o.value, 0);
  return h('div', { class: 'screen explorer' },
    h('h1', { class: 'title' }, tx.coinbase ? 'recompensa de bloco' : 'transação'),
    h('dl', { class: 'kv' },
      h('dt', {}, 'txid'), h('dd', {}, h('code', {}, txid)),
      h('dt', {}, 'situação'), h('dd', {}, height !== undefined ? `${where} · ${confirmationLabel(chain, txid)}` : where),
      height !== undefined ? h('dt', {}, 'bloco') : '', height !== undefined ? h('dd', {}, h('button', { type: 'button', class: 'addr-link', onclick: () => nav('bloco', chain.best[height]) }, `#${n(height)}`)) : '',
      h('dt', {}, 'valor movido'), h('dd', {}, `${fmtLMN(sumOut, 8)} ${UNIT}`),
      sumIn !== null ? h('dt', {}, 'taxa') : '', sumIn !== null ? h('dd', {}, `${fmtLMN(sumIn - sumOut, 8)} ${UNIT}`) : '',
      h('dt', {}, 'assinaturas'), h('dd', {}, tx.coinbase ? 'não se aplica' : `${tx.inputs.length} W-OTS+ pós-quânticas, conferidas neste aparelho`)),
    h('h2', { class: 'label' }, 'de'), ins, h('h2', { class: 'label' }, 'para'), outs);
}

export function addressView(ctx, nav, cleanup, text) {
  const { chain } = ctx;
  const host = h('div', {});
  (async () => {
    let addrHex;
    try { addrHex = toHex(await addressFromText(text)); } catch (e) { host.replaceChildren(h('p', { class: 'lead' }, e.message)); return; }
    let balance = 0; const coins = [];
    for (const [k, u] of chain.utxo) if (u.addrHex === addrHex) { balance += u.value; coins.push([k, u]); }
    const seen = [];
    for (let i = chain.height; i >= 0 && seen.length < 40; i--) {
      for (const t of chain.entryAt(i).txs) {
        const got = t.tx.outputs.filter((o) => toHex(o.addr) === addrHex).reduce((s, o) => s + o.value, 0);
        const spent = (t.tx.inputs || []).some((inp) => chain.allOutputs.get(toHex(inp.prevTxid))?.[inp.prevIndex]?.addr && toHex(chain.allOutputs.get(toHex(inp.prevTxid))[inp.prevIndex].addr) === addrHex);
        if (got || spent) seen.push({ t, height: i, got, spent });
      }
    }
    host.replaceChildren(
      h('dl', { class: 'kv' }, h('dt', {}, 'endereço'), h('dd', {}, h('code', {}, text)),
        h('dt', {}, 'saldo confirmado'), h('dd', {}, `${fmtLMN(balance, 8)} ${UNIT}`),
        h('dt', {}, 'moedas'), h('dd', {}, n(coins.length))),
      h('h2', { class: 'label' }, 'movimentos'),
      h('div', { class: 'b-list' }, ...seen.map((s) => h('button', { type: 'button', class: 'b-row', onclick: () => nav('tx', s.t.txidHex) },
        h('span', { class: 'b-h' }, `#${n(s.height)}`), h('code', {}, short(s.t.txidHex, 6)),
        h('span', {}, s.spent ? 'saída' : `+${fmtLMN(s.got, 4)} ${UNIT}`), h('small', {}, ago(chain.entryAt(s.height).header.time))))));
  })();
  return h('div', { class: 'screen explorer' }, h('h1', { class: 'title' }, 'endereço'), host,
    h('p', { class: 'whisper' }, 'Endereços W-OTS+ são de uso único: cada recebimento usa um endereço novo, para nunca reaproveitar a chave.'));
}

// ================================================================= COFRE

export function vault(ctx, nav) {
  const { wallet } = ctx;
  const words = (wallet.phrase || '').split(' ').filter(Boolean);
  const phrase = h('div', { class: 'phrase blur' }, ...words.map((w, i) => h('span', {}, h('i', {}, i + 1), w)));
  const done = h('button', { type: 'button', class: 'cta', onclick: () => { wallet.state.backedUp = true; wallet.save(); toast('palavras guardadas', 'ok'); nav('inicio'); } }, svgIcon('check', 18), 'anotei no papel');
  const reveal = h('button', { type: 'button', class: 'cta', onclick: async () => {
    if (!(await askPin(wallet, 'senha para mostrar as palavras'))) return;
    phrase.classList.remove('blur'); reveal.replaceWith(done);
  } }, svgIcon('eye', 18), 'mostrar minhas 9 palavras');
  const more = h('div', { class: 'row center wrap', hidden: true },
    h('button', { type: 'button', class: 'chip', onclick: () => downloadBlob(new Blob([wallet.exportBackup()], { type: 'application/json' }), `blokun-chaves-${Date.now()}.json`) }, svgIcon('download', 16), 'exportar backup cifrado'),
    h('button', { type: 'button', class: 'chip', onclick: async () => {
      const f = await pickFile('.json,application/json'); if (!f) return;
      try { wallet.importBackup(await f.text()); toast('chaves restauradas', 'ok'); nav('inicio'); } catch (e) { toast(e.message, 'err'); }
    } }, svgIcon('upload', 16), 'importar backup'));
  return h('div', { class: 'screen vault' },
    h('h1', { class: 'title' }, 'cofre'),
    h('p', { class: 'lead' }, 'Estas 9 palavras recuperam todas as suas moedas em qualquer aparelho. Escreva no papel. Nunca mostre a ninguém, nem a quem diga ser do Blokun.'),
    phrase, reveal,
    h('button', { type: 'button', class: 'link', onclick: () => { more.hidden = !more.hidden; } }, 'backup em arquivo'), more,
    h('button', { type: 'button', class: 'leave', onclick: async () => {
      if (!(await askPin(wallet, 'senha para sair da carteira'))) return;
      if (!confirm('Sair desta carteira apaga as chaves DESTE aparelho. Para voltar, você vai precisar das 9 palavras. Já guardou as 9 palavras?')) return;
      ctx.miner?.stop(); wallet.wipe(); toast('carteira removida deste aparelho', 'ok'); nav('inicio');
    } }, 'sair desta carteira'));
}

// ================================================================= REDE

export function networkView(ctx, nav, cleanup) {
  const host = h('div', {});
  const paint = () => {
    const st = ctx.netStatus || { running: false, connected: 0, relays: [] };
    host.replaceChildren(
      h('div', { class: 'stats-grid' }, stat(st.running ? `${st.connected}/${st.relays.length}` : 'desligada', 'relays conectados'), stat(NET.id, 'rede'), stat(ctx.net.synced ? 'em dia' : 'baixando', 'cadeia')),
      h('div', { class: 'b-list' }, ...st.relays.map((r) => h('div', { class: 'b-row static' }, h('span', { class: `dot ${r.state === 'conectado' ? 'on' : ''}` }), h('code', {}, r.url), h('small', {}, r.state)))),
      h('button', { type: 'button', class: 'cta ghost', onclick: () => { ctx.setInternet(!st.running); setTimeout(paint, 300); } }, st.running ? 'desligar a internet do Blokun' : 'ligar a internet do Blokun'));
  };
  const onNet = () => paint();
  addEventListener('blokun:net', onNet); cleanup.add(() => removeEventListener('blokun:net', onNet));
  paint();
  return h('div', { class: 'screen explorer' }, h('h1', { class: 'title' }, 'rede'),
    h('p', { class: 'lead' }, 'Blocos e pagamentos viajam por relays públicos do protocolo Nostr. O aparelho não confia em nenhum deles: tudo o que chega é conferido aqui, bloco a bloco e assinatura a assinatura.'),
    host);
}

export { COIN };
