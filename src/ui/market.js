// Blokun — Mercado P2P: livro de ofertas de compra e venda de BLUN entre pessoas.
// O Blokun só mostra anúncios assinados. Não guarda dinheiro, não intermedia e não garante negócios.
import { language, t } from './i18n.js';
import { h } from './dom.js';
import { languagePicker } from './language-picker.js';
import { MOEDAS, montarOferta, livro, linkContato, parseDecimal, casasPreco } from '../market/ofertas.js';
import { buscarOfertas, publicarOferta, cancelarOferta, pubkeyDe, RELAYS_MERCADO } from '../market/rede.js';

const MINHAS = 'blokun.mercado.minhas';
const RECARGA_MS = 60_000;
const ESPERA_PUBLICAR_MS = 20_000;

function moedaInicial() {
  try { const salva = localStorage.getItem('blokun.mercado.moeda'); if (MOEDAS.includes(salva)) return salva; } catch { /* sem armazenamento */ }
  return language() === 'pt-BR' ? 'BRL' : 'USDT';
}

export function precoTexto(preco, moeda) {
  const v = Number(preco);
  if (['BRL', 'USD', 'EUR'].includes(moeda)) {
    return new Intl.NumberFormat(language(), { style: 'currency', currency: moeda, minimumFractionDigits: 2, maximumFractionDigits: casasPreco(moeda) }).format(v);
  }
  return `${v.toLocaleString(language(), { maximumFractionDigits: casasPreco(moeda) })} ${moeda}`;
}
const blun = (x) => `${Number(x).toLocaleString(language(), { maximumFractionDigits: 8 })} BLUN`;
function idade(segundos) {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - segundos);
  if (s < 3600) return t('há {n} min', { n: Math.max(1, Math.floor(s / 60)) });
  if (s < 86400) return t('há {n} h', { n: Math.floor(s / 3600) });
  return t('há {n} d', { n: Math.floor(s / 86400) });
}

/**
 * @param {object} ctx      ctx.net.sk (chave Nostr deste aparelho) permite publicar; sem ela, só leitura.
 * @param {Set<Function>} cleanup
 * @param {{ publico?: boolean }} opcoes
 */
