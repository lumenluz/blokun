// Abertura da rede: antes da hora ninguém minera e nenhum bloco é aceito; na hora, libera sozinho.
import { NET, launchWait } from '../src/core/params.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { Miner } from '../src/core/miner.js';
const ok = (c, m) => { if (!c) { console.error('✗', m); process.exit(1); } };
const real = NET.genesisTime;
ok(launchWait(NET, (real - 90) * 1000) === 90 && launchWait(NET, (real + 1) * 1000) === 0, 'contagem certa');
NET.genesisTime = Math.floor(Date.now() / 1000) + 3600;
const chain = await new Chain(memoryChainStore()).init();
const r = await chain.addBlock(new Uint8Array(200));
ok(r.status === 'inválido' && /não abriu/.test(r.reason), 'bloco antes da abertura recusado');
let refused = false;
try { await new Miner(chain, null).start(); } catch (e) { refused = /não abriu/.test(e.message); }
ok(refused, 'mineração travada antes da abertura');
NET.genesisTime = real;
console.log('✓ abertura: contagem, mineração travada e blocos recusados até a hora marcada');
