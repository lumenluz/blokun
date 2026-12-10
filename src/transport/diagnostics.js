// Local-only, bounded, allowlisted operational metadata. No raw audio, packet bytes,
// transaction IDs, addresses, secrets, URLs, device IDs, exception text or telemetry.
import { PKT } from '../core/packets.js';

const KEY='blokun.diagnostic.v1',LIMIT=600;
const enumFields={
 role:['send','receive'],phase:['channel','discover','manual','amount','prepare','pairing','announce','listen','payment','validate','send','choice','retry','repair','ack'],
 codec:['rapido','normal','robusto','ofdm','ofdm-full','fsk','auto'],actual:['rapido','normal','robusto','ofdm','ofdm-full'],
 state:['requesting','active','off','error','sending','sent','interrupted','sync','hunt','paused','resumed','ready','unsupported','failed','stopped','ended','worklet','processor'],
 kind:['link','fragment','repair','ack','payment','other'],
 origin:['som','luz','arquivo','texto'],
 result:['aceita','duplicada','confirmada','pendente','conflito','invalida','invalid','other','signal','local','sent','unknown'],
 reason:['crc','symbol','header','signal-lost','permission','unavailable','capture','decoder','encode','context','timeout','interrupted','other'],
 link:['discover','announce','reply','listen','offer','offer-listen','accept','ready-listen','ready','connected','retry'],
};
const nums=['bytes','sampleRate','samples','rms','seconds','received','count','attempt','proofBlocks','chainHeight'];
const bools=['full','discovery','echoCancellation','noiseSuppression','autoGainControl','online','hidden','ok','matched'];
const names=new Set(['session','phase','link','emit-start','emit-end','fallback','mic','capture','decoder','packet','fragment','repair','validation','receipt','visibility','error']);
export function cleanDiagnostic(name,data={}){
 if(!names.has(name)||!data||typeof data!=='object')return null;
 const event={event:name};
 for(const [key,values] of Object.entries(enumFields))if(values.includes(data[key]))event[key]=data[key];
 for(const key of nums)if(typeof data[key]==='number'&&Number.isFinite(data[key])&&data[key]>=0&&data[key]<=1e12)event[key]=Math.round(data[key]*1e6)/1e6;
 for(const key of bools)if(typeof data[key]==='boolean')event[key]=data[key];
 return event;
}
export function createDiagnosticJournal(store,{clock=Date.now,build='dev'}={}){
 let rows=[],dropped=0;
 const safeBuild=typeof build==='string'&&/^[a-f0-9]{12,64}$/.test(build)?build:'dev';
 try{const old=JSON.parse(store?.getItem(KEY)||'null');if(old?.schema===1&&Array.isArray(old.events)){
  for(const x of old.events.slice(-LIMIT)){const e=cleanDiagnostic(x?.event,x);if(!e||!Number.isFinite(x.t))continue;rows.push({...e,t:x.t,build:/^[a-f0-9]{12,64}$/.test(x.build)?x.build:'dev'});}
  dropped=Number.isSafeInteger(old.dropped)&&old.dropped>=0?old.dropped:0;
 }}catch{}
 const snapshot=()=>({schema:1,build:safeBuild,dropped,events:rows.map(x=>({...x}))});
 const save=()=>{try{store?.setItem(KEY,JSON.stringify(snapshot()));}catch{}};
 return {record(name,data){const e=cleanDiagnostic(name,data);if(!e)return;rows.push({...e,t:clock(),build:safeBuild});if(rows.length>LIMIT){rows.shift();dropped++;}save();},snapshot,clear(){rows=[];dropped=0;try{store?.removeItem(KEY);}catch{}}};
}
let journal;
function current(){if(!journal)journal=createDiagnosticJournal(null,{build:globalThis.document?.querySelector('meta[name="lumen-build"]')?.content||'dev'});return journal;}
export function diag(name,data){try{current().record(name,data);}catch{}}
export function diagnosticSnapshot(){return current().snapshot();}
export function clearDiagnostic(){current().clear();try{globalThis.localStorage?.removeItem(KEY);}catch{}}
export function packetKind(bytes) {
  if (bytes?.[0] !== 76) return 'other';
  if (bytes[1] === 68) return 'link';
  if (bytes[1] === 70) return bytes[3] === 2 ? 'repair' : 'fragment';
  if (bytes[1] !== 77) return 'other';
  const kind = bytes[3];
  if ([PKT.ACK, PKT.PENDING_ACK, PKT.SESSION_ACK, PKT.SESSION_ACK_SEEN].includes(kind)) return 'ack';
  if ([PKT.SESSION_HELLO, PKT.SESSION_OFFER].includes(kind)) return 'link';
  if ([PKT.TX, PKT.PAYMENT, PKT.PAYMENT_PROOF].includes(kind)) return 'payment';
  return 'other';
}
export function errorKind(msg){const x=String(msg||'').toLowerCase();return /crc/.test(x)?'crc':/símbolo/.test(x)?'symbol':/cabeçalho/.test(x)?'header':/sinal perdido/.test(x)?'signal-lost':/autoriz|permission|notallowed/.test(x)?'permission':/amostras/.test(x)?'capture':/indispon|encontrado|suportad/.test(x)?'unavailable':/bloqueado|interrompido/.test(x)?'context':'other';}
