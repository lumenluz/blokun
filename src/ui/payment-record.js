import { fmtLMN } from '../core/params.js';

const SIGNED = ['signed', 'Entrega a confirmar', 'send', 'Pagamento assinado · entrega ainda não confirmada'];
const OUTGOING = {
  'pending-session': ['waiting', 'Entregue para validação', 'clock', 'Recibo da sessão · validação pendente no destino'],
  'validated-session': ['validated', 'Validado no destino', 'check', 'Recibo da sessão · validado no destino'],
  'pending-signal': ['signal-pending', 'Validação pendente sinalizada', 'sound', 'Sinal de recebimento não autenticado · validação pendente no destino'],
  signal: ['signal', 'Recebimento sinalizado', 'sound', 'Sinal de recebimento não autenticado'],
  history: ['history', 'Registro de envio', 'send', 'Registro local · entrega não comprovada'],
};

export function confirmationLabel(chain, txid) {
  const height = chain.txLoc.get(txid);
  const count = height === undefined ? 0 : chain.height - height + 1;
  return count === 1 ? '1 confirmação' : `${count.toLocaleString('pt-BR')} confirmações`;
}

export function describePaymentRecord(record, chain, published = false) {
  const height = chain.txLoc.get(record.txid);
  const included = height !== undefined;
  const validated = included || chain.mempool.has(record.txid);
  const pending = !validated && chain.pendingTx.has(record.txid);
  const ledger = included ? `Incluído no bloco local #${height}`
    : validated ? 'Aguardando inclusão em bloco local'
    : pending ? 'Aguardando dados da cadeia' : 'Fora da cadeia local atual';
  const outgoing = record.kind === 'enviado';
  if (record.receipt === 'internet' || record.channel === 'internet') {
    const amount = `${outgoing ? '−' : validated ? '+' : ''}${fmtLMN(record.value)} BLUN`;
    const conf = confirmationLabel(chain, record.txid);
    if (included && !outgoing) return { status: 'included', title: 'Recebido', icon: 'check', amount, evidence: 'Validado neste aparelho', ledger, confirmation: conf };
    if (included) return { status: 'included', title: conf, icon: 'check', amount, evidence: 'Validado neste aparelho', ledger };
    if (outgoing && published && validated) return { status: 'published', title: 'Publicado', icon: 'send', amount, evidence: 'Recebido por um relay', ledger: conf, confirmation: conf };
    if (outgoing && validated) return { status: 'queued', title: 'Aguardando publicação', icon: 'clock', amount, evidence: 'Pagamento assinado', ledger: conf };
    if (validated) return { status: 'received', title: 'Recebido', icon: 'check', amount, evidence: 'Assinatura validada neste aparelho', ledger, confirmation: 'Aguardando o próximo bloco' };
    return { status: 'review', title: pending ? 'Aguardando validação' : 'Fora da cadeia atual', icon: 'clock', amount,
      evidence: outgoing ? 'Registro de envio' : 'Registro de recebimento', ledger };
  }
  const [status, title, icon, evidence] = outgoing
    ? OUTGOING[record.receipt] ?? SIGNED
    : included ? ['included', 'Incluído em bloco', 'check', 'Assinatura validada neste aparelho']
      : validated ? ['received', 'Pagamento recebido', 'check', 'Assinatura validada neste aparelho']
        : pending ? ['waiting', 'Aguardando validação', 'clock', 'Dados guardados · valor indisponível']
          : ['rejected', 'Validação recusada', 'close', 'Valor indisponível'];
  const sign = outgoing ? '−' : validated ? '+' : '';
  const acoustic = record.channel === 'som';
  return { status, title, icon, ledger, amount: `${sign}${fmtLMN(record.value)} BLUN`,
    evidence: record.receipt === 'receipt-unanswered' ? `${evidence} · recibo sem retorno` : evidence,
    confirmation: acoustic && (validated || pending) ? `${confirmationLabel(chain, record.txid)} na cadeia local` : '' };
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
      label: `Protegido por caução offline · ${fmtLMN(covered, 4)} BLUN travados até o bloco #${minUnlock.toLocaleString('pt-BR')}`,
    };
  }
  if (covered > 0n) {
    return {
      level: 'partial',
      label: `Caução parcial (${fmtLMN(covered, 4)} BLUN) · aguarde 1 bloco para garantia total`,
    };
  }
  return {
    level: 'none',
    label: 'Recebimento offline sem caução · risco de gasto duplo até sincronizar 1 bloco',
  };
}
