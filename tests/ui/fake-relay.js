// Relay Nostr falso dentro da página (NIP-01 mínimo): guarda eventos, responde REQ por kinds/#t,
// mantém só o mais novo por (kind, pubkey, d) como um relay real faz com eventos substituíveis.
(() => {
  const store = (window.__relayStore = window.__relayStore || JSON.parse(localStorage.getItem('__relay') || '[]'));
  const salvar = () => localStorage.setItem('__relay', JSON.stringify(store));
  window.__relaysMudos = window.__relaysMudos || [];
  const tag = (ev, k) => (ev.tags.find((t) => t[0] === k) || [])[1];
  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 0;
      setTimeout(() => {
        if (window.__relaysMudos.some((u) => url.includes(u))) return; // relay que nunca responde
        this.readyState = 1; this.onopen && this.onopen({});
      }, 5);
    }
    send(raw) {
      const m = JSON.parse(raw);
      const r = (x) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(x) }), 3);
      if (m[0] === 'EVENT') {
        const ev = m[1];
        const i = store.findIndex((e) => e.kind === ev.kind && e.pubkey === ev.pubkey && tag(e, 'd') === tag(ev, 'd'));
        if (i >= 0) { if (store[i].created_at <= ev.created_at) store[i] = ev; } else store.push(ev);
        salvar(); r(['OK', ev.id, true, '']);
      } else if (m[0] === 'REQ') {
        store.splice(0, store.length, ...JSON.parse(localStorage.getItem('__relay') || '[]'));
        const f = m[2] || {};
        for (const ev of store) {
          if (f.kinds && !f.kinds.includes(ev.kind)) continue;
          if (f['#t'] && !ev.tags.some((t) => t[0] === 't' && f['#t'].includes(t[1]))) continue;
          r(['EVENT', m[1], ev]);
        }
        r(['EOSE', m[1]]);
      }
    }
    close() { this.readyState = 3; this.onclose && this.onclose({}); }
  }
  FakeWS.OPEN = 1;
  window.WebSocket = FakeWS;
})();
