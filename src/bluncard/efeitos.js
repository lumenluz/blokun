// Curvas e mistura de luz do golpe.
import * as T from 'three'
export const clamp=t=>Math.max(0,Math.min(1,t))
export const ease=t=>{t=clamp(t);return t*t*(3-2*t)}
export const add={transparent:true,depthWrite:false,blending:T.AdditiveBlending}
