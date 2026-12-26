// Endereço Raiz no relay: usa o mesmo código da rede, para nunca aceitar um formato que os nós recusariam ler.
// O relay.js continua sem imports; quem o monta (server.mjs, build.mjs) entrega este leitor.
import { NETWORKS } from '../src/core/params.js';
import { decodeTx, txidOf } from '../src/core/tx.js';
import { decodeLista } from '../src/pool/parte.js';
import { toHex } from '../src/core/bytes.js';

/** Transação de versão 2 ou 3: formato exato e txid. Devolve o motivo da recusa, ou null. */
async function pagamento(bytes, txid) {
  let lida;
  try { lida = decodeTx(bytes, 0, { raiz: true }); } catch { return 'pagamento'; }
  if (lida.off !== bytes.length) return 'tamanho do pagamento';
  return toHex(await txidOf(lida.tx)) === txid ? null : 'id do pagamento';
}

/** Lista da pool com duas raízes de 65.536, principal e reserva. */
function lista(bytes) {
  try { return decodeLista(bytes, { raiz: true }).every((e) => e.raiz); } catch { return false; }
}

/** Leitor para as redes cujos parâmetros já trazem a proposta. Hoje, nenhuma. */
export const leitorRaiz = (redes = Object.values(NETWORKS)) => ({ redes: new Set(redes.filter((n) => n.raiz).map((n) => n.id)), pagamento, lista });
