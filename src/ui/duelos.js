// Aba Duelos da Carteira: lançar um desafio, aceitar o de outra pessoa, abrir a jogada e ver o resultado, tudo com os cards.
// As regras são de src/monolito/donos.js e src/bluncard/regras.js; aqui só se mostra e se pede a senha.
import { ATAQUE, DEFESA, REVERTE, forca, grau, julga } from '../bluncard/regras.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { formatPaymentAmount, parsePaymentInput } from './payment-locale.js';
import { materialIcon } from './material-icon.js';
import { FORMAS, grauDe, miniatura, num } from './card-blokita.js';

const blun = (v) => `${formatPaymentAmount(v)} BLUN`, MODOS = () => [[ATAQUE, t('Ataque')], [DEFESA, t('Defesa')], [REVERTE, t('Reverte')]];
const tempo = (n) => (n <= 5 ? t('cerca de {n} min', { n: Math.max(1, n) * 10 }) : t('cerca de {n} h', { n: Math.max(1, Math.round(n / 6)) }));
const cartasTxt = (n) => (n === 1 ? t('1 carta') : t('{n} cartas', { n }));
const vale = (q) => (q.tipo === 'carta' ? t('Valendo cartas') : t('Valendo {v}', { v: blun(q.aposta) }));

/** Quem levou a melhor: 1 fui eu, -1 foi o rival, 0 empate. */
const venci = (q) => { if (q.como === 'empate') return 0; if (q.deve) return q.deve.quem === q.eu ? -1 : 1; return Math.sign((q.perdidas?.[1 - q.eu]?.length ?? 0) - (q.perdidas?.[q.eu]?.length ?? 0)); };
/** O fim do duelo em uma frase. Valendo cartas, cada coluna decide a sua: dá para vencer e ainda entregar uma, e o empate pode trocar cartas. */
export function fraseDoFim(q) {
  if (q.como === 'ninguém aceitou') return t('Ninguém aceitou. Suas cartas estão livres.'); if (q.como === 'ninguém abriu') return t('Ninguém abriu a jogada. Nada mudou de mão.'); const v = venci(q), foi = q.perdidas?.[q.eu]?.length ?? 0, veio = q.perdidas?.[1 - q.eu]?.length ?? 0;
  if (q.tipo === 'blun' && q.deve && q.como === 'pago') return v > 0 ? t('Você venceu e recebeu {v}.', { v: blun(q.deve.valor) }) : t('Você perdeu e pagou {v}.', { v: blun(q.deve.valor) });
  if (!foi && !veio) return t('Empate. Nada mudou de mão.'); const a = cartasTxt(veio), b = cartasTxt(foi);
  if (!v) return t('Empate: você levou {a} e entregou {b}.', { a, b }); if (v > 0) return foi ? t('Você venceu: levou {a} e entregou {b}.', { a, b }) : t('Você venceu e levou {n}.', { n: a }); return veio ? t('Você perdeu: entregou {b} e levou {a}.', { a, b }) : t('Você perdeu {n}.', { n: b });
}
/** A força que decidiu a coluna, com as mesmas casas da regra. */
export function placarDe(c) { return `${num(forca(c))}×`; }