export function marketView(ctx, cleanup, { publico = false } = {}) {
  const sk = ctx?.net?.sk ?? null;
  const eu = sk ? pubkeyDe(sk) : null;
  let moeda = moedaInicial();
  let ofertas = [];
  let carregando = false, deNovo = false, vivo = true, ultimaPublicacao = 0;
  cleanup.add(() => { vivo = false; });

  const root = h('section', { class: 'screen market', 'aria-label': t('Mercado P2P de BLUN') });
  const estado = h('p', { class: 'mk-status', role: 'status', 'aria-live': 'polite' });
  // Resultado de publicar/cancelar: fica visível perto do topo e não é apagado pela atualização do livro.
  const flash = h('p', { class: 'mk-flash', role: 'status', 'aria-live': 'polite', hidden: true });
  let flashTimer = 0;
  function avisar(texto, tipo = 'ok') {
    flash.textContent = texto; flash.dataset.tipo = tipo; flash.hidden = false;
    clearTimeout(flashTimer); flashTimer = setTimeout(() => { flash.hidden = true; }, 12_000);
  }
  cleanup.add(() => clearTimeout(flashTimer));
  const statsHost = h('div', { class: 'mk-stats' });
  const colVenda = h('div', { class: 'mk-col' }), colCompra = h('div', { class: 'mk-col' });
  const moedas = h('div', { class: 'mk-currencies', role: 'radiogroup', 'aria-label': t('Moeda do preço') });
  const formHost = h('div', {});

  const head = h('header', { class: 'mk-head' },
    h('div', {}, h('h1', {}, t('Mercado P2P')),
      h('p', {}, t('Compra e venda de BLUN direto entre pessoas. O Blokun não intermedia, não guarda dinheiro e não garante negócios.'))),
    publico ? languagePicker(() => location.reload()) : null);

  const aviso = h('details', { class: 'mk-safety', open: true },
    h('summary', {}, t('Antes de negociar')),
    h('ul', {},
      h('li', {}, t('Comece com pouco e combine pagamentos em partes pequenas.')),
      h('li', {}, t('Confira na Transparência que o BLUN chegou antes de concluir a sua parte.')),
      h('li', {}, t('Ninguém da equipe Blokun vende moedas, chama no privado ou pede as suas 17 palavras.')),
      h('li', {}, t('Cada oferta vale até 7 dias. Use só o contato mostrado no anúncio.'))));

  const atualizar = h('button', { type: 'button', class: 'mk-btn ghost', onclick: () => void carregar() }, t('Atualizar'));
  const publicar = h('button', { type: 'button', class: 'mk-btn', onclick: () => abrirFormulario() }, t('Publicar oferta'));
  const acoes = h('div', { class: 'mk-actions' }, atualizar,
    sk ? publicar : h('p', { class: 'mk-note' }, publico
      ? [t('Para publicar uma oferta, abra a sua carteira em blokun.org e use o menu › Mercado P2P.'), ' ', h('a', { class: 'tp-link', href: './' }, t('Abrir carteira'))]
      : t('Ative a internet do Blokun para publicar ofertas.')));

  for (const m of MOEDAS) {
    moedas.append(h('button', { type: 'button', role: 'radio', class: 'mk-chip', 'aria-checked': String(m === moeda), onclick: () => {
      moeda = m;
      try { localStorage.setItem('blokun.mercado.moeda', m); } catch { /* sem armazenamento */ }
      for (const b of moedas.children) b.setAttribute('aria-checked', String(b.textContent === m));
      pintar();
    } }, m));
  }

  root.append(head, aviso, h('div', { class: 'mk-bar' }, moedas, acoes), flash, formHost, statsHost,
    h('div', { class: 'mk-book' },
      h('section', { 'aria-label': t('Quem vende BLUN') }, h('h2', { class: 'mk-title sell' }, t('Quem vende BLUN')), colVenda),
      h('section', { 'aria-label': t('Quem compra BLUN') }, h('h2', { class: 'mk-title buy' }, t('Quem compra BLUN')), colCompra)),
    estado, h('p', { class: 'mk-foot' }, t('Ofertas lidas de {n} relays públicos e conferidas neste aparelho (assinatura, campos e prazo).', { n: RELAYS_MERCADO.length })));

  function cartao(o) {
    const minha = eu && o.autor === eu;
    const contato = h('a', { class: 'mk-contact', href: linkContato(o.contato), target: '_blank', rel: 'noopener noreferrer nofollow' },
      o.contato.tipo === 'telegram' ? `Telegram @${o.contato.valor}` : o.contato.tipo === 'x' ? `X @${o.contato.valor}` : o.contato.valor);
    const card = h('article', { class: 'mk-card' + (minha ? ' mine' : '') },
      h('div', { class: 'mk-price' }, h('b', {}, precoTexto(o.preco, o.moeda)), h('span', {}, t('por BLUN'))),
      h('dl', { class: 'mk-kv' },
        h('dt', {}, t('Quantidade')), h('dd', {}, `${blun(o.min)} – ${blun(o.max)}`),
        h('dt', {}, t('Pagamento')), h('dd', {}, o.pagamento),
        o.nota ? [h('dt', {}, t('Observação')), h('dd', {}, o.nota)] : null),
      h('div', { class: 'mk-meta' }, contato,
        h('small', { title: t('Identificador público de quem anunciou') }, `${o.autor.slice(0, 8)} · ${idade(o.criada)}`)));
    if (minha) {
      const cancelar = h('button', { type: 'button', class: 'mk-btn ghost small', onclick: async () => {
        if (!window.confirm(t('Cancelar esta oferta?'))) return;
        cancelar.disabled = true;
        const r = await cancelarOferta(sk, o.id, o.lado).catch(() => ({ aceitos: 0 }));
        if (!vivo) return;
        if (r.aceitos > 0) { ofertas = ofertas.filter((x) => !(x.autor === o.autor && x.id === o.id)); pintar(); avisar(t('Oferta cancelada.')); void carregar(); }
        else { cancelar.disabled = false; avisar(t('Não foi possível cancelar agora. Tente de novo em instantes.'), 'erro'); }
      } }, t('Cancelar oferta'));
      card.append(h('div', { class: 'mk-mine' }, h('span', {}, t('Sua oferta')), cancelar));
    }
    return card;
  }

  function pintar() {
    const venda = livro(ofertas, 'vender', moeda), compra = livro(ofertas, 'comprar', moeda);
    const vazio = (txt) => h('p', { class: 'mk-empty' }, txt);
    colVenda.replaceChildren(...(venda.length ? venda.map(cartao) : [vazio(t('Nenhuma oferta de venda em {moeda}.', { moeda }))]));
    colCompra.replaceChildren(...(compra.length ? compra.map(cartao) : [vazio(t('Nenhuma oferta de compra em {moeda}.', { moeda }))]));
    const cell = (v, label) => h('div', { class: 'tp-stat' }, h('b', {}, v), h('span', {}, label));
    statsHost.replaceChildren(h('div', { class: 'tp-stats mk-stats-grid' },
      cell(venda[0] ? precoTexto(venda[0].preco, moeda) : '—', t('menor preço de venda')),
      cell(compra[0] ? precoTexto(compra[0].preco, moeda) : '—', t('maior preço de compra')),
      cell(String(venda.length + compra.length), t('ofertas em {moeda}', { moeda })),
      cell(String(ofertas.length), t('ofertas em todas as moedas'))));
  }

  async function carregar() {
    if (!vivo) return;
    if (carregando) { deNovo = true; return; } // uma busca já está em andamento: repete logo depois dela
    carregando = true;
    atualizar.disabled = true;
    estado.textContent = t('Buscando ofertas…');
    try {
      const r = await buscarOfertas();
      if (!vivo) return;
      ofertas = r.ofertas;
      estado.textContent = r.relaysOk ? t('Atualizado às {hora} · {n} de {total} relays responderam.', { hora: new Date().toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit' }), n: r.relaysOk, total: RELAYS_MERCADO.length })
        : t('Nenhum relay respondeu. Confira a internet e toque em Atualizar.');
      pintar();
    } catch {
      if (vivo) estado.textContent = t('Nenhum relay respondeu. Confira a internet e toque em Atualizar.');
    } finally {
      carregando = false; atualizar.disabled = false;
      if (deNovo && vivo) { deNovo = false; void carregar(); }
    }
  }

  function abrirFormulario() {
    if (formHost.firstChild) { formHost.replaceChildren(); return; }
    const campo = (label, input, dica) => h('label', { class: 'mk-field' }, h('span', {}, label), input, dica ? h('small', {}, dica) : null);
    const lado = h('select', {}, h('option', { value: 'vender' }, t('Quero vender BLUN')), h('option', { value: 'comprar' }, t('Quero comprar BLUN')));
    const moedaSel = h('select', {}, ...MOEDAS.map((m) => h('option', { value: m, selected: m === moeda }, m)));
    const preco = h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '0,35' });
    const min = h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '10' });
    const max = h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '1000' });
    const pagamento = h('input', { maxlength: 60, autocomplete: 'off', placeholder: t('Ex.: Pix, USDT (TRC-20)') });
    const contatoTipo = h('select', {}, h('option', { value: 'telegram' }, 'Telegram'), h('option', { value: 'x' }, 'X'), h('option', { value: 'email' }, t('E-mail')));
    const contato = h('input', { maxlength: 64, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: '@usuario' });
    const nota = h('textarea', { maxlength: 140, rows: 2, placeholder: t('Opcional · até 140 letras') });
    const ciente = h('input', { type: 'checkbox' });
    const erro = h('p', { class: 'mk-error', role: 'alert' });
    const enviar = h('button', { type: 'submit', class: 'mk-btn' }, t('Publicar'));
    const form = h('form', { class: 'mk-form', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      erro.textContent = '';
      const r = montarOferta({ lado: lado.value, moeda: moedaSel.value, preco: preco.value, min: min.value, max: max.value, pagamento: pagamento.value, contatoTipo: contatoTipo.value, contato: contato.value, nota: nota.value });
      if (r.erro) { erro.textContent = t(r.erro); return; }
      if (!ciente.checked) { erro.textContent = t('Confirme que entendeu que o Blokun não intermedia o negócio.'); return; }
      const minhas = ofertas.filter((o) => o.autor === eu).length;
      if (minhas >= 3) { erro.textContent = t('Você já tem 3 ofertas ativas. Cancele uma antes de publicar outra.'); return; }
      const espera = ultimaPublicacao + ESPERA_PUBLICAR_MS - Date.now();
      if (espera > 0) { erro.textContent = t('Aguarde {s} s para publicar de novo.', { s: Math.ceil(espera / 1000) }); return; }
      enviar.disabled = true;
      enviar.textContent = t('Publicando…');
      try {
        const p = await publicarOferta(sk, r.oferta);
        if (!vivo) return;
        if (p.aceitos > 0) {
          ultimaPublicacao = Date.now();
          try { const l = JSON.parse(localStorage.getItem(MINHAS) || '[]'); l.unshift({ id: p.id, lado: r.oferta.lado, em: Date.now() }); localStorage.setItem(MINHAS, JSON.stringify(l.slice(0, 20))); } catch { /* opcional */ }
          formHost.replaceChildren();
          avisar(t('Oferta publicada em {n} de {total} relays. Ela vale por 7 dias.', { n: p.aceitos, total: RELAYS_MERCADO.length }));
          await carregar();
        } else {
          erro.textContent = t('Nenhum relay aceitou a oferta agora. Nada foi publicado. Tente de novo em instantes.');
        }
      } catch {
        erro.textContent = t('Nenhum relay aceitou a oferta agora. Nada foi publicado. Tente de novo em instantes.');
      } finally { enviar.disabled = false; enviar.textContent = t('Publicar'); }
    } },
      h('div', { class: 'mk-grid' },
        campo(t('Tipo'), lado), campo(t('Moeda do preço'), moedaSel),
        campo(t('Preço por 1 BLUN'), preco),
        campo(t('Mínimo por negócio (BLUN)'), min), campo(t('Máximo por negócio (BLUN)'), max),
        campo(t('Formas de pagamento'), pagamento),
        campo(t('Contato'), h('div', { class: 'mk-contact-row' }, contatoTipo, contato), t('Só @usuário do Telegram ou do X, ou um e-mail. Fica público.')),
        campo(t('Observação'), nota)),
      h('label', { class: 'mk-check' }, ciente, h('span', {}, t('Entendi: o Blokun não intermedia, não guarda dinheiro e não garante este negócio.'))),
      erro, h('div', { class: 'mk-actions' }, enviar, h('button', { type: 'button', class: 'mk-btn ghost', onclick: () => formHost.replaceChildren() }, t('Fechar'))));
    formHost.replaceChildren(form);
    preco.focus();
  }

  pintar();
  void carregar();
  const timer = setInterval(() => { if (!document.hidden) void carregar(); }, RECARGA_MS);
  cleanup.add(() => clearInterval(timer));
  return root;
}

export { parseDecimal };
