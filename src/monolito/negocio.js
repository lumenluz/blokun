// Preparar, anunciar e comprar Blokita com a carteira. As regras de posse estão em donos.js; as chaves, em core/keys.js.
// A venda é com sinal: o comprador paga 5% e reserva, depois paga o resto e a peça passa. Os dois não precisam estar no app ao
// mesmo tempo. A Blokun não cobra nada: só a taxa da rede.
import { concatBytes, fromHex, toHex } from '../core/bytes.js';
import { encodeTx } from '../core/tx.js';
import { MIN_RAIZ_NOS, TIPOS_RAIZ, folhaRaiz, nivelDoTipo, raizDoCaminho, sighashRaiz } from '../core/raiz.js';
import { SIG_BYTES, wotsAddressFromSig } from '../core/wots.js';
import { Donos, ESPERA, anuncio, precoValido, sinalDe, valorDa } from './donos.js';

const MAX_ENTRADAS = 40;
export const destino = (nome) => { const [t, a] = nome.split(':'); return { type: +t, addr: fromHex(a) }; };
const daPool = (extra) => String.fromCharCode(...extra.slice(0, 4)) === 'BKP1';

/** Quem é dono de cada peça, seguindo a cadeia do aparelho. provas: hash do bloco → { tipo, addr } já conferido. */
export class Posse {
  #vez = Promise.resolve();
  constructor({ inicio, forca, provas = new Map() }) { Object.assign(this, { inicio, forca, provas }); this.zerar(); }
  zerar() { this.donos = null; this.hex = null; this.semProva = new Map(); }
  /** Chegou a prova de um bloco da pool que estava sem dono: a leitura recomeça, porque a peça pode já ter sido passada. */
  prova(hex, dono) { if (this.provas.has(hex)) return; this.provas.set(hex, dono); if (this.semProva.has(hex)) this.velha = true; }
  /** Lê os blocos novos. Se a cadeia mudou de ramo, lê de novo desde o começo. */
  atualizar(chain) { const p = this.#vez.then(() => this.#ler(chain)); this.#vez = p.catch(() => {}); return p; }
  async #ler(chain) {
    while (true) {
      if (this.velha || (this.donos?.altura && chain.best[this.donos.altura] !== this.hex)) { this.velha = false; this.zerar(); }
      this.donos ??= new Donos({ inicio: this.inicio, forca: this.forca, nasce: (h) => this.#nasce(chain, h) });
      const h = this.donos.altura ? this.donos.altura + 1 : Math.max(1, this.inicio), hex = chain.best[h];
      if (hex === undefined) return this.donos;
      const txs = chain.entries.get(hex).txs.slice(1).map((x) => ({ id: x.txidHex, tx: x.tx, de: x.tx.inputs.map((i) => ({ type: 1, ...chain.allOutputs.get(toHex(i.prevTxid))[i.prevIndex] })) }));
      await this.donos.bloco(h, txs); this.hex = hex;
    }
  }
  #nasce(chain, h) {
    const hex = chain.best[h], cb = chain.entries.get(hex).txs[0].tx;
    if (daPool(cb.coinbase.extra)) { const d = this.provas.get(hex); if (!d) { this.semProva.set(hex, h); return null; } return { type: d.tipo, addr: d.addr }; }
    const o = cb.outputs[0]; return { type: o.type ?? 1, addr: o.addr };
  }
}
export const lerDonos = (chain, op) => new Posse(op).atualizar(chain);

export const minha = (w, nome) => w.state.raizes?.some((r) => `${r.tipo}:${r.addr}` === nome);
export const minhasPecas = (w, donos) => [...donos.pecas.values()].filter((p) => minha(w, p.dono));
/** Saldo que compra e duela: moedas de raiz prontas, sem as que carregam peças. */
export const saldoDeRaiz = (w, chain, donos) => w.coins(chain).spendable.filter((u) => u.chave !== undefined && !donos.ancoras.has(u.key));

/** Moedas que cobrem o valor exato ou deixam um troco que a rede aceita num Endereço Raiz. Menos moedas primeiro. */
export function juntar(moedas, valor, primeiro = []) {
  const serve = (l) => { const t = l.reduce((s, u) => s + u.value, 0) - valor; return t === 0 || t >= MIN_RAIZ_NOS ? { lista: l, troco: t } : null; };
  const resto = moedas.filter((u) => !primeiro.includes(u)).sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : 1)), usadas = [...primeiro];
  if (primeiro.length && serve(usadas)) return serve(usadas);
  const uma = [...resto].reverse().find((u) => serve([...usadas, u])); if (uma) return serve([...usadas, uma]);
  for (const u of resto) { if (usadas.length >= MAX_ENTRADAS - 1) break; usadas.push(u); const s = serve(usadas); if (s) return s; }
  throw new Error('Saldo no Endereço Raiz insuficiente');
}
export const entrada = (key, chave) => { const [t, i] = key.split(':'); return { prevTxid: fromHex(t), prevIndex: +i, chave, nos: null, sigs: [new Uint8Array(SIG_BYTES)] }; };
export const pagamento = (inputs, outputs, devolucao = null) => ({ version: 2, coinbase: null, inputs, outputs, devolucao, grupos: [] });
export const alturaDa = (chain) => (k) => chain.utxo.get(k)?.height ?? Infinity;

