// Short, non-musical effects. Shared noise buffer, parallel room return and limiter.
let ctx,master,room,noise,muted=false
function setup(){
 ctx=new AudioContext()
 master=ctx.createGain();master.gain.value=.64
 const limiter=ctx.createDynamicsCompressor()
 limiter.threshold.value=-12;limiter.ratio.value=7
 master.connect(limiter).connect(ctx.destination)
 const buffer=(seconds,decay)=>{const b=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*seconds),ctx.sampleRate),a=b.getChannelData(0)
 for(let i=0;i<a.length;i++)a[i]=(Math.random()*2-1)*(1-i/a.length)**decay
 return b}
 noise=buffer(1,0);room=ctx.createConvolver();room.buffer=buffer(.68,4)
 const wet=ctx.createGain();wet.gain.value=.22;room.connect(wet).connect(master)
}
export function mute(value){muted=value;if(master)master.gain.setTargetAtTime(value?0:.64,ctx.currentTime,.01)}
export function fx(kind,pan=0,weight=1,tom=1){
 if(muted||!window.AudioContext)return
 if(!ctx)setup()
 if(ctx.state==='suspended')ctx.resume()
 const t=ctx.currentTime,output=ctx.createStereoPanner()
 output.pan.value=pan;const bus=ctx.createGain();output.connect(bus);bus.connect(master);bus.connect(room)
 function layer(f,to,vol,d,delay=0,q=0,rise=.003){
  const a=t+delay,g=ctx.createGain(),src=q?ctx.createBufferSource():ctx.createOscillator()
  let target=src
  if(q){src.buffer=noise;target=ctx.createBiquadFilter();target.type='bandpass';target.Q.value=q;src.connect(target)}
  target.frequency.setValueAtTime(f,a);target.frequency.exponentialRampToValueAtTime(to,a+d)
  g.gain.setValueAtTime(.0001,a);g.gain.linearRampToValueAtTime(vol,a+rise);g.gain.exponentialRampToValueAtTime(.0001,a+d)
  target.connect(g).connect(output);src.start(a);src.stop(a+d+.01)
 }
 // Per-form effects use short non-periodic bursts and resonant sweeps.
 if(Number.isInteger(kind)){
  const burst=(n,step,fn)=>{for(let i=0;i<n;i++)fn(i,i*step)}
  switch(kind){
   case 0:
    layer(196,38,.31,1.49,0,0,.37)
    burst(4,.34,(i,d)=>layer(94,33,.33,.31,d));break
   case 1:
    layer(270,62,.35,.48);layer(1600,180,.47,.28,0,.72)
    for(const f of [438,1135,1952,3284])layer(f,f*.975,.053,.94,.08)
    layer(186,57,.26,.48,.86);break
   case 2:
    layer(2700,94,.47,1.55,0,1.6,.23);layer(302,34,.21,1.62,0,0,.13)
    layer(48,82,.22,.59,.95);break
   case 3:
    burst(23,.061,(i,d)=>{const at=d+.034*Math.random();layer(1800+Math.random()*4200,400,.29,.084,at,.78);if(i%4===0)layer(620,70,.18,.14,at)})
    break
   case 4:
    layer(290,3200,.37,.42,0,1,.32);layer(115,35,.45,.93,.29)
    layer(3100,120,.72,.95,.3,.55);layer(850,89,.52,.65,.94,.75);break
   case 5:
    burst(9,.15,(i,d)=>{layer(4100,930,.32,.066,d,1.3);layer(1130,1050,.064,.12,d+.01)})
    layer(860,92,.22,.39,1.2);break
   case 6:
    burst(7,.202,(i,d)=>{layer(1250,210,.15*.8**i,.26,d);layer(3300,520,.3*.83**i,.25,d,.8)});break
   case 7:
    layer(440,4600,.24,.96,0,2,.6);layer(3900,230,.35,.97,.56,1.7,.23)
    burst(8,.155,(i,d)=>layer(340+23*i,780+21*i,.055,.16,d,0,.07));break
   case 8:
    burst(4,.28,(i,d)=>{layer(880,2600,.18,.58,d,3,.23);layer(720+13*i,740+13*i,.044,.61,d,0,.17)});break
   case 9:
    burst(8,.17,(i,d)=>{layer(132,256,.11,.24,d,0,.08);layer(265,120,.12,.23,d+.074,0,.06)});break
   case 10:
    burst(15,.083,(i,d)=>{const f=1780+((i*1237)%3950);layer(f,f*.97,.054,.29,d);layer(7200,3300,.19,.08,d,2)});break
   case 11:
    burst(4,.36,(i,d)=>{layer(174,48,.31,.27,d);layer(930,230,.46,.21,d,.64);layer(3800,1020,.2,.18,d+.14,1.3)});break
  }
  return ()=>bus.gain.setTargetAtTime(0,ctx.currentTime,.01)
 }
 switch(kind){
 case 'pick':layer(3900,1200,.19,.073,0,.9);layer(340,178,.09,.06,.012);break
 case 'place':layer(158,44,.5,.24);layer(2100,350,.38,.12,0,.7);break
 case 'charge':layer(340,3100,.32,.51,0,1.5,.4);layer(66,106,.21,.49,0,0,.39);break
 case 'fire':layer(4800,110,.51,.39,0,.63,.018);layer(830,85,.15,.17);break
 case 'pressure':
  layer(280,1900,.16,.89,0,1.2,.63);layer(1240,310,.19,.84,.56,.85,.28)
  for(let j=0;j<6;j++){layer(98+j*3,49,.19,.31,j*.22);layer(4200,1160,.1,.16,j*.22,1.2)}
  break
 case 'break':case 'hit':
  layer(134,34,.54*weight,.42);layer(950,72,.63,.36,0,.6)
  if(kind==='break'){
   layer(7800,2350,.48,.31,0,.76);layer(1650,450,.22,.42,.027,2.8)
   for(let i=0;i<22;i++){
    const f=1800+Math.random()*5400,delay=i*i*.00145
    layer(f,f*.77,.17,.18,delay,7)
    layer(f*.83,f*.8,.018,.09+Math.random()*.14,delay)
   }
  }
  break
 case 'open':layer(180,2900,.31,.46,0,1.6,.24);layer(100,38,.29,.48,.23);break
 case 'moeda': // metal que tine: parciais de sino, a segunda batida logo depois
  for(const [f,v,d,q] of [[2093,.2,.34,0],[3322,.1,.22,0],[2794,.24,.72,.075],[4435,.12,.5,.075],[6630,.05,.3,.075]])layer(f*tom,f*tom*.996,v*weight,d,q)
  layer(7400,5200,.16*weight,.05,0,1.2);break
 case 'win':layer(800,5300,.32,.92,0,2,.42);layer(138,41,.5,.5,.38);break
 }
}
