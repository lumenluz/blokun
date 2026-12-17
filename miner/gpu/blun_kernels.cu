// blun_kernels.cu - BlunMiner GPU kernels (Blokun / BLUN, Argon2id 4 MiB t=1 p=1).  Apache-2.0.
// Compiled with NVRTC to one cubin per GPU architecture (sm_61 .. sm_120) plus a PTX fallback,
// embedded in the host program and loaded with the CUDA driver API (no CUDA runtime needed).
//
// One hash = one lane = one warp of 32 threads = 4 MiB of GPU memory.  Fill kernel derived from
// BntMiner (gacanga/BntMiner): each thread keeps 4 of the 128 words of the current block in
// registers, the BlaMka permutation goes through padded shared memory, diagonals with warp
// shuffles, Argon2i reference blocks prefetched one step ahead.  The fill can be cut into short
// launches (start/end) so that another program's kernels get the GPU between launches.
#include "blun_core.h"

#define FULL_MASK 0xffffffffu
#define SP(w) ((w) + (((w) >> 4) << 2))
#define SMEM_WORDS (128 + 32)
#define LANE_WORDS ((unsigned long long)blun::M_BLOCKS * 128ull)

struct JobParams {
    uint8_t header[84];    // 81 used; bytes 73..76 = hi, 77..80 = lo_base + lane (big-endian)
    uint8_t target[32];
    uint32_t lo_base;
};

__device__ __forceinline__ uint64_t d_rotr(uint64_t x, int n) { return (x >> n) | (x << (64 - n)); }
__device__ __forceinline__ uint64_t d_rotr32(uint64_t x) { return ((uint64_t)(uint32_t)x << 32) | (x >> 32); }
__device__ __forceinline__ uint64_t d_fBlaMka(uint64_t x, uint64_t y)
{
    uint64_t m = (uint64_t)(uint32_t)x * (uint64_t)(uint32_t)y;
    return x + y + 2 * m;
}
__device__ __forceinline__ void d_G(uint64_t& a, uint64_t& b, uint64_t& c, uint64_t& d)
{
    a = d_fBlaMka(a, b);
    d = d_rotr32(d ^ a);
    c = d_fBlaMka(c, d);
    b = d_rotr(b ^ c, 24);
    a = d_fBlaMka(a, b);
    d = d_rotr(d ^ a, 16);
    c = d_fBlaMka(c, d);
    b = d_rotr(b ^ c, 63);
}
__device__ __forceinline__ void d_round4(uint64_t& a, uint64_t& b, uint64_t& c, uint64_t& d, int gbase, int k)
{
    d_G(a, b, c, d);
    b = __shfl_sync(FULL_MASK, b, gbase | ((k + 1) & 3));
    c = __shfl_sync(FULL_MASK, c, gbase | ((k + 2) & 3));
    d = __shfl_sync(FULL_MASK, d, gbase | ((k + 3) & 3));
    d_G(a, b, c, d);
    b = __shfl_sync(FULL_MASK, b, gbase | ((k + 3) & 3));
    c = __shfl_sync(FULL_MASK, c, gbase | ((k + 2) & 3));
    d = __shfl_sync(FULL_MASK, d, gbase | ((k + 1) & 3));
}
__device__ __forceinline__ uint32_t d_ref_index(uint32_t i, uint32_t j1)
{
    uint32_t area = i - 1;
    uint32_t x = __umulhi(j1, j1);
    uint32_t y = __umulhi(area, x);
    return area - 1 - y;
}
__device__ __forceinline__ ulonglong2 xor2(ulonglong2 a, ulonglong2 b)
{
    ulonglong2 r;
    r.x = a.x ^ b.x;
    r.y = a.y ^ b.y;
    return r;
}

__constant__ uint8_t c_salt[13] = { 'b', 'l', 'o', 'k', 'u', 'n', '/', 'p', 'o', 'w', '/', 'v', '1' };

// thread = (lane, k): initial block k (0 or 1) of the lane
extern "C" __global__ void blun_init(uint64_t* __restrict__ mem, int lanes, JobParams jp)
{
    int tid = blockIdx.x * blockDim.x + threadIdx.x;
    if (tid >= lanes * 2) return;
    int lane = tid >> 1, k = tid & 1;
    uint8_t h[81], salt[13];
    for (int i = 0; i < 81; i++) h[i] = jp.header[i];
    for (int i = 0; i < 13; i++) salt[i] = c_salt[i];
    uint32_t lo = jp.lo_base + (uint32_t)lane;
    h[77] = (uint8_t)(lo >> 24);
    h[78] = (uint8_t)(lo >> 16);
    h[79] = (uint8_t)(lo >> 8);
    h[80] = (uint8_t)lo;
    uint64_t H0[8];
    blun::h0(H0, h, salt);
    blun::initial_block(H0, (uint32_t)k, mem + (unsigned long long)lane * LANE_WORDS + (unsigned long long)k * 128ull);
}

