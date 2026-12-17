// blun_core.h - Blokun (BLUN) proof of work, shared host/device code.  Apache-2.0.
//
// Blokun PoW (github.com/lumenluz/blokun, src/core/block.js powHash, params.js):
//   Argon2id v0x13, m = 4096 KiB (4096 blocks of 1 KiB), t = 1, p = 1, output 32 bytes,
//   password = block header (81 bytes, nonce = bytes 73..80), salt = "blokun/pow/v1" (13 bytes),
//   no secret, no associated data.  Valid if the 32 output bytes, read big-endian, are <= target.
//
// t = 1, p = 1: one lane, one pass.  Blocks 0 .. m/2-1 use Argon2i addressing (fixed table),
// blocks m/2 .. m-1 use Argon2d addressing (J1 = low 32 bits of block i-1).
// ref(i) = area - 1 - (area * (J1*J1 >> 32) >> 32), area = i - 1.
//
// Every function here is __host__ __device__ so that the cloud tests (g++) and the GPU use the
// very same code.
#pragma once
#ifdef __CUDACC_RTC__
// NVRTC: no system headers
typedef unsigned char uint8_t;
typedef unsigned int uint32_t;
typedef unsigned long long uint64_t;
#else
#include <stdint.h>
#include <string.h>
#endif

#ifndef __CUDACC__
#ifndef __host__
#define __host__
#endif
#ifndef __device__
#define __device__
#endif
#ifndef __forceinline__
#define __forceinline__ inline
#endif
#endif

#define BLUN_HD __host__ __device__ __forceinline__

