// Blokun · conferência das partes da pool no relay (auditoria C3). Um módulo só para os dois relays:
// o servidor próprio (Node, Argon2id nativo) e o da Cloudflare (Worker, Argon2id em JavaScript).
// Sem imports: no Worker este arquivo é concatenado ao relay.js pelo relay/build.mjs.

const POOL_ZERO_HEX = '0'.repeat(64);
const poolU32 = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
const poolAlvoDe = (bits) => {
  const e = bits >>> 24, m = BigInt(bits & 0x7fffff);
  return e <= 3 ? m >> BigInt(8 * (3 - e)) : m << BigInt(8 * (e - 3));
};
const poolHex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const poolDeBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function extrairMetaParte(b) {
  if (b.length < 90 || b[0] !== 1) return null;
  let o = 82; const lc = (b[o] << 8) | b[o + 1]; o += 2 + lc; const nr = b[o]; o += 1 + 32 * nr;
  if (o + 2 > b.length) return null;
  const lm = (b[o] << 8) | b[o + 1]; o += 2;
  if (lm < 74 || o + lm > b.length) return null;
  const meta = b.subarray(o, o + lm);
  return meta[0] === 2 ? meta : null;
}

/**
 * @param {object} o
 * @param {{ exec: Function }} o.sql   mesma interface do SQL do Durable Object
 * @param {string} o.netTag            rede (ex.: 'blokun-1')
 * @param {(cabecalho: Uint8Array) => Promise<Uint8Array>|Uint8Array} o.hash  Argon2id oficial do cabeçalho (81 bytes)
 * @returns {(bytes: Uint8Array) => Promise<string|null>}  motivo da recusa, ou null se a parte serve
 */
export function criarVerificadorDeParte({ sql, netTag, hash, targetFromIndex = null }) {
  const trabalhoRecente = [];
  // Pré-carrega o trabalho recente do banco ao reiniciar, para o filtro anti-spam já começar ativo.
  try {
    const antigas = sql.exec('SELECT json FROM events WHERE kind = 4749 AND t = ? ORDER BY created_at DESC LIMIT 200', netTag).toArray().reverse();
    for (const row of antigas) {
      const meta = extrairMetaParte(poolDeBase64(JSON.parse(row.json).content));
      if (!meta) continue;
      const alvo = poolAlvoDe(poolU32(meta, 69));
      if (alvo > 0n) trabalhoRecente.push((1n << 256n) / (alvo + 1n));
    }
  } catch { /* banco vazio na primeira inicialização */ }

  const alvoRedeBanco = () => {
    try {
      if (targetFromIndex) {
        const bits = targetFromIndex();
        return bits == null ? null : poolAlvoDe(bits);
      }
      const row = sql.exec('SELECT json FROM events WHERE kind = 4747 AND t = ? ORDER BY h DESC, created_at DESC LIMIT 1', netTag).toArray()[0];
      if (!row) return null;
      const bytes = poolDeBase64(JSON.parse(row.json).content);
      if (bytes.length < 81) return null;
      const alvo = poolAlvoDe(poolU32(bytes, 69));
      return alvo > 0n ? alvo : null;
    } catch { return null; }
  };

  return async function verificarParte(b) {
    try {
      const meta = extrairMetaParte(b);
      if (!meta) return 'meta da parte';
      const altura = poolU32(meta, 33);
      const antHex = poolHex(meta.subarray(1, 33));
      if (altura === 0) {
        if (antHex !== POOL_ZERO_HEX) return 'parte inicial com anterior preenchido';
      } else if (!sql.exec('SELECT 1 FROM events WHERE kind = 4749 AND x = ? LIMIT 1', antHex).toArray().length) {
        return 'parte anterior desconhecida no relay';
      }
      const cab = b.subarray(1, 82);
      const alvo = poolAlvoDe(poolU32(meta, 69));
      let alvoRede = poolAlvoDe(poolU32(cab, 69));
      const alvoReal = alvoRedeBanco();
      if (alvoReal && alvoRede > alvoReal * 4n) alvoRede = alvoReal * 4n;
      if (alvo <= 0n || alvo > alvoRede * 1_000_000n) return 'alvo da parte fácil demais';
      const trabalho = (1n << 256n) / (alvo + 1n);
      // parte muito mais fácil que as recentes: lixo barato para empurrar o histórico (as verdadeiras seguem o ajuste)
      if (trabalhoRecente.length >= 20) {
        const ord = [...trabalhoRecente].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
        if (trabalho * 50n < ord[ord.length >> 1]) return 'parte fácil demais para a pool';
      }
      if (hash) {
        let h;
        try { h = await hash(new Uint8Array(cab)); }
        catch { return 'rate-limited: verificador de partes ocupado'; }
        if (BigInt('0x' + poolHex(h)) > alvo) return 'prova de trabalho insuficiente';
      }
      trabalhoRecente.push(trabalho); if (trabalhoRecente.length > 200) trabalhoRecente.shift();
      return null;
    } catch { return 'parte'; }
  };
}
