{
const $ = (i) => document.getElementById(i), hex = Monolito.hex, calmo = matchMedia('(prefers-reduced-motion:reduce)').matches, NOMES = X.formas;
const pt = (v) => Math.round(v).toLocaleString(X.local), dec = (v) => v.toLocaleString(X.local, { maximumFractionDigits: 1 }), pc = (v) => v < 10 ? dec(v) : pt(v), por = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const COR = Escultura.CUNHOS.map(([, , , m]) => m.map((v) => Math.round(v * 255))), css = (i, a = 1) => `rgba(${COR[i].join()},${a})`, METAL = (i) => i === 5 ? 'linear-gradient(120deg,#7df3ff,#7a5cff,#ff6be0,#ffc46b)' : `linear-gradient(120deg,${css(i)},#1b1d22 48%,${css(i)})`;
const espera = (ms) => new Promise((r) => setTimeout(r, ms)), suave = (t) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

// ---------- a cadeia: 86 bytes por bloco; o hash de cada um depende do anterior, então a conta inteira é refeita aqui
const B = [null], RAW = Uint8Array.from(atob(CADEIA), (c) => c.charCodeAt(0)), TAM = 86;
const montar = (cab, x, h) => { const v = new DataView(cab.buffer, cab.byteOffset); return { h, x, cab, t: v.getUint32(65), bits: v.getUint32(69) }; };
const alvoDe = (bits) => BigInt(bits & 0x7fffff) << BigInt(8 * ((bits >>> 24) - 3)), dif = (b) => Number((1n << 256n) / alvoDe(b.bits));
async function cadeia() {
  let prev = RAW.slice(0, 32);
  for (let i = 0, n = (RAW.length - 32) / TAM; i < n; i++) {
    const o = RAW.subarray(32 + i * TAM, 32 + (i + 1) * TAM), cab = new Uint8Array(81); cab[0] = 1; cab.set(prev, 1); cab.set(o.subarray(0, 48), 33);
    prev = await Monolito.sha(cab); const b = montar(cab, hex(prev), i + 1);
    b.sorte = Number(new DataView(o.buffer, o.byteOffset).getFloat32(48).toFixed(5)); b.k = Escultura.cunho(b.sorte).i; b.via = o[52]; b.dono = o[52] === 2 ? null : [o[53], o.slice(54)]; B.push(b);
  }
}
const nomeDono = async (b) => typeof b.dono === 'string' ? b.dono : b.dono && (b.dono = await Achador.endereco(...b.dono));
const ler = async (b) => { const e = Escultura.ler(await Monolito.seedDe(b.x)); e.metal = Escultura.cunho(b.sorte).metal; return e; };
// A prova de trabalho é refeita ao lado, num processo próprio: são dezenas de milésimos por bloco, e a página não pode parar por isso.
const SAL = 'blokun/pow/v1', PROVA = { t: 1, m: 4096, p: 1, dkLen: 32 }, provar = (() => {
  const aqui = (cab) => NobleArgon2.argon2id(cab, new TextEncoder().encode(SAL), PROVA), pedidos = new Map(); let ajudante = null, n = 0;
  const sozinho = () => { ajudante = null; for (const [, [cab, ok]] of pedidos) ok(aqui(cab)); pedidos.clear(); };
  try {
    ajudante = new Worker(URL.createObjectURL(new Blob([`${$('argon').textContent};onmessage=({data:[i,c]})=>postMessage([i,NobleArgon2.argon2id(c,new TextEncoder().encode('${SAL}'),${JSON.stringify(PROVA)})])`], { type: 'text/javascript' })));
    ajudante.onmessage = ({ data: [i, r] }) => { const p = pedidos.get(i); pedidos.delete(i); p?.[1](r); }; ajudante.onerror = sozinho;
  } catch { ajudante = null; }
  return (cab) => ajudante ? new Promise((ok) => { pedidos.set(++n, [cab, ok]); ajudante.postMessage([n, cab]); }) : Promise.resolve(aqui(cab));
})();
const forca = async (cab, bits) => Number(alvoDe(bits) * 100000n / BigInt('0x' + hex(await provar(cab)))) / 100000;
let sorteio = Math.floor(Math.random() * 1e6);
const previa = async (f = null) => { const e = Escultura.ler(await Monolito.sha(new TextEncoder().encode('previa ' + sorteio++)), f); e.metal = [.42, .45, .5]; return e; };

// ---------- palco
const palco = { e: null, gx: 0, gy: 0, abre: 0, suja: true, mexe: false, fino: false, q: 420, gira: !calmo, visivel: true, cif: 0, cifra: false };
let fila = [], falhou = false;
const tela = $('peca'), folha = tela.getContext('2d');
// Os números por trás da peça: a cena vira uma grade, e cada algarismo (0 a F) é o brilho que a fórmula calculou naquele ponto.
const num = $('cifra'), nx = num.getContext('2d'), mini = document.createElement('canvas'), mx = mini.getContext('2d', { willReadFrequently: true }); let lente = null;
function cifrar() {
  const a = palco.cif, ver = a > 0 || lente; num.style.opacity = ver ? 1 : 0; tela.style.opacity = 1 - a * .8; if (!ver) return;
  const N = innerWidth < 900 ? 64 : 100, z = 12, L = N * z; if (num.width !== L) num.width = num.height = L; if (mini.width !== N) mini.width = mini.height = N;
  mx.imageSmoothingEnabled = true; mx.drawImage(tela, 0, 0, N, N); const d = mx.getImageData(0, 0, N, N).data; nx.globalAlpha = 1; nx.clearRect(0, 0, L, L);
  let R = 1e9, cx = 0, cy = 0; if (!a) { [cx, cy] = [lente[0] * L, lente[1] * L]; R = L * .15; nx.fillStyle = 'rgba(7,8,11,.93)'; nx.beginPath(); nx.arc(cx, cy, R, 0, 7); nx.fill(); nx.strokeStyle = 'rgba(255,255,255,.35)'; nx.lineWidth = 1.5; nx.stroke(); }
  nx.font = `700 ${z + 2}px 'IBM Plex Mono',monospace`; nx.textAlign = 'center'; nx.textBaseline = 'middle'; const cor = new Map();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = (x + .5) * z, py = (y + .5) * z, i = (y * N + x) * 4, l = Math.max(d[i], d[i + 1], d[i + 2]); if (l < 58 || (px - cx) ** 2 + (py - cy) ** 2 > (R - 8) ** 2) continue;
    const g = 255 / l * (.55 + .45 * l / 255), k = ((d[i] * g) >> 4) << 8 | ((d[i + 1] * g) >> 4) << 4 | (d[i + 2] * g) >> 4; let q = cor.get(k); if (!q) cor.set(k, q = []); q.push(HEX[l >> 4], px, py);
  }
  nx.globalAlpha = a || 1; for (const [k, q] of cor) { nx.fillStyle = `rgb(${(k >> 8) * 17},${(k >> 4 & 15) * 17},${(k & 15) * 17})`; for (let i = 0; i < q.length; i += 3) nx.fillText(q[i], q[i + 1], q[i + 2]); }
}
const HEX = '0123456789ABCDEF';
async function pinta(c, ctx, e, L, op) { const m = await Escultura.desenhar(e, L, L, op); if (!m) return false; if (c.width !== L) c.width = c.height = L; ctx.drawImage(m, 0, 0); return true; }
/* O movimento é um balanço calculado uma vez e repetido: `filme` guarda a peça em cada ângulo, do centro para as pontas, e a
   amplitude cresce conforme os ângulos ficam prontos. Pronto o último, a placa de vídeo só copia quadros. */
