// Blokun — Endereço Raiz · criação de uma raiz em segundo plano (docs/ENDERECO-RAIZ.md, seção 10).
//
// A raiz é dividida em galhos (32 ou 64 chaves). Cada galho é calculado duas vezes, em motores diferentes quando há
// mais de um, e só entra se os dois resultados forem iguais: uma conta errada pelo aparelho ficaria presa para sempre
// no endereço, e as moedas daquelas chaves nunca poderiam ser gastas.
import { concatBytes, toHex, toBase64, bytesEqual } from './bytes.js';
import { folhaRaiz, mestreDaRaiz, nivelDoTipo, NIVEL_GUARDADO, noRaiz, topoRaiz } from './raiz.js';
import { nucleoRaiz } from './raiz-nucleo.js';
import { wotsLookupAddress } from './wots.js';

export const CONTAS_ERRADAS = 'Este aparelho errou contas ao criar o endereço fixo. Reinicie o aparelho e tente de novo.';
const MAX_ERROS = 8;

/** Motor sem worker, com o código de referência. Solta a tela a cada 4 chaves. */
export function executorLento() {
  return {
    async galho(mestra, corte, parte) {
      const base = parte * 2 ** corte;
      let nos = [];
      for (let k = 0; k < 2 ** corte; k++) {
        nos.push(await folhaRaiz(base + k, await wotsLookupAddress(mestra, base + k)));
        if ((k & 3) === 3) await new Promise((r) => setTimeout(r, 0));
      }
      for (let l = 0; l < corte; l++) nos = await Promise.all(Array.from({ length: nos.length / 2 }, (_, k) => noRaiz(l, (base >> (l + 1)) + k, nos[2 * k], nos[2 * k + 1])));
      return nos[0];
    },
    fechar() {},
  };
}

function trabalhar(criarNucleo) {
  const nucleo = criarNucleo();
  self.onmessage = ({ data: { mestra, corte, parte } }) => {
    const no = nucleo.galho(mestra, corte, parte);
    mestra.fill(0);
    self.postMessage(no);
  };
}

/** `n` motores em Web Workers. O segredo desta raiz (não o da carteira) vai a cada galho e o worker o apaga depois. */
export function motoresEmWorkers(n) {
  if (typeof Worker !== 'function' || typeof Blob !== 'function') return [];
  const url = URL.createObjectURL(new Blob([`(${trabalhar.toString()})(${nucleoRaiz.toString()})`], { type: 'text/javascript' }));
  let ws;
  try { ws = Array.from({ length: n }, () => new Worker(url)); } catch { return []; } // sem workers: caminho lento
  return ws.map((w) => {
    let espera = null;
    const terminar = (como, valor) => { const p = espera; espera = null; p?.[como](valor); };
    w.onmessage = (e) => terminar('resolve', e.data);
    w.onerror = () => terminar('reject', new Error('worker'));
    return {
      galho: (mestra, corte, parte) => new Promise((resolve, reject) => { espera = { resolve, reject }; w.postMessage({ mestra, corte, parte }); }),
      fechar() { w.terminate(); terminar('reject', new Error('worker')); URL.revokeObjectURL(url); },
    };
  });
}

/**
 * Cria a raiz e devolve o resumo que a carteira guarda, igual ao de resumirRaiz(criarRaiz(...)).
 * prontos: nós já conferidos, do começo. aoAvancar(nos, fracao): chamado a cada galho novo em sequência; se lançar, a
 * criação para. Os motores são fechados no fim, dê certo ou não.
 */
