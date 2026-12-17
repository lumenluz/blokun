// Blokun: confere a referência de CPU do motor (blun_core.h) contra o Argon2id da rede (tests/gpu-core.test.mjs).
// Lê cabeçalhos de 81 bytes em hexadecimal (um por linha) e escreve o hash de 32 bytes de cada um.
#include "blun_core.h"
#include <stdio.h>
#include <string.h>
#include <vector>
static const uint8_t SALT[13] = { 'b','l','o','k','u','n','/','p','o','w','/','v','1' };
static int hexval(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; }
int main() {
    std::vector<uint32_t> table(blun::M_BLOCKS / 2);
    blun::ref_table(blun::M_BLOCKS, table.data());
    std::vector<uint64_t> mem((size_t)blun::M_BLOCKS * 128);
    char line[512];
    while (fgets(line, sizeof line, stdin)) {
        uint8_t h[81]; bool ok = strlen(line) >= 162;
        for (int i = 0; ok && i < 81; i++) { int a = hexval(line[2 * i]), b = hexval(line[2 * i + 1]); if (a < 0 || b < 0) ok = false; else h[i] = (uint8_t)(a * 16 + b); }
        if (!ok) { puts("ERR"); continue; }
        uint8_t out[32]; blun::pow_cpu(h, SALT, table.data(), mem.data(), out);
        for (int i = 0; i < 32; i++) printf("%02x", out[i]);
        putchar('\n'); fflush(stdout);
    }
    return 0;
}
