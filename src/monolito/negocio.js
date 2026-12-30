// Ancorar, vender e comprar Blokita com a carteira. As regras de posse estão em donos.js; as chaves, em core/keys.js.
// Ordem da venda: o comprador monta o pagamento sem assinar, o vendedor assina a moeda da peça, o comprador confere,
// assina por último e envia. Até a última assinatura nada saiu de ninguém. A Blokun não cobra nada: só a taxa da rede.
import { concatBytes, fromHex, toHex } from '../core/bytes.js';
import { decodeCorpoRaiz, encodeTx, outKey, txidOf } from '../core/tx.js';
import { MIN_RAIZ_NOS, TIPOS_RAIZ, folhaRaiz, nivelDoTipo, raizDoCaminho, sighashRaiz } from '../core/raiz.js';
import { SIG_BYTES, wotsAddressFromSig } from '../core/wots.js';
import { Donos, conferirComprador, conferirVendedor, pessoa, saidasDaVenda, valorDa } from './donos.js';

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

function porDono(l) { const m = new Map(); for (const u of l) { const k = `${u.type}:${u.addrHex}`; m.set(k, [...(m.get(k) ?? []), u]); } return [...m.values()]; }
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
export const lerCorpo = (b) => { const c = decodeCorpoRaiz(b); if (c.inputs.some((e) => e.chave === undefined)) throw new Error('pagamento com moeda de uso único'); return pagamento(c.inputs.map((e) => entrada(outKey(toHex(e.prevTxid), e.prevIndex), e.chave)), c.outputs, c.devolucao); };
export const alturaDa = (chain) => (k) => chain.utxo.get(k)?.height ?? Infinity;

/** A voz da carteira vai escrita no pagamento: é com ela que o dono anuncia a peça depois. */
const falar = async (w) => ({ type: 1, addr: fromHex((await w.vozDoMercado()).pub) });
/**
 * Prende a peça numa moeda pequena do dono, para poder vender ou duelar. Só a taxa sai do saldo. Peça ainda sem moeda
 * vai para o Endereço Raiz comum da carteira: assim as achadas na pool e as compradas ficam juntas.
 */
export async function ancorar(w, chain, donos, h, taxa) {
  const p = donos.pecas.get(h); if (!p || !minha(w, p.dono)) throw new Error('Esta Blokita não é sua');
  if (p.duelo) throw new Error('Esta Blokita está num duelo'); if (p.nova) throw new Error('Esta Blokita já está sendo preparada');
  const livres = w.coins(chain).spendable; if (p.ancora && livres.some((u) => u.key === p.ancora)) throw new Error('Esta Blokita já está pronta');
  const moedas = saldoDeRaiz(w, chain, donos), dela = moedas.filter((u) => `${u.type}:${u.addrHex}` === p.dono).sort((a, b) => a.value - b.value);
  if (!dela.length) throw new Error('É preciso ter saldo no endereço que achou esta Blokita');
  const m = valorDa(h), falta = 2 * m + taxa, uma = dela.find((u) => u.value === falta || u.value >= falta + MIN_RAIZ_NOS) ?? dela.at(-1), { lista, troco } = juntar(moedas, falta, [uma]), r = p.ancora ? null : await w.garantirRaiz(chain), d = r ? { type: r.tipo, addr: fromHex(r.addr) } : destino(p.dono);
  const { tx, txidHex } = await w.assinarJunto(chain, pagamento(lista.map((u) => entrada(u.key, u.chave)), [{ value: m, ...d }, ...(troco ? [{ value: troco, ...d }] : []), { value: m, ...d }], await falar(w)));
  return guardar(w, tx, txidHex, { amount: 0, to: toHex(d.addr), fee: taxa });
}
export const guardar = (w, tx, txidHex, dados) => { const bytes = encodeTx(tx); w.guardarAssinado({ txidHex, bytes, ...dados }); return { bytes, txidHex }; };