// blocks [start, end) of every lane; W warps per CUDA block, one lane per warp
template <int W>
__device__ __forceinline__ void fill_body(uint64_t* __restrict__ mem, const uint32_t* __restrict__ table, uint32_t start, uint32_t end)
{
    __shared__ __align__(16) uint64_t sm[W][SMEM_WORDS];
    const int warp = threadIdx.x >> 5;
    const int t = threadIdx.x & 31;
    const unsigned long long lane = (unsigned long long)blockIdx.x * W + warp;
    uint64_t* s = sm[warp];
    ulonglong2* m2 = (ulonglong2*)(mem + lane * LANE_WORDS);
    const uint32_t half = blun::M_BLOCKS / 2;
    const int row = t >> 2, k = t & 3, gbase = t & ~3;
    const int rw = 16 * row + k;
    const int cw = 2 * row + (k & 1) + 16 * (k >> 1);
    const int sr0 = SP(rw), sr1 = SP(rw + 4), sr2 = SP(rw + 8), sr3 = SP(rw + 12);
    const int sc0 = SP(cw), sc1 = SP(cw + 32), sc2 = SP(cw + 64), sc3 = SP(cw + 96);
    ulonglong2* s2 = (ulonglong2*)s;
    const int sg0 = SP(2 * t) >> 1, sg1 = SP(64 + 2 * t) >> 1;

    ulonglong2 pa = m2[(unsigned long long)(start - 1) * 64 + t];
    ulonglong2 pb = m2[(unsigned long long)(start - 1) * 64 + 32 + t];
    ulonglong2 fa, fb;
    fa.x = fa.y = fb.x = fb.y = 0;
    if (start < half) {
        uint32_t r = __ldg(table + start);
        fa = m2[(unsigned long long)r * 64 + t];
        fb = m2[(unsigned long long)r * 64 + 32 + t];
    }
    for (uint32_t i = start; i < end; i++) {
        ulonglong2 qa, qb;
        if (i < half) {
            qa = fa;
            qb = fb;
            if (i + 1 < half && i + 1 < end) {
                uint32_t r = __ldg(table + i + 1);
                fa = m2[(unsigned long long)r * 64 + t];
                fb = m2[(unsigned long long)r * 64 + 32 + t];
            }
        } else {
            uint64_t w0 = __shfl_sync(FULL_MASK, pa.x, 0);
            uint32_t r = d_ref_index(i, (uint32_t)w0);
            qa = m2[(unsigned long long)r * 64 + t];
            qb = m2[(unsigned long long)r * 64 + 32 + t];
        }
        const ulonglong2 ra = xor2(pa, qa), rb = xor2(pb, qb);
        __syncwarp();
        s2[sg0] = ra;
        s2[sg1] = rb;
        __syncwarp();
        uint64_t a = s[sr0], b = s[sr1], c = s[sr2], d = s[sr3];
        d_round4(a, b, c, d, gbase, k);
        s[sr0] = a; s[sr1] = b; s[sr2] = c; s[sr3] = d;
        __syncwarp();
        a = s[sc0]; b = s[sc1]; c = s[sc2]; d = s[sc3];
        d_round4(a, b, c, d, gbase, k);
        s[sc0] = a; s[sc1] = b; s[sc2] = c; s[sc3] = d;
        __syncwarp();
        pa = xor2(s2[sg0], ra);
        pb = xor2(s2[sg1], rb);
        m2[(unsigned long long)i * 64 + t] = pa;
        m2[(unsigned long long)i * 64 + 32 + t] = pb;
    }
}
extern "C" __global__ void __launch_bounds__(32) blun_fill1(uint64_t* mem, const uint32_t* table, uint32_t s, uint32_t e) { fill_body<1>(mem, table, s, e); }
extern "C" __global__ void __launch_bounds__(64) blun_fill2(uint64_t* mem, const uint32_t* table, uint32_t s, uint32_t e) { fill_body<2>(mem, table, s, e); }
extern "C" __global__ void __launch_bounds__(96) blun_fill3(uint64_t* mem, const uint32_t* table, uint32_t s, uint32_t e) { fill_body<3>(mem, table, s, e); }
extern "C" __global__ void __launch_bounds__(128) blun_fill4(uint64_t* mem, const uint32_t* table, uint32_t s, uint32_t e) { fill_body<4>(mem, table, s, e); }

// thread = lane: tag = H'(32, last block); compare with the target.  found[0] = count, found[1..16] = lanes
extern "C" __global__ void blun_final(const uint64_t* __restrict__ mem, int lanes, JobParams jp, uint32_t* __restrict__ found,
                                      uint8_t* __restrict__ tags)
{
    int lane = blockIdx.x * blockDim.x + threadIdx.x;
    if (lane >= lanes) return;
    uint8_t tag[32];
    blun::final_tag(mem + (unsigned long long)lane * LANE_WORDS + (unsigned long long)(blun::M_BLOCKS - 1) * 128ull, tag);
    if (tags)
        for (int i = 0; i < 32; i++) tags[(unsigned long long)lane * 32 + i] = tag[i];
    if (blun::le_target(tag, jp.target)) {
        uint32_t n = atomicAdd(found, 1u);
        if (n < 16) found[1 + n] = (uint32_t)lane;
    }
}
