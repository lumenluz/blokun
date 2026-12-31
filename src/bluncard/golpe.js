// O golpe na própria mesa: as peças acendem, a luz atravessa a coluna e quem perde se desfaz. Nada sai do lugar.
import * as T from 'three';
import { stream } from './attacks.js';
import { ease, add, orbitTexture } from './efeitos.js';
import { halo, LARG } from './arena.js';
import { fx } from './sound.js';
import { COR } from './carta.js';
const V = (...a) => new T.Vector3(...a), sombreia = (frag, u, mais = {}) => new T.ShaderMaterial({ ...add, side: T.DoubleSide, forceSinglePass: true, uniforms: { o: { value: 0 }, h: { value: 0 }, c: { value: new T.Color() }, ...u }, vertexShader: 'varying vec2 u;varying vec3 n,v,p;void main(){u=uv;p=position;n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);v=normalize(-q.xyz);gl_Position=projectionMatrix*q;}', fragmentShader: 'varying vec2 u;varying vec3 n,v,p;uniform float o,h;uniform vec3 c;' + frag, ...mais });
export class Golpes {
  constructor(arena) {
    this.a = arena; const g = this.g = new T.Group(); arena.cena.add(g); arena.cena.add(this.gm = new T.Group()); g.renderOrder = 5; const poe = (geo, mat) => { const m = new T.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 5; g.add(m); return m; };
    this.raios = [0, 1].map(() => { const q = new T.Group(); q.matrixAutoUpdate = false; g.add(q); const anda = stream(q, 0, 1, '#ffffff'), m = q.children[0]; m.frustumCulled = false; m.renderOrder = 5; return { q, anda, u: m.material.uniforms }; });
    const esfera = new T.SphereGeometry(1.3, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
    this.escudos = [0, 1].map(() => poe(esfera, sombreia('uniform float b;float hx(vec2 q){q=abs(q);return max(q.x*.866+q.y*.5,q.y);}void main(){vec2 s=vec2(atan(p.z,p.x)*3.2,p.y*3.6),r=vec2(1.,1.732);vec2 a=mod(s,r)-r*.5,d=mod(s+r*.5,r)-r*.5;vec2 k=dot(a,a)<dot(d,d)?a:d;float e=smoothstep(.40,.5,hx(k.yx)),f=pow(1.-abs(dot(n,v)),2.);gl_FragColor=vec4(c*(e*.75+f*.9+.07+b*(.35+e))*o*smoothstep(0.,.12,p.y+.06),1.);}', { b: { value: 0 } })));
    this.contras = [0, 1].map(() => poe(new T.PlaneGeometry(2.9, 2.9), new T.MeshBasicMaterial({ ...add, map: this.trilha ??= orbitTexture(), color: COR[2], side: T.DoubleSide, forceSinglePass: true })));
    this.onda = poe(new T.PlaneGeometry(2.1, 2.1).rotateX(-Math.PI / 2), sombreia('void main(){float r=length(u-.5)*2.1,f=smoothstep(.45,.97,r)*step(r,.97),b=exp(-pow((r-.97)/.014,2.));gl_FragColor=vec4((c*pow(f,4.)*.5+mix(c,vec3(1),.6)*b)*o,1.);}'));
    this.clarao = halo(g, 0xffffff, 1, 0, 0); this.clarao.renderOrder = 6; const n = this.n = 90; this.cacos = poe(new T.OctahedronGeometry(1), 0); g.remove(this.cacos); this.cacos = new T.InstancedMesh(new T.OctahedronGeometry(1), new T.MeshBasicMaterial({ ...add }), n); this.cacos.frustumCulled = false; this.cacos.renderOrder = 5; g.add(this.cacos);
    this.vel = Array.from({ length: n }, (_, i) => { const t = i * 2.4, r = .7 + 2.6 * Math.random(); return [Math.cos(t) * r, 1 + Math.random() * 4.2, Math.sin(t) * r, .035 + .1 * Math.random(), Math.random() * .7]; }); this.o = new T.Object3D(); this.esconde();
  }
  /** A moeda BLUN: as duas faces com a arte oficial e a borda dourada serrilhada. */
  cunha(arte) {
    if (!arte) return; const t = new T.Texture(arte); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true; const c = document.createElement('canvas'); c.width = 8; c.height = 1; const x = c.getContext('2d'); ['#5a3d14', '#a87a30', '#f4d489', '#ffe9b0', '#e2b455', '#9a6d28', '#63451a', '#3d290c'].forEach((k, i) => { x.fillStyle = k; x.fillRect(i, 0, 1, 1); }); const s = new T.CanvasTexture(c); s.colorSpace = T.SRGBColorSpace; s.wrapS = T.RepeatWrapping; s.repeat.x = 90;
    // Entra na fila do que é transparente, depois do holograma: a luz dele não pinta a moeda.
    const face = this.faceM = new T.MeshBasicMaterial({ map: t, transparent: true, alphaTest: .4, depthWrite: true, toneMapped: false }), lado = new T.MeshBasicMaterial({ map: s, transparent: true, depthWrite: true, toneMapped: false }), m = this.moedaG = new T.Group(), g = new T.CircleGeometry(1, 72);
    for (const k of [1, -1]) { const f = new T.Mesh(g, face); f.position.z = .075 * k; if (k < 0) f.rotation.y = Math.PI; m.add(f); } const b = new T.Mesh(new T.CylinderGeometry(.975, .975, .15, 72, 1, true).rotateX(Math.PI / 2), lado); m.add(b); m.traverse((o) => { o.frustumCulled = false; o.renderOrder = 7; }); this.gm.add(m); const ouro = face.clone(); ouro.color.setRGB(3.3, 2.05, .62); this.moedas = Array.from({ length: 6 }, () => { const c = m.clone(); c.children[0].material = c.children[1].material = ouro; this.gm.add(c); return c; }); // as pequenas são douradas, para brilhar no escuro
    this.brilhoM = halo(this.gm, 0xffc65a, 1, 0, 0); this.brilhoM.visible = m.visible = false;
  }
  /** O pagamento: a moeda salta da carta que perdeu, gira no ar e cai em quem venceu. `chega` é chamada quando ela tine. */
  async paga({ i, perde, dur, pressa, calmo, chega }) {
    const m = this.moedaG, A = this.a; if (!m) return chega(); const de = A.centro(perde, i), para = A.centro(1 - perde, i); let tiniu = false; const frente = A.cam.position.clone().sub(para).normalize(), pe = innerWidth < innerHeight ? .92 : .84; de.y = .5; para.y = 1.2; para.addScaledVector(frente, 1.1); de.addScaledVector(frente, 1.1); m.visible = this.brilhoM.visible = true; A.agito = true;
    await this.roda(calmo ? 260 : dur, pressa, (t) => {
      const v = Math.min(1, t / .46), e = 1 - (1 - v) ** 1.6, d = Math.max(0, (t - .46) / .54), some = ease((d - .72) / .28); m.position.lerpVectors(de, para, e); m.position.y += Math.sin(Math.PI * v) * 1.7 + Math.sin(Math.PI * Math.min(1, d * 1.5)) * .34;
      m.quaternion.copy(A.cam.quaternion); if (!calmo) { m.rotateX(.16 * Math.sin(t * 9)); m.rotateY(Math.PI * 2 * (3 * e + 1.0 * (1 - (1 - d) ** 2.2))); } m.scale.setScalar(Math.max(.001, pe * (.4 + .6 * ease(v * 1.6)) * (1 + .16 * Math.sin(Math.PI * Math.min(1, d * 3))) * (1 - some)));
      if (v >= 1 && !tiniu) { tiniu = true; chega(); } this.brilhoM.position.copy(m.position); this.brilhoM.position.addScaledVector(frente, -.35); this.brilhoM.scale.setScalar(3 + d * 2.6); const vira = Math.abs(m.getWorldDirection(this.dirM ??= new T.Vector3()).dot(frente)); this.faceM.color.setScalar(.92 + .5 * vira ** 6); this.brilhoM.material.opacity = v < 1 ? .18 : Math.max(0, .85 * (1 - d * 1.5));
    }); if (!tiniu) chega(); m.visible = this.brilhoM.visible = false; A.agito = false;
  }
  /** A recompensa: as moedinhas saltam da carta que venceu e sobem, uma a uma, até o saldo na tela. `chega(k, q)` a cada uma. */
  async recompensa({ i, x, y, dur, q, pressa, calmo, chega }) {
    const A = this.a, e = A.r.domElement, foi = new Set(), caiu = (k) => { if (!foi.has(k)) { foi.add(k); chega(k, q); } }; if (!this.moedas || calmo) { for (let k = 0; k < q; k++) caiu(k); return; }
    const cam = A.cam, C = A.centro(0, i), frente = cam.position.clone().sub(C).normalize(); C.addScaledVector(frente, 1.2); const alvo = new T.Vector3(x / e.clientWidth * 2 - 1, 1 - y / e.clientHeight * 2, .5).unproject(cam).sub(cam.position).normalize().multiplyScalar(C.distanceTo(cam.position) * .8).add(cam.position), px = (d) => 2 * Math.tan(cam.fov * Math.PI / 360) * d / e.clientHeight, r0 = Math.min(.46, 24 * px(C.distanceTo(cam.position)) * 1.25), r1 = 14 * px(alvo.distanceTo(cam.position)), lado = new T.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), cima = new T.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const vida = .58, passo = (1 - vida) / Math.max(1, q - 1), rumo = this.moedas.slice(0, q).map((m, k) => { const a = (k - (q - 1) / 2) / q * 2.5; return C.clone().addScaledVector(lado, Math.sin(a) * 1.15).addScaledVector(cima, .55 + Math.cos(a) * .75); }); this.brilhoM.visible = true; A.agito = true;
    await this.roda(dur, pressa, (t) => { this.brilhoM.position.copy(C); this.brilhoM.scale.setScalar(2.6 + t * 3); this.brilhoM.material.opacity = Math.max(0, .8 - t * 2.4);
      rumo.forEach((topo, k) => { const m = this.moedas[k], v = Math.max(0, Math.min(1, (t - k * passo) / vida)); m.visible = v > 0 && v < 1; if (v >= 1) return caiu(k); if (!v) return; const s = Math.min(1, v / .34), f = Math.max(0, (v - .34) / .66), g = f * f * (2.2 - 1.2 * f); m.position.lerpVectors(C, topo, 1 - (1 - s) ** 2.4); m.position.lerp(alvo, g); m.quaternion.copy(cam.quaternion); m.rotateZ(.25 * Math.sin(k * 2.1)); m.rotateY(v * 15 + k * 1.3); m.scale.setScalar((r0 * (.3 + .7 * s)) * (1 - g) + r1 * g); });
    }); for (let k = 0; k < q; k++) { caiu(k); this.moedas[k].visible = false; } this.brilhoM.visible = false; A.agito = false;
  }
  esconde() { this.g.children.forEach((c) => c.visible = false); this.a.tremor = 0; this.a.camera?.(); }
  /** Desenha tudo uma vez com a mesa escondida, para o primeiro golpe não engasgar. */
  async aquece() { for (const q of [this.g, this.gm]) q.children.forEach((c) => c.visible = true); this.mira(0, V(0, 1, 2), V(0, 1, -2), '#fff', 0); this.raios[0].anda(0, 1, 0); this.raios[1].anda(0, 1, 0); await this.a.r.compileAsync(this.a.cena, this.a.cam); this.a.r.render(this.a.cena, this.a.cam); this.esconde(); this.gm.children.forEach((c) => c.visible = false); }
  mira(k, A, B, cor, forma, larg = .46) { const r = this.raios[k], X = B.clone().sub(A), dist = X.length(); X.normalize(); const Z = this.a.cam.position.clone().sub(A); Z.addScaledVector(X, -Z.dot(X)).normalize(); const Y = Z.clone().cross(X); r.q.matrix.makeBasis(X, Y.multiplyScalar(larg), Z).setPosition(A); r.q.matrixWorldNeedsUpdate = true; r.u.tint.value.set(cor); r.u.form.value = forma; r.q.visible = true; return dist; }
  roda(dur, pressa, f) { this.a.rodando = (this.a.rodando ?? 0) + 1; return new Promise((ok) => { const fim = () => { this.a.rodando--; ok(); }; let t = 0, ant = performance.now(); const passo = (agora) => { const dt = Math.min(250, agora - ant); // aparelho lento pula quadros, mas o efeito dura o mesmo
      ant = agora; t = Math.min(1, t + dt / dur * (pressa() ? 3 : 1)); f(t, t * dur / 1000); if (t < 1) requestAnimationFrame(passo); else fim(); }; requestAnimationFrame(passo); }); }
  /** Uma coluna. `bate(f)` é chamada no instante do impacto. */
  async coluna({ i, f, cartas, calmo, pressa, dur = 1250, bate }) {
    const A = this.a, p = cartas.map((c) => c.p), casa = [A.casas[0][i], A.casas[1][i]], C = [A.centro(0, i), A.centro(1, i)], perde = f.loser, dois = p[0] < 3 && p[1] < 3, meio = C[0].clone().lerp(C[1], .5), lanca = [0, 1].map((s) => f.loser >= 0 ? p[s] === 0 || s === 1 - f.loser : f.tipo === 'escudo-aguenta' && p[s] === 0), nada = f.tipo === 'nada' || (f.tipo === 'aberta' && perde < 0), alvo = perde >= 0 ? C[perde].clone() : meio.clone(); if (perde >= 0 && p[perde] > 2) alvo.y = .25;
    const cor = cartas.map((c) => c.art.cor), imp = .56; let fogo = false, bateu = false; A.agito = true;
    if (nada) dur *= .6; await this.roda(calmo ? 350 : dur, pressa, (t, s) => {
      const liga = ease(t / .2), sai = ease((t - .8) / .2), depois = t - imp;
      [0, 1].forEach((k) => {
        const outro = 1 - k; casa[k].ganho = p[k] > 2 ? 0 : liga * (1 - ease((t - imp) / .25)) * (nada ? .35 : .75); const E = this.escudos[k], R = this.contras[k];
        if (p[k] === 1) { E.visible = true; E.position.set(C[k].x, .1, A.z(k)); E.scale.setScalar(.6 + .4 * liga); E.material.uniforms.c.value.set(COR[1]); E.material.uniforms.b.value = Math.max(0, 1 - Math.abs(depois) * 7); E.material.uniforms.o.value = liga * (perde === k ? (depois < 0 ? 1 : 0) : 1 - sai); }
        if (p[k] === 2) { R.visible = true; R.position.copy(C[k]); R.quaternion.copy(A.cam.quaternion); R.rotateZ(-s * 9); R.scale.setScalar(1.25 - .25 * liga); R.material.opacity = liga * (1 - (perde === k ? ease(depois / .1) : sai)); }
        const fim = C[outro].clone(); if (p[outro] > 2) fim.y = .25; else if (f.tipo === 'escudo-aguenta' && p[outro] === 1) fim.lerp(C[k], .27);
        if (lanca[k] && !calmo) { const d = this.mira(k, C[k], fim, cor[k], cartas[k].f, f.tipo === 'contra' && p[k] === 0 ? .3 : .46), ambos = lanca[0] && lanca[1], av = ease((t - .2) / .2), em = ease((t - .42) / .14), choque = ambos ? d * (.5 * av + (perde < 0 ? 0 : perde === k ? -.42 : .5) * em) : d * ease((t - .2) / .36), apaga = ease((t - imp - .08) / .2); this.raios[k].anda(choque * apaga, Math.max(.001, choque), s); this.raios[k].q.visible = t > .2 && apaga < 1; }
      });
      if (t > .2 && !fogo && !nada) { fogo = true; cartas.forEach((c, k) => lanca[k] && fx(c.f, (C[k].x / 8), .8)); }
      if (depois >= 0 && !bateu) { bateu = true; bate(); if (!nada) fx(f.broken ? 'break' : f.tipo === 'escudo-aguenta' ? 'place' : 'hit', C[0].x / 8); }
      const k = depois * dur / 1000, luz = perde >= 0 ? cor[1 - perde] : COR[1]; if (depois >= 0 && !nada && !calmo) {
        const em = f.tipo === 'escudo-aguenta' ? C[p[0] === 1 ? 0 : 1].clone().lerp(C[p[0] === 1 ? 1 : 0], .27) : alvo; this.clarao.visible = true; this.clarao.position.copy(em); this.clarao.scale.setScalar(4.6); this.clarao.material.opacity = Math.max(0, 1 - k * 4.5); this.onda.visible = perde >= 0; this.onda.position.set(em.x, .14, em.z); this.onda.scale.setScalar(.3 + k * 6); this.onda.material.uniforms.c.value.set(luz); this.onda.material.uniforms.o.value = Math.max(0, 1 - k * 2.1); A.tremor = perde >= 0 ? .05 * Math.max(0, 1 - k * 4) : 0;
        if (f.broken) { casa[perde].quebra = Math.min(1, k * 2.4); this.cacos.visible = k < .62; this.cacos.position.copy(em); this.cacos.material.color.set(cor[perde]).lerp(new T.Color('#fff'), .35); this.cacos.material.opacity = Math.max(0, 1 - k * 1.6); const o = this.o; this.vel.forEach(([x, y, z, l, a], n) => { o.position.set(x * (k + a * .12), y * k - 5 * k * k + (a - .35) * 1.2, z * (k + a * .12)); o.rotation.set(k * x * 5 + n, k * 11 + n, k * z * 4); const e = l * Math.max(.001, 1 - k * 1.4); o.scale.set(e * .4, e, e * .5); o.updateMatrix(); this.cacos.setMatrixAt(n, o.matrix); }); this.cacos.instanceMatrix.needsUpdate = true; }
      }
    });
    if (f.broken) { casa[perde].apaga = 1; casa[perde].quebra = 1; } casa.forEach((c) => c.ganho = 0); this.esconde(); A.agito = false;
  }
}
