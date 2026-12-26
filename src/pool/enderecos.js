import { PARAMS_POOL } from './cadeia-partes.js';
import { EXTRA_BYTES, TIPO_RAIZ_POOL } from './parte.js';
import { inicioFilaCoinbase, SINAL_RAIZ } from '../core/raiz.js';
import { addressFromText, addressToText, lerEndereco } from '../core/address.js';
import { toHex } from '../core/bytes.js';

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

/**
 * enderecos.txt, gerado pela carteira. Só dados públicos: um endereço por linha e, com o Endereço Raiz, linhas
 * "# raiz <endereço>" na ordem em que a carteira criou as raízes. Versões antigas do minerador leem essas linhas como
 * comentário e seguem com os endereços comuns.
 */
export async function lerArquivoEnderecos(text) {
  const enderecos = new Map(), raizes = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    const raiz = /^#\s*raiz\b\s*(.*)$/i.exec(line)?.[1];
    if (raiz !== undefined) {
      const { tipo, addr } = await lerEndereco(raiz);
      if (tipo !== TIPO_RAIZ_POOL) throw new Error('A pool só usa raiz de 65.536 recebimentos.');
      if (raizes.some((r) => toHex(r.addr) === toHex(addr))) throw new Error('Raiz repetida no arquivo de endereços.');
      raizes.push({ tipo, addr });
    } else if (line && !line.startsWith('#')) {
      const address = await addressFromText(line);
      if (await addressToText(address) !== line.toLowerCase()) throw new Error('Use o arquivo de endereços gerado em Minerador do computador.');
      enderecos.set(toHex(address), address);
    }
  }
  if (enderecos.size < 20) throw new Error('A lista precisa ter pelo menos 20 endereços únicos.');
  if (raizes.length === 1) throw new Error('O arquivo de endereços precisa de duas raízes: a principal e a reserva.');
  return { enderecos, raizes };
}

/**
 * Principal e reserva da vez, só pelo que a cadeia mostra: nada para guardar, e dois aparelhos com o mesmo arquivo
 * escolhem igual. Em ordem: raízes com menos da metade usada, depois as metades que sobraram, depois as cheias.
 * A ordem importa para as 17 palavras: uma raiz só começa a receber depois que a anterior recebeu.
 */
export function escolherRaizes(raizes, gastas) {
  if (raizes.length < 2) return null;
  const grupo = (r) => { const n = gastas(r), total = inicioFilaCoinbase(r.tipo); return n < total / 2 ? 0 : n < total ? 1 : 2; };
  return raizes.map((r) => [grupo(r), r]).sort((a, b) => a[0] - b[0]).slice(0, 2).map(([, r]) => r);
}

export function limiteAviso(reserva) {
  return reserva + 50;
}

export function notificarEnderecos(log) {
  let anteriores, ultimoAviso = -Infinity, jaPausada = false;
  return ({ restantes, reserva, pagos, pausada, agora = Date.now(), unidade = 'endereços' }) => {
    const novos = anteriores ? [...pagos]
      .filter(([hex, pagamento]) => anteriores.get(hex)?.altura !== pagamento.altura)
      .map(([, pagamento]) => pagamento)
      .sort((a, b) => a.altura - b.altura) : [];
    anteriores = pagos;
    let contagem = restantes + novos.filter(pagamento => pagamento.conta).length;
    for (const { altura, conta } of novos) {
      if (conta) contagem--;
      log(`Recebido no bloco #${altura} · restam ${contagem} ${unidade}`);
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
