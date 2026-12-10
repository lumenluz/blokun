// Discovery only: these packets do not authenticate a person, authorize a payment or prove finality.
import {concatBytes,bytesEqual,randomBytes} from '../core/bytes.js';
import {decodePacket,encodeReceiveCode,PKT} from '../core/packets.js';
export const LINK={PROBE:1,REPLY:2,OFFER:3,ACCEPT:4,READY:5};
export const LINK_GUARD=900;
// Only the initial probe may look for another codec in an explicit lab session.
function probeProfile(preferred,n){
  if(preferred==='ofdm-full')return n<3?'ofdm-full':n===3?'ofdm':'robusto';
  if(preferred==='ofdm')return n<3?'ofdm':'robusto';
  return n===0?preferred:'robusto';
}
const isOfdm = profile => profile === 'ofdm' || profile === 'ofdm-full';
const agreedRetry = (profile, attempt) => isOfdm(profile) || attempt === 0 ? profile : 'robusto';
export function linkFrame(kind,nonce,offer){
  if(!(nonce instanceof Uint8Array)||nonce.length!==8||!Object.values(LINK).includes(kind))throw Error('Sinal de descoberta inválido');
  if(kind===LINK.OFFER&&!(offer instanceof Uint8Array))throw Error('Endereço ausente');
  return concatBytes(Uint8Array.of(76,68,1,kind),nonce,offer||new Uint8Array());
}
export function readLink(bytes){
  if(bytes[0]!==76||bytes[1]!==68)return null;
  if(bytes.length<12||bytes[2]!==1||!Object.values(LINK).includes(bytes[3]))throw Error('Sinal de descoberta inválido');
  const kind=bytes[3],nonce=bytes.slice(4,12);
  if(kind===LINK.OFFER){
    if(bytes.length>128)throw Error('Código de conexão muito grande');
    const offer=decodePacket(bytes.slice(12));
    if(offer.type!==PKT.RECEIVE||offer.addrs.length!==1||offer.locator.length>4)throw Error('Destino inválido');
    return {kind,nonce,offer};
  }
  if(bytes.length!==12)throw Error('Sinal de descoberta inválido');
  return {kind,nonce};
}
export function linkProfile(received,quality){
  if(received==='ofdm'||received==='ofdm-full')return received;
  // Only use measured input / a successfully decoded profile. No device-model guesses.
  if(received==='robusto'||(quality?.rms>0&&quality.rms<.012)||(quality?.toneFraction>0&&quality.toneFraction<.53))return 'robusto';
  return 'normal';
}
export class AcousticLink {
  constructor({role,address,locator=[],nonce,emit,onState,onConnected,preferred='normal',quality=()=>null,schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)}){
    this.role=role;this.nonce=role==='receive'?(nonce||randomBytes(8)):null;
    this.offer=role==='receive'?encodeReceiveCode([address],locator.slice(0,4)):null;
    this.emit=emit;this.onState=onState||(()=>{});this.onConnected=onConnected||(()=>{});this.quality=quality;this.schedule=schedule;this.cancel=cancel;
    this.preferred=preferred;this.phase='discover';this.timer=null;this.token=0;this.closed=false;this.sending=false;this.attempt=0;this.profile='normal';this.connected=false;
  }
  clear(){if(this.timer!==null)this.cancel(this.timer);this.timer=null;}
  after(ms,fn){this.clear();const token=this.token;this.timer=this.schedule(()=>{this.timer=null;if(!this.closed&&token===this.token)fn();},ms);}
  state(phase,detail){this.phase=phase;this.onState(phase,detail);}
  start(){if(this.closed||this.role!=='receive'||this.sending||this.connected)return;this.attempt=0;this.probe();}
  stop(){this.closed=true;this.token++;this.clear();}
  async talk(kind,phase,profile,after,guard=LINK_GUARD){
    if(this.closed||this.sending)return false;
    this.clear();const token=++this.token;this.sending=true;this.state(phase,{profile});
    if(guard)await new Promise(resolve=>this.schedule(resolve,profile.startsWith('ofdm')?Math.max(guard,1400):guard));
    if(this.closed||token!==this.token)return false;
    let ok=false;try{ok=await this.emit(linkFrame(kind,this.nonce,kind===LINK.OFFER?this.offer:null),profile);}catch{}
    if(this.closed||token!==this.token)return false;
    this.sending=false;
    if(!ok){this.state('retry',{reason:'Som interrompido'});return false;}
    after();return true;
  }
  probe(){
    if(this.closed||this.connected)return;
    if(this.attempt>=5){this.state('retry',{reason:'Nenhuma resposta ao sinal'});return;}
    const profile=probeProfile(this.preferred,this.attempt++);
    void this.talk(LINK.PROBE,'announce',profile,()=>{this.state('listen');this.after(6000,()=>this.probe());},0);
  }
  offerAgain(){
    if(this.closed||this.connected)return;
    if(this.attempt>=5){this.state('retry',{reason:'Endereço não confirmado'});return;}
    const profile=agreedRetry(this.profile,this.attempt++);
    void this.talk(LINK.OFFER,'offer',profile,()=>{this.state('offer-listen');this.after(profile.startsWith('ofdm')?8000:7000,()=>this.offerAgain());});
  }
  acceptAgain(){
    if(this.closed||this.connected)return;
    if(this.attempt>=5){this.state('retry',{reason:'Conexão não confirmada'});return;}
    const profile=agreedRetry(this.profile,this.attempt++);
    void this.talk(LINK.ACCEPT,'accept',profile,()=>{this.state('ready-listen');this.after(this.profile.startsWith('ofdm')?17000:32000,()=>this.acceptAgain());});
  }
  retry(){
    if(this.closed||this.sending)return;
    this.clear();this.attempt=0;
    if(this.role==='receive'){if(this.connected)return;this.probe();}
    else if(this.peerOffer)this.acceptAgain();
    else{this.nonce=null;this.state('discover');}
  }
  receive(bytes,profile){
    const msg=readLink(bytes);if(!msg)return false;
    if(this.closed||this.sending)return true;
    if(this.role==='send'){
      if(msg.kind===LINK.PROBE&&!this.connected){
        if(this.nonce&&!bytesEqual(msg.nonce,this.nonce)&&this.phase!=='retry'&&this.phase!=='discover')return true;
        if(!this.nonce||!bytesEqual(msg.nonce,this.nonce))this.peerOffer=null;
        if(this.peerOffer&&isOfdm(this.profile)&&profile!==this.profile)return true;
        this.nonce=msg.nonce;this.profile=linkProfile(profile,this.quality());
        void this.talk(LINK.REPLY,'reply',this.profile,()=>{this.state('offer-listen');this.after(85000,()=>{this.nonce=null;this.peerOffer=null;this.state('discover');});});
      }else if(this.nonce&&bytesEqual(msg.nonce,this.nonce)&&msg.kind===LINK.OFFER&&!this.connected){
        if(this.peerOffer&&!bytesEqual(this.peerOffer.addrs[0],msg.offer.addrs[0]))return true;
        if(isOfdm(this.profile)&&profile!==this.profile)return true;
        const first=!this.peerOffer;this.peerOffer=msg.offer;this.profile=linkProfile(profile,this.quality());if(first)this.attempt=0;this.acceptAgain();
      }else if(this.nonce&&bytesEqual(msg.nonce,this.nonce)&&msg.kind===LINK.READY&&this.peerOffer&&!this.connected){
        if(isOfdm(this.profile)&&profile!==this.profile)return true;
        this.clear();this.connected=true;this.state('connected');this.onConnected(this.peerOffer,profile==='ofdm-full'?'ofdm-full':profile);
      }
    }else if(this.nonce&&bytesEqual(msg.nonce,this.nonce)){
      if(msg.kind===LINK.REPLY&&!this.connected&&(this.phase==='listen'||this.phase==='offer-listen')){
        if(this.phase==='offer-listen'&&isOfdm(this.profile)&&profile!==this.profile)return true;
        this.profile=linkProfile(profile,this.quality());this.attempt=0;this.offerAgain();
      }else if(msg.kind===LINK.ACCEPT&&(this.phase==='offer-listen'||this.connected)){
        if(isOfdm(this.profile)&&profile!==this.profile)return true;
        const was=this.connected;this.profile=linkProfile(profile,this.quality());
        void this.talk(LINK.READY,'ready',this.profile,()=>{this.connected=true;this.state('connected');if(!was)this.onConnected();});
      }
    }
    return true;
  }
}
