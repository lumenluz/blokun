// O jogo roda numa moldura isolada, sem acesso ao armazenamento do site. Quem guarda o saldo e as cartas de treino é a página de fora,
// que só aceita campos conhecidos (src/ui/bluncard-moldura.js). Sem resposta, vale só nesta visita.
const M = await new Promise((ok) => {
  if (parent === window) return ok({}); const fim = (d) => { removeEventListener('message', ouve); clearTimeout(t); ok(d); }, ouve = (e) => { if (e.source === parent && e.data?.bluncard === 'dados' && typeof e.data.dados === 'object') fim({ ...e.data.dados }); }, t = setTimeout(fim, 700, {});
  addEventListener('message', ouve); parent.postMessage({ bluncard: 'le' }, '*');
});
export const guarda = { le: (k, d) => M[k] ?? d, poe: (k, v) => { M[k] = v; if (parent !== window) parent.postMessage({ bluncard: 'guarda', dados: { ...M } }, '*'); } };