let filme = null;
/** Congela a peça no ângulo em que ela está e solta os quadros guardados. */
function fixar() { if (!filme) return; const f = filme; filme = null; palco.gx += f.x * f.passo; for (const q of f.q.values()) q.close(); }
async function filmar(e) {
  // A velocidade é a do desenho parado que acabou de sair: ele é grande, e a placa já está quente. Os primeiros desenhos enganam.
  const p = palco, v = Escultura.veloz() || p.v || 500, t = performance.now();
  if (!filme) {
    let n = 60, teto = innerWidth < 900 ? 440 : 560, L = Math.sqrt(6500 * v / n); if (L < 360) { n = 40; L = 360; }
    filme = { e, L: Math.round(Math.min(teto, L)), lado: n / 2, passo: .42 / n, q: new Map(), prontos: 0, k: 0, x: 0, fase: 0, tempo: 0 };
  }
  const f = filme, i = f.k % 2 ? (f.k + 1) / 2 : -f.k / 2, m = await Escultura.desenhar(e, f.L, f.L, { aa: 1, giro: p.gx + i * f.passo, sobe: p.gy, parar: () => filme !== f || p.suja || p.mexe }); if (!m) return;
  const q = await createImageBitmap(m); if (filme !== f) return q.close();
  f.q.set(i, q); f.prontos = Math.floor(f.k / 2); f.cheio = ++f.k > f.lado * 2;
  // Só desiste com prova: se os primeiros ângulos mostram que o balanço levaria mais de um minuto, a peça fica parada e nítida. O botão de girar ainda permite pedir.
  f.tempo += performance.now() - t; if (f.k === 4 && f.tempo / 4 * f.lado * 2 > 60000 && !p.pedido) gira(false);
}
/** Só copia o que já está pronto. É a única coisa que roda enquanto a peça se exibe. */
let antes = 0, contado = 0;
function toca(agora) {
  const f = filme, p = palco, dt = Math.min(50, agora - antes); antes = agora;
  if (f && f.e === p.e && p.gira && p.visivel && !p.suja && !p.mexe && f.prontos > 2) {
    f.fase += dt * 2 * Math.PI / 11000; const x = Math.sin(f.fase) * f.prontos, i = Math.floor(x), a = x - i, um = f.q.get(i), dois = f.q.get(i + 1);
    if (um && Math.abs(x - f.x) > .03) { f.x = x; if (tela.width !== f.L) tela.width = tela.height = f.L; folha.globalAlpha = 1; folha.drawImage(um, 0, 0); if (dois) { folha.globalAlpha = a; folha.drawImage(dois, 0, 0); folha.globalAlpha = 1; } if (p.cif > 0 || lente) p.cifra = true; }
  }
  if (p.cifra && agora - contado > 90) { p.cifra = false; contado = agora; cifrar(); }
  requestAnimationFrame(toca);
}
async function laco() {
  try {
    const p = palco, e = p.e;
    if (e && p.visivel && !document.hidden) {
      if (p.suja) { // mexendo agora: a definição cede para caber em 18 ms, no máximo 30 vezes por segundo. A velocidade (v) esquece devagar: um soluço do aparelho não o torna lento
        p.suja = p.fino = false; fixar(); const t = performance.now(); await pinta(tela, folha, e, p.q, { aa: 1, giro: p.gx, sobe: p.gy, abre: p.abre, faixas: 1 }); p.cifra = true;
        const d = Math.max(1, performance.now() - t - Escultura.atraso()); p.v = Math.max(p.q * p.q / d, (p.v || 0) * .97); p.q = Math.max(120, Math.min(720, Math.round(p.q * (d > 60 ? .6 : d > 20 ? .9 : d < 14 ? 1.06 : 1)))); await espera(Math.max(d, 32 - d) - 8);
      } else if (!p.mexe && !p.fino) { // parou: a melhor definição que este aparelho calcula em cerca de um segundo de trabalho
        const v = p.v || 500, aa = v > 400 ? 2 : 1, L = Math.round(Math.max(280, Math.min(960, Math.sqrt(1000 * v) / aa)));
        if (await pinta(tela, folha, e, L, { aa, giro: p.gx, sobe: p.gy, abre: p.abre, parar: () => p.suja || p.e !== e })) { p.fino = true; p.cifra = true; }
      } else if (p.fino && p.gira && !p.mexe && p.abre >= 1 && !filme?.cheio) await filmar(e);
    }
    const x = fila.shift();
    if (x?.isConnected && x.visivel) { const c = x.querySelector('canvas'); if (await pinta(c, c.getContext('2d'), x.e, 440, { aa: (palco.v || 500) > 400 ? 2 : 1 })) { x.pronto = true; x.classList.add('acesa'); } }
  } catch { falhou = true; $('prova').textContent = X.sem3d; return; }
  requestAnimationFrame(laco);
}
function gira(v) { fixar(); palco.gira = v; palco.fino = false; $('girar').textContent = v ? '\u275A\u275A' : '\u25B6\uFE0E'; $('girar').setAttribute('aria-label', v ? X.parar : X.girar); $('girar').title = v ? X.parar : X.girar; }
$('girar').onclick = () => { palco.pedido = !palco.gira; gira(!palco.gira); };
/** Abre ou fecha o bloco: 0 = bruto, 1 = peça. Outra troca no meio do caminho cancela esta. */
let vez = 0;
async function mover(para, ms, minha) {
  fixar();
  if (calmo) { palco.abre = para; palco.suja = true; return true; }
  const de = palco.abre, t0 = performance.now();
  for (;;) { const t = Math.min(1, (performance.now() - t0) / ms); palco.abre = de + (para - de) * suave(t); palco.gx += .012 * (1 - Math.abs(2 * t - 1)); if (!numeros) palco.cif = para === 1 ? Math.min(1, Math.max(0, (palco.abre - .3) * 4)) : Math.max(0, palco.cif - .06); palco.suja = true; if (t >= 1) return true; await new Promise(requestAnimationFrame); if (minha !== vez) return false; }
}
/** Depois que a peça se abre em números, eles se dissolvem no vidro. */
async function dissolver(minha) { for (let t0 = performance.now(), t = 0; t < 1 && !numeros;) { t = Math.min(1, Math.max(0, performance.now() - t0 - 500) / 1500); palco.cif = 1 - suave(t); palco.cifra = true; await new Promise(requestAnimationFrame); if (minha !== vez) return; } }
let numeros = false;
function verNumeros(v) { numeros = v; $('prova').textContent = ''; $('prova').className = ''; palco.cif = v ? 1 : 0; palco.cifra = true; $('numeros').textContent = v ? X.verPeca : X.verNumeros; $('numeros').setAttribute('aria-pressed', v); $('texto').hidden = v; $('contas').hidden = !v; if (v) void contas(); }
$('numeros').onclick = () => verNumeros(!numeros);
tela.addEventListener('pointermove', (v) => { if (v.pointerType !== 'mouse' || palco.mexe) return; const r = tela.getBoundingClientRect(); lente = [(v.clientX - r.left) / r.width, (v.clientY - r.top) / r.height]; if (Math.hypot(lente[0] - .5, lente[1] - .5) > .42) lente = null; palco.cifra = true; });
tela.addEventListener('pointerleave', () => { lente = null; palco.cifra = true; });
{ let px, py;
  tela.onpointerdown = (v) => { fixar(); palco.mexe = true; lente = null; px = v.clientX; py = v.clientY; tela.setPointerCapture(v.pointerId); };
  tela.onpointermove = (v) => { if (!palco.mexe) return; palco.gx -= (v.clientX - px) * .008; palco.gy = Math.max(-1.6, Math.min(.9, palco.gy + (v.clientY - py) * .006)); px = v.clientX; py = v.clientY; palco.suja = true; palco.fino = false; };
  tela.onpointerup = tela.onpointercancel = () => { palco.mexe = palco.fino = false; }; }

