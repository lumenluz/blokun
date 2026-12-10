// Public, deterministic synthetic acoustic test vectors. Never sign or import into a chain.
import {linkFrame,LINK} from './link.js';
import {encodeReceiveCode} from '../core/packets.js';
import {fragmentPacket} from './fragments.js';
export async function benchVectors(){
 const nonce=Uint8Array.of(76,85,77,69,78,1,2,3);
 const addr=Uint8Array.from({length:20},(_,i)=>i*7);
 const probe=linkFrame(LINK.PROBE,nonce),offer=linkFrame(LINK.OFFER,nonce,encodeReceiveCode([addr],[Uint8Array.of(1,2,3,4,5,6,7,8)]));
 const sample=Uint8Array.from({length:1000},(_,i)=>(i*73+19)%256);
 const {frames}=await fragmentPacket(sample);
 return [{id:'probe',frames:[probe]},{id:'offer',frames:[offer]},{id:'fragment',frames:[frames[0]]},{id:'sequence',frames}];
}
