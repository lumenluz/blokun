import { t } from './i18n.js';
import { h, copyText, downloadBlob, pickFile } from './dom.js';
import { materialIcon } from './material-icon.js';
import { makeReceiver, makeTransmitter } from './channels.js';
import { encodeReceiveCode, decodePacket, PKT } from '../core/packets.js';
import { addressFromText, addressToText } from '../core/address.js';
import { formatPaymentAmount, parsePaymentInput, paymentPlaceholder } from './payment-locale.js';
import { fromHex, toHex } from '../core/bytes.js';
import { packetToText, textToPacket } from '../transport/optical.js';
import { acousticPayment, paymentEnvelope, paymentFunding, paymentLocator } from '../transport/delivery.js';
import { radioRequest, radioReply, radioImport, radioTipMatches, RADIO_FILE_BYTES } from '../transport/radio.js';
import { ARCHIVE_MAX_BYTES } from '../transport/archive.js';
import { RADIO_EVIDENCE_MS } from '../transport/sync-evidence.js';
import { BluetoothRadio, bleSupported } from '../transport/bluetooth.js';

export function radioStation(ctx, cleanup, { authorize, fee, openRecord }) {
  const { chain, wallet } = ctx;
  let closed = false, listening = false, transmitting = false, preparing = false, signalTimer;
  let tx, request, lastReceived, lastPreparedPacket = null, waveRaf = 0, waveMode = 'off';

  const antenna = h('div', { class: 'radio-antenna', 'aria-hidden': 'true' }, materialIcon('radio', 32));
  const signal = h('p', { class: 'radio-signal-label', role: 'status' }, t('Escuta desligada'));
  const sync = h('p', { class: 'radio-sync', role: 'status' });
  const waveCanvas = h('canvas', { class: 'radio-wave-canvas', width: '360', height: '64', 'aria-hidden': 'true' });
  const radioStatus = h('div', { class: 'radio-status radio-hero' },
    h('div', { class: 'radio-hero-top' }, antenna, h('div', { class: 'radio-hero-copy' }, signal, sync)),
    waveCanvas);

  const outgoing = h('div', { class: 'radio-outgoing', hidden: true });
  const result = h('p', { class: 'radio-result', role: 'status' });
  const destination = h('textarea', { class: 'code', dir: 'ltr', translate: 'no', rows: 2, placeholder: t('Endereço ou código Blokun'), 'aria-label': t('Destino do pagamento por rádio') });
  const amount = h('input', { class: 'amount', inputmode: 'decimal', placeholder: paymentPlaceholder(), dir: 'ltr', 'aria-label': t('Valor em BLUN') });
  const addressCode = h('textarea', { class: 'code', dir: 'ltr', translate: 'no', rows: 2, readonly: true, hidden: true, 'aria-label': t('Meu código de recebimento') });

  // Visualizador minimalista de ondas sonoras (reage ao estado: off / listening / signal / transmitting)
  const wCtx = waveCanvas.getContext('2d');
  function drawWave(ts = 0) {
    waveRaf = 0;
    if (closed || !wCtx) return;
    const W = waveCanvas.width, H = waveCanvas.height, mid = H / 2;
    wCtx.clearRect(0, 0, W, H);
    const bars = 36;
    const step = W / bars;
    const active = waveMode !== 'off';
    const amp = waveMode === 'transmitting' ? 24 : waveMode === 'signal' ? 20 : waveMode === 'listening' ? 9 : 2;
    const speed = waveMode === 'transmitting' ? 0.011 : waveMode === 'signal' ? 0.009 : 0.004;
    wCtx.fillStyle = waveMode === 'transmitting' ? '#ffb547'
      : (waveMode === 'signal' || waveMode === 'decoded') ? '#83c6a3'
      : waveMode === 'listening' ? '#c6b79a' : 'rgba(255,255,255,0.16)';
    for (let i = 0; i < bars; i++) {
      const env = Math.sin((i / (bars - 1)) * Math.PI);
      const hBar = active
        ? Math.max(3, Math.abs(Math.sin(ts * speed + i * 0.45) * Math.cos(ts * speed * 0.6 - i * 0.22)) * amp * (0.35 + env * 0.65) * 2)
        : 3;
      wCtx.fillRect(i * step + step * 0.25, mid - hBar / 2, step * 0.48, hBar);
    }
    if (active) waveRaf = requestAnimationFrame(drawWave);
  }

  function state(kind, label) {
    if (closed) return;
    waveMode = kind;
    antenna.dataset.signal = kind;
    signal.textContent = label;
    if (waveMode !== 'off' && !waveRaf) waveRaf = requestAnimationFrame(drawWave);
    else if (waveMode === 'off') drawWave(0);
  }

  function updateSync() {
    const tip = ctx.radioTip;
    const matches = radioTipMatches(chain, tip);
    radioStatus.dataset.synchronized = String(matches);
    sync.textContent = matches ? `Sincronizado com a ponta anunciada · #${tip.height.toLocaleString('pt-BR')}`
      : tip ? `Ponta local diferente da anunciada · local #${chain.height.toLocaleString('pt-BR')}` : t('Sincronização por rádio pendente');
  }

  function signalDetected() {
    clearTimeout(signalTimer);
    state('signal', t('Recebendo sinal'));
    signalTimer = setTimeout(() => { if (listening && !transmitting) state('listening', t('Escutando rádio')); }, 45000);
  }

  function action(label, handler, opts = {}) {
    return h('button', { type: 'button', class: 'link', ...opts, onclick: async () => {
      try { await handler(); } catch (error) { if (!closed) result.textContent = error.message; }
    } }, label);
  }

  const receiptButton = action(t('Ver pagamento recebido'), () => {
    ctx.transferRecord = lastReceived;
    openRecord();
  }, { hidden: true });

  // ---- Bluetooth (BLE) P2P / LoRa ----
  const bleStatus = h('small', { class: 'radio-ble-status' }, bleSupported() ? t('Bluetooth pronto (LoRa / P2P)') : t('BLE indisponível neste navegador'));
  const bleSendBtn = action(t('Enviar por Bluetooth'), async () => {
    if (!lastPreparedPacket) throw Error(t('Prepare um pagamento ou código primeiro'));
    await ble.send(lastPreparedPacket);
    result.textContent = t('Pacote enviado via Bluetooth (BLE)');
  }, { hidden: true });
  const ble = new BluetoothRadio({
    onPacket: (bytes) => receive(bytes, 'bluetooth'),
    onStatus: (st, msg) => {
      if (closed) return;
      bleStatus.textContent = msg;
      bleConnectBtn.textContent = st === 'connected' ? t('Desconectar BLE') : t('Conectar Bluetooth (BLE)');
      bleSendBtn.hidden = st !== 'connected' || !lastPreparedPacket;
    },
  });
  const bleConnectBtn = action(t('Conectar Bluetooth (BLE)'), async () => {
    if (ble.connected) { ble.disconnect(); return; }
    await ble.connect();
  });

  function prepare(packet, filename, label, filePacket = packet) {
    if (closed || transmitting) return;
    tx?.destroy();
    tx = null;
    lastPreparedPacket = filePacket || packet || null;
    bleSendBtn.hidden = !ble.connected || !lastPreparedPacket;
    result.textContent = label;
    outgoing.hidden = false;
    outgoing.replaceChildren(
      bleSendBtn,
      action(t('Baixar pacote .blokun'), () => {
        downloadBlob(new Blob([filePacket], { type: 'application/octet-stream' }), `${filename}.blokun`);
      })
    );
    if (!packet || packet.length > ARCHIVE_MAX_BYTES) return;
    tx = makeTransmitter(packet, {
      filename, guided: true, initialProfile: 'robusto',
      onState(event) {
        if (event === 'sending') {
          transmitting = true;
          clearTimeout(signalTimer);
          state('transmitting', t('Transmitindo'));
        }
        if (event === 'sent' || event === 'interrupted') {
          transmitting = false;
          state(listening ? 'listening' : 'off', listening ? t('Escutando rádio') : t('Escuta desligada'));
          result.textContent = event === 'sent' ? t('Emissão concluída · entrega a confirmar') : t('Emissão interrompida');
        }
      },
      onMode() {
        transmitting = false;
        state(listening ? 'listening' : 'off', listening ? t('Escutando rádio') : t('Escuta desligada'));
      }
    });
    outgoing.append(tx.el);
  }

  const respond = action(t('Preparar resposta ao pedido'), () => {
    const sound = radioReply(chain, request);
    const file = radioReply(chain, request, RADIO_FILE_BYTES);
    prepare(sound.tooLarge ? null : sound.packet, 'blokun-blocos-radio', sound.tooLarge
      ? t('O próximo bloco excede o limite de áudio. Envie o pacote .blokun.') : t('Resposta de sincronização pronta'), file.packet);
  }, { hidden: true });

  async function receive(bytes, origin) {
    if (closed) return;
    const received = await radioImport(ctx, bytes, origin);
    if (closed) return;
    if (origin === 'som' || origin === 'bluetooth') {
      clearTimeout(signalTimer);
      state('decoded', origin === 'bluetooth' ? t('Dados Bluetooth recebidos') : t('Dados de rádio recebidos'));
    }
    if (received.kind === 'station-blocks') {
      ctx.radioTip = received.valid ? received.tip : null;
      const cursor = received.cursor;
      if (cursor && (ctx.radioCursor?.target !== cursor.target || ctx.radioCursor.height < cursor.height)) ctx.radioCursor = cursor;
      if (origin === 'som' && listening) ctx.radioEvidence = received.valid ? { ...received.tip, expires: Date.now() + RADIO_EVIDENCE_MS } : null;
      updateSync();
      result.textContent = !received.valid ? t('O lote contém blocos inválidos ou faltam blocos anteriores.')
        : radioTipMatches(chain, received.tip) ? t('Ponta da estação verificada')
        : t('Lote verificado · peça mais blocos se a estação tiver uma cadeia mais adiantada.');
    } else if (received.kind === 'locator') {
      request = received.packet.hashes;
      respond.hidden = false;
      result.textContent = t('Pedido de blocos recebido');
    } else if (received.kind === 'code' && received.packet.addrs.length === 1) {
      destination.value = packetToText(bytes);
      result.textContent = t('Código de destino recebido · confira antes de assinar');
    } else if (received.kind === 'tx') {
      const value = received.outputs.reduce((sum, output) => wallet.isMine(toHex(output.addr)) ? sum + output.value : sum, 0);
      const pending = received.status === 'pendente' && received.stored;
      const validated = ['aceita', 'duplicada', 'confirmada'].includes(received.status);
      if (value > 0 && (pending || validated)) {
        lastReceived = { txid: received.txidHex, value, kind: 'recebido', receipt: pending ? 'pending-local' : 'local' };
        receiptButton.hidden = false;
      }
      result.textContent = value > 0 && pending ? t('Pagamento guardado · aguardando validação')
        : value > 0 && validated ? t('Pagamento para sua carteira · validado localmente')
        : `Transação · ${received.status}`;
    } else if (received.kind === 'blocks') result.textContent = `Blocos processados · altura local #${chain.height.toLocaleString('pt-BR')}`;
    else result.textContent = t('Pacote sem ação nesta estação');
  }

  const rx = makeReceiver({ guided: true, hidePicker: true, micLabel: t('Escutar rádio'), onPacket: receive, ignoreSound: () => transmitting,
    onSignal: signalDetected, onState(event, progress) {
      if (event === 'active') { listening = true; state('listening', t('Escutando rádio')); }
      if (event === 'requesting') state('listening', t('Abrindo entrada de áudio'));
      if (event === 'error' || event === 'off') {
        listening = false;
        if (!closed) ctx.radioEvidence = null;
        clearTimeout(signalTimer);
        state('off', event === 'error' ? t('Entrada de áudio indisponível') : t('Escuta desligada'));
      }
      if (event === 'fragment') {
        signalDetected();
        state('signal', `Recebendo dados · ${Math.round(progress * 100)}%`);
      }
    }
  });
  const archive = makeReceiver({ guided: true, hidePicker: true, initialMode: 'file', onPacket: receive });
  cleanup.add(chain.onChange(updateSync));
  cleanup.add(() => {
    closed = true;
    clearTimeout(signalTimer);
    cancelAnimationFrame(waveRaf);
    ble.disconnect();
    rx.destroy();
    archive.destroy();
    tx?.destroy();
  });

  async function showAddress() {
    const addrs = await wallet.receiveAddresses(chain, 1);
    if (closed || transmitting) return;
    const packet = encodeReceiveCode(addrs, paymentLocator(chain));
    addressCode.hidden = false;
    addressCode.value = packetToText(packet);
    prepare(packet, 'blokun-endereco-radio', t('Código de recebimento pronto · aperte Transmitir'));
  }

  function preparePayment(payment, locator = payment.locator?.map(fromHex) ?? null) {
    const bytes = wallet.sentTx(payment.txidHex);
    if (!bytes) throw Error(t('Pagamento assinado indisponível'));
    const audio = acousticPayment(chain, payment.txidHex, bytes);
    const { packet: file } = paymentEnvelope(chain, locator, payment.txidHex, bytes);
    prepare(audio, 'blokun-pagamento-radio', t('Pagamento assinado · pronto para transmitir'), file);
  }

  const recent = action(t('Reenviar último pagamento por rádio'), () => {
    const payment = wallet.state.sent.find(entry => entry.radio && (chain.mempool.has(entry.txidHex) || chain.txLoc.has(entry.txidHex)));
    if (payment) preparePayment(payment);
  }, { hidden: !wallet.state.sent.some(entry => entry.radio && (chain.mempool.has(entry.txidHex) || chain.txLoc.has(entry.txidHex))) });

  const sign = action(t('Assinar e transmitir'), async () => {
    if (closed || preparing || transmitting) return;
    preparing = true;
    sign.disabled = true;
    try {
      const raw = destination.value.trim();
      let addr, locator;
      if (/^lm1/i.test(raw)) addr = await addressFromText(raw);
      else {
        const code = decodePacket(textToPacket(raw));
        if (code.type !== PKT.RECEIVE || code.addrs.length !== 1) throw Error(t('Código de destino inválido'));
        [addr] = code.addrs;
        locator = code.locator;
      }
      const value = parsePaymentInput(amount.value);
      if (value <= 0) throw Error(t('Informe um valor maior que zero'));
      const address = await addressToText(addr);
      if (closed || !await authorize(t('Enviar {amount} BLUN para {address}', { amount: formatPaymentAmount(value), address: address.slice(0, 9) + '…' + address.slice(-6) })) || closed || wallet.locked) return;
      const plan = paymentFunding(chain, wallet, locator, value + fee);
      const { bytes, txidHex } = await wallet.pay(chain, addr, value, fee, { eligibleKeys: plan?.keys ?? null });
      const payment = wallet.state.sent.find(entry => entry.txidHex === txidHex);
      payment.radio = true;
      if (locator) payment.locator = locator.map(toHex);
      wallet.save();
      const accepted = await chain.addTx(bytes);
      if (!['aceita', 'duplicada', 'confirmada'].includes(accepted.status)) throw Error(accepted.reason || t('Transação assinada aguarda validação local'));
      if (!closed) { preparePayment(payment, locator); recent.hidden = false; amount.value = ''; }
    } finally { preparing = false; sign.disabled = false; }
  }, { class: 'cta radio-send-cta' });

  updateSync();
  drawWave(0);

  return h('section', { class: 'screen radio-station' },
    h('h2', { class: 'product-heading' }, t('Estação de rádio')),
    radioStatus,
    rx.el,
    result,
    receiptButton,
    outgoing,
    h('div', { class: 'radio-cards' },
      h('details', { class: 'scan-option' }, h('summary', {}, t('Transmitir pagamento')),
        destination,
        h('label', { class: 'radio-actions' }, amount, 'BLUN'),
        sign, recent),
      h('details', { class: 'scan-option' }, h('summary', {}, t('Receber por rádio (meu código)')),
        action(t('Preparar e transmitir meu código'), showAddress, { class: 'cta radio-send-cta' }),
        addressCode,
        action(t('Copiar código'), () => { if (addressCode.value) return copyText(addressCode.value); })),
      h('div', { class: 'radio-ble-bar' },
        h('div', {}, h('b', {}, 'Bluetooth (BLE)'), bleStatus),
        bleConnectBtn),
      h('details', { class: 'scan-option' }, h('summary', {}, t('Importar pacote ou gravação')),
        h('div', { class: 'radio-actions' },
          action(t('Pedir blocos'), () => {
            prepare(radioRequest(chain, ctx.radioCursor), 'blokun-pedido-radio', t('Pedido de sincronização pronto'));
          }),
          respond,
          action(t('Importar pacote .blokun'), async () => {
            const file = await pickFile('.blokun,application/octet-stream');
            if (!file || closed) return;
            if (file.size > RADIO_FILE_BYTES) throw Error(t('Pacote acima do limite da estação'));
            await receive(new Uint8Array(await file.arrayBuffer()), 'arquivo');
          })),
        archive.el)
    )
  );
}
