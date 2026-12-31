// A página de fora do Bluncard: guarda o saldo de treino para o jogo, que roda numa moldura sem acesso à carteira.
// Tudo que vem da moldura é tratado como desconhecido: só passam oito campos, com tipo e faixa conferidos.
const CHAVE_BLUNCARD = 'bluncard.treino';
export function limpaBluncard(d) {
  const o = {}; if (!d || typeof d !== 'object') return o;
  for (const [k, a, b] of [['saldo', 0, 1e14], ['aposta', 0, 1e14], ['tam', 1, 5]]) if (Number.isSafeInteger(d[k]) && d[k] >= a && d[k] <= b) o[k] = d[k];
  if (d.ciente === true) o.ciente = true;
  if (d.un === 'blun' || d.un === 'kostab') o.un = d.un;
  if (d.tipo === 'blun' || d.tipo === 'carta') o.tipo = d.tipo;
  if (typeof d.chave === 'string' && /^[0-9a-f]{64}$/.test(d.chave)) o.chave = d.chave;
  if (Array.isArray(d.cartas) && d.cartas.length <= 500 && d.cartas.every((h) => Number.isSafeInteger(h) && h > 0 && h < 1e9)) o.cartas = d.cartas.slice();
  return o;
}
export function ligaBluncard(quadro) {
  const ouve = (e) => {
    if (e.source !== quadro.contentWindow || !e.data) return;
    try {
      if (e.data.bluncard === 'som') { if (navigator.audioSession) navigator.audioSession.type = e.data.ligado === true ? 'playback' : 'auto'; }
      else if (e.data.bluncard === 'guarda') localStorage.setItem(CHAVE_BLUNCARD, JSON.stringify(limpaBluncard(e.data.dados)));
      else if (e.data.bluncard === 'le') { let d = null; try { d = JSON.parse(localStorage.getItem(CHAVE_BLUNCARD)); } catch { /* começa do zero */ } e.source.postMessage({ bluncard: 'dados', dados: limpaBluncard(d) }, '*'); }
    } catch { /* sem armazenamento: vale só nesta visita */ }
  };
  addEventListener('message', ouve);
  return () => { removeEventListener('message', ouve); try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch { /* sem suporte */ } };
}
