import { h, pickFile } from './dom.js';
import { fmtLMN } from '../core/params.js';
import { decodePacket, PKT } from '../core/packets.js';

export function issuancePanel(chain) {
  const { mined, remaining, unclaimed, cap } = chain.issuance();
  const amount = (value, label) => h('div', {}, h('b', {}, `${fmtLMN(value)} BLUN`), h('span', {}, label));
  return h('section', { class: 'panel issuance', 'aria-label': 'Emissão verificada', 'data-block-count': chain.height },
    h('div', { class: 'stats' }, h('div',{}, h('b',{},chain.height.toLocaleString('pt-BR')),h('span',{},'Blocos minerados')), amount(mined, 'Emitidos'), amount(remaining, 'Restam a minerar')),
    h('p', { class: 'whisper' }, `Cadeia verificada neste aparelho · ${chain.net.id} · bloco #${chain.height.toLocaleString('pt-BR')}`),
    h('details', { class: 'scan-option' }, h('summary', {}, 'Conferir cálculo'),
      h('p', {}, 'Minerados soma as novas moedas de cada bloco. Taxas reaproveitam moedas existentes.'),
      h('p', {}, 'Restam a minerar soma as recompensas previstas para os próximos blocos. Recompensas que ficaram sem uso expiram.'),
      h('p', {}, `Teto previsto em consenso: ${fmtLMN(cap)} BLUN. Recompensas sem uso: ${fmtLMN(unclaimed)} BLUN.`),
      h('p', {}, 'Hash da ponta'), h('code', {}, chain.tipHex)));
}

export function publicIssuance(chain) {
  const report = h('div', {}, issuancePanel(chain));
  const status = h('p', { role: 'status' }, chain.height === 0 ? 'Este aparelho só tem o bloco inicial. Importe um arquivo da cadeia para conferir mais blocos.' : '');
  const load = h('button', { class: 'link', onclick: async () => {
    const file = await pickFile('.blokun,application/octet-stream');
    if (!file || load.disabled) return;
    load.disabled = true;
    status.textContent = 'Verificando blocos…';
    try {
      if (file.size > 32 * 1024 * 1024) throw Error('Importe um lote de blocos de até 32 MiB.');
      const packet = decodePacket(new Uint8Array(await file.arrayBuffer()));
      if (packet.type !== PKT.BLOCKS) throw Error('Selecione um arquivo de blocos Blokun.');
      const counts = await chain.importBlocks(packet.blocks);
      report.replaceChildren(issuancePanel(chain));
      const rejected = (counts['inválido'] ?? 0) + (counts['órfão'] ?? 0);
      status.textContent = `${counts.aceito ?? 0} blocos novos processados${rejected ? ` · ${rejected} rejeitados ou com antecessor ausente` : ''}.`;
    } catch (error) { status.textContent = error.message; }
    finally { load.disabled = false; }
  } }, 'Conferir arquivo .blokun');
  return h('div', { class: 'screen chain' }, h('h1', { class: 'title' }, 'Blokun Scan'), report, status, load,
    h('button', { class: 'link', onclick: () => {
      history.replaceState(null, '', location.pathname + location.search);
      location.reload();
    } }, 'Abrir carteira'));
}
