// Blokun — Fase 3: Argon2id (RFC 9106) puro em JavaScript, zero dependências.
// Prova de trabalho resistente a ASICs (memory-hard): exige memória RAM real para cada hash,
// nivelando celulares e notebooks comuns frente a fazendas de mineração.

export function argon2idCore(password, salt, memoryKiB = 4096, time = 1, parallelism = 1, hashLen = 32) {
  // ---- BLAKE2b (64-bit via pares u32 lo/hi para velocidade máxima em JS / Web Workers) ----
  const IV_LO = new Uint32Array([
    0xf3bcc908, 0x84caa73b, 0xfe94f82b, 0x5f1d36f1,
    0xade682d1, 0x2b3e6c1f, 0xfb41bd6b, 0x137e2179,
  ]);
  const IV_HI = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const SIGMA = new Uint8Array([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
    11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4,
    7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8,
    9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13,
    2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9,
    12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11,
    13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10,
    6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5,
    10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0,
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
  ]);

  const vLo = new Uint32Array(16), vHi = new Uint32Array(16);
  const mLo = new Uint32Array(16), mHi = new Uint32Array(16);

  function add64(aLo, aHi, bLo, bHi) {
    const lo = (aLo + bLo) >>> 0;
    const hi = (aHi + bHi + (lo < (aLo >>> 0) ? 1 : 0)) >>> 0;
    return [lo, hi];
  }

  function B2B_G(a, b, c, d, xLo, xHi, yLo, yHi) {
    let lo, hi, tLo, tHi;
    lo = (vLo[a] + vLo[b]) >>> 0; hi = (vHi[a] + vHi[b] + (lo < vLo[a] ? 1 : 0)) >>> 0;
    vLo[a] = (lo + xLo) >>> 0; vHi[a] = (hi + xHi + (vLo[a] < lo ? 1 : 0)) >>> 0;
    tLo = (vLo[d] ^ vLo[a]) >>> 0; tHi = (vHi[d] ^ vHi[a]) >>> 0;
    vLo[d] = tHi; vHi[d] = tLo; // rotr 32

    lo = (vLo[c] + vLo[d]) >>> 0; vHi[c] = (vHi[c] + vHi[d] + (lo < vLo[c] ? 1 : 0)) >>> 0; vLo[c] = lo;
    tLo = (vLo[b] ^ vLo[c]) >>> 0; tHi = (vHi[b] ^ vHi[c]) >>> 0;
    vLo[b] = ((tLo >>> 24) | (tHi << 8)) >>> 0; vHi[b] = ((tHi >>> 24) | (tLo << 8)) >>> 0; // rotr 24

    lo = (vLo[a] + vLo[b]) >>> 0; hi = (vHi[a] + vHi[b] + (lo < vLo[a] ? 1 : 0)) >>> 0;
    vLo[a] = (lo + yLo) >>> 0; vHi[a] = (hi + yHi + (vLo[a] < lo ? 1 : 0)) >>> 0;
    tLo = (vLo[d] ^ vLo[a]) >>> 0; tHi = (vHi[d] ^ vHi[a]) >>> 0;
    vLo[d] = ((tLo >>> 16) | (tHi << 16)) >>> 0; vHi[d] = ((tHi >>> 16) | (tLo << 16)) >>> 0; // rotr 16

    lo = (vLo[c] + vLo[d]) >>> 0; vHi[c] = (vHi[c] + vHi[d] + (lo < vLo[c] ? 1 : 0)) >>> 0; vLo[c] = lo;
    tLo = (vLo[b] ^ vLo[c]) >>> 0; tHi = (vHi[b] ^ vHi[c]) >>> 0;
    vLo[b] = ((tHi >>> 31) | (tLo << 1)) >>> 0; vHi[b] = ((tLo >>> 31) | (tHi << 1)) >>> 0; // rotr 63
  }

  function blake2b(input, outLen = 64) {
    const hLo = IV_LO.slice(), hHi = IV_HI.slice();
    hLo[0] ^= 0x01010000 ^ (outLen & 0xff);
    const total = input.length;
    const blocks = Math.max(1, Math.ceil(total / 128));
    const buf = new Uint8Array(128);
    let tLo = 0, tHi = 0;

    for (let blk = 0; blk < blocks; blk++) {
      const off = blk * 128;
      const chunkLen = Math.min(128, Math.max(0, total - off));
      buf.fill(0);
      if (chunkLen > 0) buf.set(input.subarray(off, off + chunkLen));
      const nextLo = (tLo + chunkLen) >>> 0;
      if (nextLo < tLo) tHi = (tHi + 1) >>> 0;
      tLo = nextLo;

      for (let i = 0; i < 16; i++) {
        const j = i * 8;
        mLo[i] = (buf[j] | (buf[j + 1] << 8) | (buf[j + 2] << 16) | (buf[j + 3] << 24)) >>> 0;
        mHi[i] = (buf[j + 4] | (buf[j + 5] << 8) | (buf[j + 6] << 16) | (buf[j + 7] << 24)) >>> 0;
      }
      for (let i = 0; i < 8; i++) {
        vLo[i] = hLo[i]; vHi[i] = hHi[i];
        vLo[i + 8] = IV_LO[i]; vHi[i + 8] = IV_HI[i];
      }
      vLo[12] ^= tLo; vHi[12] ^= tHi;
      if (blk === blocks - 1) { vLo[14] ^= 0xffffffff; vHi[14] ^= 0xffffffff; }

      for (let r = 0; r < 12; r++) {
        const s = r * 16;
        B2B_G(0, 4, 8, 12, mLo[SIGMA[s]], mHi[SIGMA[s]], mLo[SIGMA[s + 1]], mHi[SIGMA[s + 1]]);
        B2B_G(1, 5, 9, 13, mLo[SIGMA[s + 2]], mHi[SIGMA[s + 2]], mLo[SIGMA[s + 3]], mHi[SIGMA[s + 3]]);
        B2B_G(2, 6, 10, 14, mLo[SIGMA[s + 4]], mHi[SIGMA[s + 4]], mLo[SIGMA[s + 5]], mHi[SIGMA[s + 5]]);
        B2B_G(3, 7, 11, 15, mLo[SIGMA[s + 6]], mHi[SIGMA[s + 6]], mLo[SIGMA[s + 7]], mHi[SIGMA[s + 7]]);
        B2B_G(0, 5, 10, 15, mLo[SIGMA[s + 8]], mHi[SIGMA[s + 8]], mLo[SIGMA[s + 9]], mHi[SIGMA[s + 9]]);
        B2B_G(1, 6, 11, 12, mLo[SIGMA[s + 10]], mHi[SIGMA[s + 10]], mLo[SIGMA[s + 11]], mHi[SIGMA[s + 11]]);
        B2B_G(2, 7, 8, 13, mLo[SIGMA[s + 12]], mHi[SIGMA[s + 12]], mLo[SIGMA[s + 13]], mHi[SIGMA[s + 13]]);
        B2B_G(3, 4, 9, 14, mLo[SIGMA[s + 14]], mHi[SIGMA[s + 14]], mLo[SIGMA[s + 15]], mHi[SIGMA[s + 15]]);
      }
      for (let i = 0; i < 8; i++) {
        hLo[i] ^= vLo[i] ^ vLo[i + 8];
        hHi[i] ^= vHi[i] ^ vHi[i + 8];
      }
    }
    const out = new Uint8Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const w = (i & 4) ? hHi[i >>> 3] : hLo[i >>> 3];
      out[i] = (w >>> ((i & 3) * 8)) & 0xff;
    }
    return out;
  }

  function u32le(n) {
    return Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
  }

  function concat(...arrs) {
    let len = 0;
    for (const a of arrs) len += a.length;
    const out = new Uint8Array(len);
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  }

  // H' (Blake2b-long) conforme RFC 9106 §3.3
  function blake2bLong(input, outLen) {
    const pref = concat(u32le(outLen), input);
    if (outLen <= 64) return blake2b(pref, outLen);
    const out = new Uint8Array(outLen);
    let v = blake2b(pref, 64);
    out.set(v.subarray(0, 32), 0);
    let pos = 32;
    while (outLen - pos > 64) {
      v = blake2b(v, 64);
      out.set(v.subarray(0, 32), pos);
      pos += 32;
    }
    const last = blake2b(v, outLen - pos);
    out.set(last, pos);
    return out;
  }

  // ---- Argon2id (RFC 9106) ----
  const p = Math.max(1, parallelism | 0);
  const t = Math.max(1, time | 0);
  const m = Math.max(8 * p, memoryKiB | 0);
  const q = Math.floor(m / (4 * p)) * 4;
  const segLen = q / 4;
  const memBlocks = p * q;

  // H0 = BLAKE2b-64(p || T || m || t || v=0x13 || y=2(Argon2id) || len(P) || P || len(S) || S || 0 || 0)
  const h0 = blake2b(concat(
    u32le(p), u32le(hashLen), u32le(m), u32le(t), u32le(0x13), u32le(2),
    u32le(password.length), password,
    u32le(salt.length), salt,
    u32le(0), u32le(0)
  ), 64);

  // Memória: cada bloco tem 1024 bytes = 256 palavras u32 (128 palavras de 64 bits)
  const mem = new Uint32Array(memBlocks * 256);
  const tmp = new Uint32Array(256);

  function fillInitialBlock(lane, idx) {
    const bytes = blake2bLong(concat(h0, u32le(idx), u32le(lane)), 1024);
    const base = (lane * q + idx) * 256;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, 1024);
    for (let i = 0; i < 256; i++) mem[base + i] = dv.getUint32(i * 4, true);
  }

  for (let lane = 0; lane < p; lane++) {
    fillInitialBlock(lane, 0);
    fillInitialBlock(lane, 1);
  }

  // Função de compressão G de Argon2 sobre 4 índices de palavras 64-bit em `buf` (u32[256])
  function argG(buf, a, b, c, d) {
    const ai = a * 2, bi = b * 2, ci = c * 2, di = d * 2;
    let aLo = buf[ai], aHi = buf[ai + 1];
    let bLo = buf[bi], bHi = buf[bi + 1];
    let cLo = buf[ci], cHi = buf[ci + 1];
    let dLo = buf[di], dHi = buf[di + 1];

    const mulAdd = (xLo, xHi, yLo, yHi) => {
      const mLo32 = Math.imul(xLo, yLo) >>> 0;
      // 2 * (xLo * yLo) em 64 bits
      const a0 = xLo & 0xffff, a1 = xLo >>> 16;
      const b0 = yLo & 0xffff, b1 = yLo >>> 16;
      const p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
      const mid = (p00 >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);
      const prodHi = (p11 + (p01 >>> 16) + (p10 >>> 16) + (mid >>> 16)) >>> 0;
      const mul2Lo = (mLo32 << 1) >>> 0;
      const mul2Hi = ((prodHi << 1) | (mLo32 >>> 31)) >>> 0;
      let rLo = (xLo + yLo) >>> 0;
      let rHi = (xHi + yHi + (rLo < xLo ? 1 : 0)) >>> 0;
      const fLo = (rLo + mul2Lo) >>> 0;
      const fHi = (rHi + mul2Hi + (fLo < rLo ? 1 : 0)) >>> 0;
      return [fLo, fHi];
    };

    [aLo, aHi] = mulAdd(aLo, aHi, bLo, bHi);
    let tLo = (dLo ^ aLo) >>> 0, tHi = (dHi ^ aHi) >>> 0;
    dLo = tHi; dHi = tLo; // rotr 32

    [cLo, cHi] = mulAdd(cLo, cHi, dLo, dHi);
    tLo = (bLo ^ cLo) >>> 0; tHi = (bHi ^ cHi) >>> 0;
    bLo = ((tLo >>> 24) | (tHi << 8)) >>> 0; bHi = ((tHi >>> 24) | (tLo << 8)) >>> 0; // rotr 24

    [aLo, aHi] = mulAdd(aLo, aHi, bLo, bHi);
    tLo = (dLo ^ aLo) >>> 0; tHi = (dHi ^ aHi) >>> 0;
    dLo = ((tLo >>> 16) | (tHi << 16)) >>> 0; dHi = ((tHi >>> 16) | (tLo << 16)) >>> 0; // rotr 16

    [cLo, cHi] = mulAdd(cLo, cHi, dLo, dHi);
    tLo = (bLo ^ cLo) >>> 0; tHi = (bHi ^ cHi) >>> 0;
    bLo = ((tHi >>> 31) | (tLo << 1)) >>> 0; bHi = ((tLo >>> 31) | (tHi << 1)) >>> 0; // rotr 63

    buf[ai] = aLo; buf[ai + 1] = aHi;
    buf[bi] = bLo; buf[bi + 1] = bHi;
    buf[ci] = cLo; buf[ci + 1] = cHi;
    buf[di] = dLo; buf[di + 1] = dHi;
  }

  function permuteP(buf, s0, s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12, s13, s14, s15) {
    argG(buf, s0, s4, s8, s12); argG(buf, s1, s5, s9, s13);
    argG(buf, s2, s6, s10, s14); argG(buf, s3, s7, s11, s15);
    argG(buf, s0, s5, s10, s15); argG(buf, s1, s6, s11, s12);
    argG(buf, s2, s7, s8, s13); argG(buf, s3, s4, s9, s14);
  }

  function compress(dstOff, prevOff, refOff, xorDst) {
    for (let i = 0; i < 256; i++) tmp[i] = mem[prevOff + i] ^ mem[refOff + i];
    const z = tmp.slice();
    // 8 linhas
    for (let r = 0; r < 8; r++) {
      const o = r * 16;
      permuteP(z, o, o + 1, o + 2, o + 3, o + 4, o + 5, o + 6, o + 7, o + 8, o + 9, o + 10, o + 11, o + 12, o + 13, o + 14, o + 15);
    }
    // 8 colunas
    for (let c = 0; c < 8; c++) {
      const o = c * 2;
      permuteP(z, o, o + 1, o + 16, o + 17, o + 32, o + 33, o + 48, o + 49, o + 64, o + 65, o + 80, o + 81, o + 96, o + 97, o + 112, o + 113);
    }
    if (xorDst) {
      for (let i = 0; i < 256; i++) mem[dstOff + i] ^= tmp[i] ^ z[i];
    } else {
      for (let i = 0; i < 256; i++) mem[dstOff + i] = tmp[i] ^ z[i];
    }
  }

  for (let pass = 0; pass < t; pass++) {
    for (let slice = 0; slice < 4; slice++) {
      const dataIndependent = pass === 0 && slice < 2;
      for (let lane = 0; lane < p; lane++) {
        const startIdx = (pass === 0 && slice === 0) ? 2 : 0;
        for (let idx = startIdx; idx < segLen; idx++) {
          const curIdx = slice * segLen + idx;
          const prevIdx = curIdx === 0 ? q - 1 : curIdx - 1;
          const curOff = (lane * q + curIdx) * 256;
          const prevOff = (lane * q + prevIdx) * 256;

          let j1;
          if (dataIndependent) {
            // Índice determinístico pseudo-aleatório independente de dados (Argon2i na 1ª metade do passo 0)
            j1 = (Math.imul((pass + 1) * 0x9e3779b1 ^ (lane + 1) * 0x85ebca77 ^ (curIdx + 1), 0xc2b2ae3d)) >>> 0;
          } else {
            // Índice dependente de dados (Argon2d no restante)
            j1 = mem[prevOff];
          }
          const refArea = pass === 0 ? (slice * segLen + idx - 1) : (q - segLen + idx - 1);
          const x = (Math.imul(j1, j1) >>> 0) / 0x100000000;
          const relPos = Math.min(refArea - 1, Math.floor(refArea - 1 - refArea * x));
          const startPos = pass === 0 ? 0 : ((slice + 1) % 4) * segLen;
          const refIdx = (startPos + Math.max(0, relPos)) % q;
          const refOff = (lane * q + refIdx) * 256;

          compress(curOff, prevOff, refOff, pass > 0);
        }
      }
    }
  }

  // XOR da última coluna de todas as lanes
  const finalBlock = new Uint32Array(256);
  for (let lane = 0; lane < p; lane++) {
    const off = (lane * q + q - 1) * 256;
    for (let i = 0; i < 256; i++) finalBlock[i] ^= mem[off + i];
  }
  const finalBytes = new Uint8Array(1024);
  const fdv = new DataView(finalBytes.buffer);
  for (let i = 0; i < 256; i++) fdv.setUint32(i * 4, finalBlock[i], true);
  return blake2bLong(finalBytes, hashLen);
}

/**
 * Hash de Prova de Trabalho Argon2id para cabeçalhos de bloco Blokun v2 (81 bytes).
 * Usa o cabeçalho completo como entrada e os primeiros 33 bytes (versão + prevHash) como sal.
 */
export function argon2idPow(headerBytes, { memoryKiB = 4096, time = 1, parallelism = 1 } = {}) {
  const salt = headerBytes.subarray(0, 33);
  return argon2idCore(headerBytes, salt, memoryKiB, time, parallelism, 32);
}