/** M: Mercado. dadosDe(altura): dados do card. arte: desenhista. */
export function duelosPanel({ M, arte, dadosDe, autoriza, vivo }) {
  const raiz = h('div', { class: 'duelos', hidden: true }); let tela = null, foco = null, chave = '', ocupado = false, recado = '';
  const dese = new Map();
  /** Um card pequeno: aparece com a forma no escuro e ganha o 3D quando fica pronto. */
  function carta(alt, classe = '') {
    const c = h('canvas', { class: `du-carta ${classe}`.trim(), width: 600, height: 840, role: 'img', 'aria-label': `#${num(alt)}` });
    void dadosDe(alt).then(async (d) => { c.setAttribute('aria-label', `${t(FORMAS[d.forma])} #${num(alt)}, ${t('Força')} ${grauDe(d.forca)}`); await miniatura(c, d, dese.get(d.hash) ?? null); c.classList.add('pronta'); if (dese.has(d.hash)) return; const { img } = await arte.peca(d.hash, d.forca, 360); if (vivo() && img) { dese.set(d.hash, img); await miniatura(c, d, img); } }).catch(() => {}); return c;
  }
  const linhas = (l) => h('dl', {}, l.map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
  /** Botão que pede a senha e envia. Devolve [aviso, botão]. */
  function acao(texto, titulo, faz, { classe = 'cta', pode = () => true, depois = () => {} } = {}) {
    const aviso = h('p', { class: 'blokita-recado', role: 'status' }, recado), b = h('button', { type: 'button', class: classe, disabled: ocupado || !pode(), onclick: async (e) => {
      e.stopPropagation(); if (ocupado || !vivo() || !pode()) return; ocupado = true; b.disabled = true; recado = aviso.textContent = '';
      try { if (!await autoriza(titulo()) || !vivo()) return; aviso.textContent = t('Assinando…'); await faz(); depois(); } catch (x) { recado = aviso.textContent = t(x.message || 'Não foi possível enviar.'); } finally { ocupado = false; if (vivo()) pinta(true); } } }, texto);
    b.vale = () => { b.disabled = ocupado || !pode(); }; return [aviso, b];
  }

  // ---------- a tela cheia
  function fecha() { if (!tela) return; tela.remove(); tela = null; chave = ''; foco?.isConnected && foco.focus({ preventScroll: true }); }
  function abre(titulo, corpo, pe) {
    if (!tela) { foco = document.activeElement; tela = h('section', { class: 'du', role: 'dialog', 'aria-modal': 'true', onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); fecha(); } } }); document.body.append(tela); }
    tela.setAttribute('aria-label', titulo); const x = h('button', { type: 'button', class: 'vt-fechar', 'aria-label': t('Fechar'), onclick: fecha }, materialIcon('close', 22)), meio = tela.querySelector('.du-meio')?.scrollTop ?? 0, tira = tela.querySelector('.du-mao')?.scrollLeft ?? 0;
    tela.replaceChildren(h('header', {}, h('h3', {}, titulo), x), h('div', { class: 'du-meio' }, h('div', { class: 'du-largo' }, corpo)), h('footer', {}, h('div', { class: 'du-largo blokita-acao' }, pe))); tela.querySelector('.du-meio').scrollTop = meio; const m = tela.querySelector('.du-mao'); if (m) m.scrollLeft = tira; if (!tela.contains(document.activeElement)) x.focus({ preventScroll: true });
  }

  // ---------- montar a jogada: vale para lançar e para aceitar
  function montar(q = null) {
    const prontas = () => M.mao().filter((c) => c.estado === 'pronta'), s = { tipo: q?.tipo ?? 'carta', n: q?.cartas ?? Math.min(3, prontas().length), jogada: [], extra: [], valor: '', ciente: false }; recado = '';
    const dono = () => (s.jogada[0] ? prontas().find((c) => c.h === s.jogada[0].h)?.dono : null), aposta = () => { if (q) return q.aposta; if (s.tipo === 'carta') return 0; try { const v = parsePaymentInput(s.valor, { internet: true }); return Number.isSafeInteger(v) && v >= s.n * 1e6 ? v : null; } catch { return null; } };
    const pode = () => s.jogada.length === s.n && s.ciente && aposta() !== null;
    const toca = (alt) => { const i = s.jogada.findIndex((j) => j.h === alt), k = s.extra.indexOf(alt); if (i >= 0) s.jogada.splice(i, 1); else if (k >= 0) s.extra.splice(k, 1); else if (s.jogada.length < s.n) s.jogada.push({ h: alt, p: ATAQUE }); else if (s.n + s.extra.length < 5) s.extra.push(alt); desenha(); };
    const casa = (i) => { const j = s.jogada[i]; if (!j) return h('div', { class: 'du-casa vazia' }, h('span', {}, num(i + 1))); return h('div', { class: 'du-casa' }, h('button', { type: 'button', class: 'du-pega', 'aria-label': t('Tirar a carta {n}', { n: num(j.h) }), onclick: () => toca(j.h) }, carta(j.h)), h('div', { class: 'du-modos', role: 'group' }, MODOS().map(([p, nome]) => h('button', { type: 'button', class: `m${p}`, 'aria-pressed': String(j.p === p), onclick: () => { if (p === REVERTE) for (const x of s.jogada) if (x.p === REVERTE) x.p = ATAQUE; j.p = p; desenha(); } }, nome)))); };
    const escolhe = (l, atual, muda) => h('div', { class: 'du-escolhe', role: 'group' }, l.map(([v, nome, livre = true]) => h('button', { type: 'button', disabled: !livre, 'aria-pressed': String(v === atual), onclick: () => { muda(v); desenha(); } }, nome)));
    let botao = null;
    function desenha() {
      const mao = prontas(), d = dono(); s.jogada = s.jogada.filter((j) => mao.some((c) => c.h === j.h)); s.extra = s.extra.filter((x) => mao.some((c) => c.h === x)); const usa = new Set([...s.jogada.map((j) => j.h), ...s.extra]), v = aposta();
      const campo = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: s.valor, 'aria-label': t('Aposta em BLUN'), oninput: (e) => { s.valor = e.target.value; botao.vale(); resumo.replaceChildren(...contas()); } });
      const contas = () => { const a = aposta(); return [linhas([[t('Se vencer'), s.tipo === 'carta' ? t('leva as cartas que vencer') : a ? t('recebe até {v}', { v: blun(a) }) : '…'], [t('Se perder'), s.tipo === 'carta' ? t('entrega as cartas vencidas') : a ? t('paga até {v}', { v: blun(a) }) : '…'], [t('Taxa da rede'), blun(M.taxa)], [t('Taxa da Blokun'), t('Zero')]]), s.tipo === 'blun' && a === null && s.valor ? h('p', { class: 'blokita-recado' }, t('A aposta mínima é 0,01 BLUN por carta')) : '']; }, resumo = h('div', { class: 'blokita-acao' }); resumo.append(...contas());
      const caixa = h('input', { type: 'checkbox', checked: s.ciente, onchange: (e) => { s.ciente = e.target.checked; botao.vale(); } }); caixa.checked = s.ciente;
      const [aviso, b] = acao(q ? t('Aceitar o duelo') : t('Lançar o desafio'), () => (s.tipo === 'carta' ? t('Duelo com {n} valendo cartas', { n: cartasTxt(s.n) }) : t('Duelo com {n} valendo {v}', { n: cartasTxt(s.n), v: blun(v ?? 0) })), () => { const jogada = s.jogada.map((j) => [j.h, j.p]), mesa = [...usa]; return q ? M.aceitar(q, jogada, mesa) : M.desafiar({ tipo: s.tipo, cartas: s.n, aposta: aposta() }, jogada, mesa); }, { pode, depois: () => { fecha(); } }); botao = b;
      abre(q ? t('Aceitar o duelo') : t('Novo desafio'), [
        q ? h('section', {}, h('h4', {}, `${cartasTxt(q.cartas)} · ${vale(q)}`), h('p', {}, q.mesa.length > q.cartas ? t('O rival pôs {a} cartas na mesa e vai usar {b}. A ordem e a jogada ficam fechadas até o fim.', { a: q.mesa.length, b: q.cartas }) : t('Estas são as cartas do rival. A ordem e a jogada ficam fechadas até o fim.')), h('div', { class: 'du-fila' }, q.mesa.map((x) => carta(x))))
          : h('section', { class: 'du-termos' }, h('div', {}, h('h4', {}, t('O que está em jogo')), escolhe([['carta', t('Cartas')], ['blun', 'BLUN']], s.tipo, (x) => { s.tipo = x; })), h('div', {}, h('h4', {}, t('Cartas de cada um')), escolhe([1, 2, 3, 4, 5].map((n) => [n, num(n), n <= mao.length]), s.n, (n) => { s.n = n; s.jogada = s.jogada.slice(0, n); s.extra = []; })), s.tipo === 'blun' ? h('label', { class: 'blokita-preco' }, h('span', {}, t('Aposta de cada um')), h('div', {}, campo, 'BLUN')) : ''),
        h('section', {}, h('h4', {}, t('A sua jogada')), h('div', { class: `du-casas n${s.n}` }, Array.from({ length: s.n }, (_, i) => casa(i)))),
        h('section', {}, h('h4', {}, t('Suas cartas prontas')), !q && s.jogada.length === s.n && s.n < 5 && mao.length > s.n ? h('p', {}, t('Toque em mais cartas para pô-las na mesa só para esconder a sua escolha. Se você não abrir a jogada, perde as mais fortes da mesa.')) : '', h('div', { class: 'du-mao', tabindex: '-1' }, mao.map((c) => h('button', { type: 'button', class: `du-pega${usa.has(c.h) ? ' usada' : ''}`, 'aria-pressed': String(usa.has(c.h)), disabled: !usa.has(c.h) && !!d && c.dono !== d, onclick: () => toca(c.h) }, carta(c.h), h('span', {}, s.extra.includes(c.h) ? t('Só na mesa') : usa.has(c.h) ? t('Na jogada') : ''))))),
        h('ul', { class: 'du-regras' }, h('li', {}, h('b', {}, t('Ataque')), t('A carta mais forte vence.')), h('li', {}, h('b', {}, t('Defesa')), t('Dobra a força, mas só segura: não vence.')), h('li', {}, h('b', {}, t('Reverte')), t('Uma por duelo. Contra um ataque, a mais fraca vence.'))),
        h('section', { class: 'du-fecho' }, resumo, h('label', { class: 'blokita-ciente' }, caixa, h('span', {}, s.tipo === 'carta' ? t('Entendo que o duelo é definitivo e que preciso voltar para abrir a minha jogada em até 12 horas depois do aceite. Sem isso, perco como se perdesse todas as cartas.') : t('Entendo que o duelo é definitivo, que preciso voltar para abrir a minha jogada em até 12 horas depois do aceite e que, se eu perder e não pagar, perco as cartas. BLUN não tem cotação.')))),
      ], [aviso, b]);
    }
    chave = 'montar'; desenha();
  }

  // ---------- um duelo meu
  const situacao = (q) => ({ enviando: () => t('Enviando…'), aberto: () => t('Esperando alguém aceitar. Vence em {q}.', { q: tempo(q.faltam) }), confirmando: () => q.valor ? t('Você perdeu. Dá para pagar {v} em cerca de 30 min, quando a rede confirmar.', { v: blun(q.valor) }) : t('Confirmando na rede. Leva cerca de 30 min.'), troco: () => q.valor ? t('Você perdeu. O seu troco ainda está confirmando: dá para pagar {v} em {q}.', { v: blun(q.valor), q: tempo(q.faltam) }) : t('O seu troco ainda está confirmando. Dá para continuar em {q}.', { q: tempo(q.faltam) }), abrir: () => t('Sua vez: abra a jogada. Prazo: {q}.', { q: tempo(q.faltam) }), esperando: () => t('Esperando o rival abrir a jogada: {q}.', { q: tempo(q.faltam) }), pagar: () => t('Você perdeu. Pague {v}. Prazo: {q}.', { v: blun(q.valor), q: tempo(q.faltam) }), receber: () => t('Você venceu. O rival tem {q} para pagar {v}.', { v: blun(q.valor), q: tempo(q.faltam) }),
    fim: () => fraseDoFim(q) })[q.fase]();
  function ver(q) {
    const meu = q.jogadas?.[q.eu], dele = q.jogadas?.[1 - q.eu], aberto = Array.isArray(meu) && Array.isArray(dele); let corpo;
    if (aberto) {
      const lados = [meu, dele].map((j) => j.map(([x, p]) => ({ h: x, p, g: grau(q.graus.get(x)) }))), r = julga(lados), nome = Object.fromEntries(MODOS());
      corpo = [h('div', { class: 'du-placar' }, h('span', {}, t('Você')), h('b', {}, `${r.placar[0]} × ${r.placar[1]}`), h('span', {}, t('Rival'))), h('div', { class: `du-mesa n${q.cartas}` }, r.colunas.map((c, i) => h('div', { class: 'du-coluna' }, [1, 0].map((k) => h('figure', { class: `${c.perde === k ? 'perde' : c.perde === 1 - k ? 'vence' : 'igual'} m${lados[k][i].p}` }, carta(lados[k][i].h), h('figcaption', {}, h('span', {}, nome[lados[k][i].p]), h('b', {}, placarDe(lados[k][i])))))))) ];
    } else corpo = q.mesa ? [[t('Suas cartas na mesa'), q.mesa[q.eu]], [t('Cartas do rival'), q.mesa[1 - q.eu]]].filter(([, l]) => l).map(([a, l]) => h('section', {}, h('h4', {}, a), h('div', { class: 'du-fila' }, l.map((x) => carta(x))))) : [];
    const pe = [h('p', { class: 'du-diz', role: 'status' }, situacao(q))];
    if (q.fase === 'abrir') pe.push(h('p', {}, t('A sua jogada está guardada nesta carteira. Abrir custa só a taxa da rede, {v}.', { v: blun(M.taxa) })), ...acao(t('Abrir a minha jogada'), () => t('Abrir a minha jogada'), () => M.abrir(q.id)));
    if (q.fase === 'pagar') pe.push(h('p', {}, t('Sem o pagamento, as cartas que você jogou passam para o rival.')), ...acao(t('Pagar {v}', { v: blun(q.valor) }), () => t('Enviar {amount} BLUN', { amount: formatPaymentAmount(q.valor) }), () => M.pagar(q.id)));
    chave = q.id; abre(`${cartasTxt(q.cartas)} · ${vale(q)}`, corpo, pe); tela.classList.toggle('resultado', aberto); tela.classList.toggle('venceu', aberto && q.fase !== 'pagar' && venci(q) > 0);
  }

  // ---------- a aba
  const linha = (cartas, titulo, texto, aoTocar, chama = false) => h('button', { type: 'button', class: `du-linha${chama ? ' chama' : ''}`, onclick: aoTocar }, h('span', { class: 'du-monte' }, cartas.slice(0, 5).map((x) => carta(x))), h('span', { class: 'du-texto' }, h('b', {}, titulo), h('small', {}, texto)));
  let visto = '';
  function pinta(forcar = false) {
    const mao = M.mao(), meus = M.meusDuelos(), outros = M.desafios(), k = JSON.stringify([mao, meus.map((q) => [q.id, q.fase, q.faltam, q.valor]), outros.map((q) => [q.id, q.faltam]), ocupado]); if (!forcar && k === visto) return; visto = k;
    const prontas = mao.filter((c) => c.estado === 'pronta'), falta = mao.filter((c) => c.estado !== 'pronta');
    raiz.replaceChildren(...[
      prontas.length ? h('button', { type: 'button', class: 'cta', onclick: () => { recado = ''; montar(); } }, t('Lançar um desafio')) : h('p', { class: 'blokitas-vazio' }, mao.length ? t('Prepare pelo menos uma carta para duelar.') : t('Para duelar é preciso ter uma Blokita livre.')),
      meus.length && h('section', {}, h('h4', {}, t('Meus duelos')), meus.map((q) => linha(q.mesa?.[q.eu] ?? [], `${cartasTxt(q.cartas)} · ${vale(q)}`, situacao(q), () => { recado = ''; ver(q); }, ['abrir', 'pagar'].includes(q.fase)))),
      h('section', {}, h('h4', {}, t('Desafios abertos')), outros.length ? outros.map((q) => linha(q.mesa, `${cartasTxt(q.cartas)} · ${vale(q)}`, prontas.length >= q.cartas ? t('Prazo para aceitar: {q}', { q: tempo(q.faltam) }) : t('Você precisa de {n} prontas', { n: cartasTxt(q.cartas) }), () => { if (M.mao().filter((c) => c.estado === 'pronta').length >= q.cartas) montar(q); })) : h('p', {}, t('Nenhum desafio aberto agora. Lance o primeiro.'))),
      falta.length && h('section', {}, h('h4', {}, t('Preparar cartas')), h('p', {}, t('Uma vez por carta, antes do primeiro duelo. Custa a taxa da rede, {v}, e leva cerca de 2 h.', { v: blun(M.taxa) })), falta.map((c) => h('div', { class: 'du-linha' }, h('span', { class: 'du-monte' }, carta(c.h)), h('span', { class: 'du-texto' }, h('b', {}, `#${num(c.h)}`), h('small', {}, c.estado === 'preparando' ? t('Pronta em {q}', { q: tempo(c.faltam) }) : c.estado === 'falta' ? t('Ainda não preparada') : c.faltam ? t('O saldo deste endereço ainda está confirmando: {q}', { q: tempo(c.faltam) }) : t('Falta saldo no endereço que achou esta carta'))), c.estado === 'falta' ? acao(t('Preparar'), () => t('Preparar a Blokita #{n} para o duelo', { n: num(c.h) }), () => M.preparar(c.h), { classe: 'link' })[1] : '')), recado && !tela ? h('p', { class: 'blokita-recado', role: 'status' }, recado) : ''),
    ].filter(Boolean));
    if (tela && chave !== 'montar') { const q = meus.find((x) => x.id === chave); if (q) ver(q); else fecha(); }
  }
  return { element: raiz, pinta, fecha: () => { fecha(); for (const q of dese.values()) q.close?.(); dese.clear(); } };
}
