import { t } from './i18n.js';
import { formatPaymentAmount, parsePaymentInput, paymentPlaceholder } from './payment-locale.js';
import { addressToText, lerEndereco } from '../core/address.js';
import { fromHex, toHex } from '../core/bytes.js';
import { NET } from '../core/params.js';
import { decodeTx } from '../core/tx.js';
import { addressAlreadyReceived, BAIXANDO_CADEIA, ENDERECO_USADO, HISTORICO_PENDENTE } from '../core/keys.js';
import { TIPOS_RAIZ } from '../core/raiz.js';
import { CameraReceiver, drawQR } from '../transport/optical.js';
import { copyText, downloadBlob, h, svgIcon } from './dom.js';
import { buildAddressCardBlob } from './card.js';
import { materialIcon } from './material-icon.js';
import { confirmationLabel } from './payment-record.js';
import { proximoLivre } from './donation.js';

function internetReady(ctx) {
  return navigator.onLine && ctx.net.running && ctx.net.connected > 0;
}

function watchInternet(cleanup, update) {
  const events = ['blokun:net', 'online', 'offline'];
  for (const event of events) addEventListener(event, update);
  cleanup.add(() => { for (const event of events) removeEventListener(event, update); });
  update();
}

function internetControl(ctx, cleanup) {
  // Só o estado da conexão: a internet do Blokun fica sempre ligada; o sinal é do próprio aparelho.
  const status = h('span', { role: 'status' });
  const bar = h('div', { class: 'payment-network', hidden: true }, materialIcon('internet', 22), status);
  watchInternet(cleanup, () => {
    const connected = internetReady(ctx);
    bar.dataset.connected = String(connected);
    status.textContent = connected ? t('Internet conectada') : navigator.onLine ? t('Conectando à rede Blokun…') : t('Sem internet no aparelho');
  });
  return bar;
}

function receivingTx(chain, address) {
  for (const [key, output] of chain.utxo) {
    if (!output.coinbase && output.addrHex === address) return key.split(':')[0];
  }
  for (const [id, row] of chain.mempool) {
    if (row.tx.outputs.some(o => toHex(o.addr) === address)) return id;
  }
  for (const [id, bytes] of chain.pendingTx) {
    try { if (decodeTx(bytes).tx.outputs.some(o => toHex(o.addr) === address)) return id; }
    catch { /* uma transação sem dados válidos não identifica recebimento */ }
  }
  return null;
}

/** Transações que pagaram esta raiz e ainda têm moeda, confirmadas ou na fila. */
function recebidosNaRaiz(chain, address) {
  const ids = new Set();
  for (const [key, u] of chain.utxo) if (!u.coinbase && u.addrHex === address) ids.add(key.split(':')[0]);
  for (const [id, row] of chain.mempool) if (row.tx.outputs.some(o => toHex(o.addr) === address)) ids.add(id);
  return ids;
}

