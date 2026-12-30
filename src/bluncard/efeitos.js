// Curvas, mistura de luz e o anel do Reverte.
import * as T from 'three'
export const clamp=t=>Math.max(0,Math.min(1,t))
export const ease=t=>{t=clamp(t);return t*t*(3-2*t)}
export const add={transparent:true,depthWrite:false,blending:T.AdditiveBlending}
export function orbitTexture(){
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=384
 const c=canvas.getContext('2d')
 c.translate(192,192)
 const glow=c.createRadialGradient(0,0,130,0,0,186)
 for(const [p,a] of [[0,0],[.35,.065],[.46,.42],[.5,1],[.54,.4],[.7,.08],[1,0]])glow.addColorStop(p,'rgba(255,255,255,'+a+')')
 c.fillStyle=glow;c.fillRect(-192,-192,384,384)
 c.globalCompositeOperation='destination-in'
 const arc=c.createConicGradient(0,0,0)
 for(const [t,a] of [[0,0],[.27,.1],[.47,.94],[.49,.1],[.6,.04],[.94,.85],[1,0]])arc.addColorStop(t,'rgba(255,255,255,'+a+')')
 c.fillStyle=arc;c.fillRect(-192,-192,384,384)
 return new T.CanvasTexture(canvas)
}