namespace blun {

static const uint32_t M_BLOCKS = 4096;       // 4 MiB
static const int HEADER_BYTES = 81;
static const int NONCE_OFFSET = 73;          // 8 bytes, big-endian in the reference miner
static const int SALT_BYTES = 13;            // "blokun/pow/v1"

BLUN_HD uint64_t rotr64(uint64_t x, int n) { return (x >> n) | (x << (64 - n)); }

BLUN_HD uint64_t b2_iv(int i)
{
    switch (i) {
    case 0: return 0x6a09e667f3bcc908ULL;
    case 1: return 0xbb67ae8584caa73bULL;
    case 2: return 0x3c6ef372fe94f82bULL;
    case 3: return 0xa54ff53a5f1d36f1ULL;
    case 4: return 0x510e527fade682d1ULL;
    case 5: return 0x9b05688c2b3e6c1fULL;
    case 6: return 0x1f83d9abfb41bd6bULL;
    default: return 0x5be0cd19137e2179ULL;
    }
}

// sigma table packed: 16 nibbles per round (rounds 10 and 11 repeat rounds 0 and 1)
BLUN_HD int b2_sigma(int r, int k)
{
    const uint64_t S[10] = {
        0xfedcba9876543210ULL, 0x357b20c16df984aeULL, 0x491763eadf250c8bULL, 0x8f04a562ebcd1397ULL,
        0xd386cb1efa427509ULL, 0x91ef57d438b0a6c2ULL, 0xb8293670a4def15cULL, 0xa2684f05931ce7bdULL,
        0x5a417d2c803b9ef6ULL, 0x0dc3e9bf5167482aULL };
    return (int)((S[r % 10] >> (4 * k)) & 15);
}

// BLAKE2b compression on 16 message words
BLUN_HD void b2_compress(uint64_t h[8], const uint64_t m[16], uint64_t t0, bool last)
{
    uint64_t v[16];
    for (int i = 0; i < 8; i++) { v[i] = h[i]; v[i + 8] = b2_iv(i); }
    v[12] ^= t0;
    if (last) v[14] = ~v[14];
#define BLUN_B2G(a, b, c, d, x, y)        \
    do {                                  \
        a = a + b + (x);                  \
        d = rotr64(d ^ a, 32);            \
        c = c + d;                        \
        b = rotr64(b ^ c, 24);            \
        a = a + b + (y);                  \
        d = rotr64(d ^ a, 16);            \
        c = c + d;                        \
        b = rotr64(b ^ c, 63);            \
    } while (0)
#ifdef __CUDA_ARCH__
#pragma unroll
#endif
    for (int r = 0; r < 12; r++) {
        BLUN_B2G(v[0], v[4], v[8], v[12], m[b2_sigma(r, 0)], m[b2_sigma(r, 1)]);
        BLUN_B2G(v[1], v[5], v[9], v[13], m[b2_sigma(r, 2)], m[b2_sigma(r, 3)]);
        BLUN_B2G(v[2], v[6], v[10], v[14], m[b2_sigma(r, 4)], m[b2_sigma(r, 5)]);
        BLUN_B2G(v[3], v[7], v[11], v[15], m[b2_sigma(r, 6)], m[b2_sigma(r, 7)]);
        BLUN_B2G(v[0], v[5], v[10], v[15], m[b2_sigma(r, 8)], m[b2_sigma(r, 9)]);
        BLUN_B2G(v[1], v[6], v[11], v[12], m[b2_sigma(r, 10)], m[b2_sigma(r, 11)]);
        BLUN_B2G(v[2], v[7], v[8], v[13], m[b2_sigma(r, 12)], m[b2_sigma(r, 13)]);
        BLUN_B2G(v[3], v[4], v[9], v[14], m[b2_sigma(r, 14)], m[b2_sigma(r, 15)]);
    }
#undef BLUN_B2G
    for (int i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
}

BLUN_HD void b2_init(uint64_t h[8], uint32_t outlen)
{
    for (int i = 0; i < 8; i++) h[i] = b2_iv(i);
    h[0] ^= 0x01010000ULL ^ (uint64_t)outlen;
}

// little-endian byte buffer of 128 bytes kept as 16 words; put one byte at position p
BLUN_HD void put_byte(uint64_t m[16], int p, uint8_t b) { m[p >> 3] |= (uint64_t)b << (8 * (p & 7)); }
BLUN_HD void put_u32(uint64_t m[16], int p, uint32_t x)
{
    for (int i = 0; i < 4; i++) put_byte(m, p + i, (uint8_t)(x >> (8 * i)));
}

// Streaming BLAKE2b with a 128-byte message buffer in words (inputs are short and byte-wise)
struct B2 {
    uint64_t h[8];
    uint64_t m[16];
    uint64_t t;
    int fill;
};
BLUN_HD void b2s_init(B2& s, uint32_t outlen)
{
    b2_init(s.h, outlen);
    for (int i = 0; i < 16; i++) s.m[i] = 0;
    s.t = 0;
    s.fill = 0;
}
BLUN_HD void b2s_byte(B2& s, uint8_t b)
{
    if (s.fill == 128) {
        s.t += 128;
        b2_compress(s.h, s.m, s.t, false);
        for (int i = 0; i < 16; i++) s.m[i] = 0;
        s.fill = 0;
    }
    put_byte(s.m, s.fill++, b);
}
BLUN_HD void b2s_u32(B2& s, uint32_t x) { for (int i = 0; i < 4; i++) b2s_byte(s, (uint8_t)(x >> (8 * i))); }
// whole little-endian 64-bit word (only when fill is a multiple of 8)
BLUN_HD void b2s_word(B2& s, uint64_t w)
{
    if (s.fill == 128) {
        s.t += 128;
        b2_compress(s.h, s.m, s.t, false);
        for (int i = 0; i < 16; i++) s.m[i] = 0;
        s.fill = 0;
    }
    s.m[s.fill >> 3] = w;
    s.fill += 8;
}
BLUN_HD void b2s_final(B2& s)
{
    s.t += (uint64_t)s.fill;
    b2_compress(s.h, s.m, s.t, true);
}

// H0 = BLAKE2b-512(p, T, m, t, v, y, |P|, P, |S|, S, |K|, |X|)  ->  8 words
BLUN_HD void h0(uint64_t out[8], const uint8_t header[81], const uint8_t salt[13])
{
    B2 s;
    b2s_init(s, 64);
    b2s_u32(s, 1);
    b2s_u32(s, 32);
    b2s_u32(s, M_BLOCKS);
    b2s_u32(s, 1);
    b2s_u32(s, 0x13);
    b2s_u32(s, 2);
    b2s_u32(s, 81);
    for (int i = 0; i < 81; i++) b2s_byte(s, header[i]);
    b2s_u32(s, 13);
    for (int i = 0; i < 13; i++) b2s_byte(s, salt[i]);
    b2s_u32(s, 0);
    b2s_u32(s, 0);
    b2s_final(s);
    for (int i = 0; i < 8; i++) out[i] = s.h[i];
}

// Initial block k (0 or 1) = H'(1024, H0 || LE32(k) || LE32(0)), written as 128 words to out
// (out may be a strided store: out[w] for w in 0..127).
BLUN_HD void initial_block(const uint64_t H0[8], uint32_t k, uint64_t* out)
{
    uint64_t v[8], m[16];
    // V1 = BLAKE2b-64(LE32(1024) || H0 || LE32(k) || LE32(0))  (76 bytes)
    for (int i = 0; i < 16; i++) m[i] = 0;
    // byte layout: [0..3]=1024, [4..67]=H0, [68..71]=k, [72..75]=0
    m[0] = 1024ULL | (H0[0] << 32);
    for (int i = 1; i < 8; i++) m[i] = (H0[i - 1] >> 32) | (H0[i] << 32);
    m[8] = (H0[7] >> 32) | ((uint64_t)k << 32);
    m[9] = 0;
    b2_init(v, 64);
    b2_compress(v, m, 76, true);
    out[0] = v[0]; out[1] = v[1]; out[2] = v[2]; out[3] = v[3];
    // V2..V30: BLAKE2b-64(V_{i-1}), 32 bytes each; V31: 64 bytes
    for (int j = 1; j < 31; j++) {
        for (int i = 0; i < 8; i++) m[i] = v[i];
        for (int i = 8; i < 16; i++) m[i] = 0;
        b2_init(v, 64);
        b2_compress(v, m, 64, true);
        if (j < 30) {
            out[4 * j + 0] = v[0]; out[4 * j + 1] = v[1]; out[4 * j + 2] = v[2]; out[4 * j + 3] = v[3];
        } else {
            for (int i = 0; i < 8; i++) out[120 + i] = v[i];
        }
    }
}

// tag = H'(32, last block) = BLAKE2b-32(LE32(32) || block bytes)  ->  32 bytes
BLUN_HD void final_tag(const uint64_t* last, uint8_t out[32])
{
    B2 s;
    b2s_init(s, 32);
    // LE32(32) then 1024 bytes: words are not 8-byte aligned in the stream, shift by 4 bytes
    uint64_t carry = 32;   // low 4 bytes pending
    for (int w = 0; w < 128; w++) {
        uint64_t x = last[w];
        b2s_word(s, carry | (x << 32));
        carry = x >> 32;
    }
    // 4 trailing bytes
    for (int i = 0; i < 4; i++) b2s_byte(s, (uint8_t)(carry >> (8 * i)));
    b2s_final(s);
    for (int i = 0; i < 4; i++)
        for (int b = 0; b < 8; b++) out[8 * i + b] = (uint8_t)(s.h[i] >> (8 * b));
}

// ---------------------------------------------------------------------------
// Argon2 compression G (BlaMka permutation), CPU reference
// ---------------------------------------------------------------------------
BLUN_HD uint64_t fBlaMka(uint64_t x, uint64_t y) { return x + y + 2 * ((uint64_t)(uint32_t)x * (uint64_t)(uint32_t)y); }
BLUN_HD void GB(uint64_t& a, uint64_t& b, uint64_t& c, uint64_t& d)
{
    a = fBlaMka(a, b); d = rotr64(d ^ a, 32);
    c = fBlaMka(c, d); b = rotr64(b ^ c, 24);
    a = fBlaMka(a, b); d = rotr64(d ^ a, 16);
    c = fBlaMka(c, d); b = rotr64(b ^ c, 63);
}
BLUN_HD void P16(uint64_t* v0, uint64_t* v1, uint64_t* v2, uint64_t* v3, uint64_t* v4, uint64_t* v5, uint64_t* v6, uint64_t* v7,
                 uint64_t* v8, uint64_t* v9, uint64_t* v10, uint64_t* v11, uint64_t* v12, uint64_t* v13, uint64_t* v14, uint64_t* v15)
{
    GB(*v0, *v4, *v8, *v12); GB(*v1, *v5, *v9, *v13); GB(*v2, *v6, *v10, *v14); GB(*v3, *v7, *v11, *v15);
    GB(*v0, *v5, *v10, *v15); GB(*v1, *v6, *v11, *v12); GB(*v2, *v7, *v8, *v13); GB(*v3, *v4, *v9, *v14);
}
#ifndef __CUDACC_RTC__
// next = P(prev ^ ref) ^ prev ^ ref   (pass 0)
inline void compress_cpu(const uint64_t* prev, const uint64_t* ref, uint64_t* next)
{
    uint64_t R[128], Q[128];
    for (int i = 0; i < 128; i++) Q[i] = R[i] = prev[i] ^ ref[i];
    for (int i = 0; i < 8; i++) {
        uint64_t* v = Q + 16 * i;
        P16(v, v + 1, v + 2, v + 3, v + 4, v + 5, v + 6, v + 7, v + 8, v + 9, v + 10, v + 11, v + 12, v + 13, v + 14, v + 15);
    }
    for (int i = 0; i < 8; i++) {
        uint64_t* v = Q + 2 * i;
        P16(v, v + 1, v + 16, v + 17, v + 32, v + 33, v + 48, v + 49, v + 64, v + 65, v + 80, v + 81, v + 96, v + 97, v + 112, v + 113);
    }
    for (int i = 0; i < 128; i++) next[i] = Q[i] ^ R[i];
}

#endif

BLUN_HD uint32_t ref_index(uint32_t i, uint32_t j1)
{
    uint64_t area = (uint64_t)i - 1;
    uint64_t x = ((uint64_t)j1 * (uint64_t)j1) >> 32;
    uint64_t y = (area * x) >> 32;
    return (uint32_t)(area - 1 - y);
}

#ifndef __CUDACC_RTC__
// Argon2i reference indices of blocks [0, m/2) (entries 0 and 1 unused)
inline void ref_table(uint32_t m_blocks, uint32_t* table)
{
    const uint32_t seg = m_blocks / 4;
    uint64_t zero[128], input[128], addr[128], tmp[128];
    memset(zero, 0, sizeof zero);
    table[0] = table[1] = 0;
    for (uint32_t slice = 0; slice < 2; slice++) {
        memset(input, 0, sizeof input);
        input[2] = slice;
        input[3] = m_blocks;
        input[4] = 1;
        input[5] = 2;
        uint32_t start = slice == 0 ? 2 : 0;
        if (slice == 0) { input[6]++; compress_cpu(zero, input, tmp); compress_cpu(zero, tmp, addr); }
        for (uint32_t idx = start; idx < seg; idx++) {
            if (idx % 128 == 0) { input[6]++; compress_cpu(zero, input, tmp); compress_cpu(zero, tmp, addr); }
            uint32_t i = slice * seg + idx;
            table[i] = ref_index(i, (uint32_t)addr[idx % 128]);
        }
    }
}

// Full CPU reference.  mem must hold M_BLOCKS * 128 words; table from ref_table(M_BLOCKS).
inline void pow_cpu(const uint8_t header[81], const uint8_t salt[13], const uint32_t* table, uint64_t* mem, uint8_t out[32])
{
    uint64_t H0[8];
    h0(H0, header, salt);
    initial_block(H0, 0, mem);
    initial_block(H0, 1, mem + 128);
    const uint32_t half = M_BLOCKS / 2;
    for (uint32_t i = 2; i < M_BLOCKS; i++) {
        const uint64_t* prev = mem + (size_t)(i - 1) * 128;
        uint32_t r = i < half ? table[i] : ref_index(i, (uint32_t)prev[0]);
        compress_cpu(prev, mem + (size_t)r * 128, mem + (size_t)i * 128);
    }
    final_tag(mem + (size_t)(M_BLOCKS - 1) * 128, out);
}

#endif

// hash <= target, both 32-byte big-endian strings
BLUN_HD bool le_target(const uint8_t* h, const uint8_t* t)
{
    for (int i = 0; i < 32; i++) {
        if (h[i] != t[i]) return h[i] < t[i];
    }
    return true;
}

}   // namespace blun
