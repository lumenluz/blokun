// A sala antes da primeira Blokita: silhuetas no escuro e uma luz que passa por elas. Nenhuma peça daqui existe na cadeia.
{
const $ = (i) => document.getElementById(i), calmo = matchMedia('(prefers-reduced-motion:reduce)').matches, espera = (ms) => new Promise((r) => setTimeout(r, ms));
const pt = (v) => Math.round(v).toLocaleString(X.local), por = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const METAIS = Escultura.CUNHOS.map(([, , , m]) => m.map((v) => Math.round(v * 255)));
const naCarteira = location.hash === '#carteira', movel = matchMedia('(max-width: 900px)').matches;
let sorteio = Math.floor(Math.random() * 1e6), aba = 'nasceram', altura = ALTURA, estimada = false;
/** Uma silhueta: a forma é de verdade, os números são sorteados aqui e não pertencem a bloco nenhum. */
const previa = async (f) => { const e = Escultura.ler(await Monolito.sha(new TextEncoder().encode('previa ' + sorteio++)), f); e.metal = [.5, .54, .6]; return e; };

// A luz e os volumes do 3D substituem os estudos das formas assim que cada miniatura fica pronta.
const sombra = $('sombra'), clara = $('clara'), palco = $('palco');
let naTela = false, mouse = null, animando = false, gpuIndisponivel = false, primeiroDesenho = false;
const fila = [], prontas = new Map(), falhas = new Set(), tamanho = movel ? 60 : 88;
let adiarAte = 0;
const rolando = () => performance.now() < adiarAte;
document.addEventListener('scroll', () => { adiarAte = performance.now() + 150; }, { capture: true, passive: true });
const ORDEM = Escultura.FORMAS.map((_, i) => i).sort((a, b) => Escultura.FORMAS[a][1] - Escultura.FORMAS[b][1]);
function copia(c, m) {
  c.width = m.width; c.height = m.height;
  const x = c.getContext('2d');
  if (!x) throw new Error('O navegador não conseguiu abrir a tela 2D da prévia.');
  x.drawImage(m, 0, 0);
}
const enfileira = (el) => { if (!el.pronto && !fila.includes(el)) fila.push(el); };
const vista = new IntersectionObserver((l) => {
  for (const x of l) {
    if (x.target === $('cena')) { naTela = x.isIntersecting; animaLuz(); continue; }
    const el = x.target; el.visivel = x.isIntersecting; if (el.visivel) enfileira(el);
  }
}, { rootMargin: '100px' });

function falhaDaArte(erro, forma) {
  console.warn('[Blokun Art]', erro.message || erro);
  // Uma falha de compilação vale só para aquela forma. Se o contexto caiu, para de pedir desenhos.
  if (erro.code === 'BLOKITA_FORMA') falhas.add(forma);
  else gpuIndisponivel = true;
  const aviso = $('arte-indisponivel');
  aviso.textContent = gpuIndisponivel ? X.sem3d : X.algumasSem3d;
  aviso.hidden = false;
}

function mostraNoPalco(m, e) {
  copia(sombra, m); copia(clara, m);
  $('cena').style.setProperty('--luz', e.luz.map((v) => Math.round(255 * Math.min(1, v) ** .7)).join());
  palco.classList.remove('troca'); animaLuz();
}

async function acende(f) {
  const e = await previa(f);
  const m = await Escultura.desenhar(e, 216, 216, {
    miniatura: true, aa: 1, giro: Math.random() * .8 - .4,
    parar: () => document.hidden || rolando() || !naTela || fila.some(el => el.visivel),
  });
  if (m) mostraNoPalco(m, e);
}

let x = .5, y = .4;
function passa(t) {
  if (calmo || movel || naCarteira || !naTela || document.hidden || gpuIndisponivel) { animando = false; return; }
  const [a, b] = mouse ?? [.5 + .3 * Math.sin(t / 2900), .5 + .27 * Math.sin(t / 1900 + 1)];
  x += (a - x) * .06; y += (b - y) * .06;
  clara.style.setProperty('--x', (x * 100).toFixed(1) + '%'); clara.style.setProperty('--y', (y * 100).toFixed(1) + '%');
  requestAnimationFrame(passa);
}
function animaLuz() {
  if (!animando && !calmo && !movel && !naCarteira && naTela && !document.hidden && !gpuIndisponivel && !palco.classList.contains('troca')) {
    animando = true; requestAnimationFrame(passa);
  }
}
document.addEventListener('visibilitychange', animaLuz);
palco.addEventListener('pointermove', (v) => { if (v.pointerType !== 'mouse') return; const r = palco.getBoundingClientRect(); mouse = [(v.clientX - r.left) / r.width, (v.clientY - r.top) / r.height]; });
palco.addEventListener('pointerleave', () => { mouse = null; });

async function desenhaUma(el) {
  if (falhas.has(el.f)) { el.pronto = true; return; }
  let guardada = prontas.get(el.f);
  if (!guardada) {
    const e = await previa(el.f);
    const m = await Escultura.desenhar(e, tamanho, tamanho, {
      miniatura: true, aa: 1, faixas: 1, parar: () => document.hidden || rolando() || !el.visivel,
    });
    if (!m) { if (el.visivel) enfileira(el); return; }
    const c = document.createElement('canvas');
    copia(c, m);
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    // Um quadro aceito pela placa pode chegar transparente, preto ou uniforme na cópia.
    let menor = 255, maior = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const luz = pixels[i + 3] ? Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) : 0;
      menor = Math.min(menor, luz); maior = Math.max(maior, luz);
    }
    if (maior - menor < 35) throw Object.assign(new Error('O desenho 3D chegou sem uma forma visível.'), { code: 'BLOKITA_FORMA' });
    guardada = { c, e }; prontas.set(el.f, guardada);
  }
  copia(el.querySelector('canvas'), guardada.c);
  el.pronto = true; el.classList.add('acesa');
  if (!primeiroDesenho && el.classList.contains('pv')) {
    primeiroDesenho = true;
    // Em telas estreitas o palco usa o mesmo desenho. A prateleira não compete com um segundo desenho maior.
    if (!naCarteira) mostraNoPalco(guardada.c, guardada.e);
  }
}

