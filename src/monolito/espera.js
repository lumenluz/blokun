// A sala antes da primeira Blokita: silhuetas no escuro e uma luz que passa por elas. Nenhuma peça daqui existe na cadeia.
{
const $ = (i) => document.getElementById(i), calmo = matchMedia('(prefers-reduced-motion:reduce)').matches, espera = (ms) => new Promise((r) => setTimeout(r, ms));
const pt = (v) => Math.round(v).toLocaleString(X.local), por = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const METAIS = X.cunhos.map(([, m]) => m.map((v) => Math.round(v * 255)));
let aba = 'nasceram', altura = ALTURA, estimada = false, nasceu = false, chamou = false, linha = null;
const ORDEM = X.chances.map((_, i) => i).sort((a, b) => X.chances[a] - X.chances[b]);

// As prévias já vêm desenhadas: saíram do mesmo motor das peças, com números sorteados, e não pertencem a bloco nenhum.
// Assim a espera não usa a placa de vídeo. O cálculo na hora fica para as Blokitas que nascerem.
function lugar(f, classe, legenda) {
  const el = document.createElement('div'), i = new Image(320, 320); el.className = classe; el.f = f; i.alt = ''; i.decoding = 'async'; if (classe === 'pc') i.loading = 'lazy'; i.src = `/previas/${f}.webp`; el.innerHTML = legenda; el.prepend(i); return el;
}
for (const f of ORDEM) $('prateleira').append(lugar(f, 'pv', '<b></b>'));
for (const f of ORDEM) { const chance = 10000 / X.chances[f]; $('formas').append(lugar(f, 'pc', `<b>${X.formas[f]}</b><span>${por(X.umEm, { n: chance.toLocaleString(X.local, { maximumFractionDigits: chance < 10 ? 1 : 0 }) })}</span>`)); }

// O palco: uma peça no escuro e a luz passando por ela. Troca a cada 9 s, só depois que a próxima imagem chegou.
const palco = $('palco'), sombra = $('sombra'), clara = $('clara'), roda = ORDEM.filter((f) => ![0, 11].includes(f)); let vez = Math.floor(Math.random() * roda.length), naTela = true, trocando = false;
async function troca() {
  // a primeira vem sempre, mesmo com a página ainda escondida: senão o palco ficaria vazio até a próxima troca
  if (nasceu || trocando || sombra.src && (!naTela || document.hidden)) return; trocando = true; const f = roda[vez++ % roda.length], src = `/previas/${f}-g.webp`, i = new Image();
  try { await new Promise((ok, nao) => { i.onload = ok; i.onerror = nao; i.src = src; }); palco.classList.add('troca'); await espera(sombra.src ? 700 : 0); sombra.src = clara.src = src; $('cena').style.setProperty('--luz', X.luzes[f].join()); palco.classList.remove('troca'); } catch { /* sem rede: fica a atual */ } finally { trocando = false; }
}
const olho = new IntersectionObserver((l) => { naTela = l.at(-1).isIntersecting; palco.classList.toggle('parada', !naTela); }); olho.observe($('cena')); void troca(); const giro = calmo ? 0 : setInterval(troca, 9000);
document.addEventListener('visibilitychange', () => { if (!sombra.src) void troca(); });
palco.addEventListener('pointermove', (v) => { if (v.pointerType !== 'mouse') return; const r = palco.getBoundingClientRect(); palco.classList.add('mao'); clara.style.setProperty('--x', ((v.clientX - r.left) / r.width * 100).toFixed(1) + '%'); clara.style.setProperty('--y', ((v.clientY - r.top) / r.height * 100).toFixed(1) + '%'); });
palco.addEventListener('pointerleave', () => palco.classList.remove('mao'));

$('cunhos').append(...METAIS.map((c, i) => { const el = document.createElement('div'), de = X.cunhos[i][0]; el.className = 'mt'; el.innerHTML = `<i style="background:${i === 5 ? 'linear-gradient(120deg,#7df3ff,#7a5cff,#ff6be0,#ffc46b)' : `linear-gradient(120deg,rgb(${c}),#1b1d22 48%,rgb(${c}))`}"></i><b>${X.metais[i]}</b><span>${de === 1 ? X.ate2 : por(X.maisForte, { n: pt(de) })}</span>`; return el; }).reverse());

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
const mostraConta = () => { if (nasceu) return; conta(); $('relogio').classList.remove('mudo'); if (!estimada && altura >= MARCOS[1]) chama(); };
// A partir da primeira altura possível, chega a galeria. Ela confere na cadeia se já nasceu alguma, e só então troca a sala.
function chama() { if (chamou) return; chamou = true; const s = document.createElement('script'); s.src = GALERIA; s.onerror = () => { s.remove(); chamou = false; }; document.head.append(s); }
document.addEventListener('blokun:nasceu', () => { nasceu = true; clearInterval(giro); olho.disconnect(); linha?.close(); }, { once: true });
/** O relay só repassa bloco conferido. Aqui basta ler a altura, sem aceitar salto maior que um bloco por minuto. */
function vivo() {
  let volta = 4000; const u32 = (u, i) => new DataView(u.buffer, u.byteOffset).getUint32(i);
  const ligar = () => {
    if (nasceu) return; if (document.hidden) return document.addEventListener('visibilitychange', ligar, { once: true });
    const ws = linha = new WebSocket('wss://relay.blokun.org');
    ws.onopen = () => { volta = 4000; ws.send(JSON.stringify(['REQ', 'espera', { kinds: [4747], '#t': ['blokun-1'], limit: 3 }])); };
    ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d[0] !== 'EVENT') return; const u = Uint8Array.from(atob(d[2].content), (c) => c.charCodeAt(0)); if (u[86] !== 0) return; const h = u32(u, 87), max = ALTURA + 10 + (Date.now() / 1000 - DESDE) / 60; if (h <= max && (h > altura || estimada && h >= ALTURA)) { altura = h; estimada = false; mostraConta(); } } catch { /* evento malformado */ } };
    ws.onclose = () => setTimeout(ligar, volta = Math.min(120000, volta * 2));
  };
  ligar();
}

// Dentro do app a página roda num quadro isolado: quem abre a arena é o app.
if (window.parent !== window) { document.documentElement.classList.add('dentro'); $('duelos').onclick = (e) => { e.preventDefault(); parent.postMessage({ blokunArt: 'duelos' }, '*'); }; }
mostra(({ '#venda': 'venda', '#minhas': 'minhas' })[location.hash] ?? 'nasceram');
// A contagem aparece com a altura da rede. Sem resposta, usa uma estimativa: um bloco a cada 10 minutos desde a publicação.
setTimeout(() => { if (altura === ALTURA && $('relogio')?.classList.contains('mudo')) { altura += Math.max(0, Math.floor((Date.now() / 1000 - DESDE) / 600)); estimada = true; mostraConta(); } }, 7000);
try { vivo(); } catch { /* sem rede, vale a altura da publicação */ }
}
