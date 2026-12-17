// Modified by the Blokun project (2026-12-17): version/name strings and help text only; mining logic unchanged.
// blun_host.cpp - BlunMiner GPU engine (host side), Blokun (BLUN) Argon2id 4 MiB t=1 p=1.  Apache-2.0.
//
// Portable: talks to the NVIDIA driver directly (CUDA driver API loaded at run time from
// libcuda.so.1 / nvcuda.dll), no CUDA runtime or toolkit needed on the mining machine.  The
// kernels (src/blun_kernels.cu) are embedded as cubins for sm_50 .. sm_120 plus a PTX fallback
// (src/blun_kernels_gen.h, made by tools/build_kernels.py).
//
// Modes
//   blun_gpu --list                 visible NVIDIA GPUs
//   blun_gpu --test                 GPU results compared with the CPU reference (+ real mainnet block 107)
//   blun_gpu --bench 60             hash rate of every selected GPU
//   blun_gpu                        mining engine driven by stdin / stdout (client.mjs):
//        stdin : JOB <id> <header 162 hex> <target 64 hex>  |  IDLE  |  QUIT
//        stdout: READY <dev> <name> lanes=<n> bus=<pci> | RATE <dev> <H/s> | TOTAL <H/s>
//                FOUND <id> <header 162 hex> dev=<n> | ERR <text> | LOG <text>
//   Options: --devices 0,1 (CUDA indices; CUDA_VISIBLE_DEVICES also works), --lanes N (per GPU),
//            --wpb W (warps per CUDA block, 1..4), --chunk C (Argon2 blocks per launch, dual mining),
//            --prio lo|hi (stream priority), --sleep-us U (pause after each batch), --rate S
#include "blun_core.h"
#include "blun_kernels_gen.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <vector>
#include <thread>
#include <mutex>
#include <atomic>
#include <chrono>
#include <random>

#ifdef _WIN32
#include <windows.h>
#define CUAPI __stdcall
#else
#include <dlfcn.h>
#define CUAPI
#endif

static const char* VERSION = "Blokun Official Miner GPU engine 1.0.0 (based on BlunMiner 1.0.2 by gacanga)";

// ------------------------------------------------------------------ minimal CUDA driver API
typedef int CUresult;
typedef int CUdevice;
typedef struct CUctx_st* CUcontext;
typedef struct CUmod_st* CUmodule;
typedef struct CUfunc_st* CUfunction;
typedef struct CUstream_st* CUstream;
typedef unsigned long long CUdeviceptr;
enum {
    ATTR_MAX_THREADS_PER_SM = 39, ATTR_SM_COUNT = 16, ATTR_CC_MAJOR = 75, ATTR_CC_MINOR = 76,
};
struct Cu {
    CUresult(CUAPI* Init)(unsigned);
    CUresult(CUAPI* DriverGetVersion)(int*);
    CUresult(CUAPI* DeviceGetCount)(int*);
    CUresult(CUAPI* DeviceGet)(CUdevice*, int);
    CUresult(CUAPI* DeviceGetName)(char*, int, CUdevice);
    CUresult(CUAPI* DeviceGetAttribute)(int*, int, CUdevice);
    CUresult(CUAPI* DeviceTotalMem)(size_t*, CUdevice);
    CUresult(CUAPI* DeviceGetPCIBusId)(char*, int, CUdevice);
    CUresult(CUAPI* CtxCreate)(CUcontext*, unsigned, CUdevice);
    CUresult(CUAPI* CtxDestroy)(CUcontext);
    CUresult(CUAPI* CtxSetCurrent)(CUcontext);
    CUresult(CUAPI* CtxGetStreamPriorityRange)(int*, int*);
    CUresult(CUAPI* ModuleLoadData)(CUmodule*, const void*);
    CUresult(CUAPI* ModuleGetFunction)(CUfunction*, CUmodule, const char*);
    CUresult(CUAPI* ModuleUnload)(CUmodule);
    CUresult(CUAPI* MemAlloc)(CUdeviceptr*, size_t);
    CUresult(CUAPI* MemFree)(CUdeviceptr);
    CUresult(CUAPI* MemGetInfo)(size_t*, size_t*);
    CUresult(CUAPI* MemcpyHtoD)(CUdeviceptr, const void*, size_t);
    CUresult(CUAPI* MemcpyDtoH)(void*, CUdeviceptr, size_t);
    CUresult(CUAPI* MemcpyDtoHAsync)(void*, CUdeviceptr, size_t, CUstream);
    CUresult(CUAPI* MemsetD32Async)(CUdeviceptr, unsigned, size_t, CUstream);
    CUresult(CUAPI* StreamCreateWithPriority)(CUstream*, unsigned, int);
    CUresult(CUAPI* StreamSynchronize)(CUstream);
    CUresult(CUAPI* StreamDestroy)(CUstream);
    CUresult(CUAPI* LaunchKernel)(CUfunction, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, CUstream, void**,
                                  void**);
    CUresult(CUAPI* GetErrorString)(CUresult, const char**);
};
static Cu cu;