/**
 * Prende a peça numa moeda pequena do dono, para poder duelar. Só a taxa sai do saldo. Peça ainda sem moeda
 * vai para o Endereço Raiz comum da carteira: assim as achadas na pool e as compradas ficam juntas.
 */
export async function ancorar(w, chain, donos, h, taxa) {
  const p = donos.pecas.get(h); if (!p || !minha(w, p.dono)) throw new Error('Esta Blokita não é sua');
  if (p.duelo) throw new Error('Esta Blokita está num duelo'); if (p.venda) throw new Error('Esta Blokita está à venda'); if (p.nova) throw new Error('Esta Blokita já está sendo preparada');
  const livres = w.coins(chain).spendable; if (p.ancora && livres.some((u) => u.key === p.ancora)) throw new Error('Esta Blokita já está pronta');
  const moedas = saldoDeRaiz(w, chain, donos), dela = moedas.filter((u) => `${u.type}:${u.addrHex}` === p.dono).sort((a, b) => a.value - b.value);
  if (!dela.length) throw new Error('É preciso ter saldo no endereço que achou esta Blokita');
  const m = valorDa(h), falta = 2 * m + taxa, uma = dela.find((u) => u.value === falta || u.value >= falta + MIN_RAIZ_NOS) ?? dela.at(-1), { lista, troco } = juntar(moedas, falta, [uma]), r = p.ancora ? null : await w.garantirRaiz(chain), d = r ? { type: r.tipo, addr: fromHex(r.addr) } : destino(p.dono);
  const { tx, txidHex } = await w.assinarJunto(chain, pagamento(lista.map((u) => entrada(u.key, u.chave)), [{ value: m, ...d }, ...(troco ? [{ value: troco, ...d }] : []), { value: m, ...d }]));
  return guardar(w, tx, txidHex, { amount: 0, to: toHex(d.addr), fee: taxa });
}
export const guardar = (w, tx, txidHex, dados) => { const bytes = encodeTx(tx); w.guardarAssinado({ txidHex, bytes, ...dados }); return { bytes, txidHex }; };

/** Paga só com moedas de um endereço meu: é assim que a cadeia sabe quem anunciou, abriu a jogada ou pagou a aposta. */
export async function doMeuEndereco(w, chain, donos, dono, saidas, taxa, devolucao, dados) {
  const total = saidas.reduce((s, o) => s + o.value, 0) + taxa, moedas = saldoDeRaiz(w, chain, donos).filter((u) => `${u.type}:${u.addrHex}` === dono);
  let { lista, troco } = juntar(moedas, total + (saidas.length ? 0 : MIN_RAIZ_NOS)); if (!saidas.length) troco += MIN_RAIZ_NOS;
  const { tx, txidHex } = await w.assinarJunto(chain, pagamento(lista.map((u) => entrada(u.key, u.chave)), [...saidas, ...(troco ? [{ value: troco, ...destino(dono) }] : [])], devolucao));
  return guardar(w, tx, txidHex, { ...dados, fee: taxa });
}