let atual = null; // altura em cena
const proxima = () => B.length;
function luz(e, vazio) { const c = vazio ? [70, 76, 84] : e.luz.map((v) => Math.round(255 * Math.min(1, v) ** .7)); $('cena').style.setProperty('--luz', c.join()); }
async function mostrar(h, rapido) {
  if (h === atual) return; const minha = ++vez; atual = h; $('cena').classList.add('troca'); linha();
  if (palco.e && !await mover(0, rapido ? 260 : 620, minha)) return;
  const b = B[h], vazio = !b, e = vazio ? await previa() : await ler(b); if (minha !== vez) return;
  Object.assign(palco, { e, gy: 0, fino: false, suja: true }); luz(e, vazio); $('cena').classList.toggle('vazia', vazio); $('fantasma').textContent = pt(h); $('prova').className = ''; $('prova').textContent = '';
  if (vazio) { $('nome').textContent = X.vazio; $('metal').textContent = por(X.bloco, { n: pt(h) }); $('metal').style.color = ''; $('conta').textContent = X.vazioP; $('dono').replaceChildren(); }
  else {
    const k = Escultura.cunho(b.sorte), d = await nomeDono(b); if (minha !== vez) return;
    $('nome').textContent = NOMES[e.familia]; $('metal').textContent = `${X.metais[k.i]} · ${por(X.bloco, { n: pt(h) })}`; $('metal').style.color = k.i === 5 ? '#ff9ae9' : css(k.i);
    $('conta').textContent = por(X.conta, { f: pc(10000 / e.chance), m: pc(k.umEm), j: pt(10000 / e.chance * k.umEm) });
    const q = document.createElement('dt'), v = document.createElement('dd'); q.textContent = [X.sozinho, X.pelaPool, X.poolSem][b.via]; v.textContent = d ?? ''; $('dono').replaceChildren(q, v);
  }
  $('numeros').hidden = $('verificar').hidden = vazio; if (vazio && numeros) verNumeros(false); else if (numeros) void contas(); $('cena').classList.remove('troca'); $('linha').setAttribute('aria-valuenow', h); $('linha').setAttribute('aria-valuetext', `${por(X.bloco, { n: pt(h) })}, ${$('nome').textContent}`);
  await mover(vazio ? (calmo ? .5 : .34) : 1, vazio ? 1500 : 1700, minha); if (!vazio && !calmo && minha === vez) await dissolver(minha);
}
/** A equação de cada forma, com os números que saíram da semente. São as mesmas do motor.js. */
function equacao({ familia, p }) {
  const n = (v, c = 3) => v.toLocaleString(X.local, { minimumFractionDigits: c, maximumFractionDigits: c }), i = Math.floor;
  return [
    () => { const S = [[1, 1, 1], [.6, 1.28, .6], [.98, 1.2, .44], [1.16, .6, 1.16], [.7 + p[3] * .45, .75 + p[4] * .5, .7 + p[5] * .45]][i(p[10] * 5)]; return `max(|x|/${n(S[0], 2)}, |y|/${n(S[1], 2)}, |z|/${n(S[2], 2)}) = 0${X.v}92\n${X.eq.aresta} = ${n(.04 + p[0] * .06)}`; },
    () => { const w = i(p[4] * 4), g = 'sin x·cos y + sin y·cos z + sin z·cos x'; return `|${[g, 'cos x + cos y + cos z', 'sin x·sin y·sin z + sin x·cos y·cos z\n+ cos x·sin y·cos z + cos x·cos y·sin z', g + '\n+ ½ sin 2x·sin 2y'][w]}| < ${n(.16 + p[6] * .2)}\n(x, y, z) = ${n(3.4 + p[0] * 3.2)} · p + φ`; },
    () => { const a = 2 + i(p[0] * 4); let k = a + 1 + i(p[1] * 3); if (a % 2 === 0 && k % 2 === 0) k++; if (a === 3 && k === 6) k = 7; const r = n(.36 + p[2] * .08); return `R(θ) = 0${X.v}82 + ${r}·cos(${k}θ/${a})\ny(θ) = ${r}·sin(${k}θ/${a})`; },
    () => `d₀ = ${[`max(|x|, |y|, |z|) − 0${X.v}95`, `|x| + |y| + |z| − 1${X.v}75`, `‖p‖ − 1${X.v}22`][i(p[0] * 3)]}\ndᵢ₊₁ = max(dᵢ, −${X.eq.corte}(3ⁱp) / 3ⁱ⁺¹),  i = 0, 1, 2`,
    () => `${[`p ← p − 2·min(0, p·n)·n\nn = (−φ/2, −1/2, 1/(2φ)),  φ = 1${X.v}618034`, 'p ← |p|,  z ≥ y ≥ x', `θ ← θ mod 2π/${4 + i(p[0] * 9)}`][i(p[10] * 3)]}\n${X.eq.raio} = ${n(.8 + p[0] * .65)}`,
    () => `θ(y) = ${n((p[1] - .5) * 4.5)} · y\n${3 + i(p[0] * 5)} ${X.eq.lados}, ${6 + i(p[2] * 8)} ${X.eq.andares}`,
    () => { const N = 5 + i(p[7] * 7.99); return p[6] < .8 ? `θᵢ = i · 2${X.v}39996 + ${n(p[0] * 6.28)},  i = 0 … ${N - 1}\n${X.eq.aureo}` : `θᵢ = 2π · i/${N},  i = 0 … ${N - 1}`; },
    () => { const N = 4 + i(p[0] * 3); return `rᵢ = 1${X.v}3 − 0${X.v}92 · i/${N},  i = 0 … ${N - 1}\n${X.eq.giro} = ${n(.5 + p[2] * .9)} · i`; },
    () => { const r = 2 + i(p[2] * 4); return `Lᵢ₊₁ = Lᵢ · 0${X.v}97 / ${n(1.28 + p[1] * .34)}\n${r} ${X.eq.ramos}, ${n(.3 + p[0] * p[0] * .8)} rad, ${r < 3 ? 7 : 5 + i(p[4] * 1.99)} ${X.eq.niveis}`; },
    () => { const a = 3 + i(p[0] * 7), k = 1 + i(p[1] * 4); return `w = ½ + ½·cos(${a}φ + ${n(p[2] * 6)}·sin ${k > 1 ? k : ''}θ)\nv = ½ + ½·cos(${2 * k}θ + ${n(p[3] * 6)})\nr = 0${X.v}6 + 0${X.v}6·w^${n(.8 + p[4] * 1.2)}·(0${X.v}35 + 0${X.v}65·sin θ)·(0${X.v}6 + 0${X.v}4·v)`; },
    () => { const R = .26 + p[8] * .3, v = p[7] > .35 ? i(p[3] * 4) : 0; return `‖p‖ = ${n(R)}\nrᵢ = ${n(R + .08 + p[4] * .12)} + ${n(.03 + p[2] * .035)} · (i + ½${v ? ` + ${v}θ/2π` : ''})`; },
    () => `max(|x|, |y|, |z|) = 0${X.v}93\n− max(|x−a|, |y−a|, |z−a|) < 0${X.v}60,  a = ${n(p[2] < .25 || p[2] >= .5 ? .5 + p[3] * .16 : .62)}`][familia]();
}
let escrita = 0;
async function contas() {
  const h = atual, b = B[h], minha = ++escrita; if (!b) return; const s = await Monolito.seedDe(b.x), e = Escultura.ler(s); let de = 0; for (let f = 0; f < e.familia; f++) de += Escultura.FORMAS[f][1];
  const L = [[por(X.passo1, { n: pt(h) }), b.x], [X.passo2, hex(s)], [X.passo3, por(X.passo3v, { s: pt(e.sorteio), a: pt(de), b: pt(de + Escultura.FORMAS[e.familia][1] - 1), f: NOMES[e.familia] })], [X.passo4, e.p.map((v) => v.toLocaleString(X.local, { minimumFractionDigits: 3, maximumFractionDigits: 3 })).join('  ')], [X.passo5, equacao(e)]];
  if (minha !== escrita) return; const dd = []; $('contas').replaceChildren(...L.flatMap(([a]) => { const t = document.createElement('dt'), v = document.createElement('dd'); t.textContent = a; dd.push(v); return [t, v]; }));
  for (const [i, [, v]] of L.entries()) { if (calmo) { dd[i].textContent = v; continue; } const passo = Math.max(1, Math.ceil(v.length / 26)); for (let k = 0; k < v.length;) { k += passo; dd[i].textContent = v.slice(0, k); await new Promise(requestAnimationFrame); if (minha !== escrita) return; } }
}
$('verificar').onclick = async () => {
  const h = atual, b = B[h]; if (!b) return; const x = hex(await Monolito.sha(b.cab)), f = await forca(b.cab, b.bits), e = Escultura.ler(await Monolito.seedDe(x)), p = P[h], q = p && await Achador.dono(b.cab, p).catch(() => ''); if (atual !== h) return;
  const ok = x === b.x && Math.abs(f - b.sorte) <= b.sorte * 1e-6 + 1e-5 && e.familia === palco.e.familia && (!p || q === b.dono);
  $('prova').className = ok ? 'ok' : ''; $('prova').textContent = ok ? por(X.confere, { f: NOMES[e.familia], n: pc(f) }) + (p ? ' ' + por(X.selo, { d: Achador.curto(q) }) : '') : X.naoConfere;
};

