// A sala antes da primeira Blokita: silhuetas no escuro e uma luz que passa por elas. Nenhuma peça daqui existe na cadeia.
{
const $ = (i) => document.getElementById(i), calmo = matchMedia('(prefers-reduced-motion:reduce)').matches, espera = (ms) => new Promise((r) => setTimeout(r, ms));
const pt = (v) => Math.round(v).toLocaleString(X.local), por = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const METAIS = Escultura.CUNHOS.map(([, , , m]) => m.map((v) => Math.round(v * 255)));
let sorteio = Math.floor(Math.random() * 1e6), aba = 'nasceram', altura = ALTURA, estimada = false, falhou = false;
/** Uma silhueta: a forma é de verdade, os números são sorteados aqui e não pertencem a bloco nenhum. */
const previa = async (f) => { const e = Escultura.ler(await Monolito.sha(new TextEncoder().encode('previa ' + sorteio++)), f); e.metal = [.5, .54, .6]; return e; };

// ---------- o palco: a mesma peça em duas camadas, uma quase apagada e outra que só aparece debaixo da luz
const sombra = $('sombra'), clara = $('clara'), palco = $('palco'); let naTela = true, mouse = null;
const copia = (c, m) => { c.width = m.width; c.height = m.height; c.getContext('2d').drawImage(m, 0, 0); };
async function acende(f) {
  const e = await previa(f), rapido = Escultura.veloz(), L = Math.round(Math.max(300, Math.min(innerWidth < 900 ? 640 : 900, Math.sqrt(1200 * (rapido || 120)))));
  const m = await Escultura.desenhar(e, L, L, { aa: 1, giro: Math.random() * .8 - .4 }); if (!m) return;
  const nova = document.createElement('canvas'); copia(nova, m); palco.classList.add('troca'); await espera(calmo ? 0 : 700); copia(sombra, nova); copia(clara, nova); $('cena').style.setProperty('--luz', e.luz.map((v) => Math.round(255 * Math.min(1, v) ** .7)).join()); palco.classList.remove('troca');
}
palco.addEventListener('pointermove', (v) => { if (v.pointerType !== 'mouse') return; const r = palco.getBoundingClientRect(); mouse = [(v.clientX - r.left) / r.width, (v.clientY - r.top) / r.height]; });
palco.addEventListener('pointerleave', () => { mouse = null; });
{ let x = .5, y = .4;
  const passa = (t) => {
    if (naTela && !document.hidden) { const [a, b] = mouse ?? [.5 + .3 * Math.sin(t / 2900), .5 + .27 * Math.sin(t / 1900 + 1)]; x += (a - x) * .06; y += (b - y) * .06; clara.style.setProperty('--x', (x * 100).toFixed(1) + '%'); clara.style.setProperty('--y', (y * 100).toFixed(1) + '%'); }
    requestAnimationFrame(passa);
  };
  if (!calmo) requestAnimationFrame(passa); }

// ---------- prateleira e coleção: as doze formas, desenhadas uma vez cada
const fila = [], vista = new IntersectionObserver((l) => { for (const x of l) { if (x.target === $('cena')) { naTela = x.isIntersecting; continue; } const el = x.target; el.visivel = x.isIntersecting; if (el.visivel && !el.pronto && !fila.includes(el)) fila.push(el); } }, { rootMargin: '200px' });
const prontas = new Map();
async function desenhaUma(el) {
  let c = prontas.get(el.f + ':' + el.lado); if (!c) { const m = await Escultura.desenhar(await previa(el.f), el.lado, el.lado, { aa: (Escultura.veloz() || 500) > 400 ? 2 : 1 }); if (!m) return; c = document.createElement('canvas'); copia(c, m); prontas.set(el.f + ':' + el.lado, c); }
  copia(el.querySelector('canvas'), c); el.pronto = true; el.classList.add('acesa');
}
const ORDEM = Escultura.FORMAS.map((_, i) => i).sort((a, b) => Escultura.FORMAS[a][1] - Escultura.FORMAS[b][1]);
for (const f of ORDEM) { const el = document.createElement('div'); el.className = 'pv'; el.f = f; el.lado = 224; el.innerHTML = '<canvas width="1" height="1"></canvas><b></b>'; $('prateleira').append(el); vista.observe(el); }
for (const f of ORDEM) { const el = document.createElement('div'); el.className = 'pc'; el.f = f; el.lado = 224; el.innerHTML = `<canvas width="1" height="1"></canvas><b>${X.formas[f]}</b><span>${por(X.umEm, { n: (10000 / Escultura.FORMAS[f][1]).toLocaleString(X.local, { maximumFractionDigits: 10000 / Escultura.FORMAS[f][1] < 10 ? 1 : 0 }) })}</span>`; $('formas').append(el); vista.observe(el); }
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
  if (location.hash === '#carteira') document.documentElement.classList.add('carteira');
  vista.observe($('cena')); mostra(({ '#venda': 'venda', '#minhas': 'minhas' })[location.hash] ?? 'nasceram');
  // A contagem aparece com a altura da rede. Sem resposta, usa uma estimativa: um bloco a cada 10 minutos desde a publicação.
  setTimeout(() => { if (altura === ALTURA) { altura += Math.max(0, Math.floor((Date.now() / 1000 - DESDE) / 600)); estimada = true; mostraConta(); } }, 7000);
  try { vivo(); } catch { /* sem rede, vale a altura da publicação */ }
  try {
    let i = 0, troca = 0; const roda = ORDEM.filter((f) => ![0, 11].includes(f)); i = Math.floor(Math.random() * roda.length);
    for (;;) {
      if (!document.hidden && naTela && location.hash !== '#carteira' && performance.now() >= troca) { await acende(roda[i++ % roda.length]); troca = performance.now() + (calmo ? 1e9 : 9000); }
      while (fila.length && !document.hidden) { const el = fila.shift(); if (el.visivel) await desenhaUma(el); if (troca && performance.now() >= troca) break; }
      await espera(120);
    }
  } catch { falhou = true; palco.hidden = true; }
})();
}
