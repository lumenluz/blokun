import * as T from 'three'
export const attacks=[
 ['Colapso do núcleo','#ffb449','Anéis de compressão e pulsos de subgrave.'],
 ['Prisma de impacto','#81ffad','Arestas de luz convergem com um golpe metálico.'],
 ['Poço gravitacional','#9984ff','Um vórtice dobra o feixe enquanto o som afunda.'],
 ['Raízes de plasma','#5dfce5','Ramos elétricos se dividem em descargas irregulares.'],
 ['Ejeção estelar','#ff703d','Uma onda de fogo se abre com um estrondo.'],
 ['Alinhamento orbital','#ffdc89','Órbitas móveis se alinham com cliques mecânicos.'],
 ['Eco fractal','#c381ff','O disparo se repete em escalas cada vez menores.'],
 ['Maré iridescente','#55ccff','Uma lâmina ondulada atravessa o campo com um sopro líquido.'],
 ['Floração de luz','#ff8ccf','Pétalas se expandem em pulsos de ressonância.'],
 ['Laço de energia','#63a4ff','Cordões se trançam com um zumbido oscilante.'],
 ['Chuva de facetas','#a9f4ff','Lanças de cristal cortam o ar com estalos vítreos.'],
 ['Cerco de aço','#ffa05e','Barreiras quadradas avançam com batidas hidráulicas.']
]
// One additive surface per attack. The noise tile is shared across both sides.
let tile
function noise(){
 if(tile)return tile
 const data=new Uint8Array(128*128)
 let n=971
 for(let i=0;i<data.length;i++){n=(Math.imul(n,1664525)+1013904223)>>>0;data[i]=n>>>24}
 tile=new T.DataTexture(data,128,128,T.RedFormat)
 tile.minFilter=tile.magFilter=T.LinearFilter
 tile.wrapS=tile.wrapT=T.RepeatWrapping
 tile.needsUpdate=true
 return tile
}
const fragmentShader=`
varying vec2 v;
uniform float time,span;
uniform int form;
uniform vec3 tint;
uniform sampler2D grain;
float field(vec2 p){
 return texture2D(grain,p/128.).r*.56+texture2D(grain,(p*2.27+31.)/128.).r*.29+texture2D(grain,(p*5.71+17.)/128.).r*.15;
}
float glow(float d,float w){float q=d/w;return 1./(1.+q*q);}
void main(){
 float u=v.x,y=(v.y-.5)*2.65,t=time;
 float bell=4.*u*(1.-u),x=u*span;
 float travel=x*3.-t*10.;
 float drift=field(vec2(travel*.68,t*2.1))-.5;
 float swirl=field(vec2(travel,y*5.-t*2.));
 float fil=field(vec2(travel*1.22,y*23.+drift*3.));
 float axis=bell*drift*.23;
 float w=.052+.052*swirl;
 float d=abs(y-axis),extra=0.,heat=1.;
 vec3 color=tint;
 if(form==0){
  float q=fract(x*1.25-t*2.8);
  w*=1.2+.45*cos(6.283*q);
  extra=glow(length(vec2((q-.5)*1.7,y))-.37*(1.-u),.04);
 }else if(form==1){
  float prism=abs(y)-(.52*pow(1.-u,3.)+.08*bell);
  extra=.95*glow(prism,.025);
  d=abs(y);w=.047+.06*(1.-u);
 }else if(form==2){
  vec2 p=vec2((u-.5)*span,y);
  float r=length(p);
  d=abs(abs(y)-.43*exp(-p.x*p.x*2.7));
  extra=glow(r-.41,.048)*(.8+.4*sin(3.*atan(p.y,p.x)+r*13.+t*6.));
  heat=smoothstep(.26,.39,r);
 }else if(form==3){
  float arc=field(vec2(x*5.,floor(t*18.)))-.5;
  d=abs(y-arc*.86*bell);
  w=.024;
  float fork=abs(y+arc*.37*bell)-.75*bell*abs(sin(u*5.8+drift*.85));
  extra=glow(fork+drift*.23,.026)*(.2+swirl)+glow(fork+.19*bell+arc*.6,.014)*fil;
 }else if(form==4){
  w*=1.3+swirl*2.4*bell;
  extra=glow(abs(y)-swirl*.87*bell,.12)*fil;
  color=mix(tint,vec3(1.,.61,.08),swirl);
 }else if(form==5){
  float q=fract(u*4.)-.5;
  extra=glow(length(vec2(q*2.6,y))-(.32+.1*sin(t*5.+floor(4.*u))),.024);
  w=.04;
 }else if(form==6){
  float fork=abs(abs(y)-.4*bell)-abs(sin(u*17.-t*4.))*.2*bell;
  extra=glow(fork,.033);d=abs(y-.22*bell*sin(14.*u+t*6.));
 }else if(form==7){
  d=abs(y-.34*bell*sin(9.*u-t*5.));
  w*=1.8;
  color=mix(tint,vec3(1.,.18,.77),.5+.5*sin(9.*u+y*6.-t*3.));
  extra=glow(d-.18*bell,.03);
 }else if(form==8){
  d=abs(y);float petals=.66*bell*abs(sin(10.*u-t*3.));
  extra=glow(d-petals,.048)+.6*glow(d-petals*.6,.03);
 }else if(form==9){
  d=abs(abs(y-axis)-.43*sin(14.*u-t*8.)*bell);
  extra=glow(abs(y-axis)+.43*sin(14.*u-t*8.)*bell,.05);
 }else if(form==10){
  float row=floor(y*7.);
  float shard=abs(fract(x*1.4-t*3.6+row*.618)-.5)*1.8+abs(fract(y*7.)-.5);
  extra=(1.-smoothstep(.22,.44,shard))*glow(y,.42)*bell*1.6;
  w=.042;
 }else{
  vec2 p=abs(vec2(fract(x*1.35-t*2.)-.5,y));
  extra=glow(max(p.x*2.,p.y)-.44,.035)*bell;w*=1.5;
 }
 float turbulence=clamp(.5+fil*1.9+swirl-.84,0.,1.6);
 float plasma=glow(d,w*2.5)*turbulence+glow(d,.48)*.23;
 float center=glow(d,w*.48)*1.3;
 float sparks=smoothstep(.72,.89,fil)*glow(y,.48)*2.;
 vec3 rgb=color*(plasma*.87+extra*1.4+sparks)+vec3(1.,.96,.89)*(center+extra*.27);
 rgb*=heat*(1.-smoothstep(.82,1.31,abs(y)))*smoothstep(0.,.105,u)*smoothstep(0.,.105,1.-u);
 gl_FragColor=vec4(rgb,clamp(max(max(rgb.r,rgb.g),rgb.b),0.,1.));
}`
export function stream(scene,f,side,cor){
 const uniforms={time:{value:0},span:{value:1},form:{value:f},grain:{value:noise()},tint:{value:new T.Color(cor||attacks[f][1])}}
 const mat=new T.ShaderMaterial({uniforms,transparent:true,depthWrite:false,premultipliedAlpha:true,blending:T.AdditiveBlending,side:T.DoubleSide,forceSinglePass:true,
 vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader})
 const beam=new T.Mesh(new T.PlaneGeometry(1,2.65),mat)
 scene.add(beam)
 return (start,end,t)=>{
  const len=end-start
  beam.visible=Math.abs(len)>.02
  beam.position.set((start+end)/2,0,.15)
  beam.scale.x=len
  uniforms.time.value=t;uniforms.span.value=Math.abs(len)
 }
}
