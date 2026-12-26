import { addressFromText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { NET } from '../core/params.js';
import { PROJECT_BATCH_SIZE, projectPaymentBatch } from '../core/project-batches.js';
import { TAXA_TEXTO_COMPLETO } from '../pool/taxa.js';
import { TAXA_CARTEIRA_001 } from '../pool/taxa-carteira-001.js';
import { DOACAO_LISTA } from './donation.js';
import { DOACAO_CARTEIRA_001 } from './doacao-carteira-001.js';
import { copyText, downloadBlob, h, svgIcon } from './dom.js';
import { t } from './i18n.js';

export const PROJECT_PAYMENT_BATCHES = NET.hrp === 'blk1' ? [
  projectPaymentBatch(NET.id, 'pool-fee', TAXA_CARTEIRA_001),
  projectPaymentBatch(NET.id, 'donations', DOACAO_CARTEIRA_001),
] : [];

/** Cada endereço fixo recebe a taxa de 32.768 blocos da pool, pelo menos 227 dias. Acrescentar outro depois obriga todos
 *  os mineradores a atualizar: por isso a carteira já cria oito, mais de quatro anos. */
export const RAIZES_DA_TAXA = 8;

let publicRecipients;
export async function projectRecipients(wallet) {
  if (NET.hrp !== 'blk1' || !wallet.ready) return new Map();
  const master = wallet.master;
  const state = wallet.state;
  // These are public lists. Decode once per app session and check the open wallet locally.
  publicRecipients ??= Promise.all([
    ['pool-fee', TAXA_TEXTO_COMPLETO().trim().split(/\r?\n/)],
    ['donations', DOACAO_LISTA],
  ].map(async ([purpose, lines]) => {
    const addresses = [];
    for (const line of lines) addresses.push(toHex(await addressFromText(line)));
    return [purpose, addresses];
  })).catch(error => { publicRecipients = undefined; throw error; });
  const lists = await publicRecipients;
  const owned = new Map();
  if (wallet.master !== master || wallet.state !== state) return owned;
  for (const [purpose, addresses] of lists) {
    const recipient = addresses.find(hex => wallet.isMine(hex));
    if (recipient) owned.set(purpose, recipient);
  }
  return owned;
}

export function projectAddressesPanel(ctx, cleanup, recipients) {
  const { wallet, chain } = ctx;
  const controller = new AbortController();
  const { signal } = controller;
  cleanup.add(() => controller.abort());
  const note = h('p', { class: 'wallet-miner-note', role: 'status' },
    t('Use a carteira original do projeto. Reabra esta opção após restaurar as palavras para recuperar o mesmo lote.'));
  const actions = [
    ['pool-fee', 'taxa-carteira-001.txt', t('Baixar 5.001 endereços da taxa')],
    ['donations', 'doacao-carteira-001.txt', t('Baixar 5.001 endereços de doação')],
  ];
  let busy = false;
  const buttons = actions.filter(([purpose]) => recipients.has(purpose)).map(([purpose, filename, label]) => h('button', { type: 'button', class: 'wallet-menu-action', onclick: async () => {
    if (busy || !wallet.ready || signal.aborted) return;
    busy = true;
    for (const button of buttons) button.disabled = true;
    try {
      note.textContent = t('Conferindo a carteira do projeto…');
      const master = wallet.master;
      const state = wallet.state;
      // The export verifies the recorded address against the active signing key again.
      const recipient = recipients.get(purpose);
      const progress = done => {
        note.textContent = t('Gerando {done} de {total}…', {
          done: done.toLocaleString(), total: PROJECT_BATCH_SIZE.toLocaleString(),
        });
      };
      progress(0);
      const text = await wallet.exportProjectAddresses(purpose, recipient, chain, { onProgress: progress, signal });
      if (signal.aborted || wallet.master !== master || wallet.state !== state) return;
      downloadBlob(new Blob([text], { type: 'text/plain' }), filename);
      note.textContent = t('Lista pronta ({file})', { file: filename });
      dispatchEvent(new Event('blokun:balance'));
    } catch (error) {
      if (!signal.aborted) note.textContent = t(error.message);
    } finally {
      busy = false;
      for (const button of buttons) button.disabled = false;
    }
  } }, svgIcon('download', 18), label));
  if (recipients.has('pool-fee')) buttons.push(botaoDasRaizes());
  return h('div', { class: 'wallet-menu-stack' }, note, buttons);

  /** Cria os endereços fixos da taxa (minutos, retoma se fechar) e entrega o texto público. */
  function botaoDasRaizes() {
    const prontas = () => wallet.raizesDaTaxa().length >= RAIZES_DA_TAXA, rotulo = h('span', {});
    const pintar = () => { rotulo.textContent = prontas() ? t('Copiar endereços fixos da taxa') : t('Criar endereços fixos da taxa'); };
    pintar();
    return h('button', { type: 'button', class: 'wallet-menu-action', onclick: async () => {
      if (busy || !wallet.ready || signal.aborted) return;
      const { master, state } = wallet, mesma = () => !signal.aborted && wallet.master === master && wallet.state === state;
      busy = true;
      for (const button of buttons) button.disabled = true;
      try {
        if (!prontas()) {
          ctx.segurarAberta?.(true); // leva mais que os 5 minutos da trava automática; some da tela e tranca em 1 minuto
          await wallet.garantirRaizesDaTaxa(RAIZES_DA_TAXA, { onProgress: ({ numero, total, fracao }) => {
            if (!mesma()) throw new Error('Carteira trancada');
            note.textContent = t('Criando o endereço fixo da taxa {n} de {total} · {percent}%. Deixe esta tela aberta; se fechar, continua de onde parou.', { n: numero, total, percent: Math.floor(fracao * 100) });
          } });
          if (!mesma()) return;
          note.textContent = t('Endereços fixos da taxa prontos. Toque para copiar; eles são públicos e podem ser enviados.');
        } else {
          const texto = await wallet.textoDasRaizesDaTaxa();
          if (!mesma()) return;
          if (!await copyText(texto, { notify: false })) downloadBlob(new Blob([texto], { type: 'text/plain' }), 'enderecos-fixos-da-taxa.txt');
          note.textContent = t('Endereços fixos da taxa copiados. São públicos: pode colar e enviar.');
        }
      } catch (error) {
        if (!signal.aborted) note.textContent = t(error.message);
      } finally {
        ctx.segurarAberta?.(false);
        busy = false; pintar();
        for (const button of buttons) button.disabled = false;
      }
    } }, svgIcon('vault', 18), rotulo);
  }
}