static bool load_driver(std::string& err)
{
#ifdef _WIN32
    HMODULE h = LoadLibraryA("nvcuda.dll");
    if (!h) { err = "nvcuda.dll not found (NVIDIA driver missing?)"; return false; }
#define SYM(field, name) cu.field = (decltype(cu.field))GetProcAddress(h, name)
#else
    void* h = dlopen("libcuda.so.1", RTLD_NOW);
    if (!h) h = dlopen("libcuda.so", RTLD_NOW);
    if (!h) { err = "libcuda.so.1 not found (NVIDIA driver missing?)"; return false; }
#define SYM(field, name) cu.field = (decltype(cu.field))dlsym(h, name)
#endif
    SYM(Init, "cuInit");
    SYM(DriverGetVersion, "cuDriverGetVersion");
    SYM(DeviceGetCount, "cuDeviceGetCount");
    SYM(DeviceGet, "cuDeviceGet");
    SYM(DeviceGetName, "cuDeviceGetName");
    SYM(DeviceGetAttribute, "cuDeviceGetAttribute");
    SYM(DeviceTotalMem, "cuDeviceTotalMem_v2");
    SYM(DeviceGetPCIBusId, "cuDeviceGetPCIBusId");
    SYM(CtxCreate, "cuCtxCreate_v2");
    SYM(CtxDestroy, "cuCtxDestroy_v2");
    SYM(CtxSetCurrent, "cuCtxSetCurrent");
    SYM(CtxGetStreamPriorityRange, "cuCtxGetStreamPriorityRange");
    SYM(ModuleLoadData, "cuModuleLoadData");
    SYM(ModuleGetFunction, "cuModuleGetFunction");
    SYM(ModuleUnload, "cuModuleUnload");
    SYM(MemAlloc, "cuMemAlloc_v2");
    SYM(MemFree, "cuMemFree_v2");
    SYM(MemGetInfo, "cuMemGetInfo_v2");
    SYM(MemcpyHtoD, "cuMemcpyHtoD_v2");
    SYM(MemcpyDtoH, "cuMemcpyDtoH_v2");
    SYM(MemcpyDtoHAsync, "cuMemcpyDtoHAsync_v2");
    SYM(MemsetD32Async, "cuMemsetD32Async");
    SYM(StreamCreateWithPriority, "cuStreamCreateWithPriority");
    SYM(StreamSynchronize, "cuStreamSynchronize");
    SYM(StreamDestroy, "cuStreamDestroy_v2");
    SYM(LaunchKernel, "cuLaunchKernel");
    SYM(GetErrorString, "cuGetErrorString");
#undef SYM
    void** p = (void**)&cu;
    for (size_t i = 0; i < sizeof(Cu) / sizeof(void*); i++)
        if (!p[i]) { err = "CUDA driver too old (missing entry point)"; return false; }
    if (cu.Init(0) != 0) { err = "cuInit failed (no usable NVIDIA GPU?)"; return false; }
    return true;
}