export async function montarRaiz({ semente, tipo, conta, executores, prontos = [], conferidos = prontos.length, aoAvancar = null, provar = null }) {
  const h = nivelDoTipo(tipo);
  if (!h) throw new Error('Tipo de raiz desconhecido');
  const corte = NIVEL_GUARDADO[tipo], total = 2 ** (h - corte), mestra = await mestreDaRaiz(semente, tipo, conta);
  // Com provar(endereço): faz tudo uma vez e pergunta. Se a cadeia já prova a raiz, acabou; se não, outro motor confere.
  const rascunho = provar ? [...prontos] : [], nos = prontos.slice(0, provar ? Math.min(conferidos, prontos.length) : prontos.length), feitos = new Map(), conferir = [], refazer = [], motores = new Set(executores.length ? executores : [executorLento()]);
  const topo = async (nivel) => {
    for (let l = corte; l < h; l++) nivel = await Promise.all(Array.from({ length: nivel.length / 2 }, (_, k) => noRaiz(l, k, nivel[2 * k], nivel[2 * k + 1])));
    return toHex(await topoRaiz(tipo, nivel[0]));
  };
  const pronta = (addr, lista) => ({ tipo, conta, addr, nos: toBase64(concatBytes(...lista)) });
  let proximo = provar ? rascunho.length : nos.length, erros = 0, falha = null, acordar = [];
  const autores = new Map();
  const avisar = () => { const l = acordar; acordar = []; for (const f of l) f(); };

  const avancou = () => provar ? aoAvancar?.([...nos, ...rascunho.slice(nos.length)], (rascunho.length + nos.length) / (2 * total), nos.length) : aoAvancar?.(nos, nos.length / total, nos.length);

  /** Primeira passada: cada galho uma vez, por qualquer motor. */
  async function rascunhar(motor) {
    while (!falha && rascunho.length < total) {
      const parte = refazer.length ? refazer.shift() : proximo < total ? proximo++ : null;
      if (parte === null) { await new Promise((r) => acordar.push(r)); continue; }
      let no;
      try { no = await motor.galho(mestra.slice(), corte, parte); }
      catch (error) {
        if (error.message !== 'worker') throw error;
        refazer.push(parte); motores.delete(motor);
        if (!motores.size && !falha) { const lento = executorLento(); motores.add(lento); avisar(); return rascunhar(lento); }
        avisar();
        return;
      }
      if (falha) return;
      feitos.set(parte, { no, motor }); autores.set(parte, motor);
      while (feitos.has(rascunho.length)) { const n = rascunho.length; rascunho.push(feitos.get(n).no); feitos.delete(n); await avancou(); }
      avisar();
    }
  }

  /** Próxima tarefa deste motor: conferir o trabalho de outro, começar um galho, ou, se só ele restou, conferir o próprio. */
  function tarefa(motor) {
    const alheia = conferir.findIndex((x) => x.autor !== motor);
    if (alheia >= 0) return conferir.splice(alheia, 1)[0];
    if (refazer.length) return { parte: refazer.shift() };
    if (proximo < total) return { parte: proximo++ };
    return motores.size === 1 ? conferir.shift() ?? null : null; // com outro motor vivo, ninguém confere a si mesmo
  }
  async function rodar(motor) {
    while (!falha && nos.length < total) {
      const x = tarefa(motor);
      if (!x) { await new Promise((r) => acordar.push(r)); continue; }
      let no;
      try { no = await motor.galho(mestra.slice(), corte, x.parte); }
      catch (error) {
        if (error.message !== 'worker') throw error;
        if (x.no) conferir.push(x); else refazer.push(x.parte);
        motores.delete(motor);
        if (!motores.size && !falha) { const lento = executorLento(); motores.add(lento); avisar(); return rodar(lento); }
        avisar();
        return;
      }
      if (falha) return;
      if (!x.no) conferir.push({ parte: x.parte, no, autor: motor });
      else if (bytesEqual(x.no, no)) {
        feitos.set(x.parte, no);
        while (feitos.has(nos.length)) { const n = nos.length; nos.push(feitos.get(n)); feitos.delete(n); await avancou(); }
      } else if (++erros > MAX_ERROS) throw new Error(CONTAS_ERRADAS);
      else refazer.push(x.parte);
      avisar();
    }
  }
  const todos = async (f) => { await Promise.all([...motores].map((m) => f(m).catch((error) => { falha ??= error; avisar(); }))); if (falha) throw falha; };
  try {
    if (provar) {
      await todos(rascunhar);
      const addr = await topo(rascunho);
      if (await provar(addr)) return pronta(addr, rascunho);
      for (let parte = nos.length; parte < total; parte++) conferir.push({ parte, no: rascunho[parte], autor: autores.get(parte) ?? null });
    }
    await todos(rodar);
  } finally {
    for (const m of executores) m.fechar();
    mestra.fill(0);
  }
  return pronta(await topo(nos), nos);
}