function lugar(f, classe, legenda) {
  const el = document.createElement('div'); el.className = classe; el.f = f;
  el.innerHTML = '<div class="vidro-previa"><canvas width="1" height="1" aria-hidden="true"></canvas></div>' + legenda;
  if (Silhuetas.pintar(el.querySelector('canvas'), f)) el.classList.add('silhueta');
  return el;
}
for (const f of naCarteira ? ORDEM.slice(0, 6) : ORDEM) {
  const el = lugar(f, 'pv', '<b></b>'); $('prateleira').append(el); vista.observe(el);
}
for (const f of naCarteira ? [] : ORDEM) {
  const chance = 10000 / Escultura.FORMAS[f][1];
  const el = lugar(f, 'pc', `<b>${X.formas[f]}</b><span>${por(X.umEm, { n: chance.toLocaleString(X.local, { maximumFractionDigits: chance < 10 ? 1 : 0 }) })}</span>`);
  $('formas').append(el); vista.observe(el);
}
$('cunhos').append(...METAIS.map((c, i) => { const el = document.createElement('div'), de = Escultura.CUNHOS[i][2]; el.className = 'mt'; el.innerHTML = `<i style="background:${i === 5 ? 'linear-gradient(120deg,#7df3ff,#7a5cff,#ff6be0,#ffc46b)' : `linear-gradient(120deg,rgb(${c}),#1b1d22 48%,rgb(${c}))`}"></i><b>${X.metais[i]}</b><span>${de === 1 ? X.ate2 : por(X.maisForte, { n: pt(de) })}</span>`; return el; }).reverse());

// ---------- as três abas: a mesma sala, cada uma dizendo o que vai acontecer ali
function mostra(k) {
  aba = k; const t = X.abas[k]; $('nome').textContent = t.h; $('conta').textContent = t.p;
  for (const b of $('abas').children) { const s = b.dataset.aba === k; b.setAttribute('aria-selected', s); b.tabIndex = s ? 0 : -1; }
  $('prateleira').className = k; for (const el of $('prateleira').children) el.lastChild.textContent = k === 'nasceram' ? X.formas[el.f] : t.item; $('prateleira').scrollLeft = 0;
}
for (const b of $('abas').children) b.onclick = () => mostra(b.dataset.aba);
$('abas').onkeydown = (v) => { const l = [...$('abas').children], d = { ArrowLeft: -1, ArrowRight: 1 }[v.key]; if (!d) return; const b = l[(l.findIndex((x) => x.dataset.aba === aba) + d + l.length) % l.length]; mostra(b.dataset.aba); b.focus(); };

// ---------- a contagem, com a altura que o relay informa
function conta() {
  const k = altura < MARCOS[0] ? 0 : 1, fim = MARCOS[k], de = k ? MARCOS[0] : DE, n = fim - altura, x = k ? '2' : ''; $('barra').style.setProperty('--p', Math.max(.02, Math.min(1, (altura - de) / (fim - de)))); $('agora').textContent = por(estimada ? X.cerca : X.agora, { n: pt(altura) }); $('marco').textContent = por(X.bloco, { n: pt(fim) });
  if (n > 0) { const h = n / 6; $('numero').textContent = pt(n); $('ate').textContent = por(n === 1 ? X.falta1 : X.faltam, { n: pt(fim) }); $('dias').textContent = h < 36 ? por(X['horas' + x], { n: pt(Math.max(1, h)) }) : por(X['dias' + x], { n: pt(h / 24) }); }
  else { $('numero').textContent = ''; $('ate').textContent = X.chegou; $('dias').textContent = ''; }
}
const mostraConta = () => { conta(); $('relogio').classList.remove('mudo'); };
/** O relay só repassa bloco conferido. Aqui basta ler a altura, sem aceitar salto maior que um bloco por minuto. */
function vivo() {
  let volta = 4000; const u32 = (u, i) => new DataView(u.buffer, u.byteOffset).getUint32(i);
  const ligar = () => {
    if (document.hidden) return document.addEventListener('visibilitychange', ligar, { once: true });
    const ws = new WebSocket('wss://relay.blokun.org');
    ws.onopen = () => { volta = 4000; ws.send(JSON.stringify(['REQ', 'espera', { kinds: [4747], '#t': ['blokun-1'], limit: 3 }])); };
    ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d[0] !== 'EVENT') return; const u = Uint8Array.from(atob(d[2].content), (c) => c.charCodeAt(0)); if (u[86] !== 0) return; const h = u32(u, 87), max = ALTURA + 10 + (Date.now() / 1000 - DESDE) / 60; if (h <= max && (h > altura || estimada && h >= ALTURA)) { altura = h; estimada = false; mostraConta(); } } catch { /* evento malformado */ } };
    ws.onclose = () => setTimeout(ligar, volta = Math.min(120000, volta * 2));
  };
  ligar();
}

(async () => {
  if (window.parent !== window) document.documentElement.classList.add('dentro');
  if (naCarteira) document.documentElement.classList.add('carteira');
  vista.observe($('cena')); mostra(({ '#venda': 'venda', '#minhas': 'minhas' })[location.hash] ?? 'nasceram');
  // A contagem aparece com a altura da rede. Sem resposta, usa uma estimativa: um bloco a cada 10 minutos desde a publicação.
  setTimeout(() => { if (altura === ALTURA) { altura += Math.max(0, Math.floor((Date.now() / 1000 - DESDE) / 600)); estimada = true; mostraConta(); } }, 7000);
  try { if (!naCarteira) vivo(); } catch { /* sem rede, vale a altura da publicação */ }

  const roda = ORDEM.filter((f) => ![0, 11].includes(f));
  let i = Math.floor(Math.random() * roda.length);
  let palcoDetalhado = false;
  while (!gpuIndisponivel) {
    if (!document.hidden && !rolando()) {
      const el = fila.shift();
      if (el?.visivel && !el.pronto) {
        try { await desenhaUma(el); } catch (erro) { el.pronto = true; falhaDaArte(erro, el.f); }
      } else if (!el && primeiroDesenho && !movel && !naCarteira && naTela && !palcoDetalhado) {
        const forma = roda[i++ % roda.length];
        palcoDetalhado = true;
        if (!falhas.has(forma)) try { await acende(forma); } catch (erro) { falhaDaArte(erro, forma); }
      }
    }
    if (naCarteira && [...$('prateleira').children].every(el => el.pronto)) break;
    // Entre duas formas, deixa o navegador apresentar o desenho e responder à rolagem.
    await espera(fila.length && !document.hidden && !rolando() ? 32 : 120);
  }
})();
}