// ------------------------------------------------------------------ output
static std::mutex g_out;
static void out(const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    std::lock_guard<std::mutex> lk(g_out);
    vfprintf(stdout, fmt, ap);
    fputc('\n', stdout);
    fflush(stdout);
    va_end(ap);
}
static bool hex2bin(const char* hx, uint8_t* outb, size_t n)
{
    if (strlen(hx) < 2 * n) return false;
    for (size_t i = 0; i < n; i++) {
        unsigned v;
        if (sscanf(hx + 2 * i, "%2x", &v) != 1) return false;
        outb[i] = (uint8_t)v;
    }
    return true;
}
static std::string bin2hex(const uint8_t* b, size_t n)
{
    static const char* H = "0123456789abcdef";
    std::string s;
    for (size_t i = 0; i < n; i++) { s += H[b[i] >> 4]; s += H[b[i] & 15]; }
    return s;
}

// ------------------------------------------------------------------ device
struct JobParams {          // same layout as the device struct (120 bytes)
    uint8_t header[84];
    uint8_t target[32];
    uint32_t lo_base;
};
static const size_t LANE_BYTES = (size_t)blun::M_BLOCKS * 1024;

struct Dev {
    int idx = 0;
    int lanes = 0, wpb = 2, chunk = 4094, prio_hi = 1, sleep_us = 0;
    std::string name, bus, err, image;
    int sms = 0, cc = 0;
    CUcontext ctx = nullptr;
    CUmodule mod = nullptr;
    CUfunction f_init = nullptr, f_fill = nullptr, f_final = nullptr;
    CUstream st = nullptr;
    CUdeviceptr mem = 0, table = 0, found = 0, tags = 0;
};

static bool ck(Dev& d, CUresult r, const char* what)
{
    if (r == 0) return true;
    const char* s = nullptr;
    cu.GetErrorString(r, &s);
    char b[256];
    snprintf(b, sizeof b, "%s: %s (%d)", what, s ? s : "?", r);
    d.err = b;
    return false;
}

