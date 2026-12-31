// Aba Blokitas da Carteira: as minhas peças e as que estão à venda. O 3D vem de um quadro isolado, que não vê a carteira.
import { sinalDe, precoValido } from '../monolito/donos.js';
import { h } from './dom.js';
import { language, t } from './i18n.js';
import { formatPaymentAmount, parsePaymentInput } from './payment-locale.js';
import { materialIcon } from './material-icon.js';
import { FORMAS, METAIS, cardVivo, comLetras, costas, grauDe, miniatura, num } from './card-blokita.js';

const CORES = ['#9eadbd', '#db8049', '#edf2ff', '#ffbd4d', '#a8edff', '#ff6bf2'];
const blun = (v) => `${formatPaymentAmount(v)} BLUN`;
/** Tempo de n blocos a 10 minutos, dito como aproximação. */
const tempo = (n) => (n <= 5 ? t('cerca de {n} min', { n: Math.max(1, n) * 10 }) : t('cerca de {n} h', { n: Math.max(1, Math.round(n / 6)) }));

/** Um quadro só, fora da vista, desenha uma peça por vez; cada desenho fica guardado. */
export function desenhista(url = 'arte/peca.html') {
  const pedidos = new Map(), prontos = new Map(); let quadro = null, pronto = null, n = 0;
  const ouve = (e) => { if (!quadro || e.source !== quadro.contentWindow) return; const d = e.data; if (d?.blokita === 'pronto') return pronto(); const p = pedidos.get(d?.blokita); if (p) { pedidos.delete(d.blokita); p(d); } };
  const liga = () => { if (!quadro) { addEventListener('message', ouve); const ok = new Promise((r) => { pronto = r; }); quadro = h('iframe', { class: 'blokita-quadro', src: url, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', tabindex: '-1', 'aria-hidden': 'true', title: '' }); document.body.append(quadro); quadro.ok = ok; } return quadro.ok; };
  return {
    /** Quadros do giro não ficam guardados: são muitos, e valem só enquanto o card está na mão. */
    solta(hash, lado) { for (const k of prontos.keys()) if (k.startsWith(`${hash}:${lado}:`)) prontos.delete(k); },
    peca(hash, forca, lado, giro = 0) { const k = `${hash}:${lado}:${giro}`; if (!prontos.has(k)) prontos.set(k, liga().then(() => new Promise((ok) => { const id = ++n; pedidos.set(id, ok); quadro.contentWindow.postMessage({ blokita: id, hash, forca, lado, giro }, '*'); }))); return prontos.get(k); },
    fechar() { removeEventListener('message', ouve); quadro?.remove(); quadro = null; prontos.clear(); pedidos.clear(); },
  };
}

/** ctx.mercado: Mercado. autoriza(titulo): pede a senha. */
export function blokitasPanel(ctx, cleanup, { autoriza, arte = desenhista() }) {
  const M = ctx.mercado, raiz = h('div', { class: 'blokitas' }); let aba = 'minhas', aberta = null, ocupado = false, vivo = true, recado = '', feito = false;
  cleanup.add(() => { vivo = false; arte.fechar(); });
  const lista = h('div', { class: 'blokitas-grade' }), vazio = h('p', { class: 'blokitas-vazio', hidden: true }), abas = h('div', { class: 'blokitas-abas', role: 'tablist' }), casa = h('div', {}, abas, lista, vazio), cartoes = new Map();
  raiz.append(casa);
  const botaoAba = (k) => h('button', { type: 'button', role: 'tab', onclick: () => { aba = k; pinta(); } }), abaMinhas = botaoAba('minhas'), abaVenda = botaoAba('venda'); abas.append(abaMinhas, abaVenda);

  const dados = new Map();
  /** O que o card mostra de cada peça; o desenho pequeno fica guardado. */
  function dadosDe(n) { if (!dados.has(n)) dados.set(n, (async () => { const forca = await M.grau(n), hash = M.hash(n), d = await arte.peca(hash, forca, 0); if (d.falhou) throw new Error('sem desenho'); await comLetras(); return { ...d, h: n, hash, forca }; })().catch((e) => { dados.delete(n); throw e; })); return dados.get(n); }
  // peça que ainda não foi aberta neste aparelho chega de costas, como carta que sai do pacote
  const CHAVE = 'blokun.blokitas.abertas', abertas = new Set((() => { try { return JSON.parse(localStorage.getItem(CHAVE)) ?? []; } catch { return []; } })()), abriu = (hash) => { abertas.add(hash); try { localStorage.setItem(CHAVE, JSON.stringify([...abertas].slice(-2000))); } catch { /* vale só agora */ } };
  const legenda = (x) => x.fase === 'enviando' || x.fase === 'enviada' ? t('Enviando…') : x.fase === 'duelo' ? t('Em duelo') : aba === 'minhas'
    ? x.fase === 'livre' ? t('Na coleção') : x.fase === 'reservada' ? t('Sinal recebido') : x.fase === 'mudando' && !x.novo ? t('Saindo da venda') : blun(x.preco)
    : x.fase === 'reservada' ? t('Reservada') : x.fase === 'confirmando' ? t('Sua reserva') : x.fase === 'pagar' ? t('Falta pagar') : x.fase === 'tarde' ? t('Prazo no fim') : blun(x.preco);
  function cartao(x) {
    let c = cartoes.get(x.h); if (!c) {
      c = h('button', { type: 'button', class: 'blokita', 'aria-label': `#${num(x.h)}`, onclick: () => { aberta = x.h; recado = ''; feito = false; pinta(); } }, h('canvas', { width: 600, height: 840, 'aria-hidden': 'true' }), h('span', {})); cartoes.set(x.h, c);
      c.arruma = () => { void dadosDe(x.h).then((d) => { if (!vivo) return; const tela = c.querySelector('canvas'), nova = c.minha && !abertas.has(d.hash); if (nova) tela.getContext('2d').drawImage(costas(), 0, 0); else { miniatura(tela, d, null); void arte.peca(d.hash, d.forca, 360).then(({ img }) => { if (vivo && img) miniatura(tela, d, img); }).catch(() => { /* fica em linhas */ }); } c.classList.toggle('nova', nova); if (nova) c.lastChild.textContent = t('Nova'); c.style.setProperty('--metal', CORES[d.metal]); c.style.setProperty('--luz', `rgb(${d.cor.join()})`); c.classList.add('pronta'); c.setAttribute('aria-label', nova ? t('Blokita nova. Toque para virar') : `${t(FORMAS[d.forma])} #${num(x.h)}, ${t('Força')} ${grauDe(d.forca)}`); }).catch(() => { c.classList.add('pronta'); }); };
    }
    const minha = aba === 'minhas'; if (c.minha !== minha || c.classList.contains('nova')) { c.minha = minha; c.arruma(); }
    c.lastChild.textContent = c.classList.contains('nova') && x.fase === 'livre' ? t('Nova') : legenda(x); c.classList.toggle('livre', x.fase === 'livre'); c.classList.toggle('chama', ['pagar', 'reservada', 'tarde'].includes(x.fase) && (minha || x.fase !== 'reservada')); return c;
  }

  // ---------- a ficha de uma peça
  const linhas = (l) => h('dl', {}, l.map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
  const age = (texto, titulo, faz, { ciente = null, pode = () => true } = {}) => {
    const caixa = ciente && h('input', { type: 'checkbox' }), aviso = h('p', { class: 'blokita-recado', role: 'status' }, recado), b = h('button', { type: 'button', class: 'cta', disabled: !!ciente, onclick: async () => {
      if (ocupado || !vivo) return; ocupado = true; b.disabled = true; recado = aviso.textContent = '';
      try { if (!await autoriza(titulo()) || !vivo) return; aviso.textContent = t('Assinando…'); await faz(); feito = true; recado = t('Enviado. Entra na cadeia no próximo bloco.'); }
      catch (e) { recado = t(e.message || 'Não foi possível enviar.'); } finally { ocupado = false; if (vivo) pinta(true); } } }, texto);
    const vale = () => { b.disabled = ocupado || !pode() || (caixa && !caixa.checked); }; caixa?.addEventListener('change', vale);
    return { vale, el: [ciente && h('label', { class: 'blokita-ciente' }, caixa, h('span', {}, ciente)), b, aviso] };
  };
  const taxa = () => [t('Taxa da rede'), blun(M.taxa)], semTaxa = () => [t('Taxa da Blokun'), t('Zero')];
  function acaoDoDono(x) {
    if (x.fase === 'duelo') return h('p', {}, t('Esta Blokita está num duelo. Ela volta a ficar livre quando ele terminar.'));
    if (x.fase === 'reservada') return [linhas([[t('Preço'), blun(x.preco)], [t('Você já recebeu'), blun(x.pago)], [t('Prazo do comprador'), tempo(x.faltam)]]), h('p', {}, t('Você não precisa fazer nada. Se o comprador não pagar o resto no prazo, o sinal é seu e a peça volta à venda.'))];
    if (x.fase === 'mudando') return h('p', {}, x.novo ? t('O preço muda para {v} em {q}. Até lá vale o preço atual.', { v: blun(x.novo), q: tempo(x.faltam) }) : t('Sai da venda em {q}. Até lá ainda pode ser reservada.', { q: tempo(x.faltam) }));
    const campo = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': t('Preço em BLUN') }), conta = h('div', {}), ler = () => { try { const v = parsePaymentInput(campo.value, { internet: true }); return precoValido(v) ? v : null; } catch { return null; } };
    const a = age(x.preco ? t('Mudar o preço') : t('Pôr à venda'), () => t('Pôr a Blokita #{n} à venda por {v}', { n: num(x.h), v: blun(ler()) }), () => M.anunciar(x.h, ler()), { ciente: t('Entendo que a venda é definitiva e que o preço é decisão minha. BLUN não tem cotação.'), pode: () => ler() !== null && ler() !== x.preco });
    campo.oninput = () => { const v = ler(); conta.replaceChildren(v ? linhas([[t('Sinal na reserva'), blun(sinalDe(v))], [t('Resto, em até 12 h'), blun(v - sinalDe(v))], [t('Você recebe'), blun(v)], semTaxa()]) : campo.value ? h('p', { class: 'blokita-recado' }, t('O preço mínimo é 0,02 BLUN')) : ''); a.vale(); };
    const tira = x.preco && age(t('Tirar da venda'), () => t('Tirar a Blokita #{n} da venda', { n: num(x.h) }), () => M.retirar(x.h)); if (tira) { tira.el[1].className = 'link'; tira.el[1].disabled = false; tira.el.pop(); }
    return [x.preco && linhas([[t('À venda por'), blun(x.preco)]]), h('label', { class: 'blokita-preco' }, h('span', {}, x.preco ? t('Novo preço') : t('Por quanto quer vender?')), h('div', {}, campo, 'BLUN')), conta, a.el, tira && tira.el];
  }
  function acaoDoComprador(x) {
    if (x.fase === 'enviada') return h('p', {}, t('Pagamento enviado. Entra na cadeia no próximo bloco.'));
    if (x.fase === 'reservada') return h('p', {}, t('Outra pessoa já reservou, ou o anúncio está mudando. Volte mais tarde: se ela não pagar, a peça fica livre.'));
    if (x.fase === 'tarde') return h('p', {}, t('O prazo está no fim. Pagar agora poderia não valer, então o app não deixa.'));
    if (x.fase === 'confirmando') return h('p', {}, t('A sua reserva está confirmando. Em cerca de 30 minutos você paga o resto, {v}.', { v: blun(x.valor) }));
    if (x.fase === 'pagar') return [linhas([[t('Falta pagar'), blun(x.valor)], [t('Prazo'), tempo(x.faltam)], taxa()]), age(t('Pagar e receber a Blokita'), () => t('Enviar {amount} BLUN', { amount: formatPaymentAmount(x.valor) }), () => M.concluir(x.h)).el.map((e) => { if (e?.tagName === 'BUTTON') e.disabled = false; return e; })];
    return [linhas([[t('Preço'), blun(x.preco)], [t('Sinal agora'), blun(x.valor)], [t('Resto, em até 12 h'), blun(x.preco - x.valor)], semTaxa(), taxa()]),
      age(t('Reservar por {v}', { v: blun(x.valor) }), () => t('Enviar {amount} BLUN', { amount: formatPaymentAmount(x.valor) }), () => M.reservar(x.h, x.preco), { ciente: t('Entendo que o sinal não volta se eu desistir, perder o prazo ou se outra reserva entrar na cadeia antes da minha.') }).el];
  }
  // ---------- a vitrine: o card na mão, em tela cheia, e a ação embaixo
  let card = null, vitrine = null, foco = null; const fecha = () => { if (!vitrine) return; card?.fechar(); if (card) arte.solta(M.hash(card.h), 480); card = null; vitrine.remove(); vitrine = null; foco?.isConnected && foco.focus({ preventScroll: true }); };
  cleanup.add(fecha); const sair = () => { aberta = null; fecha(); pinta(); };
  const anda = (n) => { const l = aba === 'minhas' ? M.minhas() : M.vitrine(), i = l.findIndex((q) => q.h === aberta); if (l.length < 2) return; aberta = l[(i + n + l.length) % l.length].h; recado = ''; feito = false; pinta(true); };
  function abre(x) {
    if (!vitrine) {
      foco = document.activeElement; const seta = (n, nome) => h('button', { type: 'button', class: `vt-seta ${n < 0 ? 'antes' : 'depois'}`, 'aria-label': nome, onclick: () => anda(n) }, n < 0 ? '‹' : '›');
      vitrine = h('section', { class: 'vt', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Blokita', onkeydown: (e) => { if (e.target.tagName === 'INPUT') return e.stopPropagation(); if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); sair(); } else if (e.key === 'ArrowLeft') anda(-1); else if (e.key === 'ArrowRight') anda(1); } },
        h('div', { class: 'vt-palco' }, seta(-1, t('Blokita anterior')), h('div', { class: 'vt-card' }), seta(1, t('Próxima Blokita'))), h('div', { class: 'vt-lado' }), h('button', { type: 'button', class: 'vt-fechar', 'aria-label': t('Fechar'), onclick: sair }, materialIcon('close', 22))); document.body.append(vitrine); vitrine.querySelector('.vt-fechar').focus({ preventScroll: true });
    }
    const so = (aba === 'minhas' ? M.minhas() : M.vitrine()).length < 2; for (const b of vitrine.querySelectorAll('.vt-seta')) b.hidden = so; const nome = h('h3', {}, `#${num(x.h)}`), dica = h('p', { class: 'vt-dica' }, t('Toque no card para virar'));
    vitrine.querySelector('.vt-lado').replaceChildren(nome, dica, h('div', { class: 'blokita-acao' }, aba === 'minhas' ? acaoDoDono(x) : acaoDoComprador(x), (feito || recado) && ['enviando', 'enviada'].includes(x.fase) ? h('p', { class: 'blokita-recado', role: 'status' }, recado) : ''));
    if (card?.h !== x.h) { vitrine.querySelector('.vt-card').classList.add('trocando'); card?.fechar(); }
    void dadosDe(x.h).then((d) => {
      if (!vivo || !vitrine || aberta !== x.h) return; vitrine.querySelector('.vt-card').classList.remove('trocando'); nome.textContent = `${t(FORMAS[d.forma])} #${num(x.h)}`; vitrine.style.setProperty('--luz', d.cor.join()); vitrine.style.setProperty('--metal', CORES[d.metal]); if (card?.h === x.h) return;
      const nova = aba === 'minhas' && !abertas.has(d.hash), pedir = async (g) => (await arte.peca(d.hash, d.forca, 480, g)).img; if (card) arte.solta(M.hash(card.h), 480);
      card = cardVivo(d, certidao(x.h, d), { pedir, fechado: nova }); card.h = x.h; vitrine.querySelector('.vt-card').replaceChildren(card.element);
      if (nova) { abriu(d.hash); vitrine.classList.add('chegando'); setTimeout(() => { if (card?.h === x.h) { card.vira(); vitrine?.classList.remove('chegando'); } }, 1100); }
    }).catch(() => {});
  }
  const curto = (nome_) => { const [, a] = nome_.split(':'); return `${a.slice(0, 6)}…${a.slice(-6)}`; }, dataDe = (s_) => new Date(s_ * 1000).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' });
  /** O verso: só o que a cadeia prova. */
  function certidao(n, d) {
    const b = M.bloco(n), p = M.donos.pecas.get(n), s_ = b.demorou, tempo_ = `${Math.floor(s_ / 60)} min ${s_ % 60} s`;
    return [[t('Achada em'), dataDe(b.hora)], [t('Tempo do bloco'), tempo_], [t('Força'), grauDe(d.forca)], [t('Metal'), t(METAIS[d.metal])], [t('Raridade'), t(d.nivel)], [t('Achada por'), curto(p.passos[0][1])], [t('Dono'), curto(p.dono)], [t('Vendas'), num(p.passos.filter((q) => q[2] === 'venda').length)]];
  }
  let visto = '';
  /** Só refaz a ficha quando a situação da peça muda: quem está digitando um preço não perde o texto a cada bloco. */
  function pinta(forca = false) {
    if (!vivo) return; const eu = M.minhas(), venda = M.vitrine(), itens = aba === 'minhas' ? eu : venda;
    for (const [b, k, nome, n] of [[abaMinhas, 'minhas', 'Minhas', eu.length], [abaVenda, 'venda', 'À venda', venda.length]]) { b.textContent = `${t(nome)} ${n ? num(n) : ''}`.trim(); b.classList.toggle('on', aba === k); b.setAttribute('aria-selected', String(aba === k)); }
    const x = aberta === null ? null : itens.find((i) => i.h === aberta); if (aberta !== null && !x) { aberta = null; } 
    lista.replaceChildren(...itens.map(cartao)); vazio.hidden = itens.length > 0; vazio.textContent = aba === 'minhas' ? t('Quando você achar um bloco ou comprar uma peça, ela aparece aqui.') : t('Nenhuma Blokita à venda agora.');
    if (x) { const k = JSON.stringify([aba, x.h, x.fase, x.preco, x.valor, x.novo]); if (forca || k !== visto) { visto = k; abre(x); } return; }
    fecha(); visto = '';
  }
  const ouve = () => pinta(); addEventListener('blokun:blokitas', ouve); cleanup.add(() => removeEventListener('blokun:blokitas', ouve)); pinta(); return { element: raiz, pinta, abrir: (k, n) => { aba = k; aberta = n; pinta(); } };
}