export function receiveAddressCard(ctx, cleanup, openRecord = null) {
  const { chain, wallet } = ctx;
  let closed = false, address = '', text = '', txid = null, value = 0, excluded = null, celebrated = null;
  let fixo = false, preferirUnico = false, vistos = new Set();
  const code = h('code', { class: 'payment-address', dir: 'ltr', translate: 'no' }, t('Gerando endereço…'));
  const copy = h('button', { type: 'button', class: 'material-command payment-copy', 'aria-label': t('Copiar endereço'), title: t('Copiar endereço'), disabled: true,
    onclick: () => { if (text && (fixo || !txid)) void copyText(text); } }, svgIcon('copy', 19));
  const qr = h('canvas', { class: 'payment-address-qr', role: 'img', 'aria-label': t('QR do endereço da carteira'), hidden: true });
  const showQR = h('button', { type: 'button', class: 'material-command payment-copy', disabled: true,
    title: t('Mostrar QR do endereço'), 'aria-label': t('Mostrar QR do endereço'), 'aria-expanded': 'false', onclick: () => {
      if (!text || (txid && !fixo)) return;
      setQR(qr.hidden);
    } }, materialIcon('light', 21));
  function setQR(visible) {
    if (visible) drawQR(qr, text, 300);
    qr.hidden = !visible;
    showQR.setAttribute('aria-expanded', String(visible));
  }
  const cardBtn = h('button', { type: 'button', class: 'link', disabled: true, onclick: async () => {
    if (!text) return;
    try { downloadBlob(await buildAddressCardBlob(text), 'blokun-endereco.png'); } catch { /* sem canvas: nada a baixar */ }
  } }, t('Cartão do endereço'));
  const next = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => void load() }, t('Novo endereço'));
  const status = h('small', { class: 'address-use', role: 'status' }, t('Vale para um recebimento · depois muda sozinho'));
  // Com o Endereço Raiz ativo: o fixo é o padrão; o de uso único serve a quem quer separar um recebimento dos outros.
  const trocar = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => { preferirUnico = !preferirUnico; void load(); } });
  const receipt = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => {
    if (txid && value) openRecord({ txid, value, kind: 'recebido', receipt: 'internet' });
  } }, t('Ver transação'));
  const update = () => {
    if (ctx.raizes?.raiz && !fixo && !preferirUnico && !txid && address) { void load(); return; } // a raiz ficou pronta
    if (!address) return;
    if (fixo) {
      if (ctx.raizes?.raiz && toHexRaiz() !== address) { void load(); return; } // metade usada: a carteira trocou
      for (const id of recebidosNaRaiz(chain, address)) if (!vistos.has(id)) { vistos.add(id); txid = id; }
    } else txid ||= receivingTx(chain, address);
    if (!txid) return;
    const height = chain.txLoc.get(txid);
    let outputs = chain.allOutputs.get(txid);
    if (!outputs && chain.pendingTx.has(txid)) {
      try { outputs = decodeTx(chain.pendingTx.get(txid)).tx.outputs; } catch { /* aguarda dados válidos */ }
    }
    value = outputs?.filter(o => toHex(o.addr) === address).reduce((sum, o) => sum + o.value, 0) || 0;
    const baixando = chain.trabalhoSuficiente === false; // só mostra como recebido depois de ver a rede inteira
    const message = baixando ? t('Aguardando validação') : height !== undefined || chain.mempool.has(txid)
      ? `+${formatPaymentAmount(value)} BLUN · ${confirmationLabel(chain, txid)}`
      : chain.pendingTx.has(txid) ? t('Aguardando validação') : t('Fora da cadeia local atual');
    const frase = fixo ? `${message} · ${t('Endereço fixo · vale para muitos pagamentos')}` : message;
    if (status.textContent !== frase) status.textContent = frase;
    if (!fixo) {
      copy.disabled = showQR.disabled = true;
      setQR(false);
      next.hidden = false;
    }
    receipt.hidden = !(openRecord && value) || baixando;
    // Quem recebe vê a mesma tela de sucesso de quem envia, assim que o pagamento é validado.
    if (openRecord && value && !baixando && celebrated !== txid && (height !== undefined || chain.mempool.has(txid))) {
      celebrated = txid;
      openRecord({ txid, value, kind: 'recebido', receipt: 'internet' });
    }
  };
  const toHexRaiz = () => ctx.raizes?.raiz?.addr;
  async function load() {
    if (address && !fixo) excluded = address;
    const raiz = preferirUnico ? null : ctx.raizes?.raiz;
    fixo = !!raiz;
    address = text = '';
    txid = null;
    value = 0;
    code.textContent = t('Gerando endereço…');
    copy.disabled = showQR.disabled = true;
    setQR(false);
    receipt.hidden = next.hidden = true;
    status.textContent = fixo ? t('Endereço fixo · vale para muitos pagamentos') : t('Vale para um recebimento · depois muda sozinho');
    trocar.hidden = !ctx.raizes?.raiz;
    trocar.textContent = fixo ? t('Usar endereço de uso único') : t('Usar endereço fixo');
    try {
      const [bytes] = raiz ? [fromHex(raiz.addr)] : await wallet.receiveAddresses(chain, 1, { exclude: excluded });
      const formatted = raiz ? await addressToText(bytes, raiz.tipo) : await addressToText(bytes);
      if (closed || wallet.locked || fixo !== !!raiz) return;
      if (raiz) vistos = recebidosNaRaiz(chain, raiz.addr);
      address = toHex(bytes);
      text = code.textContent = formatted;
      copy.disabled = showQR.disabled = cardBtn.disabled = false;
      update();
    } catch {
      if (closed) return;
      code.textContent = t('Endereço indisponível');
      next.hidden = false;
    }
  }
  const unsubscribe = chain.onChange(update);
  addEventListener('blokun:balance', update);
  cleanup.add(() => { closed = true; unsubscribe(); removeEventListener('blokun:balance', update); });
  void load();
  return h('section', { class: 'wallet-address-card', 'aria-label': t('Endereço da carteira') }, h('h3', {}, t('Endereço da carteira')),
    h('div', { class: 'payment-address-row' }, code, copy, showQR), qr, status, h('div', { class: 'payment-address-actions' }, cardBtn, trocar, next, receipt));
}

