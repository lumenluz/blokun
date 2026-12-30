import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';

const arquivos = { renameSync, unlinkSync, writeFileSync };
const transitorios = new Set(['EPERM', 'EACCES', 'EBUSY']);
const esperas = [25, 50, 100, 200, 400, 800, 1000];
const repouso = new Int32Array(new SharedArrayBuffer(4));
const pausar = ms => Atomics.wait(repouso, 0, 0, ms);

function repetir(operacao, esperar) {
  for (let i = 0; ; i++) {
    try { return operacao(); }
    catch (erro) {
      if (!esperar || !transitorios.has(erro.code) || i === esperas.length) throw erro;
      esperar(esperas[i]);
    }
  }
}

/** A cópia anterior segue íntegra até a substituição atômica. */
export function gravarAtomico(arquivo, conteudo, fs = arquivos, esperar = pausar) {
  const temporario = arquivo + '.tmp-' + process.pid;
  try {
    repetir(() => fs.writeFileSync(temporario, conteudo, { mode: 0o600, flush: true }), esperar);
    repetir(() => fs.renameSync(temporario, arquivo), esperar);
  } finally {
    try { (fs.unlinkSync ?? unlinkSync)(temporario); } catch { /* já movido ou ainda em uso */ }
  }
}

export function abrirEstado(arquivo, {
  fs = arquivos, pausar: esperar = pausar, avisar = () => {},
  agendar = (fn, ms) => setTimeout(fn, ms).unref(), cancelar = clearTimeout,
} = {}) {
  const dados = existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, 'utf8')) : {};
  let gravacao = null, avisado = false;

  function gravar(pausa) {
    gravarAtomico(arquivo, JSON.stringify(dados), fs, pausa);
    if (gravacao !== null) cancelar(gravacao);
    gravacao = null;
    avisado = false;
  }

  function programar() {
    if (gravacao !== null) return;
    gravacao = agendar(() => {
      gravacao = null;
      try {
        // Recibos podem esperar. Reagenda sem bloquear a mineração ou a conexão.
        gravar(null);
      } catch (erro) {
        if (!avisado) avisar(erro);
        avisado = true;
        programar();
      }
    }, 5000);
  }

  return {
    dados,
    get: chave => dados[chave] ?? null,
    set(chave, valor) { dados[chave] = valor; gravar(esperar); },
    setRecibo(chave, valor) {
      if (dados[chave] === valor) return;
      dados[chave] = valor;
      programar();
    },
  };
}
