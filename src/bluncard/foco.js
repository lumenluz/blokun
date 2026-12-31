// O foco: antes de cada combate, as duas cartas da coluna saem da mesa, giram perto de quem joga e mostram tudo o que são.
// A do rival sobe fechada e só se revela no giro. Depois elas voltam para a mesa, e o golpe acontece lá.
import * as T from 'three';
import { frente, legenda, costas, comLetras } from '../ui/card-blokita.js';
import { halo, verniz, holo } from './arena.js';
import { verso, poder, COR, ICO } from './carta.js';
import { forca } from './regras.js';
import { fx } from './sound.js';
const L = 1, A = 1.4, tau = Math.PI * 2, ease = (t) => { t = Math.max(0, Math.min(1, t)); return t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; }, sai = (t) => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
const mapa = (c) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; }, rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), EIXO = new T.Vector3(0, 1, 0), LADO = new T.Vector3(1, 0, 0);
/** O card de colecionador desta carta, sem a peça: ela gira por cima, no holograma. */
function face(c) {
  const d = { h: c.h, hash: c.hash, forma: c.familia, metal: c.m, tom: c.art.metal, cor: rgb(c.art.cor), nivel: c.nivel, chance: c.chance, forca: c.g }, cv = frente(d), x = cv.getContext('2d'); x.drawImage(legenda(d), 0, 0); return cv;
}
export class Foco {
  constructor(arena, onde) {
    this.a = arena; this.g = new T.Group(); this.g.visible = false; arena.cena.add(this.g); this.faces = new Map();
    this.noite = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ color: 0x020309, transparent: true, opacity: 0, depthWrite: false })); this.noite.renderOrder = 20; this.g.add(this.noite);
    const chapa = new T.PlaneGeometry(L, A), fino = new T.BoxGeometry(L * .97, A * .975, .018), peca = new T.PlaneGeometry(L * 556 / 600, L * 556 / 600), vazio = new T.Texture();
    this.par = [0, 1].map((s) => {
      const g = new T.Group(), luz = halo(this.g, 0xffffff, 2.4, 0, 0), f = new T.Mesh(chapa, verniz(null, vazio)), t = new T.Mesh(chapa, new T.MeshBasicMaterial({ transparent: true, toneMapped: false })), h = new T.Mesh(peca, holo()), l = new T.Mesh(fino, new T.MeshStandardMaterial({ roughness: .3, metalness: 1 }));
      f.position.z = .0125; t.position.z = -.0125; t.rotation.y = Math.PI; h.position.set(0, (.5 - 344 / 840) * A, .07); luz.renderOrder = 21; l.renderOrder = 22; f.renderOrder = t.renderOrder = 23; h.renderOrder = 24; g.add(l, f, t, h); this.g.add(g); return { g, luz, f, t, h, l, s };
    });
    this.rotulos = [0, 1].map(() => { const e = document.createElement('div'); e.className = 'foco'; e.setAttribute('aria-hidden', 'true'); onde.append(e); return e; });
  }
  /** Deixa os desenhos prontos antes de a coluna começar. */
  async prepara(cs) { await comLetras(); this.tras ??= [mapa(costas()), mapa(verso(true))]; for (const c of cs) if (!this.faces.has(c.h)) this.faces.set(c.h, mapa(face(c))); }
  solta() { for (const t of this.faces.values()) t.dispose(); this.faces.clear(); }
  /** Lugar de cada card na tela, em pontos: os dois lado a lado, do maior tamanho que cabe. */
  lugar() {
    const e = this.a.r.domElement, w = e.clientWidth, h = e.clientHeight, pe = w < h, vao = Math.max(12, w * (pe ? .035 : .05)), larg = Math.min((w - vao * 3) / 2, h * (pe ? .46 : .64) / A, 380), y = h * (pe ? .44 : .47); return { w, h, larg, x: [w / 2 - vao / 2 - larg / 2, w / 2 + vao / 2 + larg / 2], y };
  }
  /** Ponto do mundo que aparece em (x, y) da tela, à distância d da câmera. */
  ponto(x, y, w, h, d) { const cam = this.a.cam, p = new T.Vector3(x / w * 2 - 1, 1 - y / h * 2, .5).unproject(cam).sub(cam.position), f = cam.getWorldDirection(new T.Vector3()); return p.multiplyScalar(d / p.dot(f)).add(cam.position); }
  /** cs: [a minha, a do rival]. roda: relógio dos golpes. nomes: o nome de cada jogada. */
  async mostra({ i, cs, roda, dur, pressa, calmo, nomes }) {
    const A_ = this.a, cam = A_.cam, D = 5, l = this.lugar(), mundo = 2 * Math.tan(cam.fov * Math.PI / 360) * D / l.h, esc = l.larg * mundo, mesa = 2.1, giros = await Promise.all(cs.map((c) => Promise.race([c.giro?.(), new Promise((ok) => { setTimeout(ok, 900, null); })])));
    const alvo = cs.map((_, s) => this.ponto(l.x[s], l.y, l.w, l.h, D)), casa = cs.map((_, s) => new T.Vector3(A_.x(i), .16, A_.z(s))), perto = cam.quaternion.clone(), deitada = new T.Quaternion().setFromAxisAngle(LADO, -Math.PI / 2), virada = deitada.clone().multiply(new T.Quaternion().setFromAxisAngle(EIXO, Math.PI)), soltas = [];
    this.par.forEach((p, s) => {
      const c = cs[s], u = p.h.material.uniforms, im = giros[s]; p.f.material.uniforms.t.value = this.faces.get(c.h); p.t.material.map = this.tras[s]; p.t.material.needsUpdate = true; p.l.material.color.setRGB(...c.art.metal); p.luz.material.color.set(c.art.cor); u.c.value.set(c.art.cor);
      const t = new T.Texture(im ?? c.arte ?? undefined); if (im && typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap) t.flipY = false; t.needsUpdate = !!(im ?? c.arte); u.t.value = t; u.um.value = im ? 0 : 1; soltas.push(t);
      const e = this.rotulos[s], v = forca(c); e.style.setProperty('--cor', COR[c.p]); e.innerHTML = `<svg viewBox="0 0 24 24" ${ICO[['ataque', 'escudo', 'reverte'][c.p]].cheio ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"'}><path d="${ICO[['ataque', 'escudo', 'reverte'][c.p]].d}"/></svg><span>${nomes[c.p]}</span><b>${poder(v)}</b>`; e.style.left = l.x[s] + 'px'; e.style.top = l.y + l.larg * A / 2 + 14 + 'px'; e.style.width = l.larg + 'px';
    });
    const centro = this.ponto(l.w / 2, l.h / 2, l.w, l.h, D * 1.6); this.noite.position.copy(centro); this.noite.quaternion.copy(perto); this.noite.scale.set(l.w, l.h, 1).multiplyScalar(mundo * 1.6 * 1.3); this.g.visible = true; A_.agito = true; let virou = false;
    const S = .19, G = .5, V = .87, q = new T.Quaternion(), r = new T.Quaternion(); // até S sobem, até G giram, até V ficam em foco, e depois descem
    await roda(calmo ? Math.min(dur, 1500) : dur, pressa, (t, seg) => {
      const sobe = calmo ? 1 : ease(t / S), desce = calmo ? 0 : ease((t - V) / (1 - V)), k = sobe * (1 - desce), gira = calmo ? 1 : sai((t - S * .55) / (G - S * .55)), foco = calmo ? 1 : Math.min(1, Math.max(0, (t - G + .06) / .06)) * (1 - ease((t - V + .02) / .05)); this.noite.material.opacity = .8 * (calmo ? Math.min(1, t * 8, (1 - t) * 8) : k);
      if (!virou && gira > .5) { virou = true; fx('open', 0); }
      this.par.forEach((p, s) => {
        const de = casa[s], a = alvo[s]; p.g.position.lerpVectors(de, a, k); p.g.position.y += Math.sin(Math.PI * (desce ? 1 - desce : sobe)) * .7; p.g.scale.setScalar(mesa + (esc - mesa) * k);
        const volta = s ? Math.PI + 3 * Math.PI * gira : tau * gira, balanco = calmo ? 0 : .2 * Math.sin(seg * 1.7 + s * 1.9) * Math.min(1, Math.max(0, (t - G) * 8)); q.copy(perto).multiply(r.setFromAxisAngle(EIXO, volta + balanco));
        if (desce) p.g.quaternion.copy(q).slerp(deitada, desce); else p.g.quaternion.copy(s ? virada : deitada).slerp(q, sobe);
        p.f.material.uniforms.f.value = calmo ? -9 : (t * 3.4 + s * .5) % 2.2 - .7; p.f.material.uniforms.luz.value = 1; const u = p.h.material.uniforms; u.q.value = calmo ? 17.5 : 17.5 + 17.4 * Math.sin(seg * 1.9 + s); u.h.value = calmo ? 0 : seg; u.o.value = .95 * Math.min(1, k * 1.6); p.h.visible = k > .2; p.luz.position.copy(p.g.position); p.luz.scale.setScalar(esc * 3.1 * (.6 + .4 * k)); p.luz.material.opacity = .5 * k;
        const e = this.rotulos[s]; e.style.opacity = foco; e.style.transform = `translateX(-50%) translateY(${((1 - foco) * 12).toFixed(1)}px)`;
      });
    });
    this.g.visible = false; for (const e of this.rotulos) e.style.opacity = 0; for (const t of soltas) t.dispose(); A_.agito = false;
  }
}
