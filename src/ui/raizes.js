// Endereço Raiz nas telas: mantém a raiz da carteira pronta, procura as antigas depois de restaurar as 17 palavras e
// acompanha as moedas presas. Só faz alguma coisa com a proposta ativa na cadeia (docs/ENDERECO-RAIZ.md).
import { toHex } from '../core/bytes.js';
import { t } from './i18n.js';
import { formatPaymentAmount } from './payment-locale.js';
import { h } from './dom.js';

/**
 * Liga o cuidado em segundo plano e devolve ctx.raizes = { fase, fracao, raiz, busca }. fase: null, 'procurando' ou 'criando'.
 * busca: percentual da procura por ganhos da pool depois de restaurar as 17 palavras; a carteira já funciona enquanto isso.
 * raiz: a que recebe agora, ou null (a tela usa um endereço de uso único, como sempre).
 */
export function cuidarDasRaizes(ctx, { isActive, intervalo = 1_500 }) {
  const { chain, wallet } = ctx;
  const estado = ctx.raizes = { fase: null, fracao: 0, raiz: null, erro: null, pool: null, busca: null, conferindo: false };
  let rodando = false, denovo = false, timer = null, reconferir = null, parado = false, dono = null;
  wallet.buscarOrfas = (pedidos) => ctx.net.buscarOrfas(pedidos);
  const mudar = (novo) => {
    const antes = `${estado.fase}:${Math.floor(estado.fracao * 100)}:${estado.raiz?.addr}`;
    Object.assign(estado, novo);
    if (antes !== `${estado.fase}:${Math.floor(estado.fracao * 100)}:${estado.raiz?.addr}`) dispatchEvent(new Event('blokun:balance'));
  };
  const pode = () => !parado && isActive() && wallet.ready && !wallet.locked;

  async function rodada() {
    timer = null;
    if (dono !== wallet.state) { dono = wallet.state; mudar({ fase: null, fracao: 0, raiz: null }); estado.busca = null; estado.conferindo = false; }
    if (!pode() || !chain.net.raiz || !ctx.walletChainCaughtUp()) return;
    if (chain.estadoRaiz().estado !== 'ativa') { mudar({ fase: null, raiz: null }); return; }
    if (rodando) { denovo = true; return; }
    rodando = true;
    try {
      await wallet.sincronizarRaizes(chain);
      if (wallet.procurandoComum) {
        mudar({ fase: 'procurando', fracao: 0 });
        await wallet.recuperarRaizes(chain, { etapa: 'comum', onProgress: ({ fracao }) => mudar({ fase: 'procurando', fracao }) });
      }
      estado.conferindo = wallet.conferindoHistorico;
      const raiz = await wallet.garantirRaiz(chain, { onProgress: (fracao) => mudar({ fase: 'criando', fracao }) });
      mudar({ fase: null, fracao: 0, raiz, erro: null });
      // Envio assinado que saiu da fila (relay fora, reorganização): volta com os mesmos bytes.
      if (wallet.balance(chain).aguardando) for (const { txidHex } of wallet.state.sent ?? []) {
        if (chain.txLoc.has(txidHex) || chain.mempool.has(txidHex)) continue;
        const bytes = wallet.sentTx(txidHex);
        if (bytes) await chain.addTx(bytes);
      }
      dispatchEvent(new Event('blokun:balance'));
    } catch (error) {
      if (pode()) { console.warn('[Blokun] Endereço fixo:', error.message); mudar({ fase: null, erro: error.message }); }
    } finally {
      rodando = false;
      clearTimeout(reconferir);
      if (wallet.conferindoHistorico && !parado) reconferir = setTimeout(agendar, 31_000);
      if (denovo) { denovo = false; agendar(); }
    }
  }

  // As raízes da pool levam minutos: andam sozinhas, sem segurar a rodada acima. Só para quem minera.
  let naPool = false;
  async function buscarNaPool() {
    if (naPool || !pode() || !chain.net.raiz || !wallet.procurandoRaizes || wallet.procurandoComum || !ctx.walletChainCaughtUp()) return;
    naPool = true;
    const mostrar = (busca) => { if (busca !== estado.busca) { estado.busca = busca; dispatchEvent(new Event('blokun:balance')); } };
    try {
      mostrar(0);
      await wallet.recuperarRaizes(chain, { onProgress: ({ fracao }) => mostrar(Math.floor(fracao * 100)), aoAchar: () => dispatchEvent(new Event('blokun:balance')) });
    } catch (error) { if (pode()) console.warn('[Blokun] Ganhos da pool:', error.message); }
    finally { naPool = false; mostrar(null); }
  }
  const minera = () => !!wallet.state.pcMiningAddresses?.length || !!ctx.pool;
  async function rodadaDaPool() {
    if (naPool || !pode() || !chain.net.raiz || !minera() || wallet.procurandoRaizes || !ctx.walletChainCaughtUp()) return;
    naPool = true;
    const mostrar = (pool) => { if (JSON.stringify(pool) !== JSON.stringify(estado.pool)) { estado.pool = pool; dispatchEvent(new Event('blokun:balance')); } };
    try {
      await wallet.garantirRaizesDaPool(chain, { onProgress: ({ numero, fracao }) => mostrar({ numero, percent: Math.floor(fracao * 100) }) });
    } catch (error) { if (pode()) console.warn('[Blokun] Endereço fixo da pool:', error.message); }
    finally { naPool = false; mostrar(null); }
  }
  // Carteira do projeto restaurada pelas 17 palavras: refaz os endereços fixos da taxa já publicados. Nas outras, uma
  // conta rápida por endereço mostra que não são dela, e acabou.
  let taxaVista = null;
  async function rodadaDaTaxa() {
    if (naPool || !pode() || taxaVista === wallet.state || !ctx.walletChainCaughtUp()) return;
    // A busca pelos ganhos da pool vem antes, mas só existe com a proposta ativa: até lá, não segura esta.
    if (wallet.procurandoRaizes && chain.net.raiz && chain.estadoRaiz().estado === 'ativa') return;
    naPool = true;
    const dona = wallet.state, mostrar = (busca) => { if (busca !== estado.busca) { estado.busca = busca; dispatchEvent(new Event('blokun:balance')); } };
    try {
      await wallet.recuperarRaizesDaTaxa(chain, { onProgress: ({ numero, total, fracao }) => mostrar(Math.floor((numero - 1 + fracao) / total * 100)) });
      taxaVista = dona;
    } catch (error) { if (pode()) console.warn('[Blokun] Endereço fixo da taxa:', error.message); }
    finally { naPool = false; mostrar(null); }
  }
  function agendar() { if (timer === null && !parado) timer = setTimeout(() => { void rodada().then(buscarNaPool).then(rodadaDaPool).then(rodadaDaTaxa); }, intervalo); }

  const desligar = chain.onChange(agendar);
  addEventListener('blokun:net', agendar);
  agendar();
  return () => { parado = true; clearTimeout(timer); clearTimeout(reconferir); desligar(); removeEventListener('blokun:net', agendar); };
}