static bool dev_open(Dev& d, int want_lanes, bool with_tags)
{
    CUdevice dv;
    if (!ck(d, cu.DeviceGet(&dv, d.idx), "cuDeviceGet")) return false;
    char nm[256] = { 0 }, bus[64] = { 0 };
    cu.DeviceGetName(nm, sizeof nm, dv);
    cu.DeviceGetPCIBusId(bus, sizeof bus, dv);
    d.name = nm;
    d.bus = bus;
    int ma = 0, mi = 0, thr = 2048;
    cu.DeviceGetAttribute(&ma, ATTR_CC_MAJOR, dv);
    cu.DeviceGetAttribute(&mi, ATTR_CC_MINOR, dv);
    cu.DeviceGetAttribute(&d.sms, ATTR_SM_COUNT, dv);
    cu.DeviceGetAttribute(&thr, ATTR_MAX_THREADS_PER_SM, dv);
    d.cc = ma * 10 + mi;
    if (d.cc < 50) { d.err = "compute capability " + std::to_string(d.cc) + " < 5.0 (Maxwell) not supported"; return false; }
    if (!ck(d, cu.CtxCreate(&d.ctx, 4 /* blocking sync */, dv), "cuCtxCreate")) return false;
    // best cubin: same major, highest minor <= device minor; otherwise the PTX
    const KernelImage* img = nullptr;
    for (int i = 0; i < k_nimages; i++) {
        const KernelImage& k = k_images[i];
        if (k.is_ptx) continue;
        if (k.arch / 10 == ma && k.arch % 10 <= mi && (!img || k.arch > img->arch)) img = &k;
    }
    bool loaded = false;
    if (img) {
        loaded = cu.ModuleLoadData(&d.mod, img->data) == 0;
        if (loaded) d.image = "sm_" + std::to_string(img->arch);
    }
    if (!loaded) {
        for (int i = 0; i < k_nimages && !loaded; i++)
            if (k_images[i].is_ptx) {
                std::string ptx((const char*)k_images[i].data, k_images[i].size);
                if (ck(d, cu.ModuleLoadData(&d.mod, ptx.c_str()), "load PTX (JIT)")) {
                    loaded = true;
                    d.image = "ptx_" + std::to_string(k_images[i].arch) + " (JIT)";
                }
            }
        if (!loaded) return false;
    }
    char fname[16];
    snprintf(fname, sizeof fname, "blun_fill%d", d.wpb);
    if (!ck(d, cu.ModuleGetFunction(&d.f_init, d.mod, "blun_init"), "blun_init") ||
        !ck(d, cu.ModuleGetFunction(&d.f_fill, d.mod, fname), fname) ||
        !ck(d, cu.ModuleGetFunction(&d.f_final, d.mod, "blun_final"), "blun_final"))
        return false;
    int plo = 0, phi = 0;
    cu.CtxGetStreamPriorityRange(&plo, &phi);
    if (!ck(d, cu.StreamCreateWithPriority(&d.st, 1 /* non blocking */, d.prio_hi ? phi : plo), "stream")) return false;
    std::vector<uint32_t> table(blun::M_BLOCKS / 2);
    blun::ref_table(blun::M_BLOCKS, table.data());
    if (!ck(d, cu.MemAlloc(&d.table, table.size() * 4), "alloc table") ||
        !ck(d, cu.MemcpyHtoD(d.table, table.data(), table.size() * 4), "copy table") ||
        !ck(d, cu.MemAlloc(&d.found, 17 * 4), "alloc found"))
        return false;
    size_t fr = 0, tot = 0;
    cu.MemGetInfo(&fr, &tot);
    size_t reserve = (size_t)(tot / 20) + (300ull << 20);   // 5 % + 300 MB for the system / other programs
    int maxl = fr > reserve ? (int)((fr - reserve) / LANE_BYTES) : 0;
    int lanes = want_lanes > 0 ? want_lanes : d.sms * 64;   // ~2 resident waves on Pascal
    if (lanes > maxl) lanes = maxl;
    lanes -= lanes % d.wpb;
    if (lanes < d.wpb) {
        char b[128];
        snprintf(b, sizeof b, "not enough GPU memory (%.0f MB free, 4 MB per lane)", fr / 1048576.0);
        d.err = b;
        return false;
    }
    if (!ck(d, cu.MemAlloc(&d.mem, LANE_BYTES * (size_t)lanes), "alloc lanes")) return false;
    if (with_tags && !ck(d, cu.MemAlloc(&d.tags, (size_t)lanes * 32), "alloc tags")) return false;
    d.lanes = lanes;
    if (d.chunk < 1) d.chunk = 1;
    if (d.chunk > (int)blun::M_BLOCKS - 2) d.chunk = (int)blun::M_BLOCKS - 2;
    return true;
}

static void dev_close(Dev& d)
{
    if (!d.ctx) return;
    cu.CtxSetCurrent(d.ctx);
    if (d.mem) cu.MemFree(d.mem);
    if (d.tags) cu.MemFree(d.tags);
    if (d.table) cu.MemFree(d.table);
    if (d.found) cu.MemFree(d.found);
    if (d.st) cu.StreamDestroy(d.st);
    if (d.mod) cu.ModuleUnload(d.mod);
    cu.CtxDestroy(d.ctx);
    d.ctx = nullptr;
    d.mem = d.tags = d.table = d.found = 0;
}

