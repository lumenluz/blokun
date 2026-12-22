import { addressFromText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { NET } from '../core/params.js';
import { PROJECT_BATCH_SIZE, projectPaymentBatch } from '../core/project-batches.js';
import { TAXA_TEXTO_COMPLETO } from '../pool/taxa.js';
import { TAXA_CARTEIRA_001 } from '../pool/taxa-carteira-001.js';
import { DOACAO_LISTA } from './donation.js';
import { DOACAO_CARTEIRA_001 } from './doacao-carteira-001.js';
import { downloadBlob, h, svgIcon } from './dom.js';
import { t } from './i18n.js';

export const PROJECT_PAYMENT_BATCHES = NET.hrp === 'blk1' ? [
  projectPaymentBatch(NET.id, 'pool-fee', TAXA_CARTEIRA_001),
  projectPaymentBatch(NET.id, 'donations', DOACAO_CARTEIRA_001),
] : [];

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

export function projectAddressesPanel({ wallet, chain }, cleanup, recipients) {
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
  return h('div', { class: 'wallet-menu-stack' }, note, buttons);
}
