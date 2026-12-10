import {randomFor} from './universe-model.js';
function surface(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
export function blockTexture(seed,active){
  const c=surface(192,192),g=c.getContext('2d'),r=randomFor(seed);
  const face=(points,a,b)=>{
    g.save();g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.clip();
    const grad=g.createLinearGradient(25,18,170,174);grad.addColorStop(0,a);grad.addColorStop(1,b);g.fillStyle=grad;g.fillRect(0,0,192,192);
    // Fine brushed grain and irregular mineral inclusions, no outline mesh.
    for(let i=0;i<760;i++){const x=r()*192,y=r()*192;g.fillStyle=r()>.53?'rgba(220,219,207,.09)':'rgba(5,8,12,.13)';g.fillRect(x,y,1+r()*7,.45+r()*.9);}
    for(let i=0;i<30;i++){g.fillStyle='rgba(12,15,19,.10)';g.fillRect(r()*192,r()*192,2+r()*10,1);}
    g.restore();
  };
  const shadow=g.createRadialGradient(99,151,8,99,151,54);shadow.addColorStop(0,'#0008');shadow.addColorStop(1,'#0000');g.fillStyle=shadow;g.fillRect(20,105,160,85);
  face([[96,20],[166,58],[96,95],[26,58]],active?'#a69b82':'#a2a6a6',active?'#625d51':'#54595c');
  face([[26,58],[96,95],[96,169],[26,132]],active?'#6f6756':'#63696b','#25292d');
  face([[96,95],[166,58],[166,132],[96,169]],active?'#857a62':'#797f81','#34393d');
  // A restrained bevel is a material highlight, not a drawn outline.
  g.fillStyle='#d1d0c52e';g.beginPath();g.moveTo(96,20);g.lineTo(166,58);g.lineTo(96,92);g.lineTo(162,58);g.closePath();g.fill();
  if(active){g.fillStyle='#c9bb92';g.fillRect(111,116,4,13);}
  return c;
}