// ---------- linha do tempo: uma barra por bloco, altura pela força da prova, cor pelo metal
const lc = $('linha'), lx = lc.getContext('2d'); let pos = 1, filtro = null, PASSO = 9, pousar = 0;
const passa = (h) => !filtro || (B[h] && filtro(B[h]));
function linha() {
  const r = lc.getBoundingClientRect(), z = Math.min(2, devicePixelRatio || 1), W = r.width, H = r.height; if (!W) return;
  if (lc.width !== Math.round(W * z)) { lc.width = Math.round(W * z); lc.height = Math.round(H * z); } lx.setTransform(z, 0, 0, z, 0, 0); lx.clearRect(0, 0, W, H);
  const base = H - 22, meio = W / 2, fim = proxima(); lx.font = "12px 'IBM Plex Mono',monospace"; lx.textAlign = 'center';
  for (let h = Math.max(1, Math.floor(pos - meio / PASSO) - 1), u = Math.min(fim, Math.ceil(pos + meio / PASSO) + 1); h <= u; h++) {
    const x = meio + (h - pos) * PASSO, d = Math.abs(x - meio) / meio, b = B[h], a = Math.max(0, 1 - d * d * .9), w = PASSO - 4;
    if (!b) { lx.globalAlpha = a; lx.strokeStyle = '#aab0ba'; lx.setLineDash([3, 3]); lx.strokeRect(x - w / 2, base - 40, w, 40); lx.setLineDash([]); }
    else { const s = 5 + (base - 14) * Math.min(1, Math.log2(b.sorte + .0001) / 10.7); lx.globalAlpha = a * (passa(h) ? 1 : .13); if (b.k === 5) { const g = lx.createLinearGradient(0, base - s, 0, base); g.addColorStop(0, '#7df3ff'); g.addColorStop(.5, '#ff6be0'); g.addColorStop(1, '#ffc46b'); lx.fillStyle = g; } else lx.fillStyle = css(b.k); lx.beginPath(); lx.roundRect(x - w / 2, base - s, w, s, 2); lx.fill(); }
    if (h % 50 === 0) { lx.globalAlpha = a * .75; lx.fillStyle = '#a6a9b1'; lx.fillText(pt(h), x, H - 5); }
  }
  lx.globalAlpha = 1; lx.fillStyle = '#f1eee6'; lx.beginPath(); lx.moveTo(meio - 5, 0); lx.lineTo(meio + 5, 0); lx.lineTo(meio, 7); lx.fill();
}
const limita = (v) => Math.max(1, Math.min(proxima(), v));
let andar = 0;
function ate(h, ja) { h = limita(h); const minha = ++andar; if (ja || calmo) { pos = h; linha(); return; } const de = pos, t0 = performance.now(), ms = Math.min(1100, 260 + Math.abs(h - de) * 14); (function f() { if (minha !== andar) return; const t = Math.min(1, (performance.now() - t0) / ms); pos = de + (h - de) * suave(t); linha(); if (t < 1) requestAnimationFrame(f); })(); }
const irPara = (h) => { h = limita(h); ate(h); void mostrar(h); };
function vizinho(d) { let h = atual + d; while (h > 0 && h <= proxima() && !passa(h) && B[h]) h += d; if (h > 0 && h <= proxima()) irPara(h); }
lc.addEventListener('ir', (v) => irPara(v.detail));
$('antes').onclick = () => vizinho(-1); $('depois').onclick = () => vizinho(1);
lc.onkeydown = (v) => { const m = { ArrowLeft: () => vizinho(-1), ArrowRight: () => vizinho(1), Home: () => irPara(1), End: () => irPara(proxima()), PageUp: () => irPara(atual - 50), PageDown: () => irPara(atual + 50) }[v.key]; if (m) { v.preventDefault(); m(); } };
{ let pega = false, px = 0, andou = 0, vel = 0;
  const pousa = () => { clearTimeout(pousar); pousar = setTimeout(() => { let h = limita(Math.round(pos)); if (!passa(h)) for (let d = 1; d < 400; d++) { if (h - d > 0 && B[h - d] && passa(h - d)) { h -= d; break; } if (B[h + d] && passa(h + d)) { h += d; break; } } irPara(h); }, 140); };
  lc.onpointerdown = (v) => { pega = true; andar++; andou = vel = 0; px = v.clientX; lc.setPointerCapture(v.pointerId); clearTimeout(pousar); };
  lc.onpointermove = (v) => { if (!pega) return; const d = v.clientX - px; px = v.clientX; andou += Math.abs(d); vel = d; pos = limita(pos - d / PASSO * (v.pointerType === 'touch' ? 1.4 : 1)); linha(); $('fantasma').textContent = pt(Math.round(pos)); };
  lc.onpointerup = lc.onpointercancel = (v) => { if (!pega) return; pega = false; if (andou < 5) { const r = lc.getBoundingClientRect(); irPara(Math.round(pos + (v.clientX - r.left - r.width / 2) / PASSO)); return; } if (!calmo && Math.abs(vel) > 6) { const minha = ++andar; (function f() { if (minha !== andar) return; vel *= .93; pos = limita(pos - vel / PASSO); linha(); if (Math.abs(vel) > .6) requestAnimationFrame(f); else pousa(); })(); } else pousa(); };
  lc.addEventListener('wheel', (v) => { if (Math.abs(v.deltaX) <= Math.abs(v.deltaY)) return; v.preventDefault(); andar++; pos = limita(pos + v.deltaX / PASSO); linha(); pousa(); }, { passive: false }); }
