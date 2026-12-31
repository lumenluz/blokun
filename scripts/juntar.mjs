// Mini-empacotador de módulos ES: cada módulo vira uma função registrada num mapa. Usado pelo app e pela galeria de cards.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const IMPORT_RE = /import\s*\{([\s\S]*?)\}\s*from\s*['"](.+?)['"];?/g;
const EXPORT_DECL_RE = /^export\s+(async\s+function|function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\};?\s*$/gm;

/** Junta ENTRY e tudo o que ele importa num programa só. no: { caminho: código } que entra no lugar do arquivo. */
export function juntar(ROOT, ENTRY, { antes = '', no = {} } = {}) {
  const modules = new Map(); // caminho → código transformado
  const exportados = new Map(), usados = []; // confere no fim: nome importado que não saiu do outro módulo viraria undefined sem aviso
  function load(path) {
    if (modules.has(path)) return;
    modules.set(path, null); // marca para evitar ciclos
    let code = no[path] ?? readFileSync(join(ROOT, path), 'utf8');
    const exportsList = [];

    code = code.replace(IMPORT_RE, (_, names, spec) => {
      const target = posix.normalize(posix.join(posix.dirname(path), spec));
      load(target);
      const binds = names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/\s+as\s+/, ': '));
      for (const b of binds) usados.push([path, target, b.split(':')[0].trim()]);
      return `const { ${binds.join(', ')} } = __require(${JSON.stringify(target)});`;
    });
    code = code.replace(EXPORT_DECL_RE, (_, kind, name) => { exportsList.push(name); return `${kind} ${name}`; });
    code = code.replace(EXPORT_LIST_RE, (_, names) => {
      for (const n of names.split(',').map((s) => s.trim()).filter(Boolean)) exportsList.push(n.split(/\s+as\s+/).pop());
      return '';
    });
    if (/^\s*(import|export)\s/m.test(code)) throw new Error(`Sintaxe de import/export não suportada em ${path}`);
    const unique = [...new Set(exportsList)];
    exportados.set(path, new Set(unique));
    modules.set(path, `__define(${JSON.stringify(path)}, function () {\n${code}\nreturn { ${unique.join(', ')} };\n});`);
  }
  load(ENTRY);
  for (const [de, alvo, nome] of usados) if (!exportados.get(alvo)?.has(nome)) throw new Error(`${de} importa ${nome}, que ${alvo} não exporta (um nome por export const)`);
  return { total: modules.size, codigo: `(function () {
'use strict';
const __defs = new Map(), __cache = new Map();
function __define(p, f) { __defs.set(p, f); }
function __require(p) {
  if (!__cache.has(p)) { if (!__defs.has(p)) throw new Error('Módulo ausente: ' + p); __cache.set(p, __defs.get(p)()); }
  return __cache.get(p);
}
${[...modules.values()].join('\n\n')}
${antes}
__require(${JSON.stringify(ENTRY)});
})();` };
}
