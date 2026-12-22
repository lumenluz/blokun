// Pool Blokun — divisão determinística da recompensa (docs/POOL.md, "Taxa da pool" e "Divisão da recompensa").
// Função pura: as mesmas entradas dão sempre as mesmas saídas, em qualquer aparelho.
// Todos os valores em kostab. Pesos (trabalho) em BigInt.

export const TAXA_POOL_PCT = 2n;               // 2% de cada bloco achado pela pool
export const PAGAMENTO_MINIMO = 10_000_000n;   // 0,1 BLUN
export const MAX_SAIDAS = 255;                 // limite da coinbase do Blokun
// Valor sem dono vai para o endereço zero (ninguém tem a chave dele; é o mesmo da gênese): fica visível na cadeia
// e a soma das saídas continua igual ao total, então quem confere a parte calcula a mesma divisão.
export const ENDERECO_SEM_DONO = { tipo: 1, addr: new Uint8Array(32) };

const chave = (tipo, addr) => {
  let s = tipo.toString(16).padStart(2, '0');
  for (const b of addr) s += b.toString(16).padStart(2, '0');
  return s;
};
// Ordem crescente de bytes (tipo + endereço). Hex de mesmo tamanho compara igual aos bytes.
const porBytes = (a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0);

function conferirEndereco(e, nome) {
  if (!e || !(e.addr instanceof Uint8Array) || e.addr.length !== 32) throw new Error(`${nome}: endereço precisa ter 32 bytes`);
  if (!Number.isInteger(e.tipo) || e.tipo < 0 || e.tipo > 255) throw new Error(`${nome}: tipo de endereço inválido`);
}

/**
 * @param {object} p
 * @param {bigint} p.total        valor total do bloco (recompensa + taxas das transações)
 * @param {{tipo:number, addr:Uint8Array, peso:bigint}[]} p.partes  partes da janela PPLNS (tios incluídos)
 * @param {{tipo:number, addr:Uint8Array}} p.autor        autor da parte que achou o bloco
 * @param {{tipo:number, addr:Uint8Array}} p.taxa         endereço da taxa da vez (lista publicada)
 * @param {Uint8Array} p.semente  hash do bloco achado (32 bytes) — semente do sorteio da poeira
 * @param {boolean} [p.semDescarte] regra 2 (ver regra.js): poeira abaixo de 0,1 BLUN também é sorteada
 * @returns {{saidas:{value:bigint, type:number, addr:Uint8Array}[], taxa:bigint, sorteio:null|{valor:bigint, vencedor:string|null, participantes:number}}}
 */
