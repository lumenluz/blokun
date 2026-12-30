// Aba Blokitas da Carteira: as minhas peças e as que estão à venda. O 3D vem de um quadro isolado, que não vê a carteira.
import { sinalDe, precoValido } from '../monolito/donos.js';
import { h } from './dom.js';
import { language, t } from './i18n.js';
import { formatPaymentAmount, parsePaymentInput } from './payment-locale.js';
import { materialIcon } from './material-icon.js';

export const FORMAS = ['Monolito', 'Superfície Mínima', 'Nó', 'Fractal', 'Supernova', 'Torre', 'Cristal', 'Astrolábio', 'Árvore', 'Flor', 'Horizonte', 'Núcleo'];
export const METAIS = ['Aço', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Plasma'];
const CORES = ['#9eadbd', '#db8049', '#edf2ff', '#ffbd4d', '#a8edff', '#ff6bf2'], num = (v) => v.toLocaleString(language());
const blun = (v) => `${formatPaymentAmount(v)} BLUN`, grauDe = (v) => (v < 10 ? v.toLocaleString(language(), { maximumFractionDigits: 1 }) : num(Math.round(v)));
/** Tempo de n blocos a 10 minutos, dito como aproximação. */
const tempo = (n) => (n <= 5 ? t('cerca de {n} min', { n: Math.max(1, n) * 10 }) : t('cerca de {n} h', { n: Math.max(1, Math.round(n / 6)) }));

/** Um quadro só, fora da vista, desenha uma peça por vez; cada desenho fica guardado. */
export function desenhista(url = 'arte/peca.html') {
  const pedidos = new Map(), prontos = new Map(); let quadro = null, pronto = null, n = 0;
  const ouve = (e) => { if (!quadro || e.source !== quadro.contentWindow) return; const d = e.data; if (d?.blokita === 'pronto') return pronto(); const p = pedidos.get(d?.blokita); if (p) { pedidos.delete(d.blokita); p(d); } };
  const liga = () => { if (!quadro) { addEventListener('message', ouve); const ok = new Promise((r) => { pronto = r; }); quadro = h('iframe', { class: 'blokita-quadro', src: url, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', tabindex: '-1', 'aria-hidden': 'true', title: '' }); document.body.append(quadro); quadro.ok = ok; } return quadro.ok; };
  return {
    peca(hash, forca, lado) { const k = `${hash}:${lado}`; if (!prontos.has(k)) prontos.set(k, liga().then(() => new Promise((ok) => { const id = ++n; pedidos.set(id, ok); quadro.contentWindow.postMessage({ blokita: id, hash, forca, lado }, '*'); }))); return prontos.get(k); },
    fechar() { removeEventListener('message', ouve); quadro?.remove(); quadro = null; prontos.clear(); pedidos.clear(); },
  };
}

/** ctx.mercado: Mercado. autoriza(titulo): pede a senha. */
export function blokitasPanel(ctx, cleanup, { autoriza, arte = desenhista() }) {
  const M = ctx.mercado, raiz = h('div', { class: 'blokitas' }); let aba = 'minhas', aberta = null, ocupado = false, vivo = true, recado = '', feito = false;
  cleanup.add(() => { vivo = false; arte.fechar(); });
  const lista = h('div', { class: 'blokitas-grade' }), vazio = h('p', { class: 'blokitas-vazio', hidden: true }), abas = h('div', { class: 'blokitas-abas', role: 'tablist' }), casa = h('div', {}, abas, lista, vazio), ficha = h('div', { class: 'blokita-ficha', hidden: true }), cartoes = new Map();
  raiz.append(casa, ficha);
  const botaoAba = (k) => h('button', { type: 'button', role: 'tab', onclick: () => { aba = k; pinta(); } }), abaMinhas = botaoAba('minhas'), abaVenda = botaoAba('venda'); abas.append(abaMinhas, abaVenda);

  async function desenha(h_, el, lado) {
    const forca = await M.grau(h_), d = await arte.peca(M.hash(h_), forca, lado); if (!vivo) return null; const c = el.querySelector('canvas');
    if (d.img) { c.width = d.img.width; c.height = d.img.height; c.getContext('2d').drawImage(d.img, 0, 0); } el.style.setProperty('--metal', CORES[d.metal]); el.style.setProperty('--luz', `rgb(${d.cor.join()})`); el.classList.add('pronta'); return { ...d, forca };
  }
  const legenda = (x) => x.fase === 'enviando' || x.fase === 'enviada' ? t('Enviando…') : x.fase === 'duelo' ? t('Em duelo') : aba === 'minhas'
    ? x.fase === 'livre' ? t('Guardada') : x.fase === 'reservada' ? t('Sinal recebido') : x.fase === 'mudando' && !x.novo ? t('Saindo da venda') : blun(x.preco)
    : x.fase === 'reservada' ? t('Reservada') : x.fase === 'confirmando' ? t('Sua reserva') : x.fase === 'pagar' ? t('Falta pagar') : x.fase === 'tarde' ? t('Prazo no fim') : blun(x.preco);
  function cartao(x) {
    let c = cartoes.get(x.h); if (!c) { const nome = h('b', {}, ''), linha = h('span', {}); c = h('button', { type: 'button', class: 'blokita', onclick: () => { aberta = x.h; recado = ''; feito = false; pinta(); } }, h('canvas', { width: 1, height: 1, 'aria-hidden': 'true' }), nome, linha, h('small', {}, `#${num(x.h)}`)); cartoes.set(x.h, c); void desenha(x.h, c, 260).then((d) => { if (d) nome.textContent = t(FORMAS[d.forma]); }).catch(() => {}); }
    c.querySelector('span').textContent = legenda(x); c.classList.toggle('livre', x.fase === 'livre'); c.classList.toggle('chama', ['pagar', 'reservada', 'tarde'].includes(x.fase) && (aba === 'minhas' || x.fase !== 'reservada')); return c;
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
  function abre(x) {
    const nome = h('h3', {}, ''), sub = h('p', { class: 'blokita-sub' }, ''), palco = h('div', { class: 'blokita-palco' }, h('canvas', { width: 1, height: 1, 'aria-hidden': 'true' }));
    ficha.replaceChildren(h('button', { type: 'button', class: 'wallet-menu-back', onclick: () => { aberta = null; pinta(); } }, materialIcon('receive', 16), t('Voltar')), palco, nome, sub, h('div', { class: 'blokita-acao' }, aba === 'minhas' ? acaoDoDono(x) : acaoDoComprador(x), (feito || recado) && x.fase === 'enviando' ? h('p', { class: 'blokita-recado', role: 'status' }, recado) : ''));
    // primeiro a imagem pequena, que já está pronta; depois a grande
    void desenha(x.h, palco, 260).then((d) => { if (d) mostra(d); return desenha(x.h, palco, 640); }).then((d) => { if (d) mostra(d); }).catch(() => { nome.textContent = `#${num(x.h)}`; });
    function mostra(d) { nome.textContent = `${t(FORMAS[d.forma])} #${num(x.h)}`; sub.textContent = t('{m} · grau {g}', { m: t(METAIS[d.metal]), g: grauDe(d.forca) }); ficha.style.setProperty('--metal', CORES[d.metal]); ficha.style.setProperty('--luz', `rgb(${d.cor.join()})`); }
  }
  let visto = '';
  /** Só refaz a ficha quando a situação da peça muda: quem está digitando um preço não perde o texto a cada bloco. */
  function pinta(forca = false) {
    if (!vivo) return; const eu = M.minhas(), venda = M.vitrine(), itens = aba === 'minhas' ? eu : venda;
    for (const [b, k, nome, n] of [[abaMinhas, 'minhas', 'Minhas', eu.length], [abaVenda, 'venda', 'À venda', venda.length]]) { b.textContent = `${t(nome)} ${n ? num(n) : ''}`.trim(); b.classList.toggle('on', aba === k); b.setAttribute('aria-selected', String(aba === k)); }
    const x = aberta === null ? null : itens.find((i) => i.h === aberta); if (aberta !== null && !x) { aberta = null; } casa.hidden = !!x; ficha.hidden = !x;
    if (x) { const k = JSON.stringify([aba, x.h, x.fase, x.preco, x.valor, x.novo]); if (forca || k !== visto) { visto = k; abre(x); } return; }
    visto = ''; lista.replaceChildren(...itens.map(cartao)); vazio.hidden = itens.length > 0; vazio.textContent = aba === 'minhas' ? t('Quando você achar um bloco ou comprar uma peça, ela aparece aqui.') : t('Nenhuma Blokita à venda agora.');
  }
  const ouve = () => pinta(); addEventListener('blokun:blokitas', ouve); cleanup.add(() => removeEventListener('blokun:blokitas', ouve)); pinta(); return { element: raiz, pinta, abrir: (k, n) => { aba = k; aberta = n; pinta(); } };
}