/** Andamento das raízes da pool para quem minera: criando, ou prontas e ainda fora do último arquivo baixado. */
export function avisoDaPool(ctx) {
  const p = ctx.raizes?.pool, { wallet } = ctx;
  if (wallet.locked) return { texto: '', pronto: false };
  if (p) return { texto: t('Criando o endereço fixo {n} da pool · {percent}%. Pode continuar usando o app.', { n: p.numero, percent: p.percent }), pronto: false };
  const n = wallet.raizesDaPool().length, pronto = n >= 2 && !!wallet.state.pcMiningAddresses?.length && (wallet.state.pcMinerRaizes ?? 0) < n;
  return { texto: pronto ? t('Endereços fixos da pool prontos. Baixe de novo o minerador ou os endereços.') : '', pronto };
}

/** Valores que a carteira tem, mas não pode gastar agora. Entram na linha abaixo do saldo. */
export function notasDoSaldo(b) {
  return [
    b.aguardando ? t('{amount} BLUN reservados para um envio', { amount: formatPaymentAmount(b.aguardando) }) : '',
    b.travado ? t('{amount} BLUN para recuperar', { amount: formatPaymentAmount(b.travado) }) : '',
  ].filter(Boolean);
}

/** Aviso abaixo do saldo: progresso da procura e botão para recuperar moedas presas. */
export function avisoDasRaizes(ctx, cleanup) {
  const { chain, wallet } = ctx;
  const texto = h('p', { class: 'raiz-texto', role: 'status' }), barra = h('i', {}), trilho = h('div', { class: 'raiz-trilho', 'aria-hidden': 'true' }, barra);
  const botao = h('button', { type: 'button', class: 'raiz-recuperar', onclick: () => void recuperar() });
  const root = h('div', { class: 'raiz-aviso', hidden: true }, texto, trilho, botao);
  let ocupado = false, falha = '';
  // enviada = a recuperação ainda espera na fila; no bloco, ela sai da fila e o aviso some
  const enviada = () => [...chain.mempool.values()].some((m) => m.tx.version >= 3 && m.tx.outputs.some((o) => wallet.isMine(toHex(o.addr))));

  async function recuperar() {
    if (ocupado || wallet.locked) return;
    ocupado = true; falha = ''; pintar();
    try {
      let aceitas = 0, motivo = '';
      for (const bytes of await wallet.destravarPresas(chain)) {
        const r = await chain.addTx(bytes);
        if (r.status === 'aceita' || r.status === 'duplicada') aceitas++; else motivo = r.reason;
      }
      if (!aceitas) falha = t(motivo || 'Ainda não dá para recuperar. Tente depois do próximo bloco.');
    } catch (error) { falha = t(error.message); }
    finally { ocupado = false; pintar(); dispatchEvent(new Event('blokun:balance')); }
  }

  function pintar() {
    const r = ctx.raizes ?? {}, presas = ctx.balanceHidden ? [] : wallet.balance(chain).coins.travadas;
    const total = presas.reduce((s, u) => s + u.value, 0), taxa = total ? wallet.taxaDasTravadas(chain) : 0;
    const naFila = !total && !ctx.balanceHidden && enviada(), procura = r.fase === 'procurando' || r.busca != null, conferindo = !!r.conferindo && !ctx.balanceHidden, mostrar = procura || total > 0 || naFila || conferindo;
    root.hidden = !mostrar;
    if (!mostrar) return;
    const percent = r.fase === 'procurando' ? Math.round((r.fracao ?? 0) * 100) : r.busca ?? 0;
    trilho.hidden = !procura;
    barra.style.width = `${percent}%`;
    botao.hidden = !total; botao.disabled = ocupado;
    const mensagem = total ? falha || (presas.every((u) => u.segundo) ? t('Chegaram moedas num endereço de uso único que já fez um envio. Recupere para outro endereço seu.')
        : t('Um envio antigo não pode mais entrar na cadeia. Recupere as moedas dele para o seu endereço.'))
      : naFila ? t('Recuperação enviada · entra no próximo bloco')
      : r.fase === 'procurando' ? t('Procurando moedas em endereços fixos · {percent}%. O saldo ainda pode aumentar.', { percent })
      : !procura ? t('Conferindo o histórico dos endereços fixos. O saldo ainda pode mudar.')
      : t('Procurando ganhos da pool · {percent}%. A carteira já pode ser usada; o saldo ainda pode aumentar.', { percent });
    if (texto.textContent !== mensagem) texto.textContent = mensagem;
    const rotulo = ocupado ? t('Recuperando…') : t('Recuperar {amount} BLUN · taxa {fee}', { amount: formatPaymentAmount(total - taxa), fee: formatPaymentAmount(taxa) });
    if (botao.textContent !== rotulo) botao.textContent = rotulo;
  }
  pintar();
  cleanup.add(chain.onChange((ev) => { if (ev.type === 'block') falha = ''; pintar(); }));
  addEventListener('blokun:balance', pintar);
  cleanup.add(() => removeEventListener('blokun:balance', pintar));
  return root;
}