export function dividir({ total, partes, autor, taxa, semente, semDono = 0n, semDescarte = false }) {
  if (typeof total !== 'bigint' || total <= 0n) throw new Error('Valor total inválido');
  if (!Array.isArray(partes) || partes.length === 0) throw new Error('Janela sem partes');
  if (!(semente instanceof Uint8Array) || semente.length !== 32) throw new Error('Semente precisa ter 32 bytes');
  conferirEndereco(autor, 'autor');
  conferirEndereco(taxa, 'taxa');

  // 1. Taxa da pool
  let valorTaxa = (total * TAXA_POOL_PCT) / 100n;
  const resto = total - valorTaxa;
  // semDono: peso de listas sem endereço livre (fica sem dono, não vai para os outros: auditoria C1)
  if (typeof semDono !== 'bigint' || semDono < 0n) throw new Error('Peso sem dono inválido');
  const kTaxa = chave(taxa.tipo, taxa.addr);

  // 2. Peso somado por endereço
  const porEnd = new Map();
  let pesoTotal = 0n;
  for (const pt of partes) {
    conferirEndereco(pt, 'parte');
    if (typeof pt.peso !== 'bigint' || pt.peso <= 0n) throw new Error('Peso de parte inválido');
    const k = chave(pt.tipo, pt.addr);
    if (k === kTaxa) throw new Error('Endereço de mineração igual ao endereço da taxa');
    const e = porEnd.get(k) || { k, tipo: pt.tipo, addr: pt.addr, peso: 0n, valor: 0n };
    e.peso += pt.peso;
    porEnd.set(k, e);
    pesoTotal += pt.peso;
  }
  const kAutor = chave(autor.tipo, autor.addr);
  if (!porEnd.has(kAutor)) throw new Error('O autor da parte vencedora precisa estar na janela');

  // 3. Valor proporcional, arredondado para baixo; a sobra do arredondamento vai para o autor
  const lista = [...porEnd.values()].sort(porBytes);
  const pesoGeral = pesoTotal + semDono;
  let somado = 0n;
  for (const e of lista) { e.valor = (resto * e.peso) / pesoGeral; somado += e.valor; }
  const parteSemDono = (resto * semDono) / pesoGeral;
  porEnd.get(kAutor).valor += resto - somado - parteSemDono;
  let queimado = parteSemDono;

  // 4. Acima do mínimo recebe saída própria; o resto vai para o sorteio
  let grandes = lista.filter((e) => e.valor >= PAGAMENTO_MINIMO);
  let poeira = lista.filter((e) => e.valor < PAGAMENTO_MINIMO && e.valor > 0n);

  // 5. Limite de saídas: 1 da taxa + grandes + 1 vencedor do sorteio + 1 sem dono
  const vagas = MAX_SAIDAS - (valorTaxa > 0n ? 1 : 0) - 2;
  if (grandes.length > vagas) {
    // menores primeiro (empate: ordem de bytes) vão para o sorteio
    const ord = [...grandes].sort((a, b) => (a.valor < b.valor ? -1 : a.valor > b.valor ? 1 : porBytes(a, b)));
    const sai = ord.slice(0, grandes.length - vagas);
    const saiK = new Set(sai.map((e) => e.k));
    grandes = grandes.filter((e) => !saiK.has(e.k));
    poeira = [...poeira, ...sai].sort(porBytes);
  }

  // 6. Sorteio da poeira: um vencedor leva tudo, chance proporcional ao valor de cada um
  let sorteio = null;
  const saidasMin = grandes.map((e) => ({ k: e.k, value: e.valor, type: e.tipo, addr: e.addr }));
  const somaPoeira = poeira.reduce((s, e) => s + e.valor, 0n);
  const sortear = (x) => {
    let acum = 0n;
    for (const e of poeira) { acum += e.valor; if (x < acum) return e; }
    return poeira[poeira.length - 1];
  };
  let numero = 0n;
  for (let i = 0; i < 16; i++) numero = (numero << 8n) | BigInt(semente[i]); // 128 bits: viés desprezível
  if (poeira.length && somaPoeira < PAGAMENTO_MINIMO && semDescarte) {
    // Regra 2: com chance somaPoeira ÷ 0,1 um dos pequenos leva 0,1 BLUN e a taxa completa a diferença; senão a soma
    // entra na taxa. Na média cada um recebe o que lhe cabe, a taxa fica nos 2% e todo pagamento vale ≥ 0,1 BLUN.
    const x = numero % PAGAMENTO_MINIMO, falta = PAGAMENTO_MINIMO - somaPoeira;
    // a taxa também precisa continuar ≥ 0,1 BLUN, senão o endereço dela não conta como pago e seria repetido
    if (x < somaPoeira && valorTaxa - falta >= PAGAMENTO_MINIMO) {
      const venc = sortear(x);
      valorTaxa -= falta;
      saidasMin.push({ k: venc.k, value: PAGAMENTO_MINIMO, type: venc.tipo, addr: venc.addr });
      sorteio = { valor: PAGAMENTO_MINIMO, vencedor: venc.k, participantes: poeira.length };
    } else {
      valorTaxa += somaPoeira;
      sorteio = { valor: somaPoeira, vencedor: null, participantes: poeira.length };
    }
  } else if (poeira.length && somaPoeira < PAGAMENTO_MINIMO) {
    // poeira total abaixo de 0,1 BLUN: não há sorteio, fica sem dono (todo pagamento da pool vale ≥ 0,1 BLUN)
    queimado += somaPoeira;
  } else if (poeira.length) {
    const soma = somaPoeira;
    const venc = sortear(numero % soma);
    saidasMin.push({ k: venc.k, value: soma, type: venc.tipo, addr: venc.addr });
    sorteio = { valor: soma, vencedor: venc.k, participantes: poeira.length };
  }

  // 7. Ordem final: taxa primeiro, depois mineradores em ordem de bytes
  saidasMin.sort(porBytes);
  const saidas = [];
  if (valorTaxa > 0n) saidas.push({ value: valorTaxa, type: taxa.tipo, addr: taxa.addr });
  for (const s of saidasMin) saidas.push({ value: s.value, type: s.type, addr: s.addr });
  if (queimado > 0n) saidas.push({ value: queimado, type: ENDERECO_SEM_DONO.tipo, addr: ENDERECO_SEM_DONO.addr });

  // Conferência final: nada criado; o que não foi pago ficou sem dono, às claras
  const soma = saidas.reduce((s, o) => s + o.value, 0n);
  if (soma !== total) throw new Error('Erro interno: soma das saídas diferente do total');
  if (saidas.length > MAX_SAIDAS) throw new Error('Erro interno: saídas demais');
  return { saidas, taxa: valorTaxa, sorteio, semDono: queimado };
}
