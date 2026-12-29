{
const $ = (i) => document.getElementById(i), hex = Monolito.hex, calmo = matchMedia('(prefers-reduced-motion:reduce)').matches;
const FAM = Escultura.FORMAS, NOMES = X.formas, pt = (v) => Math.round(v).toLocaleString(X.local), dec = (v) => v.toLocaleString(X.local, { maximumFractionDigits: 1 }), pc = (v) => v < 10 ? dec(v) : pt(v), por = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const ler = async (b) => { const s = await Monolito.seedDe(b.x), e = Escultura.ler(s); e.metal = Escultura.cunho(b.sorte).metal; return [e, hex(s)]; };
const previa = async (n, f = null) => { const s = await Monolito.sha(new TextEncoder().encode('previa ' + n)), e = Escultura.ler(s, f); e.metal = [.6, .64, .7]; return [e, hex(s)]; };
let fila = [], sorteio = Math.floor(Math.random() * 1e6), estreia = false, falhou = false, uid = 0;

/** Um card: moldura em SVG e, por cima, a peça calculada em 3D. */
async function card(b, par, tag = 'div') {
  const [e, h] = par || await ler(b), el = document.createElement(tag); el.className = 'pc' + (b.vazio ? ' vazio' : '');
  el.innerHTML = Card.svg(b, e, h, 'k' + uid++) + '<canvas></canvas>'; el.e = e; el.b = b; return el;
}
const vista = new IntersectionObserver((l) => { for (const x of l) { const el = x.target; el.visivel = x.isIntersecting; if (el.visivel && !el.pronto && !fila.includes(el)) fila.push(el); } }, { rootMargin: '250px' });

// Um só motor desenha tudo, uma peça por vez: primeiro a que gira, depois as que aparecem na tela.
const palco = { el: null, gx: 0, gy: 0, suja: true, mexe: false, fino: false, q: 360, gira: !calmo, lento: 0 };
async function copia(el, L, op) { const c = await Escultura.desenhar(el.e, L, L, op); if (!c || !el.isConnected) return false; const t = el.querySelector('canvas'); t.width = t.height = L; t.getContext('2d').drawImage(c, 0, 0); return true; }
async function laco() {
  try {
    const p = palco, el = p.el, anda = p.gira && !p.mexe;
    if (el?.visivel && (p.suja || anda || !p.fino)) {
      const rapido = p.suja || anda || p.mexe, t = performance.now(); p.suja = false;
      if (anda) p.gx += .006;
      const troca = () => p.suja || p.el !== el || p.gira !== anda;
      const ok = await copia(el, rapido ? p.q : 760, { aa: rapido ? 1 : 2, giro: p.gx, sobe: p.gy, faixas: rapido ? 1 : 24, parar: rapido ? () => false : troca });
      if (ok) { el.pronto = true; p.fino = !rapido; }
      if (rapido) { const d = performance.now() - t; p.q = Math.max(200, Math.min(640, Math.round(p.q * (d > 40 ? .88 : d < 17 ? 1.08 : 1)))); p.lento = d > 90 ? p.lento + 1 : 0; if (p.lento > 8 && p.gira) { gira(false); } }
    }
    const x = fila.shift();
    if (x?.isConnected && x.visivel) { if (await copia(x, 440, { aa: 2, faixas: 6 })) { x.pronto = true; x.classList.add('acesa'); } }
  } catch (f) { falhou = true; $('prova').textContent = X.sem3d; return; }
  requestAnimationFrame(laco);
}
function gira(v) { palco.gira = v; palco.fino = false; $('girar').textContent = v ? X.parar : X.girar; }

let atual = null;
async function abre(b, rola) {
  atual = b; const el = await card(b); if (atual !== b) return;
  $('card').replaceChildren(el); vista.observe(el); Object.assign(palco, { el, gx: 0, gy: 0, suja: true, fino: false }); el.pronto = true;
  const t = el.querySelector('canvas'); t.setAttribute('aria-label', X.arraste); let px, py;
  t.onpointerdown = (v) => { palco.mexe = true; px = v.clientX; py = v.clientY; t.setPointerCapture(v.pointerId); };
  t.onpointermove = (v) => { if (!palco.mexe) return; palco.gx -= (v.clientX - px) * .009; palco.gy = Math.max(-1.6, Math.min(.9, palco.gy + (v.clientY - py) * .007)); px = v.clientX; py = v.clientY; palco.suja = true; palco.fino = false; };
  t.onpointerup = t.onpointercancel = () => { palco.mexe = false; };
  const k = Escultura.cunho(b.sorte), n = B.filter((y) => y.dono === b.dono).length, comb = 10000 / el.e.chance * k.umEm;
  $('nome').textContent = por(X.peca, { f: NOMES[b.f], m: X.metais[k.i] });
  $('conta').textContent = por(X.conta, { f: pc(10000 / el.e.chance), m: pc(k.umEm), j: pt(comb) });
  $('dono').innerHTML = `<dt>${b.via === 'pool' ? X.pelaPool : X.sozinho}</dt><dd>${b.dono}</dd>${n > 1 ? `<button id="dele">${por(X.dele, { n })}</button>` : ''}`;
  if (n > 1) $('dele').onclick = () => filtra(b.dono);
  $('prova').className = ''; $('prova').textContent = X.agora;
  if (rola) $('card').scrollIntoView({ block: 'start', behavior: calmo ? 'auto' : 'smooth' });
}
$('girar').onclick = () => gira(!palco.gira);
$('verificar').onclick = async () => {
  const b = atual, c = Monolito.bytes(b.c), h = hex(await Monolito.sha(c)), v = new DataView(c.buffer), bits = v.getUint32(69), alvo = BigInt(bits & 0x7fffff) << BigInt(8 * ((bits >>> 24) - 3));
  const pow = BigInt('0x' + hex(NobleArgon2.argon2id(c, new TextEncoder().encode('blokun/pow/v1'), { t: 1, m: 4096, p: 1, dkLen: 32 }))), forca = Number(alvo * 100000n / pow) / 100000;
  const a = Escultura.ler(await Monolito.seedDe(h)), q = await Achador.dono(c, P[b.h]).catch(() => ''); if (atual !== b) return;
  const ok = h === b.x && v.getUint32(65) === b.t && forca === b.sorte && q === b.dono && a.nome === palco.el.e.nome;
  $('prova').className = ok ? 'ok' : ''; $('prova').textContent = ok ? por(X.confere, { f: NOMES[b.f], n: pc(forca), d: Achador.curto(q) }) : X.naoConfere;
};

function filtra(q) {
  let n = 0; for (const el of $('grade').children) { el.hidden = !!q && el.b.dono !== q; n += !el.hidden; }
  $('todas').hidden = !q; $('titulo').textContent = q ? por(X.pecasDe, { n, d: Achador.curto(q) }) : X.achadas; $('expo').scrollIntoView({ block: 'start', behavior: calmo ? 'auto' : 'smooth' });
}
$('todas').onclick = () => filtra();

const botao = async (b, par) => { const el = await card(b, par, b.vazio ? 'div' : 'button'); if (!b.vazio) el.onclick = () => abre(b, 1); return el; };
const ORDEM = FAM.map((_, i) => i).sort((a, b) => FAM[a][1] - FAM[b][1]);
async function formas() {
  const l = []; let n = 0;
  for (const f of ORDEM) {
    const b = estreia ? null : B.find((x) => x.f === f), el = b ? await botao(b) : await botao({ vazio: true }, await previa(sorteio++, f)); if (b) n++; else el.dataset.f = f;
    const q = estreia ? 0 : CF[f] || 0, d = document.createElement('div'); d.className = 'forma'; d.append(el);
    d.insertAdjacentHTML('beforeend', `<p><b>${NOMES[f]}</b><span>${q ? por(X.vezes, { n: pt(q) }) : X.ninguem}</span></p>`); l.push(d);
  }
  $('formas').replaceChildren(...l); for (const d of l) vista.observe(d.firstChild);
  $('placar').textContent = por(X.placar, { n }); $('estreia').textContent = estreia ? X.verHoje : X.verEstreia; $('expo').hidden = estreia;
}
$('estreia').onclick = async () => { estreia = !estreia; await formas(); };

// Prévias: o que ainda não foi achado muda de tempos em tempos, só enquanto está na tela.
let prox;
async function proximo() {
  const el = await card({ vazio: true }, await previa(sorteio++)); $('proximo').replaceChildren(el); prox = el; vista.observe(el); $('forma').textContent = NOMES[el.e.familia];
}
async function muda() {
  if (!document.hidden && !falhou && fila.length === 0) {
    if (prox?.visivel) await proximo();
    for (const d of $('formas').children) { const el = d.firstChild; if (el.dataset.f !== undefined && el.visivel && el.pronto) { [el.e] = await previa(sorteio++, +el.dataset.f); fila.push(el); } }
  }
  setTimeout(muda, 4200);
}
$('cunhos').innerHTML = Escultura.CUNHOS.map(([, , de, m], i) => { const k = Escultura.cunho(de), c = `rgb(${m.map((v) => Math.round(v * 255))})`; return `<div class="l3"><i style="background:${i === 5 ? 'linear-gradient(120deg,#7df3ff,#7a5cff,#ff6be0,#ffc46b)' : `linear-gradient(120deg,${c},#1b1d22 48%,${c})`}"></i><b>${X.metais[i]}</b><span>${de === 1 ? X.ate2 : por(X.maisForte, { n: pt(de) })}</span><b>${pt(CC[i] || 0)}</b><span>${por(X.umEm, { n: pc(k.umEm) })}</span></div>`; }).reverse().join('');
// Contagem para a estreia: a altura da rede vem dos dados públicos do relay. Sem resposta, fica só o número do bloco.
async function contagem() {
  try {
    const d = await (await fetch('https://relay.blokun.org/pool.json')).json(), h = d?.network?.height;
    if (!Number.isSafeInteger(h) || h < 1) return;
    const n = ESTREIA - h; $('falta').hidden = false;
    $('falta').textContent = n > 0 ? por(X.faltam, { n: pt(n), d: pt(Math.max(1, Math.ceil(n / 144))) }) : X.chegou;
  } catch { /* sem rede: o texto fixo basta */ }
}
contagem(); setInterval(() => { if (!document.hidden) contagem(); }, 120000);
(async () => {
  gira(!calmo); await abre(B.find((b) => b.h === 1601)); laco();
  await proximo(); await formas();
  const l = []; for (const b of [...B].sort((a, c) => c.sorte - a.sorte)) l.push(await botao(b)); $('grade').replaceChildren(...l); for (const el of l) vista.observe(el);
  setTimeout(muda, 4200);
})();
}