export function internetReceive(ctx, cleanup, openRecord) {
  return h('section', { class: 'online-payment', 'aria-label': t('Receber pela internet') },
    internetControl(ctx, cleanup), receiveAddressCard(ctx, cleanup, openRecord));
}

export function internetSend(ctx, cleanup, { fee, authorize, openRecord }) {
  const { chain, wallet } = ctx;
  let alive = true, busy = false, camera = null;
  const address = h('input', { placeholder: `${NET.hrp}…`, dir: 'ltr', translate: 'no', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: 96, required: true });
  const amount = h('input', { placeholder: paymentPlaceholder(), dir: 'ltr', inputmode: 'decimal', autocomplete: 'off', maxlength: 24, required: true });
  const error = h('p', { class: 'payment-form-message', role: 'status' });
  const balance = h('small', { class: 'payment-balance' });
  const review = h('button', { type: 'submit', class: 'cta' }, t('Revisar envio'));
  const video = h('video', { class: 'cam', muted: true, playsinline: true });
  const preview = h('div', { class: 'cam-wrap payment-address-camera', hidden: true }, video, h('div', { class: 'cam-frame', 'aria-hidden': 'true' }));
  const scan = h('button', { type: 'button', class: 'material-command payment-copy', title: t('Ler QR do endereço'),
    'aria-label': t('Ler QR do endereço'), 'aria-expanded': 'false', onclick: () => void toggleScanner() }, materialIcon('camera', 22));
  const form = h('form', { class: 'payment-form' }, h('div', { class: 'payment-recipient' },
    h('label', {}, h('span', {}, t('Endereço do destinatário')), address), scan), preview,
    h('label', {}, h('span', {}, t('Valor em BLUN')), amount), balance, error, review);
  const details = h('div', { class: 'payment-review', hidden: true });
  const saved = h('div', { class: 'payment-resumes' });
  const updateBalance = () => {
    balance.textContent = ctx.balanceHidden ? t('Saldo oculto')
      : t('{amount} BLUN confirmados · rede {network}', { amount: formatPaymentAmount(wallet.balance(chain).spendable), network: NET.id });
  };
  updateBalance();
  cleanup.add(chain.onChange(updateBalance));
  addEventListener('blokun:balance', updateBalance);
  cleanup.add(() => removeEventListener('blokun:balance', updateBalance));
  cleanup.add(() => { alive = false; closeScanner(); });

  async function recipient(text) {
    let dest, tipo;
    try { ({ addr: dest, tipo } = await lerEndereco(text)); }
    catch { throw Error(t('Confira o endereço Blokun ({prefix}…).', { prefix: NET.hrp })); }
    if (wallet.isMine(toHex(dest))) throw Error(t('Este endereço é da sua carteira.'));
    if (TIPOS_RAIZ.has(tipo) && (!chain.net.raiz || chain.estadoRaiz().estado !== 'ativa')) throw Error(t('Este tipo de endereço ainda não está ativo na rede'));
    return { dest, tipo };
  }

  function closeScanner() {
    camera?.stop();
    camera = null;
    preview.hidden = true;
    scan.setAttribute('aria-expanded', 'false');
    scan.setAttribute('aria-label', t('Ler QR do endereço'));
    scan.title = t('Ler QR do endereço');
  }

  async function toggleScanner() {
    error.textContent = '';
    if (camera) { closeScanner(); return; }
    if (!alive || busy) return;
    let reading = false, lastText;
    const reader = new CameraReceiver({ video, onText: async text => {
      if (camera !== reader || reading || text === lastText) return;
      reading = true;
      lastText = text;
      try {
        if (text.length > address.maxLength) throw Error(t('Confira o endereço Blokun ({prefix}…).', { prefix: NET.hrp }));
        const { dest, tipo } = await recipient(text), formatted = await addressToText(dest, tipo);
        if (camera !== reader) return;
        address.value = formatted;
        error.textContent = '';
        closeScanner();
        amount.focus();
      } catch (err) {
        if (camera === reader && error.textContent !== err.message) error.textContent = err.message;
      } finally { reading = false; }
    } });
    camera = reader;
    preview.hidden = false;
    scan.setAttribute('aria-expanded', 'true');
    scan.setAttribute('aria-label', t('Fechar câmera'));
    scan.title = t('Fechar câmera');
    try { await reader.start(undefined, 'environment'); }
    catch {
      if (camera !== reader) return;
      closeScanner();
      error.textContent = t('Câmera indisponível. Digite ou cole o endereço.');
    }
  }

  function updateSaved() {
    saved.replaceChildren(...wallet.pendingPayments('internet').map(payment => h('button', {
      type: 'button', class: 'link', onclick: async () => {
        if (busy || !alive) return;
        busy = true;
        closeScanner();
        error.textContent = '';
        try { await showReview({ dest: fromHex(payment.to), tipo: payment.toType ?? 1 }, payment.amount, payment.fee, payment.txidHex); }
        catch (e) { error.textContent = t(e.message); }
        finally { busy = false; }
      },
    }, t('Retomar pagamento · {amount} BLUN', { amount: formatPaymentAmount(payment.amount) }))));
  }

  async function showReview({ dest, tipo }, value, paymentFee, reservedId = null) {
    const fullAddress = await addressToText(dest, tipo), toType = TIPOS_RAIZ.has(tipo) ? tipo : 0;
    if (!alive) return;
    const feedback = h('p', { class: 'payment-form-message', role: 'status' });
    let signed = null, semHistorico = false;
    // Só aparece quando falta conferir o histórico do endereço fixo: a decisão é de quem envia.
    const mesmoAssim = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => { if (busy || !alive) return; semHistorico = true; confirm.click(); } }, t('Enviar mesmo assim'));
    const edit = h('button', { type: 'button', class: 'link', onclick: () => {
      details.hidden = true;
      form.hidden = saved.hidden = false;
      updateSaved();
      (reservedId ? saved.firstElementChild : address)?.focus();
    } }, t(reservedId ? 'Voltar' : 'Editar'));
    const confirm = h('button', { type: 'button', class: 'cta', onclick: async () => {
      if (!alive || busy) return;
      const aceito = semHistorico; semHistorico = false;
      feedback.textContent = ''; mesmoAssim.hidden = true;
      if (!internetReady(ctx)) { feedback.textContent = t('Conecte a internet para enviar.'); return; }
      busy = true;
      edit.disabled = confirm.disabled = true;
      let accepted = false;
      try {
        if (!await authorize(t('Enviar {amount} BLUN', { amount: formatPaymentAmount(value) })) || !alive || wallet.locked) return;
        if (!internetReady(ctx)) throw Error(t('A conexão caiu. Conecte e tente de novo.'));
        feedback.textContent = t('Assinando…');
        signed ??= reservedId ? await wallet.resumePayment(chain, reservedId, 'internet')
          : await wallet.pay(chain, dest, value, paymentFee, { channel: 'internet', toType, semHistorico: aceito });
        const res = await chain.addTx(signed.bytes);
        accepted = ['aceita', 'duplicada', 'confirmada'].includes(res.status);
        if (!accepted) throw Error(res.reason || `Transação não aceita (${res.status}).`);
      } catch (e) {
        if (alive) { feedback.textContent = t(e.message || 'Não foi possível enviar.'); mesmoAssim.hidden = e.message !== HISTORICO_PENDENTE; }
      } finally {
        busy = false;
        edit.disabled = confirm.disabled = accepted;
        if (alive && accepted) openRecord({ txid: signed.txidHex, value, kind: 'enviado', receipt: 'internet' });
        if (alive && !accepted) {
          reservedId ??= wallet.pendingPayments('internet')
            .find(row => row.to === toHex(dest) && row.amount === value && row.fee === paymentFee)?.txidHex;
          updateBalance();
          if (reservedId) edit.textContent = t('Voltar');
        }
      }
    } }, materialIcon('send', 22), t('Enviar'));
    details.replaceChildren(h('strong', { class: 'payment-review-amount' }, `${formatPaymentAmount(value)} BLUN`),
      h('code', { class: 'payment-address', dir: 'ltr', translate: 'no' }, fullAddress),
      h('small', {}, t('Taxa {fee} BLUN · Total {total} BLUN', { fee: formatPaymentAmount(paymentFee), total: formatPaymentAmount(value + paymentFee) })),
      feedback, mesmoAssim, h('div', { class: 'payment-review-actions' }, edit, confirm));
    form.hidden = saved.hidden = true;
    details.hidden = false;
    confirm.focus();
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || !alive) return;
    closeScanner();
    error.textContent = '';
    busy = true;
    try {
      const destino = await recipient(address.value), { dest, tipo } = destino;
      if (!TIPOS_RAIZ.has(tipo) && addressAlreadyReceived(chain, toHex(dest))) throw Error(ENDERECO_USADO);
      const value = parsePaymentInput(amount.value, { internet: true });
      if (!Number.isSafeInteger(value + fee) || value <= 0) throw Error(t('Confira o valor.'));
      if (chain.trabalhoSuficiente === false) throw Error(t(BAIXANDO_CADEIA));
      if (value + fee > wallet.balance(chain).spendable) throw Error(t('Saldo confirmado insuficiente.'));
      await showReview(destino, value, fee);
    } catch (e) { error.textContent = t(e.message); }
    finally { busy = false; }
  };
  updateSaved();
  // Doar ao projeto: preenche o destinatário com o próximo endereço de doação ainda não usado.
  const donateBtn = h('button', { type: 'button', class: 'donate-copy', onclick: async () => {
    const next = await proximoLivre(chain);
    if (!alive) return;
    if (!next) { error.textContent = t('Endereço de doação novo em breve.'); return; }
    address.value = next; error.textContent = '';
    amount.focus();
  } }, materialIcon('send', 18), h('span', {}, t('Doar')));
  const donate = h('div', { class: 'donate-mini' },
    h('div', {}, h('b', {}, t('Apoie o Blokun')),
      h('p', {}, t('Sem pré-mineração e sem reserva do fundador. O projeto se mantém com a taxa de 2% da pool e com o apoio de quem acredita nele.'))),
    donateBtn);
  return h('section', { class: 'online-payment', 'aria-label': t('Enviar pela internet') }, internetControl(ctx, cleanup), saved, form, details, donate);
}