new ResizeObserver(linha).observe(lc);
function filtrar(f, nome) { filtro = f; $('filtro').hidden = !f; $('filtroNome').textContent = f ? por(X.filtrando, { n: pt(B.reduce((s, b) => s + (b && f(b) ? 1 : 0), 0)), f: nome }) : ''; linha(); }
$('limpar').onclick = () => filtrar(null);
$('surpresa').onclick = () => { const l = B.filter((b) => b && b.k >= 3 && b.h !== atual); filtrar(null); irPara(l[Math.floor(Math.random() * l.length)].h); };
const aoPalco = () => $('cena').scrollIntoView({ block: 'start', behavior: calmo ? 'auto' : 'smooth' });

// ---------- as doze formas e os seis metais
const vista = new IntersectionObserver((l) => { for (const x of l) { const el = x.target; if (el === $('cena')) { palco.visivel = x.isIntersecting; continue; } el.visivel = x.isIntersecting; if (el.visivel && !el.pronto && !fila.includes(el)) fila.push(el); } }, { rootMargin: '200px' });
async function formas() {
  const ordem = Escultura.FORMAS.map((_, i) => i).sort((a, b) => Escultura.FORMAS[a][1] - Escultura.FORMAS[b][1]), l = [];
  for (const f of ordem) {
    const h = MELHOR[f], b = B[h], el = document.createElement(b ? 'button' : 'div'); el.className = 'pc' + (b ? '' : ' vazio'); el.e = b ? await ler(b) : await previa(f);
    el.innerHTML = Card.svg(b ? { h, t: b.t, d: b.t - B[h - 1].t, sorte: b.sorte, dif: dif(b), dono: await nomeDono(b) } : { vazio: true }, el.e, '', 'f' + f) + `<canvas width="1" height="1"></canvas><span class="pe"><b>${NOMES[f]}</b><span>${CF[f] ? por(X.vezes, { n: pt(CF[f]) }) : X.ninguem}</span></span>`;
    if (b) el.onclick = () => { filtrar(null); irPara(h); aoPalco(); }; l.push(el);
  }
  $('formas').replaceChildren(...l); l.forEach((el) => vista.observe(el));
}
$('cunhos').replaceChildren(...Escultura.CUNHOS.map(([, , de], i) => {
  const el = document.createElement('button'); el.className = 'l3'; el.innerHTML = `<i style="background:${METAL(i)}"></i><b>${X.metais[i]}</b><span>${de === 1 ? X.ate2 : por(X.maisForte, { n: pt(de) })}</span><b>${pt(CC[i])}</b><span>${por(X.umEm, { n: pc(Escultura.cunho(de).umEm) })}</span>`;
  el.onclick = () => { filtrar((b) => b.k === i, X.metais[i]); const u = B.findLast((b) => b && b.k === i); if (u) irPara(u.h); aoPalco(); }; return el;
}).reverse());

