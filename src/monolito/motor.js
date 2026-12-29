// Escultura 3D da Blokun: seed do bloco -> família de forma, parâmetros, material e luz. Tudo é função matemática
// (campo de distância) traçada na placa de vídeo. Nenhum modelo, textura ou imagem é baixado.
const Escultura = (() => {
  // Raridade é a forma. A chance de cada uma, em 10.000, da mais comum à mais rara (soma 10.000).
  const FORMAS = [
    ['Monolito', 45, 'Lendária'], ['Superfície Mínima', 1800, 'Comum'], ['Nó', 1400, 'Incomum'], ['Fractal', 600, 'Rara'], ['Supernova', 1300, 'Incomum'], ['Torre', 1800, 'Comum'],
    ['Cristal', 1900, 'Comum'], ['Astrolábio', 600, 'Rara'], ['Árvore', 250, 'Épica'], ['Flor', 250, 'Épica'], ['Horizonte', 45, 'Lendária'], ['Núcleo', 10, 'Mítica']];
  const FAMILIAS = FORMAS.map(([n]) => n);
  /** Cor de luz pura pelo matiz (0 a 1), com brilho parecido em todo o círculo. */
  const matiz = (h) => { const c = [0, 2 / 3, 1 / 3].map((d) => { const x = Math.abs(((h + d) % 1) * 6 - 3) - 1; return Math.max(0, Math.min(1, x)) ** 1.6; }); const y = .3 * c[0] + .55 * c[1] + .15 * c[2]; return c.map((v) => Math.min(1.15, (v * .94 + .06) * (.62 + .22 / (y + .2)))); };
  const mistura = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
  /** Sequência tirada só dos 32 bytes da seed: gerador sfc32, 128 bits de estado, contas inteiras. */
  function fonte(seed) {
    const w = [0, 4, 8, 12].map((k) => [0, 1, 2, 3].reduce((v, i) => ((v << 8) | (seed[k + i] ^ seed[k + i + 16])) >>> 0, 0));
    let [a, b, c, d] = w;
    return () => { const t = (a + b + d) | 0; d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); c = (c + t) | 0; return (t >>> 0) / 4294967296; };
  }
  function ler(seed, forcada = null) {
    const r = fonte(seed); for (let i = 0; i < 12; i++) r();
    const sorteio = Math.floor(r() * 10000); let n = sorteio, familia = 0; while (n >= FORMAS[familia][1]) n -= FORMAS[familia++][1];
    if (forcada !== null) familia = forcada;
    const h = r(), puro = r(), escuro = r() < .16, mitica = familia === 11;
    const luz = mitica ? [1, .62, .16] : mistura(matiz(h), [1, .93, .82], puro < .1 ? .8 : puro * .22);
    const vidro = escuro ? [.3, .31, .35] : mistura([.96, .97, .98], luz.map((v) => Math.min(1, v)), .09), lado = matiz((h + .38 + r() * .24) % 1);
    const cor = '#' + luz.map((v) => Math.round(255 * Math.min(1, v) ** (1 / 2.2)).toString(16).padStart(2, '0')).join('').toUpperCase();
    return { familia, sorteio, nome: FORMAS[familia][0], nivel: FORMAS[familia][2], chance: FORMAS[familia][1], luz, vidro, lado, cor, p: Array.from({ length: 16 }, () => r()), giro: mitica ? [.6155, .7854] : [.32 + r() * .42, r() * 6.2832] };
  }
  // Cunhagem: a força da prova de trabalho. Prova k vezes mais forte que o exigido acontece em 1 de cada k blocos,
  // e não há como fingir: só gastando k vezes mais trabalho.
  const CUNHOS = [['Aço', 'STEEL', 1, [.62, .68, .74], 3], ['Bronze', 'BRONZE', 2, [.86, .5, .29], 5], ['Prata', 'SILVER', 5, [.93, .95, 1], 8], ['Ouro', 'GOLD', 20, [1, .74, .3], 12], ['Platina', 'PLATINUM', 100, [.66, .93, 1], 17], ['Plasma', 'PLASMA', 1000, [1, .42, .95], 24]];
  const cunho = (forca) => { let i = CUNHOS.length - 1; while (i && forca < CUNHOS[i][2]) i--; const [nome, en, de, metal, voltas] = CUNHOS[i], ate = CUNHOS[i + 1]?.[2]; return { i, nome, en, de, metal, voltas, umEm: 1 / (1 / de - (ate ? 1 / ate : 0)) }; };
  const VS = '#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0,1);}';
  const FS = (fam) => `#version 300 es
precision highp float;precision highp int;
#define FAM ${fam}
#define GANHO ${['.75','1.5','.5','1.6','.8','1.1','.75','.42','.34','.5','.55','.6'][fam]}
uniform vec2 R;uniform vec2 O;uniform float P[16];uniform vec2 G;uniform vec3 LZ,TN,LL,MT;uniform int AA;uniform float AB;out vec4 o;
const float PI=3.14159265;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float cx(vec3 p,vec3 b){vec3 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.);}
float mold(vec3 p,float b,float e){p=abs(p)-b;vec3 q=abs(p+e)-e;return min(min(length(max(vec3(p.x,q.y,q.z),0.))+min(max(p.x,max(q.y,q.z)),0.),length(max(vec3(q.x,p.y,q.z),0.))+min(max(q.x,max(p.y,q.z)),0.)),length(max(vec3(q.x,q.y,p.z),0.))+min(max(q.x,max(q.y,p.z)),0.));}
float cap(vec3 p,vec3 a,vec3 b,float r){vec3 q=p-a,d=b-a;return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.))-r;}
float oct(vec3 p,float s){p=abs(p);return (p.x+p.y+p.z-s)*.57735;}
float hexp(vec3 p,float r,float h,float t){p.y-=0.;vec3 q=abs(p);float d=max(q.x*.866+q.z*.5,q.z)-r;float c=dot(vec2(max(q.x*.866+q.z*.5,q.z),p.y-h),normalize(vec2(1.,t)));return max(max(d,c),-p.y);}
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
vec3 ico(vec3 p){const vec3 n=vec3(-.809017,-.5,.309017);p=abs(p);p-=2.*min(0.,dot(p,n))*n;p.xy=abs(p.xy);p-=2.*min(0.,dot(p,n))*n;p.xy=abs(p.xy);p-=2.*min(0.,dot(p,n))*n;return p;}
// x = vidro, y = metal/obsidiana, z = luz
vec3 peca(vec3 p){float g=1e3,m=1e3,l=1e3;
#if FAM==0
 float e=.045+P[0]*.05,b=.92;vec3 q=abs(p);if(q.x<q.y)q.xy=q.yx;if(q.y<q.z)q.yz=q.zy;if(q.x<q.y)q.xy=q.yx;
 g=mold(p,b,e)-.012;float t=.3+P[1]*.45,u=.25+P[2]*.6;
 g=min(g,cap(q,vec3(b-e,t*b,t*b*P[3]),vec3(u*b,u*b,b*.12),.028));g=min(g,cap(q,vec3(b-e,b*u,0.),vec3(b*t,b*t,b*t*P[4]),.034));g=min(g,cap(q,vec3(b-e,b-e,b*P[5]*.7),vec3(b*u,b*t*.6,b*t*.6),.026));
 if(P[6]>.4)g=min(g,mold(p,.62+P[7]*.12,.03));if(P[8]>.5)g=min(g,cx(q-vec3(b-.16),vec3(.13))-.02);
 float k=.26+P[9]*.12;vec3 w=p;if(P[10]>.5)w.xz*=rot(.785);g=min(g,cx(w,vec3(k+.1))-.02);l=cx(w,vec3(k*.62))-.02;l=min(l,cap(q,vec3(k),vec3(b),.004));l=min(l,length(q-vec3(b-e))-.02);
#elif FAM==1
 float f=3.4+P[0]*3.2;vec3 q=p*f+vec3(P[1],P[2],P[3])*6.28;float v;vec3 s=sin(q),c=cos(q);
 float w=P[4]*4.;if(w<1.)v=dot(s,c.yzx);else if(w<2.)v=(c.x+c.y+c.z)*.8;else if(w<3.)v=(s.x*s.y*s.z+s.x*c.y*c.z+c.x*s.y*c.z+c.x*c.y*s.z)*1.1;else v=dot(s,c.yzx)+.5*sin(q.x*2.)*sin(q.y*2.);
 float bd=P[5]*5.;float d=bd<1.?length(p)-1.18:bd<2.?cx(p,vec3(.86))-.04:bd<3.?oct(p,1.62):bd<4.?max(length(p.xz)-.86,abs(p.y)-1.02):max(length(p.xz)-(.95-.55*abs(p.y)),abs(p.y)-1.25);
 g=max((abs(v)-(.16+P[6]*.2))/f*.62,d);l=length(p)-.17-P[7]*.09;g=max(g,-(length(p)-.36-P[7]*.1));m=P[8]>.6?max(abs(d)-.012,abs(abs(p.y)-.02)-.012):1e3;
#elif FAM==2
 float n=2.+floor(P[0]*4.),k=n+1.+floor(P[1]*3.);if(mod(n,2.)<.5&&mod(k,2.)<.5)k+=1.;if(n==3.&&(k==6.))k=7.;
 vec3 q=p;q.yz*=rot(PI*.5);float a=atan(q.z,q.x);vec2 h=vec2(length(q.xz)-.82,q.y);h*=rot(a*k/n);float s=2.*PI/n,b=atan(h.y,h.x);b=mod(b+s*.5,s)-s*.5;h=length(h)*vec2(cos(b),sin(b));h.x-=.36+P[2]*.08;
 h*=rot(-a*k/n+P[3]*a*2.);float r=.07+.09*P[4]/(n*.5);if(P[5]>.45)g=length(h)-r-.02;else{vec2 y=abs(h)-r;g=length(max(y,0.))+min(max(y.x,y.y),0.)-.012;}g*=.55;l=(length(h)-.014)*.55;if(P[6]>.5){m=(abs(length(p.xy)-1.36)-.012);m=max(m,abs(p.z)-.03);}
#elif FAM==3
 float s=1.05;vec3 q=p;float bd=P[0]*3.;g=bd<1.?cx(p,vec3(.95)):bd<2.?oct(p,1.75):length(p)-1.22;for(int i=0;i<3;i++){float f=float(i);vec3 a=mod(q*s,2.)-1.;s*=3.;vec3 t=abs(1.-3.*abs(a));float w=i==0?.75+P[1]*.75:i==1?.7+P[2]*.9:.6+P[3]*1.1;float c;if(P[4]<.5)c=(min(max(t.x,t.y),min(max(t.y,t.z),max(t.z,t.x)))-w)/s;else{vec3 z=t*t;c=(sqrt(min(z.x+z.y,min(z.y+z.z,z.z+z.x)))-w*1.15)/s;}if(i<2)g=max(g,c);if(P[6]>.6&&i==0)q.xy*=rot(PI*.25);}
 if(P[7]>.5)g=max(g,-(length(p-vec3(.9,.9,.9))-.75-P[8]*.35));g=(g-.006)*.9;l=length(p)-.24-P[9]*.1;g=max(g,-(length(p)-.4));
#elif FAM==4
 vec3 q=ico(p);vec3 a1=normalize(vec3(0.,.5257,.8507)),a2=normalize(vec3(0.,0.,1.)),a3=normalize(vec3(0.,.3568,.9342));
 float L1=.75+P[0]*.6,L2=.6+P[1]*.75,L3=.5+P[2]*.6;float d1=dot(q,a1),d2=dot(q,a2),d3=dot(q,a3);
 float e1=length(q-a1*d1),e2=length(q-a2*d2),e3=length(q-a3*d3);
 g=max((e1-(.05+P[3]*.17)*(1.-d1/L1))*.8,-d1);if(P[4]>.3)g=min(g,max((e2-(.04+P[5]*.12)*(1.-d2/L2))*.8,-d2));if(P[6]>.4)g=min(g,max((e3-(.03+P[7]*.1)*(1.-d3/L3))*.8,-d3));
 g=sm(g,length(p)-.4-P[8]*.1,.08);l=length(p)-.2-P[8]*.08;l=min(l,max(e1-.006,d1-L1*.86));if(P[9]>.55)m=max(abs(length(p)-.98)-.01,min(abs(q.x),abs(q.y))-.012);
#elif FAM==5
 vec3 q=p;float n=3.+floor(P[0]*5.),tw=(P[1]-.5)*4.5,lv=6.+floor(P[2]*8.),h=2.5/lv;q.xz*=rot(q.y*tw);float id=clamp(floor((q.y+1.25)/h),0.,lv-1.);float yc=-1.25+h*(id+.5);
 float u=(id+.5)/lv,pr=P[3]<.33?.78-.45*u:P[3]<.66?.42+.36*sin(u*PI*(1.+floor(P[4]*2.999))):.7-.3*abs(u*2.-1.);pr+=.09*sin(id*(1.+P[5]*5.));if(P[9]>.6)q.xz*=rot(id*(.12+P[6]*.5));
 float a=atan(q.z,q.x),s=2.*PI/n;a=mod(a+s*.5,s)-s*.5;float r=length(q.xz);float d=r*cos(a)-pr;vec2 y=vec2(d,abs(q.y-yc)-h*(.3+P[7]*.14));g=(length(max(y,0.))+min(max(y.x,y.y),0.)-.008)*.6;float io=max(r-.15,abs(p.y)-1.22);g=max(g,-(r-.2));l=max(r-.07,abs(p.y)-1.24);m=max(abs(r-.17)-.008,abs(abs(p.y)-1.27)-.03);
#elif FAM==6
 g=1e3;p*=.66;if(P[1]>.5)p.y+=.3;else p.y+=.1;for(int i=0;i<12;i++){float f=float(i),a=f*2.39996+P[0]*6.28,y=i==0?1.:1.-(f+.4)/(P[1]>.5?6.4:11.)*(P[1]>.5?1.:1.55);y=clamp(y,-.95,1.);float c=sqrt(max(0.,1.-y*y));vec3 d=normalize(vec3(cos(a)*c,y,sin(a)*c));float z=fract(sin(f*12.9+P[2]*71.)*4375.5),L=.62+z*.72;if(i==0)L=1.35;
 vec3 w=normalize(cross(d,abs(d.y)>.9?vec3(1,0,0):vec3(0,1,0))),v=cross(w,d);vec3 q=vec3(dot(p,w),dot(p,d),dot(p,v));q.xz*=rot(f+P[3]*6.);g=min(g,hexp(q,.11+.13*fract(z*7.+P[4]),L*.78,.45+P[5]*.4));l=min(l,cap(p,vec3(0),d*L*.7,.004));}
 g=(g-.006)/.66;l=min(l,length(p)-.1)/.66;
#elif FAM==7
 int N=4+int(P[0]*3.);vec3 q=p;for(int i=0;i<N;i++){float f=float(i);q.xy*=rot(P[1]*2.+f*(.5+P[2]*.9));q.yz*=rot(P[3]*2.+f*(.4+P[4]*1.1));float r=1.3-f*(.92/float(N));vec2 y=abs(vec2(length(q.xz)-r,q.y))-vec2(.018+P[5]*.03,.05+P[6]*.07);float d=length(max(y,0.))+min(max(y.x,y.y),0.)-.008;if((i&1)==1&&P[7]>.4)m=min(m,d);else g=min(g,d);l=min(l,max(abs(length(q.xz)-r)-.004,abs(q.y)-.004));vec2 b=vec2(abs(q.x)-r,q.z);l=min(l,length(vec3(b.x,q.y,b.y))-.03);}
 vec3 w=p;w.xy*=rot(.6);g=min(g,P[8]<.33?length(p)-.3:P[8]<.66?oct(w,.5):cx(w,vec3(.24))-.01);l=min(l,length(p)-.13);
#elif FAM==8
 p*=.86;p.y-=.16;vec3 q=p;q.y+=1.2;float s=1.,a=.42+P[0]*.35,k=1.32+P[1]*.22;float n=3.+floor(P[2]*3.);l=1e3;int N=5+int(P[4]*1.99);for(int i=0;i<N;i++){float f=float(i),L=.62;g=min(g,cap(q,vec3(0),vec3(0,L,0),  .06-.002*f)/s);q.y-=L;if(i>=N-2)l=min(l,(length(q)-.07)/s);float t=atan(q.z,q.x)+P[3]*6.,z=2.*PI/n;t=mod(t+z*.5,z)-z*.5;float r=length(q.xz);q.x=r*cos(t);q.z=r*sin(t);q.xy*=rot(a);q*=k;s*=k;}
 g*=.62;l*=.62;g=min(g,cx(p+vec3(0,1.27,0),vec3(.34,.05,.34))-.01);m=cx(p+vec3(0,1.36,0),vec3(.46,.03,.46))-.005;g/=.86;l/=.86;m/=.86;
#elif FAM==10
 vec3 q=p;q.xy*=rot(P[0]*.9-.45);q.yz*=rot(P[1]*.5-.25);float r=length(q.xz),s=.036+P[2]*.02,a=atan(q.z,q.x),k=clamp(r,.62,1.2);float c=(floor((k-.6)/s)+.5)*s+.6;float o=abs(q.y+.02*sin(a*(2.+floor(P[3]*3.))+c*9.)*(c-.5));
 l=(length(vec2(r-c,o))-.0035)*.7;l=min(l,length(vec2(length(p.xy)-.53,p.z))-.006);m=length(p)-.46;g=(length(max(abs(vec2(r-1.36,q.y))-vec2(.03+P[4]*.02,.05+P[5]*.05),0.))-.012)*.9;float z=2.*PI/(6.+floor(P[6]*7.));a=mod(a,z)-z*.5;g=min(g,cx(vec3(r*cos(a)-1.36,q.y,r*sin(a)),vec3(.09))-.012);
#elif FAM==11
 p*=1.2;m=max(cx(p,vec3(.93))-.015,-cx(p-vec3(.52),vec3(.60)));m=max(m,-max(abs(p.x-p.z)-.058,-min(p.x,p.z)+.25));
 l=cx(p-vec3(.10),vec3(.27))-.012;
 vec3 k=p;k.xz*=rot(.785);g=1e3;for(int i=0;i<9;i++){float t=float(i)*.6981+P[0]*6.;vec3 c=vec3(cos(t)*(1.42+.06*sin(t*3.)),sin(t*2.+P[1]*6.)*.34-.05,sin(t)*1.42);float z=.045+.03*fract(sin(t*9.)*43.);g=min(g,cx(p-c,vec3(z))-.008);}
 g/=1.2;m/=1.2;l/=1.2;
#else
 float r=length(p),th=acos(clamp(p.y/max(r,1e-3),-1.,1.)),ph=atan(p.z,p.x);float n=3.+floor(P[0]*7.),k=1.+floor(P[1]*4.);float w=.5+.5*cos(n*ph+P[2]*3.*sin(k*th)*2.),v=.5+.5*cos(2.*k*th+P[3]*6.);float R=.6+.6*pow(w,.8+P[4]*1.2)*(.35+.65*sin(th))*(.6+.4*v);
 float d=(r-R);g=(abs(d)-.03)*.30;float rib=abs(sin(n*ph*(1.+floor(P[5]*2.))+P[6]*8.*cos(th)));if(P[7]>.4)g=max(g,(.32-rib)*.12);m=1e3;l=length(p)-.2;l=min(l,(abs(d)+rib*.25-.003)*.30);
#endif
 return vec3(g,m,l);}
// AB: 0 = bloco bruto (27 cubos de metal com luz por dentro), 1 = peça aberta. No meio, os cubos se soltam e a peça cresce.
vec3 mapa(vec3 p){if(AB>.999)return peca(p);
 float k=smoothstep(.22,.95,AB),ab=smoothstep(0.,1.,AB),gp=1.035+ab*.95;vec3 v=vec3(1e3);
 if(k>.02){float z=.12+.88*k;v=peca(p/z)*z;}else v.z=length(p)-.16;
 vec3 id=clamp(floor(p/(.62*gp)+.5),-1.,1.),q=p-id*.62*gp;float a=ab*(1.7+dot(id,vec3(.9,1.7,2.3)));q.xy*=rot(a);q.yz*=rot(a*.7);
 float t=.285*(1.-smoothstep(.30,.98,AB));if(t>.004){float c=(cx(q,vec3(t))-.018*(1.-ab))*.82;v.y=min(v.y,c);}
 return v;}
vec3 ceu(vec3 d){vec3 c=vec3(.010,.012,.017)+vec3(.02,.025,.034)*smoothstep(-.4,1.,d.y);
 float t=smoothstep(.80,.86,d.y)*smoothstep(.75,.6,abs(d.x));c+=vec3(.95,1.,1.06)*3.2*t*(.25+.75*smoothstep(-.6,.6,d.x))*(.72+.28*smoothstep(.25,.4,abs(fract(d.x*7.)-.5)));
 float e=smoothstep(.72,.80,-d.x)*smoothstep(.62,.5,abs(d.y-.1));c+=mix(LL,vec3(1),.16*smoothstep(.0,.5,d.y))*3.*e*smoothstep(-.5,.55,d.y)*(.7+.3*smoothstep(.2,.36,abs(fract(d.y*9.)-.5)));float r=smoothstep(.70,.78,d.x)*smoothstep(.55,.45,abs(d.y));c+=mix(LZ,vec3(1,.9,.75),.45)*2.9*r*smoothstep(.55,-.5,d.y);
 float f=smoothstep(.93,.96,d.z)*0.;c+=vec3(.5,.55,.62)*(smoothstep(.02,.0,abs(d.y-.42))+smoothstep(.014,.0,abs(d.y+.3))*.6)*smoothstep(.2,.6,abs(d.z));return c;}
vec3 filme(float ct,vec3 p){float e=1.2+P[13]*2.6+.35*sin(p.y*2.3+P[13]*9.)+.25*sin(p.x*1.9);vec3 c=.5+.5*cos(6.2832*(e*sqrt(1.-.55*(1.-ct*ct))*vec3(1.,1.19,1.43)));return mix(vec3(1),c*1.5,.28+.62*P[12]);}
// veios: linhas de luz gravadas no vidro, curvas de nível de um campo ondulado
float veio(vec3 p){vec3 q=p*(2.2+P[13]*2.4)+P[12]*9.;float f=(sin(q.x+sin(q.y*1.3))+sin(q.y+sin(q.z*1.2))+sin(q.z+sin(q.x*1.1)))*1.6;float d=abs(fract(f)-.5);return smoothstep(.075,.0,d);}
vec3 nor(vec3 p,int q){vec2 e=vec2(.0009,-.0009);vec3 a=mapa(p+e.xyy),b=mapa(p+e.yyx),c=mapa(p+e.yxy),d=mapa(p+e.xxx);vec4 v=q==0?vec4(a.x,b.x,c.x,d.x):vec4(a.y,b.y,c.y,d.y);return normalize(e.xyy*v.x+e.yyx*v.y+e.yxy*v.z+e.xxx*v.w);}
vec3 traco(vec3 ro,vec3 rd){vec3 c=vec3(0),T=vec3(1);float t=0.;bool in_=false;vec3 br=vec3(0),un=vec3(0);int ev=0;
 for(int i=0;i<330;i++){vec3 p=ro+rd*t;float rr=length(p);if(rr>1.95&&dot(p,rd)>0.)break;if(rr>2.){t+=rr-1.94;continue;}
  vec3 m=mapa(p);float dg=in_?-m.x:m.x;float d=min(min(max(dg,0.),m.y),max(m.z,.0025));
  float lz=max(m.z,0.);float bo=smoothstep(1.95,1.2,rr);br+=GANHO*T*mix(LZ,vec3(1,.95,.85),.22*exp(-lz*60.))*d*bo*(.0105/(.0022+lz*lz*3.2)*exp(-lz*3.2)+.10*exp(-rr*rr*3.2));
  if(m.z<.0022&&FAM==11){vec3 q=p*1.2-vec3(.10);vec3 h=abs(q);c+=T*(h.y>h.x&&h.y>h.z?vec3(.92,.47,.07):h.x>h.z?vec3(.34,.125,.008):vec3(.58,.24,.02))*(1.+.35*smoothstep(.2,.28,max(min(h.x,h.y),max(min(h.y,h.z),min(h.z,h.x)))));T*=0.;break;}
  if(m.z<.0022){vec3 q=normalize(p+1e-4);c+=T*(LZ*1.25+vec3(1,.93,.78)*(.10+.55*pow(abs(dot(rd,q)),2.)));T*=.0;break;}
  if(m.y<.0012){vec3 n=nor(p,1),r=reflect(rd,n);float f=.35+.65*pow(1.-max(dot(-rd,n),0.),5.);vec3 mt=FAM==11?vec3(.62,.64,.70):FAM==10?vec3(.10):FAM==8?MT*.3:MT;if(FAM==11)c+=T*mt*(.012+.34*max(n.y,0.)*(.7+.3*p.x)+.13*max(n.z,0.)*(.8+.4*p.y)+.045*max(n.x,0.))*(.35+.65*smoothstep(-.2,.7,rr))+T*LZ*.5*max(dot(n,-normalize(p-vec3(.083))),0.)/(.5+dot(p-vec3(.083),p-vec3(.083))*7.);c+=T*(ceu(r)*f*mt+LZ*.10*max(dot(n,-normalize(p)),0.)/(.25+rr*rr));T*=0.;break;}
  if(dg<.0012){vec3 n=nor(p,0);if(in_)n=-n;float ct=max(dot(-rd,n),0.);float F=.04+.96*pow(1.-ct,5.);vec3 r=reflect(rd,n);
   un=n;vec3 fi=filme(ct,p);float ar=pow(1.-ct,2.2);float lg=max(dot(in_?-n:n,-normalize(p)),0.);
   if(!in_){
#if FAM!=11&&FAM!=8
 if(P[14]>.55)c+=T*LZ*veio(p)*(.16+.5*lg)*exp(-t*.0);
#endif
 c+=T*(ceu(r)*fi*(F+.075)+fi*ar*.10*mix(LZ,vec3(1),.5)+LZ*(.05+.30*lg+.22*ar)/(.35+rr*rr*2.4)*.55+mix(LL,vec3(1),.5)*ar*.035);}
   ev++;if(ev>11){c+=T*ceu(rd)*.5;T*=0.;break;}
   float q=in_?1.18:1./1.18;vec3 w=refract(rd,n,q);if(dot(w,w)<.01){rd=r;T*=.94;}else{rd=w;T*=(1.-F)*(in_?vec3(1):mix(vec3(1),TN,.55));in_=!in_;}
   ro=p+rd*.0045;t=0.;continue;}
  if(in_)T*=exp(-(1.-TN)*d*2.2-d*.25);
  t+=max(d*.92,.0012);}
 vec3 f=vec3(0);if(ev>1){vec3 a=un*.075;f=vec3(ceu(normalize(rd+a)).r,ceu(rd).g,ceu(normalize(rd-a)).b)*.30;}return c+br+T*f;}
float hh(vec2 p){p=fract(p*vec2(127.1,311.7));p+=dot(p,p+34.5);return fract(p.x*p.y);}
// poeira de luz ao fundo
vec3 poeira(vec2 u){vec3 c=vec3(0);for(int k=0;k<2;k++){float e=9.+float(k)*8.;vec2 q=u*e+float(k)*7.+P[15]*31.,i=floor(q),f=fract(q)-.5;float a=hh(i);if(a>.94){vec2 o=(vec2(hh(i+3.1),hh(i+7.7))-.5)*.6;float d=length(f-o);c+=mix(LZ,vec3(1),.35)*(.0002+.0011*hh(i+1.7)*hh(i+5.3))/(d*d+.0007)*smoothstep(.42,.1,d);}}return c*smoothstep(.45,1.05,length(u))*smoothstep(1.35,.95,length(u));}
void main(){vec3 s=vec3(0);for(int i=0;i<AA*AA;i++){vec2 j=(vec2(i%AA,i/AA)+.5)/float(AA);vec2 u=(gl_FragCoord.xy+O-.5+j-R*.5)/min(R.x,R.y)*2.;
  float c1=cos(G.x),s1=sin(G.x),c2=cos(G.y),s2=sin(G.y);vec3 ro=vec3(s2*c1,s1,c2*c1)*6.4,f=-normalize(ro),r=normalize(cross(f,vec3(0,1,0))),up=cross(r,f);vec3 rd=normalize(f*3.75+r*u.x+up*u.y);
  vec3 bg=vec3(.0065,.0075,.0105)*(1.2-.35*dot(u,u))+LZ*.016*exp(-dot(u,u)*1.9);float y=length(u);vec3 c=traco(ro,rd);c=c+bg+poeira(u);s+=c;}
 s/=float(AA*AA);s*=1.12;s=(s*(2.51*s+.03))/(s*(2.43*s+.59)+.14);s=pow(clamp(s,0.,1.),vec3(1./2.2));o=vec4(s,1);}`;
  let gl, cv, progs = {}, ritmo = 500, atraso = null, veloz = 0; const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Espera a placa terminar sem parar a página: o toque, a rolagem e o resto do navegador seguem vivos. */
  async function terminar() { const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); do await espera(0); while (!gl.isContextLost() && gl.clientWaitSync(s, 0, 0) === gl.TIMEOUT_EXPIRED); gl.deleteSync(s); }
  function motor() {
    if (gl) return gl;
    cv = document.createElement('canvas'); gl = cv.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('Este aparelho não abre WebGL 2');
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    return gl;
  }
  /** Cada família é um programa da placa. Montar um leva tempo: ele é pedido, e só se pergunta o resultado quando está pronto. */
  async function programa(f) {
    if (progs[f]) return progs[f];
    const p = gl.createProgram(), partes = [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS(f)]].map(([t, s]) => { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); return h; });
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); const x = gl.getExtension('KHR_parallel_shader_compile');
    while (x && !gl.isContextLost() && !gl.getProgramParameter(p, x.COMPLETION_STATUS_KHR)) await espera(16);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${f} ${partes.map((h) => gl.getShaderInfoLog(h)).join(' ')} ${gl.getProgramInfoLog(p)}`);
    const u = {}; for (const n of ['R', 'O', 'P', 'G', 'LZ', 'TN', 'LL', 'MT', 'AA', 'AB']) u[n] = gl.getUniformLocation(p, n);
    return progs[f] = { p, u };
  }
  /** Desenha e devolve o canvas do motor. `faixas: 1` é de uma vez, para o que se move agora. Senão vai em faixas de uns 8 ms com
   *  descanso entre elas (`folga`: quanto descansa para cada parte de trabalho), porque o navegador inteiro divide a mesma placa. */
  async function desenhar(e, L, A = L, { aa = 2, giro = 0, sobe = 0, abre = 1, faixas = 2, folga = 1.5, parar = () => false } = {}) {
    motor(); const { p, u } = await programa(e.familia);
    // Quanto demora só a resposta, sem desenho nenhum: é descontado, senão um aparelho rápido pareceria lento.
    if (atraso === null) { atraso = 1e3; for (let i = 0; i < 4; i++) { const t = performance.now(); await terminar(); atraso = Math.min(atraso, performance.now() - t); } } if (cv.width !== L || cv.height !== A) { cv.width = L; cv.height = A; }
    gl.viewport(0, 0, L, A); gl.useProgram(p); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(u.R, L, A); gl.uniform2f(u.O, 0, 0); gl.uniform1fv(u.P, new Float32Array(e.p)); gl.uniform2f(u.G, Math.max(-1.3, Math.min(1.3, e.giro[0] + sobe)), e.giro[1] + giro);
    gl.uniform3fv(u.LZ, e.luz); gl.uniform3fv(u.TN, e.vidro); gl.uniform3fv(u.LL, e.lado); gl.uniform3fv(u.MT, e.metal || [1, .89, .73]); gl.uniform1i(u.AA, aa); gl.uniform1f(u.AB, abre);
    gl.enable(gl.SCISSOR_TEST);
    if (faixas === 1) { gl.scissor(0, 0, L, A); gl.drawArrays(gl.TRIANGLES, 0, 3); await terminar(); return cv; }
    let feito = 0, gasto = 0;
    for (let y = 0, n = Math.max(1, Math.min(24, Math.round(8 * ritmo / (L * aa * aa)))); y < A;) {
      if (parar()) return null; const t = performance.now(); gl.scissor(0, y, L, n); gl.drawArrays(gl.TRIANGLES, 0, 3); await terminar(); y += n;
      const d = Math.max(.5, performance.now() - t - atraso); ritmo = L * n * aa * aa / d; feito += L * n * aa * aa; gasto += d; n = Math.max(1, Math.min(A, Math.round(n * Math.max(.3, Math.min(2, 8 / d))))); await espera(d * folga);
    }
    veloz = feito / gasto; return cv;
  }
  return { ler, desenhar, atraso: () => atraso ?? 0, veloz: () => veloz, cunho, CUNHOS, FORMAS, FAMILIAS };
})();
