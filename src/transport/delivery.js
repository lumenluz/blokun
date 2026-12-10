// Shared decoded packet dispatch: used by UI and the acoustic integration laboratory.
import {decodePacket,encodePayment,encodeTxPacket,PKT} from '../core/packets.js';
import {decodeTx,outKey} from '../core/tx.js';
import {toHex,fromHex} from '../core/bytes.js';
// Conservative preflight for the experimental direct flow only: no signing when
// the receiver's advertised tip is not on our active chain, or proof is incomplete.
export function directProofStatus(chain,locator){
 if(!locator?.length||locator[0].length!==8)return {ok:false,reason:'unknown-tip'};
 const proof=chain.blocksAfterLocator([locator[0]],24000);
 if(chain.best[proof.fork]?.slice(0,16)!==toHex(locator[0]))return {ok:false,reason:'different-chain'};
 if(!proof.complete)return {ok:false,reason:'incomplete-proof'};
 return {ok:true,proof};
}
// The advertised locator is a hint, never an authority. The receiver always
// validates against its own UTXO and consensus. Find the highest shared prefix.
export function sharedHeight(chain,locator){
 const hints=new Set((locator||[]).filter(x=>x instanceof Uint8Array&&x.length===8).map(toHex));
 for(let h=chain.best.length-1;h>=0;h--)if(hints.has(chain.best[h].slice(0,16)))return h;
 return -1;
}
function knownMatureCoin(chain,coin,height){
 return !!coin&&Number.isInteger(coin.height)&&coin.height<=height&&
   (!coin.coinbase||height+1-coin.height>=chain.net.coinbaseMaturity);
}
// If sufficient already-shared funds exist, use only those. Never reserve keys
// or change balances here. If not, retain the existing proof-bearing route.
export function sharedCoinKeys(chain,wallet,locator,needed){
 if(!Number.isSafeInteger(needed)||needed<=0)return null;
 const height=sharedHeight(chain,locator);if(height<0)return null;
 const eligible=wallet.coins(chain).spendable.filter(c=>knownMatureCoin(chain,c,height)).sort((a,b)=>b.value-a.value);
 const keys=new Set(),addresses=new Set();let sum=0;
 for(const c of eligible){if(addresses.has(c.addrHex))continue;addresses.add(c.addrHex);keys.add(c.key);sum+=c.value;
  if(sum>=needed)return keys;if(keys.size>=50)break;
 }
 return null;
}
// Exponential locator, bounded to 11 hashes so the announcement fits 128 B
// including OFDM wrapper. These hashes are hints, not trust anchors.
export function paymentLocator(chain){
 const h=chain.height;
 if(h<=10)return chain.best.slice().reverse().map(x=>fromHex(x).slice(0,8));
 // Recent tips plus geometrically spaced absolute heights: unlike truncating
 // a tip-relative exponential list, this retains points near a much shorter peer.
 const heights=new Set([h,h-1,h-2,0]);
 for(let i=1;i<=7;i++)heights.add(Math.floor(Math.pow(h,(8-i)/8)));
 return [...heights].filter(x=>x>=0&&x<=h).sort((a,b)=>b-a).map(x=>fromHex(chain.best[x]).slice(0,8));
}
function tipHeight(chain,locator){
 if(!locator?.length||locator[0].length!==8)return -1;
 return chain.best.findIndex(h=>h.slice(0,16)===toHex(locator[0]));
}
function maturityHeight(chain,coin){
 if(!coin||!Number.isInteger(coin.height))return Infinity;
 return coin.height+(coin.coinbase?Math.max(0,chain.net.coinbaseMaturity-1):0);
}
// Only truncate proofs for a receiver whose advertised tip is an ancestor
// of our active chain. Every included block still undergoes normal consensus.
function prefixProof(chain,fork,target,maxBytes=24000){
 if(!Number.isInteger(target)||fork<0||target>chain.height)return null;
 const blocks=[];let bytes=0;
 for(let h=fork+1;h<=target;h++){
   const b=chain.entryAt(h)?.bytes;if(!b)return null;
   if(bytes+b.length+4>maxBytes)return null;
   blocks.push(b);bytes+=b.length+4;
 }
 return {fork,blocks,complete:true,targetHeight:Math.max(fork,target),minimal:true};
}
export function paymentFunding(chain,wallet,locator,needed){
 const shared=sharedCoinKeys(chain,wallet,locator,needed);if(shared)return {keys:shared,kind:'shared'};
 const fork=tipHeight(chain,locator);
 if(fork<0||!Number.isSafeInteger(needed)||needed<=0)return null;
 const coins=wallet.coins(chain).spendable.filter(c=>Number.isFinite(maturityHeight(chain,c))).sort((a,b)=>maturityHeight(chain,a)-maturityHeight(chain,b)||b.value-a.value);
 let total=0,target=fork;const keys=new Set(),addresses=new Set();
 for(const c of coins){
   if(addresses.has(c.addrHex))continue;
   addresses.add(c.addrHex);keys.add(c.key);total+=c.value;target=Math.max(target,maturityHeight(chain,c));
   if(total>=needed){const proof=prefixProof(chain,fork,target);return proof?{keys,kind:'prefix',proof}:null;}
   if(keys.size>=50)break;
 }
 return null;
}
// All carriers share this planner. Only omit blocks when every input of the
// single signed transaction is already mature in the advertised shared prefix.
// Otherwise preserve existing dependencies and proof, including on retransmit.
export function paymentEnvelope(chain,locator,txidHex,bytes){
 const pkg=chain.packageFor(txidHex),txs=pkg.length?pkg:[bytes];
 const height=sharedHeight(chain,locator);
 const compact=height>=0&&txs.length===1&&decodeTx(txs[0]).tx.inputs.every(i=>
   knownMatureCoin(chain,chain.utxo.get(outKey(toHex(i.prevTxid),i.prevIndex)),height));
 const fork=tipHeight(chain,locator);
 const target=txs.length===1?Math.max(fork,...decodeTx(txs[0]).tx.inputs.map(i=>maturityHeight(chain,chain.utxo.get(outKey(toHex(i.prevTxid),i.prevIndex))))):Infinity;
 const minimal=compact?null:prefixProof(chain,fork,target);
 const proof=compact?{blocks:[],complete:true,sharedHeight:height}:minimal||
   (locator?chain.blocksAfterLocator(locator,24000):{blocks:[],complete:true});
 return {packet:encodePayment(txs,proof.blocks),proof,compact};
}