static bool dev_batch(Dev& d, const JobParams& jp0, std::vector<uint32_t>& hits, bool want_tags)
{
    cu.CtxSetCurrent(d.ctx);
    JobParams jp = jp0;
    if (!ck(d, cu.MemsetD32Async(d.found, 0, 17, d.st), "memset")) return false;
    int lanes = d.lanes;
    {
        void* args[] = { &d.mem, &lanes, &jp };
        if (!ck(d, cu.LaunchKernel(d.f_init, (unsigned)((lanes * 2 + 127) / 128), 1, 1, 128, 1, 1, 0, d.st, args, nullptr), "init"))
            return false;
    }
    for (uint32_t s = 2; s < blun::M_BLOCKS;) {
        uint32_t e = s + (uint32_t)d.chunk;
        if (e > blun::M_BLOCKS) e = blun::M_BLOCKS;
        void* args[] = { &d.mem, &d.table, &s, &e };
        if (!ck(d, cu.LaunchKernel(d.f_fill, (unsigned)(lanes / d.wpb), 1, 1, (unsigned)(32 * d.wpb), 1, 1, 0, d.st, args, nullptr),
                "fill"))
            return false;
        s = e;
    }
    {
        CUdeviceptr tags = want_tags ? d.tags : 0;
        void* args[] = { &d.mem, &lanes, &jp, &d.found, &tags };
        if (!ck(d, cu.LaunchKernel(d.f_final, (unsigned)((lanes + 127) / 128), 1, 1, 128, 1, 1, 0, d.st, args, nullptr), "final"))
            return false;
    }
    uint32_t f[17];
    if (!ck(d, cu.MemcpyDtoHAsync(f, d.found, sizeof f, d.st), "copy found") || !ck(d, cu.StreamSynchronize(d.st), "sync")) return false;
    hits.clear();
    uint32_t n = f[0] < 16 ? f[0] : 16;
    for (uint32_t i = 0; i < n; i++) hits.push_back(f[1 + i]);
    if (d.sleep_us > 0) std::this_thread::sleep_for(std::chrono::microseconds(d.sleep_us));
    return true;
}

static std::vector<int> parse_list(const char* s)
{
    std::vector<int> v;
    while (s && *s) {
        v.push_back(atoi(s));
        const char* c = strchr(s, ',');
        if (!c) break;
        s = c + 1;
    }
    return v;
}

// ------------------------------------------------------------------ test
static const uint8_t SALT[13] = { 'b', 'l', 'o', 'k', 'u', 'n', '/', 'p', 'o', 'w', '/', 'v', '1' };

static int run_test(std::vector<Dev>& devs, int lanes_opt)
{
    // real mainnet block 107 (11/12/2026): its proof must be found again
    const char* B107 = "0177fbc9c0b64ff489ccfe298867c5571c696434947321048360fea0ce8883d45526aca998330fa55a8f4e9c2b7bbb41e6eee45c6bfd45c87c92e1eb63e42bc7396b1bb4e11e0673544287a11592057807";
    const char* H107 = "00000570f3ec756d672edc1fdc1ef7bcd8455c18109fbc8307d6e0c23ebdf320";
    std::vector<uint32_t> table(blun::M_BLOCKS / 2);
    blun::ref_table(blun::M_BLOCKS, table.data());
    std::vector<uint64_t> mem((size_t)blun::M_BLOCKS * 128);
    int bad = 0;
    {
        uint8_t h[81], tag[32];
        hex2bin(B107, h, 81);
        blun::pow_cpu(h, SALT, table.data(), mem.data(), tag);
        bool ok = bin2hex(tag, 32) == H107;
        out("TEST cpu block107 %s", ok ? "OK" : "FAIL");
        if (!ok) bad++;
    }
    for (auto& d : devs) {
        if (!dev_open(d, lanes_opt > 0 ? lanes_opt : 256, true)) { out("TEST dev %d open FAIL %s", d.idx, d.err.c_str()); bad++; dev_close(d); continue; }
        out("TEST dev %d %s (bus %s, cc %d.%d, %s) lanes=%d", d.idx, d.name.c_str(), d.bus.c_str(), d.cc / 10, d.cc % 10, d.image.c_str(), d.lanes);
        JobParams jp;
        memset(&jp, 0, sizeof jp);
        hex2bin(B107, jp.header, 81);
        jp.lo_base = ((uint32_t)jp.header[77] << 24) | ((uint32_t)jp.header[78] << 16) | ((uint32_t)jp.header[79] << 8) | jp.header[80];
        jp.target[2] = 0x06; jp.target[3] = 0x73; jp.target[4] = 0x54;   // bits 1e067354
        std::vector<uint32_t> hits;
        if (!dev_batch(d, jp, hits, true)) { out("TEST dev %d batch FAIL %s", d.idx, d.err.c_str()); bad++; dev_close(d); continue; }
        std::vector<uint8_t> tags((size_t)d.lanes * 32);
        cu.MemcpyDtoH(tags.data(), d.tags, tags.size());
        bool lane0 = bin2hex(tags.data(), 32) == H107;
        bool hit0 = false;
        for (auto x : hits) if (x == 0) hit0 = true;
        out("TEST dev %d block107 lane0 %s, found-flag %s", d.idx, lane0 ? "OK" : "FAIL", hit0 ? "OK" : "FAIL");
        if (!lane0 || !hit0) bad++;
        std::mt19937 rng(12345 + d.idx);
        int checks[5] = { 1, d.lanes - 1, (int)(rng() % d.lanes), (int)(rng() % d.lanes), (int)(rng() % d.lanes) };
        for (int c : checks) {
            uint8_t h[81], tag[32];
            memcpy(h, jp.header, 81);
            uint32_t lo = jp.lo_base + (uint32_t)c;
            h[77] = (uint8_t)(lo >> 24); h[78] = (uint8_t)(lo >> 16); h[79] = (uint8_t)(lo >> 8); h[80] = (uint8_t)lo;
            blun::pow_cpu(h, SALT, table.data(), mem.data(), tag);
            bool ok = memcmp(tag, tags.data() + (size_t)c * 32, 32) == 0;
            out("TEST dev %d lane %d %s", d.idx, c, ok ? "OK" : "FAIL");
            if (!ok) bad++;
        }
        dev_close(d);
    }
    out(bad ? "TEST RESULT FAIL (%d)" : "TEST RESULT ALL OK", bad);
    return bad ? 1 : 0;
}