function regras(w, chain, donos, { h, preco, taxa }, comprador) {
  const p = donos.pecas.get(h), ancora = p && donos.aVenda(h, p.dono, alturaDa(chain)); if (!ancora) throw new Error('Esta Blokita não pode ser vendida agora');
  const minhas = new Set(), valores = new Map(); for (const [k, u] of chain.utxo) if (w.isMine(u.addrHex)) { minhas.add(k); valores.set(k, u.value); }
  return { h, ancora, preco, vendedor: destino(p.dono), comprador, trocoPara: comprador, minhas, valores, taxaMaxima: taxa };
}
/** 1. Comprador: o pagamento montado, sem assinatura nenhuma. Pode ser mandado ao vendedor sem risco. */
export async function pedirCompra(w, chain, donos, { h, preco, taxa }) {
  if (!Number.isSafeInteger(preco) || preco < MIN_RAIZ_NOS) throw new Error('O preço mínimo é 0,01 BLUN');
  const r = await w.garantirRaiz(chain); if (!r) throw new Error('Este tipo de endereço ainda não está ativo na rede');
  const eu = { type: r.tipo, addr: fromHex(r.addr) }, g = regras(w, chain, donos, { h, preco, taxa }, eu); if (minha(w, pessoa(g.vendedor))) throw new Error('Esta Blokita já é sua');
  // moedas de um endereço só: é o que permite provar ao vendedor que elas são minhas, com uma prova
  const porEndereco = porDono(saldoDeRaiz(w, chain, donos)).sort((a, b) => b.reduce((s, u) => s + u.value, 0) - a.reduce((s, u) => s + u.value, 0));
  const { lista, troco } = juntar(porEndereco[0] ?? [], preco + valorDa(h) + taxa);
  return encodeTx(pagamento([entrada(g.ancora, chain.utxo.get(g.ancora).chave), ...lista.map((u) => entrada(u.key, u.chave))], saidasDaVenda({ ...g, troco, trocoPara: eu }), await falar(w)), false);
}
/** 2. Vendedor: confere que recebe o preço combinado e assina só a moeda da peça. Devolve caminho e assinatura. */
export async function venderPara(w, chain, donos, { h, preco }, pedido) {
  const corpo = lerCorpo(pedido), g = regras(w, chain, donos, { h, preco }), erro = !minha(w, pessoa(g.vendedor)) ? 'esta Blokita não é sua' : conferirVendedor(corpo, g); if (erro) throw new Error(erro);
  const { tx, minhas: [i] } = await w.assinarJunto(chain, corpo), e = tx.inputs[i]; return concatBytes(Uint8Array.of(e.nos.length), ...e.nos, e.sigs[0]);
}
/** 3. Comprador: confere o próprio pagamento e a assinatura do vendedor, assina e guarda. Falta só enviar. */
export async function fecharCompra(w, chain, donos, { h, preco, taxa }, pedido, resposta) {
  const corpo = lerCorpo(pedido), g = regras(w, chain, donos, { h, preco, taxa }, null); g.voz = (await w.vozDoMercado()).pub; g.comprador = g.trocoPara = { type: corpo.outputs[0].type, addr: corpo.outputs[0].addr };
  const erro = !minha(w, pessoa(g.comprador)) ? 'a peça não vem para você' : conferirComprador(corpo, g); if (erro) throw new Error(erro);
  const i = corpo.inputs.findIndex((e) => outKey(toHex(e.prevTxid), e.prevIndex) === g.ancora), e = corpo.inputs[i], dele = await conferirAssinatura(await txidOf(corpo), i, e, g.vendedor, resposta);
  const { tx, txidHex } = await w.assinarJunto(chain, corpo); Object.assign(tx.inputs[i], dele);
  return guardar(w, tx, txidHex, { amount: preco, to: toHex(g.vendedor.addr), fee: taxa });
}
/** Caminho e assinatura vindos da outra pessoa, ou erro. Sem isso, a minha chave seria gasta num pagamento que a rede recusa. */
export async function conferirAssinatura(txid, i, e, { type, addr }, b) {
  const n = TIPOS_RAIZ.has(type) ? nivelDoTipo(type) : -1; if (b.length !== 1 + n * 32 + SIG_BYTES || b[0] !== n) throw new Error('assinatura do outro lado inválida');
  const nos = Array.from({ length: n }, (_, k) => b.slice(1 + k * 32, 33 + k * 32)), sig = b.slice(1 + n * 32);
  const folha = await folhaRaiz(e.chave, await wotsAddressFromSig(sig, await sighashRaiz(txid, i, e.prevTxid, e.prevIndex, type, addr, e.chave)));
  if (toHex(await raizDoCaminho(folha, e.chave, nos, type)) !== toHex(addr)) throw new Error('assinatura do outro lado inválida');
  return { nos, sigs: [sig] };
}
