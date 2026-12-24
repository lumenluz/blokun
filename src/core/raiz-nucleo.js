// Blokun — Endereço Raiz · motor que calcula um galho da raiz (docs/ENDERECO-RAIZ.md, seção 10).
//
// Galho = 2^corte chaves vizinhas, das sementes delas até um nó só. É a mesma conta de criarRaiz() em raiz.js, a
// referência, feita sem espera entre os hashes para rodar em workers. tests/raiz-criacao.test.mjs compara as duas.
//
// A função é copiada como texto para dentro do worker: não pode usar nada de fora dela.
export function nucleoRaiz() {
  const K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const IV = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Int32Array(64), H = new Int32Array(8);
  /** Uma compressão do SHA-256 sobre W[0..15], com o estado em H. */
  function comprimir() {
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15], y = W[i - 2];
      W[i] = (W[i - 16] + W[i - 7] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3))
        + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7], t = 0;
    // quatro rodadas por volta: as variáveis giram no lugar, sem trocar oito valores a cada uma
    for (let i = 0; i < 64; i += 4) {
      t = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + (g ^ (e & (f ^ g))) + K[i] + W[i]) | 0;
      d = (d + t) | 0;
      h = (t + (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) | (c & (a | b)))) | 0;
      t = (g + (((d >>> 6) | (d << 26)) ^ ((d >>> 11) | (d << 21)) ^ ((d >>> 25) | (d << 7))) + (f ^ (d & (e ^ f))) + K[i + 1] + W[i + 1]) | 0;
      c = (c + t) | 0;
      g = (t + (((h >>> 2) | (h << 30)) ^ ((h >>> 13) | (h << 19)) ^ ((h >>> 22) | (h << 10))) + ((h & a) | (b & (h | a)))) | 0;
      t = (f + (((c >>> 6) | (c << 26)) ^ ((c >>> 11) | (c << 21)) ^ ((c >>> 25) | (c << 7))) + (e ^ (c & (d ^ e))) + K[i + 2] + W[i + 2]) | 0;
      b = (b + t) | 0;
      f = (t + (((g >>> 2) | (g << 30)) ^ ((g >>> 13) | (g << 19)) ^ ((g >>> 22) | (g << 10))) + ((g & h) | (a & (g | h)))) | 0;
      t = (e + (((b >>> 6) | (b << 26)) ^ ((b >>> 11) | (b << 21)) ^ ((b >>> 25) | (b << 7))) + (d ^ (b & (c ^ d))) + K[i + 3] + W[i + 3]) | 0;
      a = (a + t) | 0;
      e = (t + (((f >>> 2) | (f << 30)) ^ ((f >>> 13) | (f << 19)) ^ ((f >>> 22) | (f << 10))) + ((f & g) | (h & (f | g)))) | 0;
      // depois de quatro rodadas: a,b,c,d ↔ e,f,g,h
      t = a; a = e; e = t; t = b; b = f; f = t; t = c; c = g; g = t; t = d; d = h; h = t;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }

  const bloco = new Uint8Array(1_280), vista = new DataView(bloco.buffer); // cabe a maior entrada: 34 pontas de 32 bytes
  /** SHA-256 dos primeiros n bytes de `bloco`. */
  function sha(n) {
    const fim = (n + 72) >> 6 << 6;
    bloco.fill(0, n, fim); bloco[n] = 0x80; vista.setUint32(fim - 4, n * 8);
    H.set(IV);
    for (let p = 0; p < fim; p += 64) { for (let i = 0; i < 16; i++) W[i] = vista.getInt32(p + 4 * i); comprimir(); }
  }
  const saida = () => { const o = new Uint8Array(32), v = new DataView(o.buffer); for (let i = 0; i < 8; i++) v.setInt32(4 * i, H[i]); return o; };
  const texto = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  function hash(...partes) { let n = 0; for (const p of partes) { bloco.set(p, n); n += p.length; } sha(n); return saida(); }
  const u32 = (n) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n);

  const PUB = texto('blokun/pubseed'), SK = texto('blokun/sk'), ADDR = texto('blokun/addr'), FOLHA = texto('blokun/raiz/folha'), NO = texto('blokun/raiz/no');

  /** Ponta da cadeia `c`: 255 vezes SHA-256(0x01 ‖ pubSeed ‖ c ‖ passo ‖ x), entrada de 67 bytes em dois blocos. */
  function ponta(ps, c, x) {
    let v0 = x[0], v1 = x[1], v2 = x[2], v3 = x[3], v4 = x[4], v5 = x[5], v6 = x[6], v7 = x[7];
    const p0 = 0x01000000 | (ps[0] >>> 8), p8 = (ps[7] << 24) | (c << 16);
    for (let j = 0; j < 255; j++) {
      W[0] = p0;
      for (let i = 1; i < 8; i++) W[i] = (ps[i - 1] << 24) | (ps[i] >>> 8);
      W[8] = p8 | (j << 8) | (v0 >>> 24);
      W[9] = (v0 << 8) | (v1 >>> 24); W[10] = (v1 << 8) | (v2 >>> 24); W[11] = (v2 << 8) | (v3 >>> 24); W[12] = (v3 << 8) | (v4 >>> 24);
      W[13] = (v4 << 8) | (v5 >>> 24); W[14] = (v5 << 8) | (v6 >>> 24); W[15] = (v6 << 8) | (v7 >>> 24);
      H.set(IV); comprimir();
      W.fill(0, 1, 15); W[0] = (v7 << 8) | 0x80; W[15] = 536;
      comprimir();
      v0 = H[0]; v1 = H[1]; v2 = H[2]; v3 = H[3]; v4 = H[4]; v5 = H[5]; v6 = H[6]; v7 = H[7];
    }
  }
  const palavras = new Int32Array(8), pub = new Int32Array(8);

  /** Endereço W-OTS+ da chave i. */
  function endereco(mestra, i) {
    const n = u32(i), pubSeed = hash(PUB, mestra, n), pontas = new Uint8Array(34 * 32), v = new DataView(pontas.buffer);
    pub.set(H);
    for (let c = 0; c < 34; c++) {
      hash(SK, mestra, n, Uint8Array.of(c)); palavras.set(H);
      ponta(pub, c, palavras);
      for (let k = 0; k < 8; k++) v.setInt32(32 * c + 4 * k, H[k]);
    }
    return hash(ADDR, pubSeed, pontas);
  }

  /** Folha da chave i. */
  const folha = (mestra, i) => hash(FOLHA, u32(i), endereco(mestra, i));

  /** Nó do nível `corte` na posição `parte`: resume as chaves parte·2^corte até a última antes da parte seguinte. */
  function galho(mestra, corte, parte) {
    const base = parte * 2 ** corte;
    let nos = Array.from({ length: 2 ** corte }, (_, k) => folha(mestra, base + k));
    for (let l = 0; l < corte; l++) nos = Array.from({ length: nos.length / 2 }, (_, k) => hash(NO, Uint8Array.of(l), u32((base >> (l + 1)) + k), nos[2 * k], nos[2 * k + 1]));
    bloco.fill(0); W.fill(0); palavras.fill(0); // não deixa segredo para trás
    return nos[0];
  }
  return { galho, folha, endereco };
}