// ------------------------------------------------------------------ bench
static int run_bench(std::vector<Dev>& devs, int lanes_opt, int secs)
{
    std::vector<std::thread> th;
    std::vector<double> rate(devs.size(), 0);
    for (size_t i = 0; i < devs.size(); i++) {
        th.emplace_back([&, i]() {
            Dev& d = devs[i];
            if (!dev_open(d, lanes_opt, false)) { out("BENCH dev %d open FAIL %s", d.idx, d.err.c_str()); dev_close(d); return; }
            JobParams jp;
            memset(&jp, 0, sizeof jp);
            for (int k = 0; k < 81; k++) jp.header[k] = (uint8_t)(k * 37 + 11);
            std::vector<uint32_t> hits;
            dev_batch(d, jp, hits, false);
            auto t0 = std::chrono::steady_clock::now();
            uint64_t n = 0;
            double el = 0;
            while (el < secs) {
                jp.lo_base += d.lanes;
                if (!dev_batch(d, jp, hits, false)) { out("BENCH dev %d FAIL %s", d.idx, d.err.c_str()); break; }
                n += d.lanes;
                el = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
            }
            rate[i] = el > 0 ? n / el : 0;
            out("BENCH dev %d %s (%s) lanes=%d wpb=%d : %.1f H/s", d.idx, d.name.c_str(), d.image.c_str(), d.lanes, d.wpb, rate[i]);
            dev_close(d);
        });
    }
    for (auto& t : th) t.join();
    double tot = 0;
    for (double r : rate) tot += r;
    out("BENCH TOTAL %.1f H/s", tot);
    return 0;
}

// ------------------------------------------------------------------ mining engine
struct Job {
    std::string id;
    uint8_t header[81];
    uint8_t target[32];
    uint64_t gen = 0;
    bool active = false;
};
static std::mutex g_job_mx;
static Job g_job;
static std::atomic<uint64_t> g_gen(0);
static std::atomic<bool> g_quit(false);

