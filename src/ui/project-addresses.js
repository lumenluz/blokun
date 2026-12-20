import { addressFromText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { NET } from '../core/params.js';
import { PROJECT_BATCH_SIZE, projectPaymentBatch } from '../core/project-batches.js';
import { TAXA_TEXTO_COMPLETO } from '../pool/taxa.js';
import { TAXA_CARTEIRA_001 } from '../pool/taxa-carteira-001.js';
import { DOACAO_LISTA } from './donation.js';
import { DOACAO_CARTEIRA_001 } from './doacao-carteira-001.js';
import { downloadBlob, h } from './dom.js';
import { t } from './i18n.js';

export const PROJECT_PAYMENT_BATCHES = NET.hrp === 'blk1' ? [
  projectPaymentBatch(NET.id, 'pool-fee', TAXA_CARTEIRA_001),
  projectPaymentBatch(NET.id, 'donations', DOACAO_CARTEIRA_001),
] : [];

async function findRecipient(wallet, lines, signal) {
  for (const line of lines) {
    signal.throwIfAborted();
    const hex = toHex(await addressFromText(line));
    if (wallet.isMine(hex)) return hex;
  }
  return null;
}

export function projectAddressesPanel({ wallet, chain }, cleanup) {
  if (NET.hrp !== 'blk1') return document.createDocumentFragment();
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
  const buttons = actions.map(([purpose, filename, label]) => h('button', { type: 'button', class: 'link', onclick: async () => {
    if (busy || !wallet.ready || signal.aborted) return;
    busy = true;
    for (const button of buttons) button.disabled = true;
    try {
      note.textContent = t('Conferindo a carteira do projeto…');
      const master = wallet.master;
      const state = wallet.state;
      const lines = purpose === 'pool-fee'
        ? TAXA_TEXTO_COMPLETO().split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
        : DOACAO_LISTA;
      const recipient = await findRecipient(wallet, lines, signal);
      if (wallet.master !== master || wallet.state !== state) return;
      if (!recipient) throw new Error('Abra a carteira que já recebe para essa finalidade.');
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
  } }, label));
  return h('details', { class: 'wallet-history wallet-miner' }, h('summary', {}, t('Lotes de endereços do projeto')), note, buttons);
}
