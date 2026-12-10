// Pure read-only view model. No wallet keys, mining commands, network or consensus changes.
export function sceneBlocks(chain, miner, limit=18) {
  const count=Math.max(1,Math.min(64,Math.floor(limit)||18));
  const height=chain.height;
  const result=[];
  const active=!!(miner?.running && miner.template && miner.templateTip===chain.tipHex && miner.template.height===height+1 && miner.workers?.length);
  if(active)result.push({id:'candidate:'+chain.tipHex,height:height+1,candidate:true,hash:null,txs:miner.template.txs.length});
  for(let h=height;h>=Math.max(0,height-count+1);h--){
    const e=chain.entryAt(h);if(!e)continue;
    result.push({id:e.hex,height:h,candidate:false,hash:e.hex,txs:e.txs.length,time:e.header.time,bytes:e.bytes.length});
  }
  return result;
}
export function sceneSignature(blocks){return blocks.map(b=>b.id+':'+b.txs).join('|');}
export function hashSeed(value) {
  let h=2166136261;for(const c of String(value)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return h>>>0||1;
}
export function randomFor(seed){let s=hashSeed(seed);return ()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return (s>>>0)/4294967296;};}
export function wrap(value,period){return ((value%period)+period)%period;}
export function zoomParts(logZoom){
  // finite numeric safety, no giant allocations at deep zoom. Scale transitions repeat procedurally.
  const step=Math.log(3), q=logZoom/step, index=Math.floor(q), f=q-index;
  return {index,f,blend:f*f*(3-2*f),scale:Math.exp(f*step)};
}
export function projectBlock(block,index,cx,cy,extent,zoom,panX,panY){
  const rng=randomFor(block.id), phase=index*2.399963229728653+rng()*.12;
  const r=extent*(.27+Math.sqrt((index+1)/20)*.38);
  const z=zoomParts(zoom),k=.83+.30*Math.sin(z.f*Math.PI);
  const x=cx+Math.cos(phase)*r*k+panX*.35,y=cy+Math.sin(phase)*r*.72*k+panY*.35;
  const size=Math.max(17,Math.min(48,extent*.087*k/(1+index*.038)));
  return {x,y,size,block};
}

// Pure visual trajectory; no chain events, block IDs or mining claims are generated.
export function accretionPath(time,index,extent,period=6200,reach=.8){
  const u=wrap(time/period+index*.61803398875,1),angle=index*2.399963+u*3.2;
  const radius=(1-u)*Math.max(0,extent)*reach;
  return {u,angle,radius,x:Math.cos(angle)*radius,y:Math.sin(angle)*radius*.62,scale:Math.min(1,(1-u)*4),alpha:Math.min(1,u*7,(1-u)*6)};
}
