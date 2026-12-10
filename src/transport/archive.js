// Offline store-and-forward: WAV carries public packet bytes, not a wallet or its secrets.
import {modulate,PROFILES} from './modem.js';
import {fragmentPacket} from './fragments.js';
export const ARCHIVE_MAX_BYTES=2048;
export const ARCHIVE_RATE=12000;
export async function packetArchive(packet,{profile='robusto',repeat=2,onProgress,cancelled=()=>false}={}){
  if(!(packet instanceof Uint8Array)||packet.length===0||packet.length>ARCHIVE_MAX_BYTES)throw Error('Gravação limitada a 2 KB de dados. Use QR, texto ou sincronize os blocos.');
  if(!PROFILES[profile]||![1,2].includes(repeat))throw Error('Perfil de gravação inválido');
  const transfer=await fragmentPacket(packet),parts=[];
  let total=0;
  for(let round=0;round<repeat;round++){
    for(let i=0;i<transfer.frames.length;i++){
      if(cancelled())throw Error('Gravação cancelada');
      const pcm=modulate(transfer.frames[i],profile,ARCHIVE_RATE,{volume:.8,gap:.5});
      const chunk=new Uint8Array(pcm.length*2),view=new DataView(chunk.buffer);
      for(let j=0;j<pcm.length;j++)view.setInt16(j*2,Math.round(Math.max(-1,Math.min(1,pcm[j]))*32767),true);
      parts.push(chunk);total+=chunk.length;
      onProgress?.((round*transfer.frames.length+i+1)/(repeat*transfer.frames.length));
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  if(cancelled())throw Error('Gravação cancelada');
  const header=new ArrayBuffer(44),v=new DataView(header);
  const str=(at,s)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
  str(0,'RIFF');v.setUint32(4,total+36,true);str(8,'WAVE');str(12,'fmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,ARCHIVE_RATE,true);v.setUint32(28,ARCHIVE_RATE*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
  str(36,'data');v.setUint32(40,total,true);
  return {blob:new Blob([header,...parts],{type:'audio/wav'}),seconds:total/(2*ARCHIVE_RATE),frames:transfer.frames.length,repeat};
}