static void miner_thread(Dev* dp, int lanes_opt, std::atomic<double>* rate_out)
{
    Dev& d = *dp;
    if (!dev_open(d, lanes_opt, false)) { out("ERR dev %d open %s", d.idx, d.err.c_str()); dev_close(d); return; }
    out("READY %d %s lanes=%d bus=%s cc=%d.%d image=%s", d.idx, d.name.c_str(), d.lanes, d.bus.c_str(), d.cc / 10, d.cc % 10,
        d.image.c_str());
    std::mt19937 rng((uint32_t)std::chrono::steady_clock::now().time_since_epoch().count() ^ (d.idx * 0x9e3779b9u));
    uint64_t my_gen = 0;
    Job job;
    JobParams jp;
    memset(&jp, 0, sizeof jp);
    std::vector<uint32_t> hits;
    uint64_t hashes = 0;
    auto tr = std::chrono::steady_clock::now();
    auto new_hi = [&]() {
        uint32_t hi = (rng() & 0xffffff00u) | (uint32_t)(d.idx & 0xff);
        jp.header[73] = (uint8_t)(hi >> 24); jp.header[74] = (uint8_t)(hi >> 16); jp.header[75] = (uint8_t)(hi >> 8); jp.header[76] = (uint8_t)hi;
        jp.lo_base = 0;
    };
    while (!g_quit) {
        if (g_gen.load() != my_gen) {
            std::lock_guard<std::mutex> lk(g_job_mx);
            job = g_job;
            my_gen = job.gen;
            memcpy(jp.header, job.header, 81);
            memcpy(jp.target, job.target, 32);
            new_hi();
        }
        if (!job.active) {
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
            tr = std::chrono::steady_clock::now();
            hashes = 0;
            continue;
        }
        if (!dev_batch(d, jp, hits, false)) {
            out("ERR dev %d %s", d.idx, d.err.c_str());
            g_quit = true;
            break;
        }
        hashes += d.lanes;
        if (g_gen.load() == my_gen) {
            for (auto lane : hits) {
                uint8_t h[81];
                memcpy(h, jp.header, 81);
                uint32_t lo = jp.lo_base + lane;
                h[77] = (uint8_t)(lo >> 24); h[78] = (uint8_t)(lo >> 16); h[79] = (uint8_t)(lo >> 8); h[80] = (uint8_t)lo;
                out("FOUND %s %s dev=%d", job.id.c_str(), bin2hex(h, 81).c_str(), d.idx);
            }
        }
        uint32_t next = jp.lo_base + (uint32_t)d.lanes;
        if (next < jp.lo_base) new_hi();
        else jp.lo_base = next;
        double el = std::chrono::duration<double>(std::chrono::steady_clock::now() - tr).count();
        if (el >= 5) { rate_out->store(hashes / el); hashes = 0; tr = std::chrono::steady_clock::now(); }
    }
    dev_close(d);
}

static int run_engine(std::vector<Dev>& devs, int lanes_opt, int rate_s)
{
    std::vector<std::atomic<double>> rates(devs.size());
    for (auto& r : rates) r.store(0);
    std::vector<std::thread> th;
    for (size_t i = 0; i < devs.size(); i++) th.emplace_back(miner_thread, &devs[i], lanes_opt, &rates[i]);
    std::thread reporter([&]() {
        auto last = std::chrono::steady_clock::now();
        while (!g_quit) {
            std::this_thread::sleep_for(std::chrono::milliseconds(250));
            if (std::chrono::duration<double>(std::chrono::steady_clock::now() - last).count() < rate_s) continue;
            last = std::chrono::steady_clock::now();
            double tot = 0;
            for (size_t i = 0; i < devs.size(); i++) { out("RATE %d %.1f", devs[i].idx, rates[i].load()); tot += rates[i].load(); }
            out("TOTAL %.1f", tot);
        }
    });
    char line[1024];
    while (!g_quit && fgets(line, sizeof line, stdin)) {
        char cmd[16] = { 0 }, id[64] = { 0 }, hh[200] = { 0 }, th_[80] = { 0 };
        int n = sscanf(line, "%15s %63s %199s %79s", cmd, id, hh, th_);
        if (n >= 1 && !strcmp(cmd, "QUIT")) break;
        if (n >= 1 && !strcmp(cmd, "IDLE")) {
            std::lock_guard<std::mutex> lk(g_job_mx);
            g_job.active = false;
            g_job.gen = ++g_gen;
            continue;
        }
        if (n == 4 && !strcmp(cmd, "JOB")) {
            Job j;
            if (!hex2bin(hh, j.header, 81) || !hex2bin(th_, j.target, 32)) { out("ERR bad job"); continue; }
            j.id = id;
            j.active = true;
            std::lock_guard<std::mutex> lk(g_job_mx);
            j.gen = g_gen.load() + 1;
            g_job = j;
            g_gen.store(j.gen);
            continue;
        }
        out("ERR unknown command");
    }
    g_quit = true;
    for (auto& t : th) t.join();
    reporter.join();
    out("LOG engine stopped");
    return 0;
}

