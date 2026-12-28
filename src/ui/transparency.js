import { language, t } from './i18n.js';
import { formatPaymentAmount } from './payment-locale.js';
// Blokun — Transparência: a cadeia inteira, aberta e conferida neste aparelho.
// Minimalista: busca, quatro números, últimos blocos. Um toque abre bloco, transação ou endereço.
import { h, toast, copyText, downloadBlob } from './dom.js';
import { NET } from '../core/params.js';
import { lerEndereco } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { compactToTarget, targetZeroBits } from '../core/block.js';
import { confirmacoes, confirmationLabel } from './payment-record.js';
import { scanBlockSignature, scanDelayedPayments, scanPublicationKeys, scanReplacedBlocks } from './scan-mining.js';
import { blocosCsv, recompensasCsv, taxasDoBloco } from './scan-export.js';
import { scanPoolPanel } from './scan-pool.js';
import { donationBox } from './donation.js';
import { rotaDe, linkPublico, lerRota } from './scan-route.js';
import { networkPanel } from './scan-network.js';
import { eFixo, lerTransacao, movimentosDoEndereco, tipoDaTransacao, usoDoEndereco } from './scan-raiz.js';
const lerRotaHash = () => lerRota(location.hash);

const UNIT = 'BLUN';
const n = (x) => Number(x).toLocaleString(language());
const short = (hex, k = 8) => (hex.length <= k * 2 ? hex : `${hex.slice(0, k)}…${hex.slice(-k)}`);
const ago = (time) => {
  const s = Math.max(0, Math.round(Date.now() / 1000 - time));
  if (s < 60) return t('há {seconds} s', { seconds: s });
  if (s < 3600) return t('há {minutes} min', { minutes: Math.round(s / 60) });
  if (s < 86400) return t('há {hours} h', { hours: Math.round(s / 3600) });
  return new Date(time * 1000).toLocaleString(language(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
// Recuperações: a moeda presa volta ao dono sem assinatura nova (docs/ENDERECO-RAIZ.md).
const NOMES = { recompensa: 'Recompensa de bloco', pagamento: 'Pagamento', destravamento: 'Moeda destravada', devolucao: 'Devolução', 'segundo-deposito': 'Depósito recuperado' };
const EXPLICA = {
  destravamento: 'Uma moeda presa voltou para o mesmo endereço fixo.',
  devolucao: 'O pagamento original não podia mais valer. As moedas voltaram para quem pagou.',
  'segundo-deposito': 'O endereço de uso único já tinha feito um envio. O novo depósito foi para o dono.',
};
const sumOut = (tx) => tx.outputs.reduce((s, o) => s + o.value, 0);

function cubeIcon(gold = false) {
  const t = gold ? '#e6b25f' : '#c9cdd3', l = gold ? '#a8772e' : '#80868e', r = gold ? '#7a5420' : '#50555c';
  return h('span', { class: 'tp-cube', 'aria-hidden': 'true', html:
    `<svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 3 21 8 12 13 3 8Z" fill="${t}"/><path d="M3 8 12 13 12 22 3 17Z" fill="${l}"/><path d="M12 13 21 8 21 17 12 22Z" fill="${r}"/></svg>` });
}

// "Blokun" é o texto padrão que o app e o minerador oficial escrevem em todo bloco, de qualquer pessoa:
// mostra como "app oficial" para ninguém achar que é um minerador só (nem o fundador).
const sigLabel = (s) => s === 'Blokun' ? t('app oficial') : s;
const sigTitle = (s) => s === 'Blokun' ? t('Minerado pelo app ou minerador oficial (qualquer pessoa)') : s === 'Pool Blokun' ? t('Minerado pela pool oficial (vários mineradores)') : t('Assinatura escrita pelo programa de quem minerou');
// Quem minerou: a chave Nostr que anunciou o bloco primeiro (fica igual para o mesmo aparelho/programa).
// Se a recompensa caiu nesta carteira, mostra "você".
const chaves = new Map();
let buscandoChaves = false;
const duracao = (s) => s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;

export function transparencyView(ctx, cleanup, { start = null, publico = false } = {}) {
  const { chain } = ctx;
  const root = h('section', { class: 'screen transparency', 'aria-label': t('Transparência da rede Blokun') });
  const stack = [];
  let current = null;
  let offHome = null, vista = 0;
  // Fatos que este aparelho observou desde que a tela abriu; só aparecem quando acontecem.
  let ponta = chain.tip, trocas = 0, ultimaTroca = 0;
  cleanup.add(chain.onChange(() => {
    const trocados = scanReplacedBlocks(chain, ponta);
    ponta = chain.tip;
    if (trocados) { trocas++; ultimaTroca = trocados; }
  }));
  const poolPanel = scanPoolPanel(ctx, cleanup);
  const donate = donationBox(chain, cleanup);
  cleanup.add(() => { vista++; offHome?.(); });

  const back = h('button', { type: 'button', class: 'tp-back', 'aria-label': t('Voltar'), hidden: true, onclick: () => { stack.pop(); current = stack.pop() || null; render(current); } }, '‹');
  const body = h('div', { class: 'tp-body' });
  root.append(h('header', { class: 'tp-head' }, back,
    h('div', {}, h('h1', {}, t('Transparência')), h('p', {}, t('Cada bloco da rede Blokun, aberto e conferido neste aparelho.')))), body);

  const open = (view) => { current = view; render(view); };
  // Link direto (#scan/bloco/123): a altura ou o hash viram o bloco assim que a cadeia o tiver.
  const resolver = (v) => {
    if (v?.kind !== 'block' || v.hex) return v;
    const hex = /^\d+$/.test(v.ref) ? chain.entryAt(Number(v.ref))?.hex : chain.entries.has(v.ref) ? v.ref : null;
    return hex ? { kind: 'block', hex } : v;
  };
  const existe = (v) => v.kind === 'block' ? !!v.hex : v.kind === 'tx' ? chain.txLoc.has(v.txid) || chain.mempool.has(v.txid) : true;
  let esperaTimer = 0;
  cleanup.add(() => clearTimeout(esperaTimer));
  function render(view, { empilhar = true } = {}) {
    offHome?.();
    offHome = null;
    vista++;
    clearTimeout(esperaTimer);
    poolPanel.pause();
    if (view) view = resolver(view);
    if (view && empilhar) stack.push(view);
    current = view;
    back.hidden = !view;
    if (publico) { try { history.replaceState(null, '', '#' + rotaDe(view, chain)); } catch { /* arquivo local */ } }
    const v = view || { kind: 'home' };
    if (view && !existe(v) && ctx.net) {
      // Ainda baixando a cadeia: espera o item chegar em vez de dizer que não existe.
      body.replaceChildren(h('p', { class: 'tp-empty' }, t('Procurando na rede…')));
      offHome = chain.onChange(() => { const r = resolver(view); if (existe(r)) { stack.pop(); render(r); } });
      esperaTimer = setTimeout(() => { offHome?.(); offHome = null; body.replaceChildren(conteudo(v)); }, 60_000);
      return;
    }
    body.replaceChildren(conteudo(v));
    if (!view) { poolPanel.resume(); }
    root.scrollIntoView?.({ block: 'start' });
  }
  function conteudo(v) {
    if (v.kind === 'home') return home();
    const detalhe = v.kind === 'block' ? (v.hex ? blockView(v.hex) : h('p', { class: 'tp-empty' }, t('Bloco não encontrado nesta cadeia.')))
      : v.kind === 'tx' ? txView(v.txid) : addrView(v.text);
    const copiar = h('button', { type: 'button', class: 'tp-share', onclick: () => { copyText(linkPublico(rotaDe(v, chain))); copiar.textContent = t('Link copiado'); setTimeout(() => { copiar.textContent = t('Copiar link'); }, 2000); } }, t('Copiar link'));
    return h('div', { class: 'tp-detail-wrap' }, h('div', { class: 'tp-share-bar' }, copiar), detalhe);
  }
  if (publico) {
    const aoMudar = () => { const r = lerRotaHash(); if (r !== undefined) { stack.length = 0; render(r); } };
    addEventListener('hashchange', aoMudar);
    cleanup.add(() => removeEventListener('hashchange', aoMudar));
  }

  function home() {
    const q = h('input', { class: 'tp-search-input', placeholder: t('Altura, hash, transação ou endereço {prefix}…', { prefix: NET.hrp }), autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', enterkeyhint: 'search' });
    const go = async () => {
      const v = q.value.trim().toLowerCase();
      if (!v) return;
      if (/^#?\d+$/.test(v)) { const e = chain.entryAt(Number(v.replace('#', ''))); return e ? open({ kind: 'block', hex: e.hex }) : toast(t('Esse bloco ainda não existe'), 'err'); }
      if (/^[0-9a-f]{64}$/.test(v)) {
        if (chain.entries.has(v)) return open({ kind: 'block', hex: v });
        if (chain.txLoc.has(v) || chain.mempool.has(v)) return open({ kind: 'tx', txid: v });
        return toast(t('Não encontrado nesta cadeia'), 'err');
      }
      if (v.startsWith(NET.hrp)) { try { await lerEndereco(v); return open({ kind: 'addr', text: v }); } catch (e) { return toast(e.message, 'err'); } }
      toast(t('Digite uma altura, um hash ou um endereço'), 'err');
    };
    q.onkeydown = (e) => { if (e.key === 'Enter') void go(); };
    const list = h('div', { class: 'tp-list' }), queue = h('p', { class: 'tp-queue' });
    const rede = networkPanel(ctx);
    let shown = 20;
    const more = h('button', { type: 'button', class: 'tp-more', onclick: () => { shown += 50; paint(); } });
    const paint = () => {
      rede.pintar();
      const rows = [], faltam = [];
      const last = Math.max(0, chain.height - shown + 1);
      for (let i = chain.height; i >= last; i--) {
        const e = chain.entryAt(i); if (!e) continue;
        const txs = e.txs.length - 1;
        const ant = i > 0 ? chain.entryAt(i - 1) : null;
        const intervalo = ant ? Math.max(0, e.header.time - ant.header.time) : null;
        const sig = i === 0 ? '—' : scanBlockSignature(e);
        const meu = i > 0 && ctx.wallet?.isMine && e.txs[0].tx.outputs.some((o) => ctx.wallet.isMine(toHex(o.addr)));
        const chave = chaves.get(e.hex);
        const quem = i === 0 ? '—' : meu ? t('você') : sig === 'Pool Blokun' ? 'pool' : chave ? chave.slice(0, 6) : chaves.has(e.hex) ? '?' : '…';
        if (i > 0 && !meu && sig !== 'Pool Blokun' && !chaves.has(e.hex)) faltam.push(e);
        rows.push(h('button', { type: 'button', class: 'tp-row', onclick: () => open({ kind: 'block', hex: e.hex }) },
          cubeIcon(i === chain.height), h('b', {}, `#${n(i)}`),
          h('span', {}, i === 0 ? t('gênese') : txs ? t(txs === 1 ? '{count} pagamento' : '{count} pagamentos', { count: txs }) : t('recompensa')),
          h('em', { class: 'tp-wide tp-who' + (meu ? ' me' : ''), title: meu ? t('A recompensa deste bloco caiu na sua carteira') : chave ? t('Chave que anunciou o bloco: {key}', { key: chave }) : t('Chave de quem anunciou o bloco') }, quem),
          h('em', { class: 'tp-wide tp-sig' + (sig === 'Pool Blokun' ? ' pool' : sig === 'Blokun' ? ' app' : ''), title: sigTitle(sig) }, sigLabel(sig)),
          h('em', { class: 'tp-wide', title: t('Tempo desde o bloco anterior') }, intervalo === null ? '—' : duracao(intervalo)),
          h('em', { class: 'tp-wide tp-num', title: t('Recompensa + taxas') }, i === 0 ? '—' : `${formatPaymentAmount(sumOut(e.txs[0].tx), 2)} ${UNIT}`),
          h('code', {}, short(e.hex, 5)), h('small', { title: new Date(e.header.time * 1000).toLocaleString(language()) }, ago(e.header.time))));
      }
      list.replaceChildren(...rows);
      if (faltam.length && !buscandoChaves && ctx.net?.connected && ctx.net.readBlockPublications) {
        buscandoChaves = true;
        (async () => {
          try {
            for (let k = 0; k < faltam.length; k += 24) {
              const lote = faltam.slice(k, k + 24);
              const evs = await ctx.net.readBlockPublications(lote);
              const mapa = await scanPublicationKeys(evs, lote, chain.net.id);
              for (const b of lote) chaves.set(b.hex, mapa.get(b.hex) || null);
            }
          } catch { /* sem relay: tenta de novo na próxima pintura */ }
          finally { buscandoChaves = false; if (list.isConnected) paint(); }
        })();
      }
      more.hidden = last === 0;
      more.textContent = t('Ver blocos anteriores · faltam {count} até a gênese', { count: n(last) });
      const m = chain.mempool.size;
      queue.textContent = m ? t(m === 1 ? '{count} pagamento esperando o próximo bloco' : '{count} pagamentos esperando o próximo bloco', { count: n(m) }) : t('Nenhum pagamento esperando bloco');
      const demora = scanDelayedPayments(chain), minutos = Math.ceil(chain.net.blockTime * 2 / 60);
      if (demora) queue.textContent += ' · ' + t(demora === 1 ? '{count} pagamento em espera neste aparelho há {minutes} min ou mais' : '{count} pagamentos em espera neste aparelho há {minutes} min ou mais', { count: demora, minutes: minutos });
      if (trocas) queue.textContent += ' · ' + t(trocas === 1 ? '{count} reorganização nesta sessão' : '{count} reorganizações nesta sessão', { count: trocas }) + ' · ' + t(ultimaTroca === 1 ? '{count} bloco substituído na última' : '{count} blocos substituídos na última', { count: ultimaTroca });
    };
    const offPaint = chain.onChange(paint);
    offHome = () => { offPaint?.(); rede.parar(); };
    paint();
    return h('div', { class: 'tp-home' },
      h('div', { class: 'tp-search' }, h('span', { 'aria-hidden': 'true', html: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>' }), q),
      rede.marcos, rede.element,
      h('aside', { class: 'tp-side' }, poolPanel.element, dadosAbertos()),
      h('div', { class: 'tp-main' }, h('div', { class: 'tp-section' }, h('h2', {}, t('Todos os blocos')), queue),
        h('div', { class: 'tp-cols tp-wide', 'aria-hidden': 'true' }, h('span', {}), h('span', {}, t('bloco')), h('span', {}, t('conteúdo')), h('span', {}, t('anúncio')), h('span', {}, t('programa')), h('span', {}, t('intervalo')), h('span', {}, t('recompensa')), h('span', {}, 'hash'), h('span', {}, t('quando'))),
        list, more, donate));
  }

  // A cadeia inteira em planilha: quem quiser estudar a rede tem os dados exatos, sem conclusão pronta nossa.
  function dadosAbertos() {
    const nota = h('p', { class: 'tp-mining-note', role: 'status' });
    const baixar = (rotulo, nome, montar) => h('button', { type: 'button', class: 'tp-share', onclick: async (ev) => {
      const b = ev.currentTarget; if (b.disabled) return;
      b.disabled = true; nota.textContent = t('Preparando o arquivo…');
      try {
        const altura = chain.height, texto = await montar(chain);
        downloadBlob(new Blob([texto], { type: 'text/csv;charset=utf-8' }), `blokun-${nome}-${altura}.csv`);
        nota.textContent = t('Arquivo pronto, até o bloco #{height}.', { height: n(altura) });
      } catch { nota.textContent = t('Não foi possível gerar o arquivo. Tente de novo.'); }
      finally { b.disabled = false; }
    } }, rotulo);
    return h('section', { class: 'tp-mining tp-dados' }, h('h2', {}, t('Dados abertos')),
      h('p', { class: 'tp-mining-note' }, t('A cadeia inteira em planilha (CSV), para você fazer a sua própria análise. Sai dos blocos conferidos neste aparelho.')),
      h('div', { class: 'tp-dados-acoes' }, baixar(t('Baixar blocos'), 'blocos', async (c) => blocosCsv(c)), baixar(t('Baixar recompensas'), 'recompensas', recompensasCsv)), nota);
  }

  const kv = (...pairs) => h('dl', { class: 'tp-kv' }, ...pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  const codeCopy = (text) => h('button', { type: 'button', class: 'tp-code', dir: 'ltr', translate: 'no', title: t('Copiar'), onclick: () => copyText(text) }, text);
  const link = (label, view) => h('button', { type: 'button', class: 'tp-link', onclick: () => open(view) }, label);

  function blockView(hex) {
    const e = chain.entries.get(hex);
    if (!e) return h('p', { class: 'tp-empty' }, t('Bloco não encontrado nesta cadeia.'));
    const inBest = chain.best[e.height] === hex, conf = inBest ? confirmacoes(chain, e.height) : 0;
    const reward = sumOut(e.txs[0].tx), taxas = taxasDoBloco(chain, e);
    const pai = chain.entries.get(e.prevHex), filho = inBest ? chain.entryAt(e.height + 1) : null;
    const rows = e.txs.map((transaction, i) => h('button', { type: 'button', class: 'tp-row', onclick: () => open({ kind: 'tx', txid: transaction.txidHex }) },
      cubeIcon(i === 0), h('b', {}, i === 0 ? t('Recompensa') : transaction.tx.version >= 3 ? t(NOMES[tipoDaTransacao(transaction.tx)]) : t('Pagamento {index}', { index: i })), h('span', {}, `${formatPaymentAmount(sumOut(transaction.tx), 8)} ${UNIT}`),
      h('code', {}, short(transaction.txidHex, 5)), h('small', {}, `${transaction.tx.inputs?.length || 0} → ${transaction.tx.outputs.length}`)));
    return h('div', { class: 'tp-detail' },
      h('div', { class: 'tp-title' }, cubeIcon(true), h('h2', {}, t('Bloco #{height}', { height: n(e.height) })),
        h('span', { class: 'tp-badge' }, inBest ? `${n(conf)} ${conf === 1 ? t('confirmação') : t('confirmações')}` : t('fora da cadeia principal'))),
      kv(['Hash', codeCopy(e.hex)], [t('Horário'), new Date(e.header.time * 1000).toLocaleString(language())],
        e.height > 0 ? [t('Assinatura do minerador'), `${sigLabel(scanBlockSignature(e))}${scanBlockSignature(e) === 'Blokun' ? t(' · texto padrão do app, usado por qualquer pessoa') : ''}`] : null,
        [t('Recompensa + taxas'), `${formatPaymentAmount(reward, 8)} ${UNIT}`], taxas ? [t('Taxas do bloco'), `${formatPaymentAmount(taxas, 8)} ${UNIT}`] : null,
        pai ? [t('Tempo desde o bloco anterior'), duracao(Math.max(0, e.header.time - pai.header.time))] : null, [t('Dificuldade'), `${targetZeroBits(e.target)} bits zero`],
        [t('Anterior'), e.height > 0 ? link(`#${n(e.height - 1)} · ${short(e.prevHex, 5)}`, { kind: 'block', hex: e.prevHex }) : '—'],
        filho ? [t('Próximo'), link(`#${n(filho.height)} · ${short(filho.hex, 5)}`, { kind: 'block', hex: filho.hex })] : null,
        [t('Raiz das transações'), codeCopy(toHex(e.header.merkle))], ['Nonce', codeCopy(toHex(e.header.nonce))], [t('Tamanho'), `${n(e.bytes.length)} bytes`]),
      h('div', { class: 'tp-section' }, h('h2', {}, t('Transações · {count}', { count: e.txs.length }))), h('div', { class: 'tp-list' }, ...rows));
  }

  function txView(txid) {
    let tx = null, height = chain.txLoc.get(txid);
    if (height !== undefined) tx = chain.entryAt(height)?.txs.find((t) => t.txidHex === txid)?.tx;
    else if (chain.mempool.has(txid)) tx = chain.mempool.get(txid).tx;
    if (!tx) return h('p', { class: 'tp-empty' }, t('Transação ainda não está nesta cadeia nem na fila.'));
    const ins = h('div', { class: 'tp-io' }), outs = h('div', { class: 'tp-io' }), taxa = h('span', { hidden: true }), extra = h('div', {}), tipo = tipoDaTransacao(tx);
    const ioRow = (main, value, sub = null) => h('div', { class: 'tp-io-row' }, h('div', { class: 'tp-io-who' }, main, sub), h('b', {}, value));
    const quem = (x) => x.texto ? h('span', {}, link(short(x.texto, 10), { kind: 'addr', text: x.texto }), x.fixo ? h('i', { class: 'tp-fixo' }, t('fixo')) : null) : h('span', {}, '—');
    const blun = (v) => v === null ? '—' : `${formatPaymentAmount(v, 8)} ${UNIT}`;
    (async () => {
      const r = await lerTransacao(chain, tx);
      outs.replaceChildren(...r.para.map((x) => ioRow(quem(x), blun(x.valor))));
      ins.replaceChildren(...(tx.coinbase ? [ioRow(h('span', {}, t('Moeda nova')), '', h('small', {}, t('recompensa do bloco #{height}', { height: n(tx.coinbase.height) })))]
        : r.de.map((x) => ioRow(quem(x), blun(x.valor), link(t('origem {ref}', { ref: `${short(x.origem, 5)}:${x.indice}` }), { kind: 'tx', txid: x.origem })))));
      if (r.taxa !== null) { taxa.textContent = t('taxa {amount} BLUN', { amount: formatPaymentAmount(r.taxa, 8) }); taxa.hidden = false; }
      const um = r.assinaturas === 1, conta = { count: r.assinaturas };
      extra.replaceChildren(kv([t('Transação'), codeCopy(txid)], height !== undefined && [t('Bloco'), link(`#${n(height)}`, { kind: 'block', hex: chain.best[height] })],
        r.original && [t('Pagamento original'), chain.txLoc.has(r.original) ? link(short(r.original, 10), { kind: 'tx', txid: r.original }) : codeCopy(r.original)],
        r.devolucao && [t('Se não puder valer, volta para'), link(short(r.devolucao, 10), { kind: 'addr', text: r.devolucao })],
        [t('Assinaturas'), tx.coinbase ? '—' : r.original ? t(um ? '{count} assinatura do pagamento original, conferida neste aparelho (W-OTS+)' : '{count} assinaturas do pagamento original, conferidas neste aparelho (W-OTS+)', conta)
          : t(um ? '{count} assinatura pós-quântica verificada neste aparelho (W-OTS+)' : '{count} assinaturas pós-quânticas verificadas neste aparelho (W-OTS+)', conta)]));
    })();
    const out = sumOut(tx);
    const conf = height !== undefined && chain.best[height] ? confirmacoes(chain, height) : 0;
    const when = height !== undefined ? chain.entryAt(height)?.header.time : null;
    const steps = h('div', { class: 'tp-conf', 'aria-label': t('{count} confirmações', { count: conf }) },
      ...Array.from({ length: 6 }, (_, i) => h('i', { class: i < conf ? 'on' : '' })));
    return h('div', { class: 'tp-detail' },
      h('div', { class: 'tp-hero' + (tx.coinbase ? ' coin' : '') },
        h('div', { class: 'tp-hero-top' }, cubeIcon(!tx.coinbase), h('span', {}, t(NOMES[tipo])),
          h('span', { class: 'tp-badge' }, height !== undefined ? confirmationLabel(chain, txid) : t('esperando bloco'))),
        h('div', { class: 'tp-hero-value' }, h('b', {}, formatPaymentAmount(out, 8)), h('small', {}, UNIT)),
        h('div', { class: 'tp-hero-meta' }, steps,
          h('span', {}, when ? new Date(when * 1000).toLocaleString(language()) : t('na fila do próximo bloco')),
          taxa), EXPLICA[tipo] ? h('p', { class: 'tp-explica' }, t(EXPLICA[tipo])) : null),
      h('div', { class: 'tp-flow' }, h('div', {}, h('h3', {}, t('De')), ins),
        h('span', { class: 'tp-arrow', 'aria-hidden': 'true', html: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15"/><path d="m13 6 6 6-6 6"/></svg>' }),
        h('div', {}, h('h3', {}, t('Para')), outs)),
      extra);
  }

  function addrView(text) {
    const vez = vista;
    const host = h('div', { class: 'tp-detail' }, h('p', { class: 'tp-empty' }, t('Conferindo…')));
    (async () => {
      let e;
      try { e = await lerEndereco(text); } catch (erro) { host.replaceChildren(h('p', { class: 'tp-empty' }, t(erro.message))); return; }
      if (vista !== vez) return; // a pessoa já abriu outra tela
      const a = toHex(e.addr);
      let ponta = null, timer = null;
      const pintar = () => {
        timer = null;
        if (ponta === chain.tipHex) return;
        ponta = chain.tipHex;
        const { saldo, moedas, lista } = movimentosDoEndereco(chain, e.tipo, a), uso = usoDoEndereco(chain, e.tipo, a);
        host.replaceChildren(
        h('div', { class: 'tp-title' }, cubeIcon(), h('h2', {}, eFixo(e.tipo) ? t('Endereço fixo') : t('Endereço'))),
        kv([t('Endereço'), codeCopy(text)], [t('Saldo confirmado'), `${formatPaymentAmount(saldo, 8)} ${UNIT}`], [t('Moedas'), n(moedas)],
          uso && [t('Pagamentos recebidos'), h('span', {}, t('{count} de {total}', { count: n(uso.recebidos), total: n(uso.cabem) }), uso.cheio ? h('small', { class: 'tp-cheio' }, t('Cheio: não recebe mais pagamentos')) : null)],
          uso && uso.minerados > 0 && [t('Recompensas de mineração'), t('{count} de {total}', { count: n(uso.minerados), total: n(uso.cabemMinerados) })]),
        h('div', { class: 'tp-section' }, h('h2', {}, t('Movimentos'))),
        lista.length ? h('div', { class: 'tp-list' }, ...lista.map((m) => h('button', { type: 'button', class: 'tp-row', onclick: () => open({ kind: 'tx', txid: m.txid }) },
          cubeIcon(m.tipo !== 'saida'), h('b', {}, `#${n(m.altura)}`), h('span', {}, m.tipo === 'saida' ? t('saída') : m.tipo === 'destravamento' ? t(NOMES.destravamento) : `+${formatPaymentAmount(m.valor, 8)} ${UNIT}`),
          h('code', {}, short(m.txid, 5)), h('small', {}, ago(chain.entryAt(m.altura).header.time)))))
          : h('p', { class: 'tp-empty' }, t(ctx.net && !chain.height ? 'Procurando na rede…' : 'Sem movimentos.')));
      };
      pintar();
      // Link aberto antes de a cadeia chegar, ou bloco novo: o saldo se corrige sozinho, no máximo a cada segundo e meio.
      const parar = chain.onChange(() => { timer ??= setTimeout(pintar, 1500); });
      offHome = () => { parar?.(); clearTimeout(timer); };
    })();
    return host;
  }

  render(start);
  return root;
}
