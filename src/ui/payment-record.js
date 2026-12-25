import { formatPaymentAmount } from './payment-locale.js';
import { language, t } from './i18n.js';

const SIGNED = ['signed', 'Entrega a confirmar', 'send', 'Pagamento assinado · entrega ainda não confirmada'];
const OUTGOING = {
  'pending-session': ['waiting', 'Entregue para validação', 'clock', 'Recibo da sessão · validação pendente no destino'],
  'validated-session': ['validated', 'Validado no destino', 'check', 'Recibo da sessão · validado no destino'],
  'pending-signal': ['signal-pending', 'Validação pendente sinalizada', 'sound', 'Sinal de recebimento não autenticado · validação pendente no destino'],
  signal: ['signal', 'Recebimento sinalizado', 'sound', 'Sinal de recebimento não autenticado'],
  history: ['history', 'Registro de envio', 'send', 'Registro local · entrega não comprovada'],
};

/** Confirmações de um bloco nesta altura. Zero enquanto o aparelho ainda não viu a rede verdadeira inteira. */
export const confirmacoes = (chain, height) => height === undefined || chain.trabalhoSuficiente === false ? 0 : chain.height - height + 1;

export function confirmationLabel(chain, txid) {
  const count = confirmacoes(chain, chain.txLoc.get(txid));
  return count === 1 ? t('1 confirmação') : t('{count} confirmações', { count: count.toLocaleString(language()) });
}

export function describePaymentRecord(record, chain, published = false) {
  const height = chain.txLoc.get(record.txid);
  const baixando = chain.trabalhoSuficiente === false;
  const included = height !== undefined && !baixando;
  const validated = !baixando && (included || chain.mempool.has(record.txid));
  const pending = baixando || (!validated && chain.pendingTx.has(record.txid));
  const ledger = included ? t('Incluído no bloco local #{height}', { height })
    : validated ? t('Aguardando inclusão em bloco local')
    : pending ? t('Aguardando dados da cadeia') : t('Fora da cadeia local atual');
  const outgoing = record.kind === 'enviado';
  if (record.receipt === 'internet' || record.channel === 'internet') {
    const amount = `${outgoing ? '−' : validated ? '+' : ''}${formatPaymentAmount(record.value)} BLUN`;
    const conf = confirmationLabel(chain, record.txid);
    if (included && !outgoing) return { status: 'included', title: t('Recebido'), icon: 'check', amount, evidence: t('Validado neste aparelho'), ledger, confirmation: conf };
    if (included) return { status: 'included', title: conf, icon: 'check', amount, evidence: t('Validado neste aparelho'), ledger };
    if (outgoing && published && validated) return { status: 'published', title: t('Publicado'), icon: 'send', amount, evidence: t('Recebido por um relay'), ledger: conf, confirmation: conf };
    if (outgoing && validated) return { status: 'queued', title: t('Aguardando publicação'), icon: 'clock', amount, evidence: t('Pagamento assinado'), ledger: conf };
    if (validated) return { status: 'received', title: t('Recebido'), icon: 'check', amount, evidence: t('Assinatura validada neste aparelho'), ledger, confirmation: t('Aguardando o próximo bloco') };
    return { status: 'review', title: pending ? t('Aguardando validação') : t('Fora da cadeia atual'), icon: 'clock', amount,
      evidence: outgoing ? t('Registro de envio') : t('Registro de recebimento'), ledger };
  }
  const [status, title, icon, evidence] = outgoing
    ? OUTGOING[record.receipt] ?? SIGNED
    : included ? ['included', 'Incluído em bloco', 'check', 'Assinatura validada neste aparelho']
      : validated ? ['received', 'Pagamento recebido', 'check', 'Assinatura validada neste aparelho']
        : pending ? ['waiting', 'Aguardando validação', 'clock', 'Dados guardados · valor indisponível']
          : ['rejected', 'Validação recusada', 'close', 'Valor indisponível'];
  const sign = outgoing ? '−' : validated ? '+' : '';
  const acoustic = record.channel === 'som';
  return { status, title: t(title), icon, ledger, amount: `${sign}${formatPaymentAmount(record.value)} BLUN`,
    evidence: record.receipt === 'receipt-unanswered' ? t('{evidence} · recibo sem retorno', { evidence: t(evidence) }) : t(evidence),
    confirmation: acoustic && (validated || pending) ? t('{count} na cadeia local', { count: confirmationLabel(chain, record.txid) }) : '' };
}

export function describeOfflineBond(record, chain) {
  if (!record || record.kind !== 'recebido') return null;
  if (chain.txLoc?.has(record.txid)) return null; // já confirmado em bloco
  const isOffline = record.receipt !== 'internet' && record.channel !== 'internet';
  if (!isOffline) return null;
  const mem = chain.mempool?.get?.(record.txid);
  const inputAddrs = new Set();
  if (mem?.tx?.inputs && chain.allOutputs) {
    for (const inp of mem.tx.inputs) {
      const prevHex = Array.from(inp.prevTxid, b => b.toString(16).padStart(2, '0')).join('');
      const prevOut = chain.allOutputs.get(prevHex)?.[inp.prevIndex];
      if (prevOut?.addr) inputAddrs.add(Array.from(prevOut.addr, b => b.toString(16).padStart(2, '0')).join(''));
    }
  }
  let covered = 0n;
  let minUnlock = Infinity;
  if (chain.utxo && inputAddrs.size) {
    for (const u of chain.utxo.values()) {
      if (!u?.bond || u.bond.unlockHeight <= chain.height) continue;
      const guardHex = u.bond.guardAddr ? Array.from(u.bond.guardAddr, b => b.toString(16).padStart(2, '0')).join('') : '';
      if (inputAddrs.has(u.addrHex) || (guardHex && inputAddrs.has(guardHex))) {
        covered += BigInt(u.value);
        if (u.bond.unlockHeight < minUnlock) minUnlock = u.bond.unlockHeight;
      }
    }
  }
  const needed = BigInt(Math.max(0, Math.trunc(Number(record.value) || 0)));
  if (covered >= needed && needed > 0n) {
    return {
      level: 'protected',
      label: t('Protegido por caução offline · {amount} BLUN travados até o bloco #{height}', { amount: formatPaymentAmount(covered, 4), height: minUnlock.toLocaleString(language()) }),
    };
  }
  if (covered > 0n) {
    return {
      level: 'partial',
      label: t('Caução parcial ({amount} BLUN) · confira a inclusão deste pagamento em bloco', { amount: formatPaymentAmount(covered, 4) }),
    };
  }
  return {
    level: 'none',
    label: t('Recebimento offline sem caução · risco de gasto duplo. Confira a inclusão deste pagamento em bloco.'),
  };
}