// The ordinary acoustic exchange transports the signed payment and its unconfirmed
// parents. Blocks remain available in the full envelope used by QR, text and archive.
export function acousticPayment(chain, txidHex, bytes) {
  const txs = chain.packageFor(txidHex);
  return txs.length > 1 ? encodePayment(txs) : encodeTxPacket(bytes);
}

export async function handlePacket(ctx, bytes, origin, { retainFor, expectedAddress } = {}) {
  const { chain } = ctx;
  const p = decodePacket(bytes);
  if (p.type === PKT.TX || p.type === PKT.PAYMENT) {
    let outputs = [];
    try { outputs = decodeTx(p.tx).tx.outputs; } catch { /* o status da cadeia descreve o erro */ }
    if (expectedAddress && !outputs.some(o => toHex(o.addr) === toHex(expectedAddress))) {
      return { kind: 'tx', outputs: [], status: 'inválida', reason: 'Pagamento para outro endereço' };
    }
    const remember = !!retainFor && outputs.some(o => retainFor(toHex(o.addr)));
    // dependências não confirmadas primeiro (troco de pagamentos anteriores), o pagamento por último
    // blocos que este aparelho não tinha (moedas mineradas offline por quem pagou) — conferidos um a um
    if (p.blocks?.length) await chain.importBlocks(p.blocks);
    for (const dep of (p.txs || []).slice(0, -1)) await chain.addTx(dep, { remember });
    const r = await chain.addTx(p.tx, { remember });
    return { kind: 'tx', outputs, ...r };
  }
  if (p.type === PKT.BLOCKS) {
    const c = await chain.importBlocks(p.blocks);
    return { kind: 'blocks', counts: c };
  }
  return { kind: p.type === PKT.RECEIVE ? 'code' : p.type === PKT.LOCATOR ? 'locator' : 'other', packet: p, origin };
}
