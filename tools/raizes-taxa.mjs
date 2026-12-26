// Confere o texto copiado em "Copiar endereços fixos da taxa" e escreve as linhas de TAXA_RAIZES_TEXTO (src/pool/taxa.js).
//   node tools/raizes-taxa.mjs arquivo.txt [quantos=8]
import { readFileSync } from 'node:fs';
import { lerEndereco } from '../src/core/address.js';
import { toHex } from '../src/core/bytes.js';
import { NETWORKS } from '../src/core/params.js';
import { impressaoLista } from '../src/pool/rede.js';
import { lerRaizesDaTaxa, TAXA_TEXTO_COMPLETO } from '../src/pool/taxa.js';

const [arquivo, quantos = '8'] = process.argv.slice(2);
try {
  if (!arquivo) throw new Error('uso: node tools/raizes-taxa.mjs arquivo.txt [quantos]');
  const [cabeca, ...linhas] = readFileSync(arquivo, 'utf8').trim().split(/\r?\n/).map((l) => l.trim());
  if (cabeca !== `# blokun-raizes-da-taxa-v1 ${NETWORKS.principal.id}`) throw new Error('o texto não é da rede principal');
  if (linhas.length !== +quantos) throw new Error(`vieram ${linhas.length} endereços, e não ${quantos}`);
  const saida = [];
  for (const l of linhas) {
    const [texto, folha, sobra] = l.split(/\s+/), e = await lerEndereco(texto), tipo = e.tipo ?? e.type;
    if (sobra !== undefined || tipo !== 5) throw new Error('linha inválida: ' + l);
    saida.push(`${tipo} ${toHex(e.addr)} ${folha}`);
  }
  lerRaizesDaTaxa(saida.join('\n')); await impressaoLista(TAXA_TEXTO_COMPLETO());
  console.log(saida.join('\n'));
} catch (error) { console.error(error.message); process.exitCode = 1; }
