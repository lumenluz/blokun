import { PARAMS_POOL } from './cadeia-partes.js';
import { EXTRA_BYTES } from './parte.js';
import { SINAL_RAIZ } from '../core/raiz.js';

export const TAMANHO_LISTA = 100;
export const SEGUNDOS_CAUDA = PARAMS_POOL.janela * PARAMS_POOL.tempoParte;
export const PAUSA_ENDERECOS = 'Pool pausada · endereços insuficientes para proteger os pagamentos.';
export const RENOVAR_ENDERECOS = 'Carteira › Baixar endereços (vem um conjunto novo) › substitua enderecos.txt › reinicie';

export function blocoDaPool(entry) {
  const extra = entry?.txs?.[0]?.tx?.coinbase?.extra;
  return (extra?.length === EXTRA_BYTES || extra?.length === EXTRA_BYTES + SINAL_RAIZ.length) && extra[0] === 66 && extra[1] === 75 && extra[2] === 80 && extra[3] === 49;
}

export function reservaDaCauda(blocos, blocosUltimaHora = 0) {
  // A janela inteira demora a refletir uma alta súbita. A hora mais recente
  // aumenta a proteção enquanto os blocos começam a chegar mais depressa.
  const estimativa = Math.max(blocos, blocosUltimaHora * SEGUNDOS_CAUDA / 3600);
  return Math.min(90, Math.max(10, Math.ceil(estimativa * 1.5) + 5));
}

const reservasPorPonta = new WeakMap();
export function reservaDaRede(chain) {
  const tip = chain.tip;
  if (!tip?.header) return reservaDaCauda(0);
  if (reservasPorPonta.has(tip)) return reservasPorPonta.get(tip);
  const desde = tip.header.time - SEGUNDOS_CAUDA;
  let blocos = 0, ultimaHora = 0;
  for (let h = chain.height; h >= 1; h--) {
    const entry = chain.entryAt(h);
    if (!entry?.header || entry.header.time < desde) break;
    if (blocoDaPool(entry)) {
      blocos++;
      if (entry.header.time >= tip.header.time - 3600) ultimaHora++;
    }
  }
  const reserva = reservaDaCauda(blocos, ultimaHora);
  reservasPorPonta.set(tip, reserva);
  return reserva;
}

export function precisaTrocar(livres, reserva) {
  return livres <= reserva;
}

export function enderecosInsuficientes() {
  return new Error(PAUSA_ENDERECOS);
}

export function limiteAviso(reserva) {
  return reserva + 50;
}

export function notificarEnderecos(log) {
  let anteriores, ultimoAviso = -Infinity, jaPausada = false;
  return ({ restantes, reserva, pagos, pausada, agora = Date.now() }) => {
    const novos = anteriores ? [...pagos]
      .filter(([hex, pagamento]) => anteriores.get(hex)?.altura !== pagamento.altura)
      .map(([, pagamento]) => pagamento)
      .sort((a, b) => a.altura - b.altura) : [];
    anteriores = pagos;
    let contagem = restantes + novos.filter(pagamento => pagamento.conta).length;
    for (const { altura, conta } of novos) {
      if (conta) contagem--;
      log(`Recebido no bloco #${altura} · restam ${contagem} endereços`);
    }
    if (pausada && !jaPausada) ultimoAviso = -Infinity;
    jaPausada = pausada;
    if (!pausada && restantes >= limiteAviso(reserva)) {
      ultimoAviso = -Infinity;
    } else if (agora - ultimoAviso >= 60_000) {
      log(`[ ATENÇÃO ] ${pausada ? PAUSA_ENDERECOS + ' ' : ''}${RENOVAR_ENDERECOS}`);
      ultimoAviso = agora;
    }
  };
}
