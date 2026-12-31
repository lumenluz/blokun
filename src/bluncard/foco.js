// O foco: antes de cada combate, as duas cartas da coluna saem da mesa e se mostram perto de quem joga. Primeiro a frente;
// depois elas viram, e a cunhagem gravada no verso é comparada item por item, para os dois lados verem por que uma é mais
// forte. A do rival sobe fechada e só se revela no giro. No fim elas voltam para a mesa, e o golpe acontece lá.
import * as T from 'three';
import { frente, legenda, costas, verso as certidao, comLetras, grauDe, METAIS } from '../ui/card-blokita.js';
import { language, t } from '../ui/i18n.js';
import { halo, verniz, holo } from './arena.js';
import { verso } from './carta.js';
import { fx } from './sound.js';
const L = 1, A = 1.4, tau = Math.PI * 2, lim = (t) => Math.max(0, Math.min(1, t)), ease = (t) => { t = lim(t); return t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; }, sai = (t) => 1 - (1 - lim(t)) ** 3, EN = () => language() === 'en';
const mapa = (c) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; }, rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), EIXO = new T.Vector3(0, 1, 0), LADO = new T.Vector3(1, 0, 0);
// Em milésimos de segundo: subir, frente à vista, virar, cada item, tempo do último, descer.
const SOBE = 850, FRENTE = 2300, VIRA = 650, ITEM = 1050, RESTO = 500, DESCE = 800, NOVERSO = { forca: 2, metal: 3, raridade: 4 };
/** O card de colecionador desta carta: a frente sem a peça, que gira por cima no holograma, e o verso com a certidão do bloco. */
function faces(c) {
  const d = { h: c.h, hash: c.hash, forma: c.familia, metal: c.m, tom: c.art.metal, cor: rgb(c.art.cor), nivel: c.nivel, chance: c.chance, forca: c.g }, cv = frente(d), x = cv.getContext('2d'); x.drawImage(legenda(d), 0, 0);
  return { f: mapa(cv), t: mapa(certidao(d, [[t('Achada em'), new Date(c.hora * 1000).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' })], [t('Tempo do bloco'), `${Math.floor(c.demorou / 60)} min ${c.demorou % 60} s`], [t('Força'), grauDe(d.forca)], [t('Metal'), t(METAIS[d.metal])], [t('Raridade'), t(d.nivel)], [t('Achada por'), c.dono || '—'], [EN() ? 'Mining' : 'Mineração', c.pool ? EN() ? 'Through the pool' : 'Pela pool' : EN() ? 'Solo' : 'Sozinho']])) };
}
export class Foco {
  constructor(arena, onde) {
    this.a = arena; this.g = new T.Group(); this.g.visible = false; arena.cena.add(this.g); this.faces = new Map();
    this.noite = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ color: 0x020309, transparent: true, opacity: 0, depthWrite: false })); this.noite.renderOrder = 20; this.g.add(this.noite);
    const chapa = new T.PlaneGeometry(L, A), fino = new T.BoxGeometry(L * .97, A * .975, .018), peca = new T.PlaneGeometry(L * 556 / 600, L * 556 / 600), vazio = new T.Texture(), faixa = new T.PlaneGeometry(L * .9, A * 43 / 840);
    this.par = [0, 1].map((s) => {
      const g = new T.Group(), luz = halo(this.g, 0xffffff, 2.4, 0, 0), f = new T.Mesh(chapa, verniz(null, vazio)), t = new T.Mesh(chapa, new T.MeshBasicMaterial({ transparent: true, toneMapped: false })), h = new T.Mesh(peca, holo()), l = new T.Mesh(fino, new T.MeshStandardMaterial({ roughness: .3, metalness: 1 })), m = new T.Mesh(faixa, new T.MeshBasicMaterial({ transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false }));
      f.position.z = .0125; t.position.z = -.0125; t.rotation.y = Math.PI; h.position.set(0, (.5 - 344 / 840) * A, .07); luz.renderOrder = 21; l.renderOrder = 22; f.renderOrder = t.renderOrder = 23; h.renderOrder = m.renderOrder = 24; m.rotation.y = Math.PI; m.position.z = -.014; g.add(l, f, t, h, m); this.g.add(g); return { g, luz, f, t, h, l, m, s };
    });
    this.painel = document.createElement('div'); this.painel.className = 'foco'; this.painel.setAttribute('aria-hidden', 'true'); onde.append(this.painel);
  }
  /** Deixa os desenhos prontos antes de a coluna começar. */
  async prepara(cs) { await comLetras(); this.tras ??= [mapa(costas()), mapa(verso(true))]; for (const c of cs) if (!this.faces.has(c.h)) this.faces.set(c.h, faces(c)); }
  solta() { for (const x of this.faces.values()) { x.f.dispose(); x.t.dispose(); } this.faces.clear(); }
  /** Lugar de cada card na tela, em pontos: [de frente, na comparação], do maior tamanho que cabe. A tabela fica embaixo ou, com a tela deitada, no meio. */
  lugar() {
    const e = this.a.r.domElement, w = e.clientWidth, h = e.clientHeight, pe = w < h, vao = Math.max(12, w * (pe ? .035 : .05)), um = Math.min((w - vao * 3) / 2, h * (pe ? .4 : .64) / A, 380), de = { larg: um, x: [w / 2 - vao / 2 - um / 2, w / 2 + vao / 2 + um / 2], y: h * (pe ? .44 : .5) };
    if (pe) { const topo = 146, dois = Math.min(um, (h - topo - 250) / A), y = topo + dois * A / 2, sobra = h - topo - dois * A; return { w, h, de, para: { larg: dois, x: [w / 2 - vao / 2 - dois / 2, w / 2 + vao / 2 + dois / 2], y }, painel: { x: w / 2, y: topo + dois * A + Math.min(18, sobra * .06), larg: Math.min(w - 24, 520), alto: Math.min(52, (sobra - 70) / 4) } }; }
    const meio = Math.max(250, Math.min(440, w * .34)), dois = Math.min((w - meio - 64) / 2, h * .66 / A, 380), alto = Math.min(64, (h - 150) / 4); return { w, h, de, para: { larg: dois, x: [w / 2 - meio / 2 - 16 - dois / 2, w / 2 + meio / 2 + 16 + dois / 2], y: h * .52 }, painel: { x: w / 2, y: h * .52 - (alto * 4 + 50) / 2, larg: meio, alto } };
  }
  /** Ponto do mundo que aparece em (x, y) da tela, à distância d da câmera. */
  ponto(x, y, w, h, d) { const cam = this.a.cam, p = new T.Vector3(x / w * 2 - 1, 1 - y / h * 2, .5).unproject(cam).sub(cam.position), f = cam.getWorldDirection(new T.Vector3()); return p.multiplyScalar(d / p.dot(f)).add(cam.position); }
  /** cs: [a minha, a do rival]. itens: o que compara() disse. roda: relógio dos golpes. ritmo: 1 é o tempo cheio. */
  async mostra({ i, cs, itens, roda, ritmo = 1, pressa, calmo }) {
    const A_ = this.a, cam = A_.cam, D = 5, l = this.lugar(), mundo = 2 * Math.tan(cam.fov * Math.PI / 360) * D / l.h, mesa = 2.1, giros = await Promise.all(cs.map((c) => Promise.race([c.giro?.(), new Promise((ok) => { setTimeout(ok, 900, null); })])));
    const alvo = [l.de, l.para].map((q) => cs.map((_, s) => this.ponto(q.x[s], q.y, l.w, l.h, D))), esc = [l.de.larg * mundo, l.para.larg * mundo], casa = cs.map((_, s) => new T.Vector3(A_.x(i), .16, A_.z(s))), perto = cam.quaternion.clone(), deitada = new T.Quaternion().setFromAxisAngle(LADO, -Math.PI / 2), virada = deitada.clone().multiply(new T.Quaternion().setFromAxisAngle(EIXO, Math.PI)), soltas = [], tras = (s, m) => { const k = this.par[s].t.material; if (k.map !== m) { k.map = m; k.needsUpdate = true; } };
    this.par.forEach((p, s) => {
      const c = cs[s], u = p.h.material.uniforms, im = giros[s]; p.f.material.uniforms.t.value = this.faces.get(c.h).f; tras(s, this.tras[s]); p.l.material.color.setRGB(...c.art.metal); p.luz.material.color.set(c.art.cor); u.c.value.set(c.art.cor); p.m.material.opacity = 0;
      const t = new T.Texture(im ?? c.arte ?? undefined); if (im && typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap) t.flipY = false; t.needsUpdate = !!(im ?? c.arte); u.t.value = t; u.um.value = im ? 0 : 1; soltas.push(t);
    });
    const P = this.painel, lado = (x, s) => `<span class="${x.vence < 0 ? '' : x.vence === s ? 'vence' : 'perde'}">${x.valores[s]}${x.extra ? `<small>${x.extra[s]}</small>` : ''}</span>`; P.innerHTML = itens.map((x) => `<div class="item${x.conta ? '' : ' solto'}" data-id="${x.id}">${lado(x, 0)}<em>${x.nome}</em>${lado(x, 1)}</div>`).join('') + '<p></p>'; P.style.cssText = `left:${l.painel.x}px;top:${l.painel.y}px;width:${l.painel.larg}px;--alto:${l.painel.alto}px;visibility:visible`;
    const linhas = [...P.querySelectorAll('.item')], porque = P.lastChild; let agora = -1; const diz = (k) => { if (k === agora) return; agora = k; linhas.forEach((e, q) => { e.classList.toggle('dito', q <= k); e.classList.toggle('agora', q === k); }); porque.textContent = itens[k].frase; if (!calmo) fx(k === itens.length - 1 ? 'charge' : 'pick', 0); };
    const centro = this.ponto(l.w / 2, l.h / 2, l.w, l.h, D * 1.6); this.noite.position.copy(centro); this.noite.quaternion.copy(perto); this.noite.scale.set(l.w, l.h, 1).multiplyScalar(mundo * 1.6 * 1.3); this.g.visible = true; A_.agito = true; let virou = false, virou2 = false;
    const V = FRENTE + VIRA, I = V + ITEM * itens.length, X = I + RESTO, fim = X + DESCE, q = new T.Quaternion(), r = new T.Quaternion(), onde = new T.Vector3(); if (calmo) diz(itens.length - 1);
    await roda(calmo ? 3200 : fim * ritmo, pressa, (t) => {
      const ms = t * fim, seg = ms / 1000, sobe = calmo ? 1 : ease(ms / SOBE), desce = calmo ? 0 : ease((ms - X) / DESCE), k = sobe * (1 - desce), gira = calmo ? 1 : sai((ms - SOBE * .55) / 1300), vira = calmo ? 1 : ease((ms - FRENTE) / VIRA), tabela = (calmo ? lim(t * 8) : lim((ms - V + 150) / 150)) * (calmo ? lim((1 - t) * 8) : 1 - lim((ms - X) / 200)); this.noite.material.opacity = (.8 + .08 * vira) * (calmo ? Math.min(1, t * 8, (1 - t) * 8) : k);
      if (!virou && gira > .5) { virou = true; fx('open', 0); } if (!virou2 && vira > .3 && !calmo) { virou2 = true; fx('open', 0); }
      if (!calmo && ms >= V) diz(Math.min(itens.length - 1, Math.floor((ms - V) / ITEM))); const item = itens[Math.max(0, agora)], linha = NOVERSO[item.id], passou = (ms - V) % ITEM, acende = calmo || agora < 0 || linha === undefined || desce ? 0 : Math.min(1, passou / 160);
      this.par.forEach((p, s) => {
        // de costas para quem olha, o verso troca sem ninguém ver: fechado na subida, com a certidão depois do giro
        if (gira > .97) tras(s, this.faces.get(cs[s].h).t); onde.lerpVectors(alvo[0][s], alvo[1][s], vira); p.g.position.lerpVectors(casa[s], onde, k); p.g.position.y += Math.sin(Math.PI * (desce ? 1 - desce : sobe)) * .7; const cheio = esc[0] + (esc[1] - esc[0]) * vira, vence = item.vence === s && agora >= 0 && !calmo && !desce; p.g.scale.setScalar(mesa + (cheio * (1 + (vence ? .035 * Math.sin(Math.PI * lim(passou / 420)) : 0)) - mesa) * k);
        const volta = (s ? Math.PI + 3 * Math.PI * gira : tau * gira) + Math.PI * vira + Math.PI * desce, balanco = calmo ? 0 : (.2 * (1 - vira) + .05 * vira) * Math.sin(seg * 1.7 + s * 1.9) * lim((ms - 1900) / 300); q.copy(perto).multiply(r.setFromAxisAngle(EIXO, volta + balanco));
        if (desce) p.g.quaternion.copy(q).slerp(deitada, desce); else p.g.quaternion.copy(s ? virada : deitada).slerp(q, sobe);
        p.f.material.uniforms.f.value = calmo ? -9 : (seg * .74 + s * .5) % 2.2 - .7; p.f.material.uniforms.luz.value = 1; const u = p.h.material.uniforms; u.q.value = calmo ? 17.5 : 17.5 + 17.4 * Math.sin(seg * 1.9 + s); u.h.value = calmo ? 0 : seg; u.o.value = .95 * Math.min(1, k * 1.6); p.h.visible = k > .2 && (vira < .5 || desce > .5); p.luz.position.copy(p.g.position); p.luz.scale.setScalar(cheio * 3.1 * (.6 + .4 * k)); p.luz.material.opacity = (item.vence >= 0 && agora >= 0 && !calmo ? vence ? .75 : .25 : .5) * k;
        if (linha !== undefined) { p.m.position.y = (.5 - (359 + linha * 45) / 840) * A; p.m.material.color.set(vence ? item.conta ? 0xffc45a : 0xffffff : 0x8a93a5); p.m.material.opacity = acende * (vence ? .34 : .13); } else p.m.material.opacity = 0;
      });
      P.style.opacity = tabela; linhas.forEach((e, n) => { const v = calmo ? 1 : sai((ms - V - n * ITEM + 60) / 240); e.style.opacity = v; e.style.transform = `translateY(${((1 - v) * 14).toFixed(1)}px)`; });
    });
    this.g.visible = false; P.style.opacity = 0; P.style.visibility = 'hidden'; for (const t of soltas) t.dispose(); A_.agito = false;
  }
}