// ---------- venda com sinal
/** O app só reserva com folga para o resto, e só paga o resto com a reserva confirmada e longe do fim do prazo. */
export const CONFIRMA_RESERVA = 3;
export const ULTIMO_BLOCO = ESPERA - 24;
const dela = (donos, h) => donos.pecas.get(h) ?? erro('Esta Blokita não existe');
const erro = (m) => { throw new Error(m); };
/** Põe à venda, muda o preço ou retira (preco 0). Só a taxa sai do saldo. */
export async function anunciar(w, chain, donos, h, preco, taxa) {
  const p = dela(donos, h); if (!minha(w, p.dono)) erro('Esta Blokita não é sua'); if (p.duelo) erro('Esta Blokita está num duelo');
  if (preco !== 0 && !precoValido(preco)) erro('O preço mínimo é 0,02 BLUN'); if (!p.venda && !preco) erro('Esta Blokita não está à venda'); if (donos.reservada(p)) erro('Alguém já pagou o sinal desta Blokita');
  if (!saldoDeRaiz(w, chain, donos).some((u) => `${u.type}:${u.addrHex}` === p.dono)) erro('É preciso ter saldo no endereço que guarda esta Blokita');
  return doMeuEndereco(w, chain, donos, p.dono, [], taxa, anuncio(h, preco), { amount: 0, to: p.dono.split(':')[1] });
}
/** Alguém já mandou um sinal para esta peça que ainda não entrou num bloco? O segundo perderia o dele. */
const sinalNaFila = (w, chain, h) => [...chain.mempool.values()].some((m) => { const z = m.tx.outputs.at(-1); return z.value === valorDa(h) && TIPOS_RAIZ.has(z.type) && !w.isMine(toHex(z.addr)); });
const meuNaFila = (w, chain, h) => [...chain.mempool.values()].some((m) => { const z = m.tx.outputs.at(-1); return z.value === valorDa(h) && TIPOS_RAIZ.has(z.type) && w.isMine(toHex(z.addr)); });
/** O que o comprador vê: { fase, valor }. fase: 'livre' | 'reservada' | 'enviada' | 'confirmando' | 'pagar' | 'tarde' | null. */
export function compraDe(w, chain, donos, h) {
  const p = donos.pecas.get(h), v = p?.venda; if (!v || minha(w, p.dono)) return null; const r = v.reserva, minhaReserva = r && minha(w, r.quem);
  if (meuNaFila(w, chain, h)) return { fase: 'enviada' };
  if (minhaReserva) { const n = donos.altura - r.altura; return { fase: n + 1 < CONFIRMA_RESERVA ? 'confirmando' : n > ULTIMO_BLOCO ? 'tarde' : 'pagar', valor: v.preco - r.pago, faltam: ULTIMO_BLOCO - n }; }
  if (donos.reservada(p) || v.muda || sinalNaFila(w, chain, h)) return { fase: 'reservada' };
  return { fase: 'livre', valor: sinalDe(v.preco) };
}
async function pagarAoDono(w, chain, donos, h, valor, quem, taxa) {
  const [tipo, addr] = donos.pecas.get(h).dono.split(':');
  return w.pay(chain, fromHex(addr), valor, taxa, { toType: +tipo, channel: 'internet', marca: { value: valorDa(h), tipo: quem.tipo, addr: quem.addr } });
}
/** Paga o sinal. preco: o que a pessoa viu e aceitou; se a cadeia mostra outro, nada é assinado. */
export async function reservar(w, chain, donos, h, preco, taxa) {
  const c = compraDe(w, chain, donos, h); if (c?.fase !== 'livre') erro('Esta Blokita não está livre agora'); if (donos.pecas.get(h).venda.preco !== preco) erro('O preço mudou. Veja o anúncio de novo.');
  if (w.balance(chain).spendable < preco + 2 * valorDa(h) + 2 * taxa) erro('O seu saldo não cobre o preço inteiro');
  return pagarAoDono(w, chain, donos, h, sinalDe(preco), await w.garantirRaiz(chain), taxa);
}
/** Paga o resto e leva a peça. */
export async function concluir(w, chain, donos, h, taxa) {
  const c = compraDe(w, chain, donos, h); if (c?.fase !== 'pagar') erro(c?.fase === 'tarde' ? 'O prazo está no fim: pagar agora poderia não valer' : 'A reserva ainda não está confirmada');
  const [tipo, addr] = donos.pecas.get(h).venda.reserva.quem.split(':'); return pagarAoDono(w, chain, donos, h, c.valor, { tipo: +tipo, addr }, taxa);
}

/** Caminho e assinatura vindos da outra pessoa, ou erro. Sem isso, a minha chave seria gasta num pagamento que a rede recusa. */
export async function conferirAssinatura(txid, i, e, { type, addr }, b) {
  const n = TIPOS_RAIZ.has(type) ? nivelDoTipo(type) : -1; if (b.length !== 1 + n * 32 + SIG_BYTES || b[0] !== n) throw new Error('assinatura do outro lado inválida');
  const nos = Array.from({ length: n }, (_, k) => b.slice(1 + k * 32, 33 + k * 32)), sig = b.slice(1 + n * 32);
  const folha = await folhaRaiz(e.chave, await wotsAddressFromSig(sig, await sighashRaiz(txid, i, e.prevTxid, e.prevIndex, type, addr, e.chave)));
  if (toHex(await raizDoCaminho(folha, e.chave, nos, type)) !== toHex(addr)) throw new Error('assinatura do outro lado inválida');
  return { nos, sigs: [sig] };
}
