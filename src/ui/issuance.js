import { h, pickFile } from './dom.js';
import { language, t } from './i18n.js';
import { formatPaymentAmount } from './payment-locale.js';
import { decodePacket, PKT } from '../core/packets.js';

export function issuancePanel(chain) {
  const { mined, remaining, unclaimed, cap } = chain.issuance();
  const amount = (value, label) => h('div', {}, h('b', {}, `${formatPaymentAmount(value)} BLUN`), h('span', {}, label));
  return h('section', { class: 'panel issuance', 'aria-label': t('Emissão verificada'), 'data-block-count': chain.height },
    h('div', { class: 'stats' }, h('div',{}, h('b',{},chain.height.toLocaleString(language())),h('span',{},t('Blocos minerados'))), amount(mined, t('Emitidos')), amount(remaining, t('Restam a minerar'))),
    h('p', { class: 'whisper' }, t('Cadeia verificada neste aparelho · {network} · bloco #{height}', { network: chain.net.id, height: chain.height.toLocaleString(language()) })),
    h('details', { class: 'scan-option' }, h('summary', {}, t('Conferir cálculo')),
      h('p', {}, t('Minerados soma as novas moedas de cada bloco. Taxas reaproveitam moedas existentes.')),
      h('p', {}, t('Restam a minerar soma as recompensas previstas para os próximos blocos. Recompensas que ficaram sem uso expiram.')),
      h('p', {}, t('Teto previsto em consenso: {cap} BLUN. Recompensas sem uso: {unclaimed} BLUN.', { cap: formatPaymentAmount(cap), unclaimed: formatPaymentAmount(unclaimed) })),
      h('p', {}, t('Hash da ponta')), h('code', { dir: 'ltr', translate: 'no' }, chain.tipHex)));
}

export function publicIssuance(chain) {
  const report = h('div', {}, issuancePanel(chain));
  const status = h('p', { role: 'status' }, chain.height === 0 ? t('Este aparelho só tem o bloco inicial. Importe um arquivo da cadeia para conferir mais blocos.') : '');
  const load = h('button', { class: 'link', onclick: async () => {
    const file = await pickFile('.blokun,application/octet-stream');
    if (!file || load.disabled) return;
    load.disabled = true;
    status.textContent = t('Verificando blocos…');
    try {
      if (file.size > 32 * 1024 * 1024) throw Error(t('Importe um lote de blocos de até 32 MiB.'));
      const packet = decodePacket(new Uint8Array(await file.arrayBuffer()));
      if (packet.type !== PKT.BLOCKS) throw Error(t('Selecione um arquivo de blocos Blokun.'));
      const counts = await chain.importBlocks(packet.blocks);
      report.replaceChildren(issuancePanel(chain));
      const rejected = (counts['inválido'] ?? 0) + (counts['órfão'] ?? 0);
      status.textContent = t(rejected ? '{count} blocos novos processados · {rejected} rejeitados ou com antecessor ausente.' : '{count} blocos novos processados.',
        { count: counts.aceito ?? 0, rejected });
    } catch (error) { status.textContent = error.message; }
    finally { load.disabled = false; }
  } }, t('Conferir arquivo .blokun'));
  return h('div', { class: 'screen chain' }, h('h1', { class: 'title' }, 'Blokun Scan'), report, status, load,
    h('button', { class: 'link', onclick: () => {
      history.replaceState(null, '', location.pathname + location.search);
      location.reload();
    } }, 'Abrir carteira'));
}
