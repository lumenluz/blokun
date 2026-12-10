import {randomFor} from './universe-model.js';
// Procedural illustration of an ore body. Never a claim that a block has been mined.
export function mineralTexture(seed){
  const c=document.createElement('canvas');c.width=c.height=384;const g=c.getContext('2d'),r=randomFor(seed);
  const cx=192,cy=192,n=13;
  const rim=Array.from({length:n},(_,i)=>{const a=i*Math.PI*2/n;const d=132+36*r();return [cx+Math.cos(a)*d,cy+Math.sin(a)*d*.84];});
  const inner=rim.map(([x,y])=>[cx+(x-cx)*(.32+r()*.32),cy+(y-cy)*(.32+r()*.32)]);
  const polygon=pts=>{g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();};
  const face=(pts,shade)=>{polygon(pts);const gr=g.createLinearGradient(50,30,320,320);gr.addColorStop(0,'rgb('+shade+','+(shade+1)+','+(shade+3)+')');gr.addColorStop(1,'rgb('+Math.round(shade*.34)+','+Math.round(shade*.37)+','+Math.round(shade*.43)+')');g.fillStyle=gr;g.fill();};
  g.save();polygon(rim);g.clip();
  for(let i=0;i<n;i++){const j=(i+1)%n;face([rim[i],rim[j],inner[j],inner[i]],35+Math.round(r()*73));face([inner[i],inner[j],[cx+10,cy-15]],45+Math.round(r()*66));}
  for(let i=0;i<6800;i++){const x=r()*384,y=r()*384,d=.4+r()*3;g.fillStyle=r()>.48?'#d0d6d01b':'#03070d39';g.fillRect(x,y,d,d*.45);}
  // Mineral inclusions are jagged filled facets, not line-art outlines.
  for(let i=0;i<42;i++){const a=r()*Math.PI*2,d=24+r()*120,x=cx+Math.cos(a)*d,y=cy+Math.sin(a)*d*.7,sz=2+r()*10;polygon([[x-sz,y+sz*.4],[x-sz*.1,y-sz],[x+sz,y-sz*.3],[x+sz*.4,y+sz]]);g.fillStyle=['#9a8053','#c8ac71','#665943','#e2cba0'][i%4];g.fill();}
  const shade=g.createRadialGradient(118,108,12,192,192,202);shade.addColorStop(0,'#f3dec42d');shade.addColorStop(.65,'#0000');shade.addColorStop(1,'#020409dc');g.fillStyle=shade;g.fillRect(0,0,384,384);g.restore();return c;
}
