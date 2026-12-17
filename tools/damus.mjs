import { readFileSync } from 'node:fs';
import { montarOferta, KIND_OFERTA, VALIDADE_S } from '../src/market/ofertas.js';
import { novoId } from '../src/market/rede.js';
import { makeEvent } from '../src/transport/nostr.js';
globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const agora = () => Math.floor(Date.now() / 1000);
function enviar(url, ev) {
  return new Promise((res) => {
    const t = Date.now(); const ws = new WebSocket(url); const log = [];
    const fim = (x) => { try { ws.close(); } catch {} res({ ms: Date.now() - t, x, log }); };
    setTimeout(() => fim('tempo esgotado'), 20000);
    ws.onopen = () => { log.push(`aberto em ${Date.now() - t} ms`); ws.send(JSON.stringify(['EVENT', ev])); };
    ws.onmessage = (m) => { log.push(m.data.slice(0, 300)); const d = JSON.parse(m.data); if (d[0] === 'OK') fim('OK'); };
    ws.onerror = (e) => log.push('erro ' + (e.message || ''));
    ws.onclose = (e) => { log.push(`fechado ${e.code} ${e.reason}`); fim('fechou'); };
  });
}
const casos = {
  oferta: montarOferta({ lado: 'vender', moeda: 'BRL', preco: '0,01', min: '1', max: '2', pagamento: 'teste automático', contatoTipo: 'email', contato: 'blokunkostab@gmail.com', nota: 'teste de CI — ignorar' }).oferta,
  oferta_telegram: montarOferta({ lado: 'vender', moeda: 'BRL', preco: '0,01', min: '1', max: '2', pagamento: 'Pix', contatoTipo: 'telegram', contato: '@teste_ci', nota: '' }).oferta,
  cancelada: { v: 1, status: 'cancelada' },
};
for (const url of ['wss://relay.damus.io', 'wss://relay.damus.io', 'wss://nos.lol']) {
  for (const [nome, conteudo] of Object.entries(casos)) {
    const sk = crypto.getRandomValues(new Uint8Array(32)); const t0 = agora();
    const ev = await makeEvent(sk, KIND_OFERTA, [['d', novoId()], ['t', 'blokun-1-mercado-teste'], ['expiration', String(t0 + VALIDADE_S)], ['lado', 'vender']], JSON.stringify(conteudo), t0);
    const r = await enviar(url, ev);
    console.log(url, nome, r.x, r.ms + 'ms', JSON.stringify(r.log));
  }
}
