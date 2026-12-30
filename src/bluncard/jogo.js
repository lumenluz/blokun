import LISTA from './cartas.json';
import { guarda } from './guarda.js';
import { julga } from './sorte.js';
import { Mesa2, baralha, codigoNovo } from './mesa2.js';
import { abreCanal } from './canal.js';
import { INICIAL, degrau, numero, texto, le } from './valor.js';
import { Arena } from './arena.js';
import { Golpes } from './golpe.js';
import { fx, mute } from './sound.js';
import { L, EN, num, FORMA, pintar } from './carta.js';
const $ = (i) => document.getElementById(i), calmo = matchMedia('(prefers-reduced-motion:reduce)').matches, B = document.body;
let TODAS = [], tam = Math.max(1, Math.min(5, guarda.le('tam', 3) | 0)), estado = 'inicio', pressa = false, seguidas = 0, ultimo = null, un = guarda.le('un', 'blun') === 'kostab' ? 'kostab' : 'blun', saldo = guarda.le('saldo', INICIAL), aposta = guarda.le('aposta', 1e8), mesa = null, canal = null, pulso = 0, espera = null;
if (!Number.isSafeInteger(saldo) || saldo < 0) saldo = INICIAL; if (!Number.isSafeInteger(aposta) || aposta < 0) aposta = 1e8;
const LOC = EN ? 'en-US' : 'pt-BR', tx = (v) => texto(v, LOC), valorAtual = () => mesa ? mesa.valor : Math.min(aposta, saldo);
const imagem = async (pasta, h) => { try { const i = new Image(); i.crossOrigin = 'anonymous'; i.src = `/bluncard/${pasta}/${h}.webp`; await i.decode(); return i; } catch { return null; } };
/** `pega` traz o retrato quando a carta vai aparecer; `giro`, os 36 ângulos do holograma. */
async function carrega() { TODAS = LISTA.map(([h, f, m, a, d, cor, metal]) => { let r, g; const c = { h, f, m, a, d, art: { cor, metal }, pega: () => r ??= Promise.race([imagem('retrato', h), new Promise((ok) => setTimeout(ok, 4000, null))]).then((i) => { if (i) c.arte = i; else r = null; }), giro: () => g ??= imagem('holo', h) }; return c; }); }
const arena = new Arena($('palco')), golpes = new Golpes(arena), ease = (t) => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2, apressado = () => pressa;
const anima = (dur, f) => { arena.agito = true; return golpes.roda(calmo ? Math.min(dur, 120) : dur, apressado, f).then(() => { arena.agito = false; }); };
// ---------- um duelo: um toque no baralho
async function toca() {
  if (estado !== 'pronto') return; if (mesa) { if (!mesa.par || mesa.c) return; if (mesa.valor > mesa.teto) mesa.propoe(mesa.teto); fx('pick'); return mesa.aceita(); }
  const semente = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join(''); return duelo({ n: arena.n, valor: valorAtual(), semente }, 'a');
}
async function duelo(d, papel) {
  estado = 'duelo'; const valor = d.valor; linha(); pressa = false; arena.chama = false; B.classList.remove('fim', 'pede'); B.classList.add('joga'); fx('pick');
  const velhas = arena.casas.flat(); if (velhas.length) await anima(260, (t) => velhas.forEach((c) => { c.abre = Math.min(c.abre, 1 - t); c.vazio = 0; c.g.position.y = -t * .4; c.frente.material.uniforms.luz.value = 1 - t; })); arena.limpa();
  if (arena.n !== d.n) { await arena.mesa(d.n); arena.ligar([]); arruma(); } const n = d.n, lados = await baralha(TODAS, n, d.semente, papel); await Promise.all(lados.flat().map((c) => c.pega())); const r = julga(lados), g = r.vence === 0 ? valor : r.vence === 1 ? -Math.min(valor, saldo) : 0; ultimo = { ...r, valor, ganho: g, semente: d.semente }; pontos([0, 0]);
  // O saldo muda já no sorteio: fechar a página no meio não apaga uma derrota.
  saldo += g; guarda.poe('saldo', saldo); mostraSaldo(saldo - g - valor);
  const ordem = []; for (let i = 0; i < n; i++) for (const s of [0, 1]) { const c = arena.carta(s, i, lados[s][i]); Object.assign(c, { voo: 0, vira: 0, abre: 0 }); ordem.push(c); }
  // As cartas saem uma a uma, viradas para baixo, e pousam com peso.
  const passo = n > 3 ? 115 : 150, voo = 520, total = passo * (ordem.length - 1) + voo, foi = new Set(); await anima(total, (t) => { const ms = t * total; let b = 0; ordem.forEach((c, k) => { const v = Math.max(0, Math.min(1, (ms - k * passo) / voo)); if (v > 0 && !foi.has('s' + k)) { foi.add('s' + k); fx('pick', 0); } c.voo = 1 - (1 - v) ** 2.4; if (v > 0 && v < .3) b = 1 - v / .3; if (v >= 1 && !foi.has(k)) { foi.add(k); c.pouso = 1; fx('place', arena.x(c.i) / 9, .7); } if (foi.has(k)) c.pouso *= .86; }); arena.bate = b; }); ordem.forEach((c) => { c.voo = 1; c.pouso = 0; }); arena.bate = 0;
  // Coluna por coluna: vira, a sorte escolhe o número, e o maior vence.
  const placar = [0, 0], vel = n > 3 ? .8 : 1; for (let i = 0; i < n; i++) {
    const par = [arena.casas[0][i], arena.casas[1][i]], cs = [lados[0][i], lados[1][i]], c = r.colunas[i]; fx('open', arena.x(i) / 9);
    await anima(430 * vel, (t) => par.forEach((k, s) => { const v = Math.max(0, Math.min(1, t * 1.25 - s * .25)); k.vira = ease(v); }));
    const giros = [8 + cs[0].p, 8 + cs[1].p]; let ult = -1; await anima(760 * vel, (t) => { const a = 1 - (1 - t) ** 2.2, q = Math.floor(a * 8.99); if (q !== ult) { ult = q; fx('pick'); } par.forEach((k, s) => { const u = k.frente.material.uniforms; u.pl.value = Math.min(1, t * 8); u.qual.value = (q + giros[s]) % 2; k.abre = 1 - (1 - Math.min(1, t * 1.6)) ** 3; }); }); par.forEach((k, s) => { k.abre = k.vira = 1; k.frente.material.uniforms.qual.value = cs[s].p; });
    await anima(230 * vel, (t) => par.forEach((k) => k.ganho = Math.sin(Math.PI * t) * .6));
    await golpes.coluna({ i, cartas: cs, calmo, pressa: apressado, dur: 1150 * vel, f: { loser: c.perde, broken: c.perde >= 0, tipo: c.perde < 0 ? 'nada' : 'forca' }, bate: () => { if (c.perde >= 0) placar[1 - c.perde]++; pontos(placar); } });
  }
  await anima(300, () => {}); fim(r, g, valor);
}
function pontos(p) { [$('eu'), $('ele')].forEach((e, s) => { if (e.textContent !== String(p[s])) { e.textContent = p[s]; if (p[s]) { e.classList.remove('sobe'); void e.offsetWidth; e.classList.add('sobe'); } } }); }
function fim(r, ganho, valor) {
  const g = r.vence; seguidas = g === 0 ? seguidas + 1 : 0; if (g === 0) fx('win'); $('fala').className = g === 0 ? 'bom' : g === 1 ? 'mau' : '';
  $('fala').innerHTML = `<b>${g === 0 ? L('Vitória', 'Victory') : g === 1 ? L('Derrota', 'Defeat') : L('Empate', 'Draw')}</b>${valor ? `<strong>${ganho > 0 ? '+' + tx(ganho) : ganho < 0 ? '−' + tx(-ganho) : L('Moedas devolvidas', 'Coins returned')}</strong>` : ''}${r.desempate ? `<span>${L(`Desempate pela soma: ${num(r.soma[0])} a ${num(r.soma[1])}`, `Tie broken by total: ${num(r.soma[0])} to ${num(r.soma[1])}`)}</span>` : ''}`; mostraSaldo(); B.classList.remove('joga'); B.classList.add('fim'); pede();
}
function pede() { estado = 'pronto'; B.classList.add('pede'); barra(); linha(); arruma(); if (espera) { const e = espera; espera = null; duelo(e, mesa.papel); } }
// ---------- aposta
let mostrado = null; function mostraSaldo(v = saldo) { v = Math.max(0, v); const e = $('saldo').querySelector('b'); if (mostrado === null || mostrado === v || calmo) { e.textContent = tx(v); mostrado = v; return; } const de = mostrado, t0 = performance.now(); mostrado = v; (function a() { if (mostrado !== v) return; const k = Math.min(1, (performance.now() - t0) / 700); e.textContent = tx(k < 1 ? Math.round((de + (v - de) * k) / 1e5) * 1e5 : v); if (k < 1) requestAnimationFrame(a); })(); }
function barra() { const v = valorAtual(), c = $('valor'); if (document.activeElement !== c) c.value = numero(v, un, LOC); $('un').textContent = un === 'blun' ? 'BLUN' : 'Kostab'; const preso = !!mesa && (!mesa.par || mesa.aberto || (mesa.c && mesa.outroPronto)), teto = mesa ? mesa.teto : saldo; for (const [b, off] of [['menos', v <= 0], ['mais', v >= teto]]) $(b).disabled = preso || off; c.disabled = preso; $('recarga').hidden = saldo > 0 || !!mesa; $('conta').hidden = !$('recarga').hidden; mostraSaldo(); }
function poe(v) { if (estado !== 'pronto') return; v = Math.max(0, Math.min(Math.floor(v), mesa ? mesa.teto : saldo)); fx('pick'); if (mesa) { vistoValor = { v, meu: true }; mesa.propoe(v); } else { aposta = v; guarda.poe('aposta', v); } barra(); linha(); }
/** Uma linha só, embaixo do placar, diz tudo que importa agora. */
let vistoValor = null; function linha() {
  const e = $('linha'), t = $('toque'), v = valorAtual(), vale = v ? L(`Valendo ${tx(v)} de treino`, `Playing for ${tx(v)} (practice)`) : L('Sem moedas em jogo', 'No coins at play'); let a = vale, b = ultimo ? L('Jogar de novo', 'Play again') : L('Toque no baralho', 'Tap the deck'), chama = estado === 'pronto', cl = '';
  if (mesa && estado !== 'duelo') { const longe = mesa.par && Date.now() - mesa.visto > canal.longe; if (!mesa.par) { a = L('Esperando o rival', 'Waiting for your rival'); b = ''; chama = false; } else if (longe) { a = L('Rival sem sinal', 'Rival out of reach'); cl = 'mau'; b = ''; chama = false; } else if (mesa.c) { a = vale; b = L('Esperando o rival', 'Waiting for your rival'); chama = false; } else if (mesa.outroPronto) { a = L('Rival aceitou ', 'Rival accepted ') + (v ? tx(v) : L('sem moedas', 'no coins')); cl = 'bom'; b = L('Toque para aceitar', 'Tap to accept'); } else { if (vistoValor !== null && vistoValor.v !== v && !vistoValor.meu) { a = L('Rival propôs ', 'Rival offers ') + (v ? tx(v) : L('sem moedas', 'no coins')); cl = 'novo'; } b = L('Toque para aceitar', 'Tap to accept'); } }
  e.textContent = a; e.className = cl; t.textContent = b; arena.chama = chama; $('monte').disabled = !chama;
}
// ---------- dois jogadores
function saiMesa() { clearInterval(pulso); canal?.fecha(); if (mesa) mesa.morta = true; canal = mesa = espera = null; vistoValor = null; $('eles').textContent = L('Rival', 'Rival'); }
async function entraMesa(papel, codigo) {
  saiMesa(); const m = new Mesa2({ papel, codigo, n: tam, valor: Math.min(aposta, saldo), saldo: () => saldo, manda: (x) => canal?.manda(x),
    fim: (f) => { vistoValor = null; if (estado === 'pronto') duelo(f, papel); else espera = f; }, muda: () => { if (mesa !== m) return; if (vistoValor === null) vistoValor = { v: m.valor }; if (m.par && $('tela').open && $('tela').className === 'amigo') fecha(); if (m.par && estado === 'inicio') comeca(); if (estado === 'pronto') { if (m.n !== arena.n && !ultimo) { arena.mesa(m.n).then(() => { arena.ligar([]); arruma(); }); } barra(); linha(); } },
    erro: (e) => { const t = e === 'cheia' ? L('Esta mesa já tem dois jogadores.', 'This table already has two players.') : L('Os segredos do sorteio não conferem. O duelo foi anulado.', 'The draw secrets do not match. The duel was voided.'); saiMesa(); if (estado === 'pronto') { ultimo = null; barra(); linha(); } abre('regras', `<h2>${L('Duelo encerrado', 'Duel ended')}</h2><p class="lead">${t}</p>`); } });
  const c = await abreCanal(codigo, (x) => { m.recebe(x); }).catch(() => null); if (!c) return false; canal = c; if (c.de) m.de = c.de; mesa = m; m.pulsa(); pulso = setInterval(() => { m.pulsa(); if (estado === 'pronto') { if (m.aberto && Date.now() - m.visto > 45000) m.anula(); barra(); linha(); } }, c.ritmo); return true;
}
function amigo() {
  abre('amigo', `<h2>${L('Desafiar um amigo', 'Challenge a friend')}</h2><div class="dois"><button class="ouro" id="cria"><span>${L('Criar mesa', 'Create table')}</span></button><div id="entra"><input id="cod" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${L('Código', 'Code')}" aria-label="${L('Código da mesa', 'Table code')}"><button class="metal"><span>${L('Entrar', 'Join')}</span></button></div></div><p class="lead" id="diz">${L('Os dois abrem o Bluncard ao mesmo tempo. O duelo só vale quando os dois tocam no baralho.', 'Both of you open Bluncard at the same time. The duel only counts when both tap the deck.')}</p>`);
  const falha = () => { $('diz').textContent = L('Sem ligação agora. Confira a internet e tente de novo.', 'No connection right now. Check your internet and try again.'); };
  $('cria').onclick = async () => { const c = codigoNovo(); $('cria').disabled = true; if (!await entraMesa('a', c)) { $('cria').disabled = false; return falha(); } $('miolo').querySelector('.dois').outerHTML = `<div class="codigo" role="status">${c}</div>`; $('diz').textContent = L('Passe este código ao seu amigo. O duelo abre sozinho quando ele entrar.', 'Give this code to your friend. The duel opens by itself when they join.'); };
  // Sem <form>: a moldura isolada não deixa enviar formulários.
  const entra = async () => { const c = $('cod').value.trim().toUpperCase(); if (!/^[A-HJ-NP-Z2-9]{6}$/.test(c)) { $('diz').textContent = L('O código tem 6 letras ou números.', 'The code has 6 letters or numbers.'); return; } if (!await entraMesa('b', c)) return falha(); $('diz').textContent = L('Procurando a mesa…', 'Looking for the table…'); };
  $('entra').querySelector('button').onclick = entra; $('cod').onkeydown = (e) => { if (e.key === 'Enter') entra(); };
}
async function comeca() { if (estado !== 'inicio' || !B.classList.contains('pronto')) return; estado = 'monta'; fecha(); fx('open'); B.classList.remove('inicio'); await arena.mesa(mesa?.papel === 'b' ? mesa.n : tam); arena.limpa(); arena.ligar([]); ultimo = null; seguidas = 0; pontos([0, 0]); arruma(); pede(); }
async function inicio() { if (estado === 'duelo' || estado === 'monta') return; fecha(); saiMesa(); estado = 'inicio'; arena.chama = false; B.classList.remove('fim', 'pede', 'joga'); B.classList.add('inicio'); tamanhos(); enquadra(); if (TODAS.length) { await vitrine(); } }
function tamanhos() { $('tam').innerHTML = [1, 2, 3, 4, 5].map((n) => `<button aria-pressed="${n === tam}" aria-label="${n} ${L(n > 1 ? 'cartas de cada lado' : 'carta de cada lado', n > 1 ? 'cards per side' : 'card per side')}">${n}</button>`).join(''); $('tam').querySelectorAll('button').forEach((b, i) => b.onclick = () => { tam = i + 1; guarda.poe('tam', tam); fx('pick'); tamanhos(); }); }
// ---------- enquadramento
const enquadra = () => arena.ajusta(innerHeight * .03, innerHeight * .26);
function arruma() { if (B.classList.contains('inicio')) return enquadra(); const pe = innerWidth < innerHeight; arena.ajusta($('topo').offsetHeight + 4, pe ? 172 : $('aposta').offsetHeight + 14); posiciona(); }
function posiciona() { const [a, b, c, d] = arena.caixa(); $('monte').style.cssText = `left:${a.toFixed(1)}px;top:${b.toFixed(1)}px;width:${(c - a).toFixed(1)}px;height:${(d - b).toFixed(1)}px`; const [x, y] = arena.ponto(null, (arena.n - 1) / 2, .3, .3); $('fala').style.transform = `translate(${(x - innerWidth / 2).toFixed(1)}px,${(y - innerHeight / 2).toFixed(1)}px)`; }
async function vitrine(respira) { const f = [1601, 594, 1383, 831, 46, 423, 322, 107, 144, 66].map((h) => TODAS.find((c) => c.h === h)); await Promise.all(f.slice(0, arena.n * 2).map((c) => c.pega())); arena.limpa(); for (let i = 0; i < arena.n; i++) for (const s of [1, 0]) { const k = arena.carta(s, i, f[i * 2 + s]), u = k.frente.material.uniforms; u.pl.value = 1; u.qual.value = f[i * 2 + s].a >= f[i * 2 + s].d ? 0 : 1; await respira?.(); } arena.ligar([]); }
// ---------- telas
function abre(q, html) { const d = $('tela'); d.className = q; $('miolo').innerHTML = html + `<div class="lado pe"><button class="metal" id="sai"><span>${L('Fechar', 'Close')}</span></button></div>`; $('sai').onclick = fecha; if (!d.open) d.showModal(); d.scrollTop = 0; }
const fecha = () => { if ($('tela').open) $('tela').close(); };
$('tela').addEventListener('close', () => { if (mesa && !mesa.par && estado === 'inicio') saiMesa(); });
const regras = () => abre('regras', `<h2>${L('Como funciona', 'How it works')}</h2><ol>${[L('Toque no baralho. As cartas, os lugares e o número que vale são sorteados.', 'Tap the deck. The cards, their places and the number that counts are all drawn at random.'), L('Laranja é Ataque, azul é Defesa. Em cada coluna, o maior número vence.', 'Orange is Attack, blue is Defense. In each lane, the higher number wins.'), L('Quem vence mais colunas leva o duelo e as moedas de treino. Se empatar, vale a maior soma.', 'Whoever wins more lanes takes the duel and the practice coins. If tied, the higher total wins.')].map((t) => `<li>${t}</li>`).join('')}</ol><p class="lead">${L('Contra um amigo, os dois aparelhos sorteiam juntos: cada um lacra um segredo, e as cartas saem dos dois. O Bluncard não fica com nada.', 'Against a friend, both devices draw together: each seals a secret, and the cards come from both. Bluncard keeps nothing.')}</p><p class="lead">${L('Os dois lados tiram do mesmo baralho de 72 Blokitas, com a mesma chance. Formas e metais mais raros costumam ser mais fortes.', 'Both sides draw from the same deck of 72 Blokites, with equal chances. Rarer forms and metals tend to be stronger.')}</p>`);
function colecao() {
  abre('colecao', `<h2>${L('Cartas', 'Cards')}</h2><p class="lead">${L('72 Blokitas de blocos reais, da mais forte à mais fraca.', '72 Blokites from real blocks, strongest first.')}</p><div class="grade"></div>`); const g = $('miolo').querySelector('.grade'), o = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const c = TODAS.find((c) => c.h === +e.target.dataset.h); o.unobserve(e.target); c.pega().then(() => pintar(c, e.target)); } }), { root: $('tela'), rootMargin: '300px' });
  g.style.minHeight = '60vh'; for (const c of TODAS.slice().sort((a, b) => b.a + b.d - a.a - a.d)) { const v = document.createElement('canvas'); v.width = 6; v.height = 8; v.dataset.h = c.h; v.setAttribute('role', 'img'); v.setAttribute('aria-label', `${FORMA[c.f]} ${c.h}, ${L('Ataque', 'Attack')} ${c.a}, ${L('Defesa', 'Defense')} ${c.d}`); g.append(v); o.observe(v); }
}
// ---------- entrada
$('monte').onclick = toca; $('desafia').onclick = amigo; $('menos').onclick = () => poe(degrau(valorAtual(), false, un, mesa ? mesa.teto : saldo)); $('mais').onclick = () => poe(degrau(valorAtual(), true, un, mesa ? mesa.teto : saldo)); $('un').onclick = () => { un = un === 'blun' ? 'kostab' : 'blun'; guarda.poe('un', un); fx('pick'); $('valor').blur(); barra(); };
$('valor').onfocus = () => $('valor').select(); $('valor').onchange = () => { const v = le($('valor').value, un); $('valor').blur(); if (v === null) barra(); else poe(v); }; $('valor').onkeydown = (e) => { if (e.key === 'Enter') $('valor').blur(); }; $('recarga').onclick = () => { saldo = INICIAL; guarda.poe('saldo', saldo); fx('win'); barra(); linha(); }; $('jogar').onclick = comeca; $('bInicio').onclick = inicio; $('bAjuda').onclick = $('comoJogar').onclick = regras; $('verCartas').onclick = colecao; $('bSom').onclick = () => { const m = $('bSom').getAttribute('aria-pressed') === 'true'; mute(m); $('bSom').setAttribute('aria-pressed', !m); };
$('tela').addEventListener('click', (e) => { if (e.target === $('tela')) fecha(); }); $('palco').addEventListener('pointerdown', () => { if (estado === 'duelo') pressa = true; });
addEventListener('resize', async () => { if (!arena.n) return; const era = arena.passo; await arena.mesa(arena.n); if (era !== arena.passo && estado === 'inicio') vitrine(); arruma(); });
let ant = 0; function laco(t) { requestAnimationFrame(laco); if (document.hidden) return; const dt = (t - ant) / 1000; if (dt < (arena.fraca ? .1 : arena.agito ? 0 : .03)) return; if (arena.agito) arena.ritmo(dt * 1000); ant = t; arena.quadro(Math.min(.05, dt), { sel: -1, calmo }); }
(async () => {
  // Abre em partes, com respiro entre elas: o título aparece logo, e a arena acende atrás dele.
  const respira = () => new Promise((r) => document.hidden ? setTimeout(r) : requestAnimationFrame(() => setTimeout(r))); await Promise.all(["700 40px 'Chakra Petch'", "600 20px 'Chakra Petch'", '500 20px Inter'].map((f) => document.fonts.load(f))).catch(() => {}); tamanhos(); $('jogar').disabled = $('verCartas').disabled = true; B.classList.remove('carrega'); await respira();
  await carrega(); await respira(); await arena.mesa(3, respira); await vitrine(respira); enquadra(); await respira(); await arena.r.compileAsync(arena.cena, arena.cam); await golpes.aquece(); $('jogar').disabled = $('verCartas').disabled = false; B.classList.add('pronto'); requestAnimationFrame(laco);
})().catch((e) => { B.classList.remove('carrega'); $('erro').hidden = false; console.error(e); });
// Dentro do app, o canto direito é do botão de fechar.
if (location.hash === '#app') B.classList.add('app');
globalThis.bluncard = { le: () => ({ estado, ultimo, saldo, aposta: valorAtual(), par: !!mesa?.par, pronto: !!mesa?.c }) };
