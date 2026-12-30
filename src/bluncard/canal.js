// Por onde passam as mensagens do duelo a dois: relays públicos do Nostr, os mesmos que a carteira já conhece. São mensagens
// passageiras (kind 24747), que os relays repassam e não guardam. O relay da Blokun fica fora: ele cuida só da moeda.
// As mensagens são assinadas por uma chave só do jogo, sem ligação com a carteira, e só vale a que for de quem ela diz ser.
// Na lista de salas a chave é sempre a mesma, para as pessoas se reconhecerem; em cada duelo, uma nova.
export const RELAYS_JOGO = ['wss://relay.primal.net', 'wss://nos.lol', 'wss://relay.damus.io'], KIND_JOGO = 24747;
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), bytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16)), sha = async (t) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const lib = () => globalThis.nobleSchnorr.schnorr, serie = (e) => JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]);
export async function assina(sk, sala, dado) { const e = { pubkey: hex(lib().getPublicKey(sk)), created_at: Math.floor(Date.now() / 1000), kind: KIND_JOGO, tags: [['t', sala]], content: JSON.stringify(dado) }, id = await sha(serie(e)); return { id: hex(id), ...e, sig: hex(lib().sign(id, sk, crypto.getRandomValues(new Uint8Array(32)))) }; }
/** Devolve o conteúdo, ou null se o evento não for deste jogo, não estiver bem assinado ou se passar por outro. */
export async function confere(e, sala) {
  try {
    if (e?.kind !== KIND_JOGO || typeof e.content !== 'string' || e.content.length > 1500 || !/^[0-9a-f]{64}$/.test(e.pubkey) || !/^[0-9a-f]{128}$/.test(e.sig) || !Number.isSafeInteger(e.created_at) || !Array.isArray(e.tags) || e.tags.length !== 1 || e.tags[0]?.[0] !== 't' || e.tags[0][1] !== sala) return null;
    const id = await sha(serie(e)); if (hex(id) !== e.id || !lib().verify(bytes(e.sig), id, bytes(e.pubkey))) return null; const d = JSON.parse(e.content); return d?.de === e.pubkey.slice(0, 16) ? d : null;
  } catch { return null; }
}
export async function abreCanal(codigo, ouve, { sk: fixa, relays = RELAYS_JOGO, WS = globalThis.WebSocket, prazo = 7000 } = {}) {
  // O nome da sala é um resumo do código: quem olha o relay não lê o código da mesa.
  const sala = hex(await sha('bluncard/sala/v1|' + codigo)).slice(0, 32), sk = fixa ? bytes(fixa) : crypto.getRandomValues(new Uint8Array(32)), de = hex(lib().getPublicKey(sk)).slice(0, 16), vivos = new Set(), vistos = new Set(); let fechado = false, cota = 40, ultima = Date.now();
  const liga = (url, vez) => {
    if (fechado) return; let ws, caiu = false, desde = 0; const volta = () => { if (caiu) return; caiu = true; vivos.delete(ws); if (desde && Date.now() - desde > 20000) vez = 0; try { ws?.close(); } catch { /* já fechada */ } if (!fechado) setTimeout(liga, Math.min(30000, 1500 * 2 ** vez), url, vez + 1); }; try { ws = new WS(url); } catch { return volta(); }
    ws.onopen = () => { desde = Date.now(); ws.send(JSON.stringify(['REQ', 'mesa', { kinds: [KIND_JOGO], '#t': [sala], since: Math.floor(Date.now() / 1000) - 60 }])); vivos.add(ws); pronto?.(); };
    ws.onmessage = async (m) => {
      if (typeof m.data !== 'string' || m.data.length > 4000) return; let d; try { d = JSON.parse(m.data); } catch { return; } if (d?.[0] !== 'EVENT' || typeof d[2]?.id !== 'string' || vistos.has(d[2].id)) return;
      // Conferir assinatura custa: no máximo 40 seguidas e 20 por segundo, para ninguém travar o aparelho com lixo.
      const t = Date.now(); cota = Math.min(40, cota + (t - ultima) / 50); ultima = t; if (cota < 1) return; cota--;
      const x = await confere(d[2], sala); if (!x || fechado) return; vistos.add(d[2].id); if (vistos.size > 400) vistos.delete(vistos.values().next().value); ouve(x);
    }; ws.onclose = ws.onerror = volta;
  };
  let pronto; const abriu = new Promise((ok) => { pronto = () => ok(true); setTimeout(ok, prazo, false); }); relays.forEach((u) => liga(u, 0));
  const fecha = () => { fechado = true; for (const w of vivos) try { w.close(); } catch { /* já fechada */ } vivos.clear(); }; if (!await abriu) { fecha(); return null; }
  return { de, ritmo: 3000, longe: 16000, fecha, manda: async (x) => { const v = await assina(sk, sala, { ...x, de }), e = JSON.stringify(['EVENT', v]); vistos.add(v.id); for (const w of vivos) try { w.send(e); } catch { /* a próxima batida leva tudo de novo */ } } };
}