// ---------- ao vivo: cada bloco novo chega do relay, é conferido aqui e nasce na tela
function vivo() {
  let ws, volta = 4000; const soltos = new Map();
  const ligar = () => {
    if (document.hidden) return setTimeout(ligar, 15000);
    ws = new WebSocket('wss://relay.blokun.org'); let pronto = false; const lote = [];
    ws.onopen = () => { volta = 4000; ws.send(JSON.stringify(['REQ', 'expo', { kinds: [4747], '#t': ['blokun-1'], since: B[B.length - 1].t - 60, limit: 300 }])); };
    ws.onmessage = async (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } if (d[0] === 'EOSE') { pronto = true; for (const e of lote.splice(0)) await entra(e, false); encaixa(false); } else if (d[0] === 'EVENT') { if (!pronto) lote.push(d[2]); else { await entra(d[2]); encaixa(true); } } };
    ws.onclose = () => setTimeout(ligar, volta = Math.min(120000, volta * 2));
  };
  async function entra(ev) {
    try {
      const u = Uint8Array.from(atob(ev.content), (c) => c.charCodeAt(0)), cab = u.slice(0, 81), x = hex(await Monolito.sha(cab)), prev = hex(cab.slice(1, 33)); if (soltos.has(prev) || B.some((b) => b && b.x === x)) return;
      const b = montar(cab, x, 0), f = await forca(cab, b.bits); if (!(f >= 1)) return; b.sorte = f; b.k = Escultura.cunho(f).i;
      const cb = u.subarray(85), ex = cb.subarray(7, 7 + cb[6]), daPool = ex.length >= 36 && String.fromCharCode(...ex.subarray(0, 4)) === 'BKP1', s = 7 + cb[6] + 1;
      b.via = daPool ? 2 : 0; b.dono = daPool ? null : [cb[s + 8], cb.slice(s + 9, s + 41)]; soltos.set(prev, b);
    } catch { /* evento malformado */ }
  }
  function encaixa(aoVivo) {
    const esperando = atual === proxima(); let n = 0;
    for (let b; (b = soltos.get(B[B.length - 1].x)); n++) { soltos.delete(B[B.length - 1].x); b.h = B.length; B.push(b); }
    if (!n) return; lc.setAttribute('aria-valuemax', proxima()); contagem(); linha();
    if (esperando) { const h = aoVivo ? B.length - 1 : proxima(); atual = null; irPara(h); }
    if (aoVivo) { $('aviso').textContent = por(X.nasceu, { n: pt(B.length - 1) }); $('aviso').hidden = false; $('aviso').onclick = () => { filtrar(null); irPara(B.length - 1); aoPalco(); $('aviso').hidden = true; }; setTimeout(() => { $('aviso').hidden = true; }, 20000); }
  }
  ligar();
}
function contagem() { const n = ESTREIA - (B.length - 1); $('falta').textContent = n > 0 ? por(X.faltam, { n: pt(n), d: pt(Math.max(1, Math.ceil(n / 144))) }) : X.chegou; }

(async () => {
  if (window.parent !== window) document.documentElement.classList.add('dentro');
  gira(!calmo); await cadeia(); lc.setAttribute('aria-valuemax', proxima()); contagem(); vista.observe($('cena')); laco(); requestAnimationFrame(toca);
  $('conferidos').textContent = por(X.conferidos, { n: pt(B.length - 1) }); pos = Math.max(1, INICIO - 60); ate(INICIO); await mostrar(INICIO); await formas();
  try { vivo(); } catch { /* sem rede, a cópia basta */ }
  for (;;) { await espera(5200); if (document.hidden || falhou) continue; if (atual === proxima() && palco.visivel) { const m = vez, e = await previa(); if (m === vez) { if (!calmo) await mover(.05, 700, m); if (m !== vez) continue; palco.e = e; palco.suja = true; $('nome').textContent = X.vazio; await mover(calmo ? .5 : .34, 1100, m); } } }
})();
}