int main(int argc, char** argv)
{
    int lanes = 0, wpb = 2, bench = 0, rate_s = 10, chunk = 4094, prio = 1, sleep_us = 0;
    bool test = false, list = false;
    std::vector<int> want;
    for (int i = 1; i < argc; i++) {
        std::string a = argv[i];
        if (a == "--test") test = true;
        else if (a == "--list") list = true;
        else if (a == "--bench" && i + 1 < argc) bench = atoi(argv[++i]);
        else if (a == "--lanes" && i + 1 < argc) lanes = atoi(argv[++i]);
        else if (a == "--wpb" && i + 1 < argc) wpb = atoi(argv[++i]);
        else if (a == "--devices" && i + 1 < argc) want = parse_list(argv[++i]);
        else if (a == "--rate" && i + 1 < argc) rate_s = atoi(argv[++i]);
        else if (a == "--chunk" && i + 1 < argc) chunk = atoi(argv[++i]);
        else if (a == "--prio" && i + 1 < argc) prio = std::string(argv[++i]) == "lo" ? 0 : 1;
        else if (a == "--sleep-us" && i + 1 < argc) sleep_us = atoi(argv[++i]);
        else if (a == "--version") { printf("%s\n", VERSION); return 0; }
        else if (a == "--help" || a == "-h") {
            printf("%s\nUsage: blun_gpu [--list | --test | --bench SECS] [--devices 0,1] [--lanes N] [--wpb 1-4] [--chunk C] [--prio lo|hi] [--sleep-us U]\n"
                   "Without --test/--bench: mining engine driven by the Blokun Official Miner (stdin/stdout).\n", VERSION);
            return 0;
        }
    }
    if (wpb < 1) wpb = 1;
    if (wpb > 4) wpb = 4;
    std::string err;
    if (!load_driver(err)) { out("ERR %s", err.c_str()); return 2; }
    int drv = 0, n = 0;
    cu.DriverGetVersion(&drv);
    cu.DeviceGetCount(&n);
    if (n == 0) { out("ERR no NVIDIA GPU visible"); return 2; }
    if (list) {
        for (int i = 0; i < n; i++) {
            CUdevice dv;
            cu.DeviceGet(&dv, i);
            char nm[256] = { 0 }, bus[64] = { 0 };
            int ma = 0, mi = 0, sms = 0;
            size_t mem = 0;
            cu.DeviceGetName(nm, sizeof nm, dv);
            cu.DeviceGetPCIBusId(bus, sizeof bus, dv);
            cu.DeviceGetAttribute(&ma, ATTR_CC_MAJOR, dv);
            cu.DeviceGetAttribute(&mi, ATTR_CC_MINOR, dv);
            cu.DeviceGetAttribute(&sms, ATTR_SM_COUNT, dv);
            cu.DeviceTotalMem(&mem, dv);
            out("GPU %d : %s, bus %s, compute %d.%d, %d SM, %.1f GB", i, nm, bus, ma, mi, sms, mem / 1073741824.0);
        }
        return 0;
    }
    if (want.empty()) for (int i = 0; i < n; i++) want.push_back(i);
    std::vector<Dev> devs;
    for (int x : want) {
        if (x < 0 || x >= n) { out("ERR device %d not visible (%d visible)", x, n); return 2; }
        Dev d;
        d.idx = x;
        d.wpb = wpb;
        d.chunk = chunk;
        d.prio_hi = prio;
        d.sleep_us = sleep_us;
        devs.push_back(d);
    }
    out("LOG %s, driver %d.%d, %zu device(s)", VERSION, drv / 1000, (drv % 1000) / 10, devs.size());
    if (test) return run_test(devs, lanes);
    if (bench > 0) return run_bench(devs, lanes, bench);
    return run_engine(devs, lanes, rate_s);
}
