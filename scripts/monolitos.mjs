// Prévia da exposição Monolitos (blokun.org/pt/monolitos/ e /en/monoliths/). As peças são calculadas em 3D no aparelho,
// a partir de blocos reais guardados em src/monolito/dados.json. Página separada do app: não vê carteira nem chaves.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { logoSVG } from '../src/ui/brand.js';
import { NOBLE_ARGON2_SRC } from '../src/vendor/noble-argon2-src.js';
import { fileURLToPath } from 'node:url';
import { NETWORKS } from '../src/core/params.js';
import { guideTranslations } from '../src/ui/guide-catalog.js';
import { translations } from '../src/ui/language-catalog.js';
import { juntar } from './juntar.mjs';

const ler = (n) => readFileSync(new URL('../src/' + n, import.meta.url), 'utf8');
const { inicio, janela } = NETWORKS.principal?.raiz ?? Object.values(NETWORKS).find((n) => n.id === 'blokun-1').raiz;
/** Primeira altura em que o Endereço Raiz pode ativar: uma janela para sinalizar e outra de espera. */
export const ESTREIA = inicio + 2 * janela;
const FONTES = [['Chakra Petch', 600, 'chakra-petch-latin-600-normal'], ['Chakra Petch', 700, 'chakra-petch-latin-700-normal'], ['IBM Plex Mono', 400, 'ibm-plex-mono-latin-400-normal'], ['Inter', 400, 'inter-latin-400-normal'], ['Inter', 500, 'inter-latin-500-normal']];
const programaDe = (...n) => n.map((f) => ler(`monolito/${f}.js`)).join('\n');
/** Quantas peças de cada forma e metal já saíram, e a de prova mais forte de cada forma. Mesma conta da página. */
function resumo() {
  const Escultura = vm.runInNewContext(programaDe('motor') + '\n;Escultura', { document: {} }), bin = readFileSync(new URL('../src/monolito/blocos.bin', import.meta.url)), sha = (...p) => { const h = createHash('sha256'); for (const x of p) h.update(x); return h.digest(); };
  const formas = Array(12).fill(0), metais = Array(6).fill(0), melhor = {}, forca = {}; let prev = bin.subarray(0, 32), h = 0;
  for (let i = 32; i < bin.length; i += 86) {
    prev = sha(Uint8Array.of(1), prev, bin.subarray(i, i + 48)); h++;
    const f = Escultura.ler(sha('blokun/monolito/v1', prev, Uint8Array.of(0, 0, 0, 1))).familia, s = bin.readFloatBE(i + 48);
    formas[f]++; metais[Escultura.cunho(s).i]++; if (bin[i + 52] !== 2 && s > (forca[f] ?? 0)) { forca[f] = s; melhor[f] = h; }
  }
  return { total: h, formas, metais, melhor, inicio: melhor[Object.keys(forca).reduce((a, b) => (forca[a] > forca[b] ? a : b))], cadeia: bin.toString('base64') };
}
export const RESUMO = resumo();

/** Blokun Art é a exposição; cada peça é uma Blokita (em inglês, Blokite). Escolha do Batista em 29/12/2026. */
const NOME = 'Blokun Art';

export const MONOLITOS = {
  pt: {
    caminho: 'pt/exposicao/', html: 'pt-BR', local: 'pt-BR', outra: ['/en/exhibition/', 'en', 'English'], casa: '/pt/',
    titulo: `${NOME}: uma Blokita feita de números em cada bloco`,
    descricao: 'Percorra a cadeia da Blokun e abra cada bloco. Dentro há uma peça em 3D feita só de matemática, com forma, luz e metal decididos pela mineração.',
    alt: 'Um bloco de metal se parte e revela uma escultura de vidro e luz',
    h1: NOME, sub: 'Abra um bloco. Dentro de cada um existe uma Blokita, um mineral feito só de números.', previa: 'Prévia com blocos reais. As Blokitas ainda não têm dono.',
    verificar: 'Verificar', surpresa: 'Abrir uma rara', antes: 'Bloco anterior', depois: 'Próximo bloco', linha: 'Percorrer os blocos da cadeia', limpar: 'Limpar', dica: 'Arraste para percorrer a cadeia', convite: 'Conhecer a coleção',
    est: (n) => `Estreia a partir do bloco ${n}`, estP: ['Desse bloco em diante, cada Blokita será de quem achar o bloco, sozinho ou pela pool. A estreia vem junto com o Endereço Raiz, o endereço único de cada minerador.', 'É a data mais cedo. Para ativar, 130 blocos de uma janela de 144 precisam avisar que já usam a versão nova.'], minerar: 'Minerar agora',
    formasT: 'Doze formas', formasP: 'Da mais rara à mais comum. Cada forma muda por dentro a cada bloco. Os cards apagados mostram o que ninguém achou ainda.',
    cunho: 'O metal mede a dificuldade', cunhoP: ['Todo bloco precisa vencer um alvo, e alguns vencem por muito mais. Quanto mais forte a prova, mais nobre o metal do bloco bruto.', (n) => `Uma prova 1.000 vezes mais forte pede, em média, 1.000 vezes mais trabalho. A contagem ao lado é dos ${n} primeiros blocos. Toque em um metal para vê-lo na linha do tempo.`],
    aviso: 'As Blokitas são arte gerada por código. Não têm preço, não são investimento, e ainda não existe troca entre pessoas.', semJs: 'As peças são calculadas no aparelho. Ative o JavaScript para vê-las.',
    x: { v: ',', verNumeros: 'Ver os números', verPeca: 'Ver a Blokita', passo1: 'Hash do bloco {n}', passo2: 'Semente: SHA-256 do hash', passo3: 'Sorteio da forma', passo3v: '{s}  →  de {a} a {b}: {f}', passo4: 'Dezesseis medidas', passo5: 'Equação desta Blokita', eq: { aresta: 'aresta', corte: 'corte', raio: 'raio', lados: 'lados', andares: 'andares', aureo: 'ângulo áureo', giro: 'giro', ramos: 'ramos', niveis: 'níveis' },
      formas: ['Monolito', 'Superfície Mínima', 'Nó', 'Fractal', 'Supernova', 'Torre', 'Cristal', 'Astrolábio', 'Árvore', 'Flor', 'Horizonte', 'Núcleo'], metais: ['Aço', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Plasma'], bloco: 'bloco {n}', conta: 'Forma, 1 em {f}. Metal, 1 em {m}. As duas juntas, 1 em {j} blocos.', pelaPool: 'Achada pela pool, por', sozinho: 'Achada minerando sozinho, por', poolSem: 'Achada pela pool',
      vazio: 'Ainda fechado', vazioP: 'Este bloco está sendo minerado agora. O cinza é só uma prévia do que pode sair. Quando alguém o achar, ele se abre aqui.', nasceu: 'O bloco {n} acaba de ser achado. Abrir',
      confere: 'Confere. Este bloco gera a forma {f}, e a prova é {n} vezes mais forte que o exigido.', selo: 'O selo gravado nele aponta {d}.', naoConfere: 'Não confere.', sem3d: 'Este aparelho não conseguiu calcular o 3D.', parar: 'Parar o giro', girar: 'Girar', filtrando: '{f}: {n} blocos', conferidos: '{n} blocos conferidos no seu aparelho',
      vezes: 'Já saíram: {n}', ninguem: 'Ninguém achou ainda', ate2: 'prova até 2 vezes o exigido', maisForte: 'prova {n} vezes mais forte, ou mais', umEm: '1 em {n}', faltam: 'Faltam {n} blocos, cerca de {d} dias a 10 minutos por bloco.', chegou: 'A rede já passou deste bloco. A estreia espera só a ativação do Endereço Raiz.' },
  },
  en: {
    caminho: 'en/exhibition/', html: 'en', local: 'en-US', outra: ['/pt/exposicao/', 'pt-BR', 'Português'], casa: '/en/',
    titulo: `${NOME}: a Blokite made of numbers in every block`,
    descricao: 'Travel along the Blokun chain and open each block. Inside is a 3D piece made of pure mathematics, with form, light and metal decided by mining.',
    alt: 'A metal block breaks apart and reveals a sculpture of glass and light',
    h1: NOME, sub: 'Open a block. Inside each one there is a Blokite, a mineral made of nothing but numbers.', previa: 'Preview with real blocks. The Blokites have no owner yet.',
    verificar: 'Verify', surpresa: 'Open a rare one', antes: 'Previous block', depois: 'Next block', linha: 'Travel along the blocks of the chain', limpar: 'Clear', dica: 'Drag to travel along the chain', convite: 'See the collection',
    est: (n) => `Opens from block ${n}`, estP: ['From that block on, each Blokite will belong to whoever finds the block, solo or through the pool. The opening comes together with the Root Address, the single address of each miner.', 'That is the earliest date. To activate, 130 blocks in a window of 144 must signal that they run the new version.'], minerar: 'Mine now',
    formasT: 'Twelve forms', formasP: 'From rarest to most common. Each form changes inside with every block. The dimmed cards show what nobody has found yet.',
    cunho: 'The metal measures the difficulty', cunhoP: ['Every block has to beat a target, and some beat it by far more. The stronger the proof, the nobler the metal of the raw block.', (n) => `A proof 1,000 times stronger takes, on average, 1,000 times more work. These counts cover the first ${n} blocks. Tap a metal to see it on the timeline.`],
    aviso: 'Blokites are art generated by code. They have no price, are not an investment, and cannot be traded between people yet.', semJs: 'The pieces are computed on your device. Turn on JavaScript to see them.',
    x: { v: '.', verNumeros: 'See the numbers', verPeca: 'See the Blokite', passo1: 'Hash of block {n}', passo2: 'Seed: SHA-256 of the hash', passo3: 'Drawing the form', passo3v: '{s}  →  from {a} to {b}: {f}', passo4: 'Sixteen measures', passo5: 'Equation of this Blokite', eq: { aresta: 'edge', corte: 'cut', raio: 'radius', lados: 'sides', andares: 'floors', aureo: 'golden angle', giro: 'turn', ramos: 'branches', niveis: 'levels' },
      formas: ['Monolith', 'Minimal Surface', 'Torus Knot', 'Fractal', 'Supernova', 'Twisted Tower', 'Crystal', 'Astrolabe', 'Merkle Tree', 'Quantum Bloom', 'Event Horizon', 'The Core'], metais: ['Steel', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Plasma'], bloco: 'block {n}', conta: 'Form, 1 in {f}. Metal, 1 in {m}. Both together, 1 in {j} blocks.', pelaPool: 'Found through the pool by', sozinho: 'Found mining solo by', poolSem: 'Found through the pool',
      vazio: 'Still closed', vazioP: 'This block is being mined right now. The grey shape is only a preview of what may come out. When someone finds it, it opens here.', nasceu: 'Block {n} has just been found. Open it',
      confere: 'It checks out. This block produces the form {f}, and its proof is {n} times stronger than required.', selo: 'The seal written in it points to {d}.', naoConfere: 'It does not check out.', sem3d: 'This device could not compute the 3D.', parar: 'Stop spinning', girar: 'Spin', filtrando: '{f}: {n} blocks', conferidos: '{n} blocks checked on your device',
      vezes: 'Found so far: {n}', ninguem: 'Nobody has found it yet', ate2: 'proof up to 2 times the requirement', maisForte: 'proof {n} times stronger, or more', umEm: '1 in {n}', faltam: '{n} blocks to go, about {d} days at 10 minutes per block.', chegou: 'The network has passed this block. The opening only waits for the Root Address to activate.' },
  },
};

const CSS = `${FONTES.map(([f, p, a]) => `@font-face{font-family:'${f}';font-weight:${p};font-display:swap;src:url(/fontes/${a}.woff2) format('woff2')}`).join('')}
:root{color-scheme:dark;--ink:#f1eee6;--dim:#a6a9b1;--line:#ffffff1f;--gold:#e8bd62}*{box-sizing:border-box;min-width:0}[hidden]{display:none!important}html{background:#07080b;scrollbar-color:#3a3c42 #07080b}body{margin:0;background:#07080b;color:var(--ink);font:17px/1.55 Inter,system-ui,sans-serif;overflow-x:clip;-webkit-text-size-adjust:100%}
.w{max-width:1240px;margin:auto;padding-inline:max(4vw,18px)}h2{font-size:clamp(28px,3.6vw,44px);line-height:1.1;letter-spacing:-.025em;font-weight:500;margin:0 0 14px;text-wrap:balance}p{margin:0 0 16px;max-width:58ch;color:var(--dim);text-wrap:pretty}a{color:var(--gold);text-underline-offset:3px}svg{display:block;width:100%;height:auto}
button,.bt{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:46px;padding:0 20px;border-radius:14px;border:1px solid #ffffff2b;background:#12141acc;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}button:hover,.bt:hover{border-color:#ffffff5c}.g{background:linear-gradient(#f0d088,#cc9d45);color:#17120a;border:0}:focus-visible{outline:2px solid var(--gold);outline-offset:3px}
#cena{--luz:70,76,84;position:relative;min-height:max(100dvh,600px);overflow:hidden;display:grid;grid-template-rows:auto minmax(min-content,1fr) auto;isolation:isolate}#cena:before{content:'';position:absolute;inset:0;z-index:-3;background:radial-gradient(70vmin 60vmin at 66% 44%,rgba(var(--luz),.17),transparent 72%)}
#peca,#cifra{position:absolute;z-index:-1;width:min(94dvh,70vw);aspect-ratio:1;right:max(-3vw,calc(50% - 700px));top:46%;transform:translateY(-50%);-webkit-mask:radial-gradient(closest-side,#000 78%,transparent);mask:radial-gradient(closest-side,#000 78%,transparent);touch-action:pan-y;cursor:grab}#cifra{pointer-events:none;opacity:0}.vazia #peca{filter:grayscale(1) brightness(.75)}#contas{margin:0;font-size:14px}#contas dt{color:var(--dim)}#contas dd{margin:1px 0 11px;font:400 13px/1.5 'IBM Plex Mono',monospace;white-space:pre-wrap;overflow-wrap:anywhere;min-height:1.5em}#contas dd:last-child{color:var(--gold);font-size:15px}#peca:active{cursor:grabbing}
#fantasma{position:absolute;z-index:-2;right:2vw;top:46%;transform:translateY(-50%);font:700 min(40vw,62dvh)/.8 'Chakra Petch',sans-serif;letter-spacing:-.05em;color:transparent;-webkit-text-stroke:1px rgba(var(--luz),.22);white-space:nowrap;user-select:none;font-variant-numeric:tabular-nums}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-block:16px;width:100%}.m{display:flex;align-items:center;gap:12px;color:var(--ink);text-decoration:none;letter-spacing:.32em;min-height:44px}.m svg{width:28px}.l{min-height:44px;display:flex;align-items:center;color:var(--dim)}.dentro header .m,.dentro .sair{visibility:hidden}
.ficha{align-self:center;width:100%;pointer-events:none}.ficha>div{max-width:430px;pointer-events:auto}.ficha h1{font:600 22px/1.2 'Chakra Petch',sans-serif;letter-spacing:.01em;margin:0 0 6px;color:var(--gold)}.ficha .sub{font-size:16px;margin:0 0 clamp(18px,4dvh,44px)}.v{transition:opacity .35s,transform .35s}.troca .v{opacity:0;transform:translateY(6px)}
#nome{font:600 clamp(42px,5.6vw,82px)/.94 'Chakra Petch',sans-serif;letter-spacing:-.03em;color:var(--ink);margin:0 0 12px;text-wrap:balance}#metal{font-size:20px;font-weight:500;margin:0 0 12px}#conta{font-size:16px;margin:0 0 12px}#dono{margin:0;font-size:15px}#dono dt{color:var(--dim)}#dono dd{margin:2px 0 0;font:400 14px/1.45 'IBM Plex Mono',monospace;overflow-wrap:anywhere}.a{display:flex;flex-wrap:wrap;gap:9px;margin-top:20px}.a button{padding:0 15px}@media(min-width:901px){.a{width:480px}}#girar{width:46px;padding:0;font-size:13px;letter-spacing:-.1em}#prova{font-size:15px;margin:12px 0 0;min-height:3.1em}#prova.ok{color:#8bd3de}
.trilho{padding-bottom:max(12px,env(safe-area-inset-bottom));background:linear-gradient(transparent,#07080be6 45%)}.barra{display:flex;justify-content:space-between;align-items:center;gap:8px 20px;font-size:14px;color:var(--dim);min-height:46px}.barra>span:last-child{text-align:right}#filtro{display:flex;align-items:center;gap:10px;color:var(--ink)}#filtro button{min-height:44px;padding:0 14px}
.passos{display:grid;grid-template-columns:48px minmax(0,1fr) 48px;align-items:center;gap:8px;max-width:1500px;margin:auto;padding-inline:12px}.passos button{padding:0;font-size:22px;height:56px}#linha{width:100%;height:104px;display:block;touch-action:pan-y;cursor:grab;border-radius:10px}#linha:active{cursor:grabbing}
#aviso{position:absolute;z-index:4;left:50%;top:74px;transform:translateX(-50%);border-color:rgba(var(--luz),.8);background:#101218f2;box-shadow:0 10px 50px rgba(var(--luz),.25);max-width:92vw}
.s{border-top:1px solid var(--line);padding-block:clamp(48px,7vw,96px)}.duas{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,460px);gap:clamp(28px,6vw,90px);align-items:center}.est{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:clamp(20px,5vw,72px)}#falta{font-size:20px;color:var(--gold)}
.grade{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:26px 22px;margin-top:30px}.pc{position:relative;display:block;width:100%;padding:0;border:0;background:none;border-radius:12px;text-align:left}.pc canvas{position:absolute;left:8%;top:0;width:84%;aspect-ratio:1;margin-top:21%;-webkit-mask:radial-gradient(closest-side,#000 82%,transparent);mask:radial-gradient(closest-side,#000 82%,transparent)}.vazio canvas{filter:grayscale(1) brightness(.8);opacity:0;transition:opacity 1.1s}.vazio.acesa canvas{opacity:.45}button.pc{transition:transform .25s}button.pc:hover{transform:translateY(-6px)}.pe{display:grid;margin:12px 2px 0;font-size:15px;line-height:1.4;color:var(--dim)}.pe b{color:var(--ink);font-weight:500;font-size:16px}
.l3{width:100%;display:grid;grid-template-columns:58px minmax(0,1fr) auto;column-gap:16px;padding:14px 10px;border:0;border-top:1px solid var(--line);border-radius:0;background:none;text-align:left;align-items:center;justify-content:normal;font-variant-numeric:tabular-nums}.l3:hover{background:#ffffff0a}.l3 i{grid-row:span 2;width:58px;height:42px;border-radius:8px}.l3 b{font-weight:500}.l3 span{color:var(--dim);font-size:15px;font-weight:400}.l3 b+span{grid-column:2;grid-row:2}.l3 span+b{grid-column:3;grid-row:1;text-align:right}.l3 b+span:last-child{grid-column:3;grid-row:2;text-align:right}
footer{border-top:1px solid var(--line);padding-block:28px 48px;font-size:15px}
@media(max-width:900px),(max-aspect-ratio:1/1){#cena{min-height:660px}#peca,#cifra{width:min(104vw,50dvh);right:50%;top:27%;transform:translate(50%,-50%)}#cena:before{background:radial-gradient(90vw 44dvh at 50% 29%,rgba(var(--luz),.2),transparent 72%)}#fantasma{right:50%;top:27%;transform:translate(50%,-50%);font-size:44vw}.ficha{align-self:end;margin-block:0}#girar{display:none}#cena:has(#numeros[aria-pressed=true]){min-height:800px}#contas{font-size:12.5px}#contas dt{line-height:1.3}#contas dd{font-size:10.5px;line-height:1.4;margin-bottom:5px}#contas dd:last-child{font-size:12px}.ficha>div{max-width:none}.ficha .sub{display:none}.ficha h1{font-size:16px;margin-bottom:4px}#nome{font-size:clamp(34px,10vw,52px);margin-bottom:6px}#metal{font-size:17px;margin-bottom:6px}#conta{font-size:15px;margin-bottom:6px}#dono dd{font-size:12.5px}.a{margin-top:12px;gap:8px}.a button{padding:0 11px;font-size:14.5px}#prova{min-height:0;margin-top:8px;font-size:14px}#linha{height:76px}.barra{font-size:13px;flex-wrap:nowrap}#conferidos{display:none}.dica{display:none}.duas,.est{grid-template-columns:minmax(0,1fr)}.grade{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 12px}}
@media(max-height:860px) and (min-width:901px){.ficha .sub{margin-bottom:14px}#nome{font-size:clamp(36px,4.4vw,60px)}#linha{height:78px}}
@media(max-height:700px) and (min-width:901px){.ficha h1,.ficha .sub{display:none}#cena{min-height:560px}#nome{font-size:42px}#metal{font-size:17px;margin-bottom:6px}#conta{margin-bottom:6px}.a{margin-top:12px}#prova{margin-top:8px}#contas dd{font-size:11.5px;margin-bottom:5px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

export function pagina(cod, etiquetas) {
  const t = MONOLITOS[cod], n = (v) => v.toLocaleString(t.local), json = (v) => JSON.stringify(v).replace(/</g, '\\u003c'), R = RESUMO, ps = (l) => l.map((p) => `<p>${typeof p === 'function' ? p(n(R.total)) : p}</p>`).join('');
  const conta = NOBLE_ARGON2_SRC.replace(/<\/script/gi, '<\\/script'), programa = `${programaDe('semente', 'motor', 'card', 'achador')}\nconst X=${json({ ...t.x, local: t.local })},ESTREIA=${ESTREIA},INICIO=${R.inicio},MELHOR=${json(R.melhor)},P=${ler('monolito/provas.json').trim()},CF=${json(R.formas)},CC=${json(R.metais)},CADEIA='${R.cadeia}';\n${ler('monolito/exposicao.js')}`.replace(/<\/script/gi, '<\\/script');
  const selo = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
  return `<!doctype html>
<html lang="${t.html}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${selo(conta)} ${selo(programa)}; worker-src blob:; style-src 'unsafe-inline'; font-src 'self' https://blokun.org; img-src 'self' https://blokun.org data:; connect-src wss://relay.blokun.org; base-uri 'none'; form-action 'none'" />
  <meta name="theme-color" content="#07080b" />
  <title>${t.titulo}</title>
  <meta name="description" content="${t.descricao}" />
${etiquetas({ url: 'https://blokun.org/' + t.caminho, lingua: cod, titulo: t.titulo, descricao: t.descricao, imagem: 'og-exposicao.jpg', alt: t.alt, versoes: { en: MONOLITOS.en.caminho, pt: MONOLITOS.pt.caminho, 'x-default': MONOLITOS.en.caminho } })}
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <style>${CSS}</style>
</head>
<body>
<main><section id="cena" class="troca"><div id="fantasma" aria-hidden="true"></div><canvas id="peca" width="1" height="1" aria-hidden="true"></canvas><canvas id="cifra" width="1" height="1" aria-hidden="true"></canvas>
<header class="w"><a class="m" href="${t.casa}">${logoSVG(28)}Blokun</a><a class="l sair" href="${t.outra[0]}" hreflang="${t.outra[1]}" lang="${t.outra[1]}">${t.outra[2]}</a></header><button id="aviso" hidden></button>
<div class="w ficha"><div><h1>${t.h1}</h1><p class="sub">${t.sub} ${t.previa}</p><noscript><p>${t.semJs}</p></noscript><div class="v"><div id="texto" aria-live="polite"><p id="nome"></p><p id="metal"></p><p id="conta"></p><dl id="dono"></dl></div><dl id="contas" hidden></dl></div><div class="a"><button class="g" id="surpresa">${t.surpresa}</button><button id="numeros" aria-pressed="false" hidden>${t.x.verNumeros}</button><button id="verificar" hidden>${t.verificar}</button><button id="girar" aria-label="${t.x.girar}"></button></div><p id="prova" role="status"></p></div></div>
<div class="trilho"><div class="w barra"><span id="conferidos"></span><span id="filtro" hidden><span id="filtroNome"></span><button id="limpar">${t.limpar}</button></span><span class="dica">${t.dica}</span><a class="l" href="#colecao">${t.convite}</a></div><div class="passos"><button id="antes" aria-label="${t.antes}">‹</button><canvas id="linha" tabindex="0" role="slider" aria-label="${t.linha}" aria-valuemin="1" aria-valuemax="${R.total}" aria-valuenow="${R.inicio}"></canvas><button id="depois" aria-label="${t.depois}">›</button></div></div></section>
<section class="s" id="colecao"><div class="w"><h2>${t.formasT}</h2><p>${t.formasP}</p><div class="grade" id="formas"></div></div></section>
<section class="s"><div class="w duas"><div><h2>${t.cunho}</h2>${ps(t.cunhoP)}</div><div id="cunhos"></div></div></section>
<section class="s"><div class="w est"><div><h2>${t.est(n(ESTREIA))}</h2><p id="falta"></p></div><div>${ps(t.estP)}<a class="bt g sair" href="/">${t.minerar}</a></div></div></section></main>
<footer><p class="w">${t.previa} ${t.aviso}</p></footer>
<script id="argon">${conta}</script>
<script>${programa}</script>
</body>
</html>
`;
}

const ESPERA = {
  pt: {
    titulo: `${NOME}: a primeira Blokita vai nascer`, descricao: 'Cada bloco da Blokun vai revelar uma peça única em 3D, feita só de matemática. Acompanhe a contagem até a primeira.', alt: 'Uma silhueta de vidro no escuro, com uma luz passando por ela',
    abas: { nasceram: ['Nascimentos', 'A primeira Blokita ainda não nasceu', 'Ela nasce junto com o Endereço Raiz, o endereço único de cada carteira. Quem achar o bloco fica com a peça.', ''], venda: ['Mercado', 'O mercado de Blokitas vai abrir aqui', 'Colocar à venda, comprar e colecionar, direto entre pessoas. Abre depois das primeiras nascerem.', 'Em breve'], minhas: ['Minhas', 'Sua coleção começa com um bloco', 'As Blokitas que você achar vão aparecer aqui e na aba Blokitas da sua carteira.', 'Lugar vago'] },
    x: { faltam: 'blocos até o bloco {n}', falta1: 'bloco até o bloco {n}', dias: 'Cerca de {n} dias. Ali os mineradores começam a ligar o Endereço Raiz.', horas: 'Cerca de {n} horas. Ali os mineradores começam a ligar o Endereço Raiz.', dias2: 'Cerca de {n} dias. É a data mais cedo para a primeira Blokita.', horas2: 'Cerca de {n} horas. É a data mais cedo para a primeira Blokita.', agora: 'Bloco {n}', bloco: 'Bloco {n}', cerca: 'Perto do bloco {n}', chegou: 'Tudo pronto. A primeira Blokita nasce assim que o Endereço Raiz ligar.' },
    duelos: ['DUELOS', 'Entre na arena do Bluncard'],
    guia: ['Do bloco à sua coleção', [['Um bloco é achado', 'Minerando sozinho ou pela pool. Todo bloco traz uma Blokita.'], ['A peça se revela', 'A forma sai do hash do bloco. O metal mostra a força da prova. Ninguém escolhe, nem nós.'], ['Ela é de quem achou', 'A peça nasce no Endereço Raiz de quem achou, e qualquer pessoa pode conferir.']]],
    quando: ['Quando acontece', (a, b) => [[`Bloco ${a}`, 'Os mineradores começam a avisar que já usam a versão com o Endereço Raiz.'], ['130 de 144 blocos', 'É o aviso que a rede precisa, em cerca de um dia. Se faltar, a contagem recomeça.'], [`Bloco ${b}`, 'A data mais cedo para o Endereço Raiz ligar. Daí em diante, cada bloco traz a sua Blokita.']]],
    formasT: 'Doze formas no escuro', formasP: 'Estas silhuetas são só exemplos do que pode sair. Dentro da mesma forma, nenhuma peça repete a outra.', cunhoT: 'O metal vem do trabalho', cunhoP: 'Quanto mais forte a prova do bloco, mais nobre o metal. E, no Bluncard, mais forte a carta.',
    fim: 'Quer achar a primeira?', aviso: 'As Blokitas são arte gerada por código. Não têm preço e não são investimento. O mercado ainda não existe, e a data dele será anunciada aqui.',
  },
  en: {
    titulo: `${NOME}: the first Blokite is about to be born`, descricao: 'Every Blokun block will reveal a unique 3D piece made of pure mathematics. Follow the countdown to the first one.', alt: 'A glass silhouette in the dark with a light passing over it',
    abas: { nasceram: ['Births', 'The first Blokite has not been born yet', 'It is born together with the Root Address, the single address of each wallet. Whoever finds the block keeps the piece.', ''], venda: ['Market', 'The Blokite market will open here', 'Sell, buy and collect, directly between people. It opens after the first ones are born.', 'Coming soon'], minhas: ['Mine', 'Your collection starts with a block', 'The Blokites you find will show up here and in the Blokites tab of your wallet.', 'Empty spot'] },
    x: { faltam: 'blocks until block {n}', falta1: 'block until block {n}', dias: 'About {n} days. There, miners start turning on the Root Address.', horas: 'About {n} hours. There, miners start turning on the Root Address.', dias2: 'About {n} days. The earliest date for the first Blokite.', horas2: 'About {n} hours. The earliest date for the first Blokite.', agora: 'Block {n}', bloco: 'Block {n}', cerca: 'Around block {n}', chegou: 'All set. The first Blokite is born as soon as the Root Address turns on.' },
    duelos: ['DUELS', 'Enter the Bluncard arena'],
    guia: ['From the block to your collection', [['A block is found', 'Mining solo or through the pool. Every block carries a Blokite.'], ['The piece reveals itself', 'The form comes from the block hash. The metal shows the strength of the proof. Nobody chooses, not even us.'], ['It belongs to the finder', 'The piece is born in the finder’s Root Address, and anyone can check it.']]],
    quando: ['When it happens', (a, b) => [[`Block ${a}`, 'Miners start signalling that they run the version with the Root Address.'], ['130 of 144 blocks', 'The signal the network needs, over about one day. If it falls short, the count starts again.'], [`Block ${b}`, 'The earliest the Root Address can turn on. From then on, every block brings its own Blokite.']]],
    formasT: 'Twelve forms in the dark', formasP: 'These silhouettes are only examples of what may come out. Within the same form, no two pieces are alike.', cunhoT: 'The metal comes from the work', cunhoP: 'The stronger the block proof, the nobler the metal. And, in Bluncard, the stronger the card.',
    fim: 'Want to find the first one?', aviso: 'Blokites are art generated by code. They have no price and are not an investment. The market does not exist yet, and its date will be announced here.',
  },
};
const LUZES = [[230,134,209],[161,172,230],[224,230,218],[162,170,230],[134,160,230],[230,226,225],[230,159,218],[227,230,223],[220,230,212],[124,148,230],[230,156,220],[230,208,167]];
const CSS_ESPERA = `#cena{--tr:150px}.topo .barra{flex:1;justify-content:flex-end}.topo{display:flex;align-items:center;gap:12px 20px;flex-wrap:wrap}#abas{display:flex;gap:4px;padding:4px;border-radius:16px;background:#0c0e13d9;border:1px solid #ffffff1c}#abas button{border:0;background:none;color:var(--dim);border-radius:12px;min-height:44px;padding:0 18px;gap:8px}#abas small{font-size:13px;font-variant-numeric:tabular-nums;opacity:.75}#abas small:empty{display:none}#abas [aria-selected=true]{background:#ffffff17;color:var(--ink)}#prateleira{display:flex;gap:10px;overflow-x:auto;align-items:stretch;height:var(--tr);padding:6px 4px 10px;scrollbar-width:thin;overscroll-behavior-x:contain}#prateleira:before,#prateleira:after{content:'';margin:auto}.pv{position:relative;flex:none;width:118px;height:100%;padding:0 4px 8px;display:flex;flex-direction:column;justify-content:flex-end;border-radius:16px;border-color:transparent;background:radial-gradient(circle at 50% 38%,#ffffff12,transparent 68%)}.pv img{width:104px;height:104px;margin:0 auto auto;-webkit-mask:radial-gradient(closest-side,#000 82%,transparent);mask:radial-gradient(closest-side,#000 82%,transparent);opacity:0;transition:opacity .6s}.pv.acesa canvas{opacity:1}.pv b{font-weight:500;font-size:14px;line-height:1.2;font-variant-numeric:tabular-nums;white-space:nowrap}
#palco{position:absolute;z-index:-1;width:min(88dvh,58vw);aspect-ratio:1;right:max(-1vw,calc(50% - 680px));top:45%;transform:translateY(-50%);transition:opacity .7s;-webkit-mask:radial-gradient(closest-side,#000 76%,transparent);mask:radial-gradient(closest-side,#000 76%,transparent);mix-blend-mode:screen}#palco.troca{opacity:0}#palco img{position:absolute;inset:0;width:100%;height:100%}#cena:before{opacity:.6}
.ficha>div{max-width:560px}#nome{font-size:clamp(36px,4.3vw,64px);line-height:1;margin-bottom:16px;min-height:2em}#conta{font-size:18px;max-width:44ch;min-height:3.1em;margin-bottom:22px}#relogio{display:grid;grid-template-columns:auto 1fr;gap:0 16px;align-items:center;max-width:440px}#numero{font:600 clamp(54px,6vw,92px)/.9 'Chakra Petch',sans-serif;color:var(--gold);font-variant-numeric:tabular-nums;letter-spacing:-.02em}#numero:empty{display:none}#relogio,#barra,#marcos{transition:opacity .5s}.mudo,.mudo~#barra,.mudo~#marcos{opacity:0}#relogio p{margin:0;line-height:1.35}#ate{color:var(--ink);font-size:18px}#dias{font-size:14.5px}#barra{height:3px;border-radius:3px;background:#ffffff1c;max-width:440px;margin:18px 0 7px;overflow:hidden}#barra i{display:block;height:100%;width:100%;background:linear-gradient(90deg,#8a6a30,#f0d088);transform-origin:left;transform:scaleX(var(--p,0));transition:transform .8s}#marcos{display:flex;justify-content:space-between;max-width:440px;margin:0;font-size:14px}.a{margin-top:22px}
#prateleira{display:flex;gap:6px;padding-inline:calc(max(0px,(100vw - 1240px)/2) + max(4vw,18px) - 8px)}#prateleira:before{margin:0;display:none}.trilho .topo{margin-bottom:4px}.pv{border:0;border-radius:0;background:none;transition:background .3s}.pv img,.pc img{mix-blend-mode:screen}.pv img{opacity:1;transition:filter .3s}.pv b{color:var(--dim);font-size:13px;text-align:center;white-space:normal}.pv:after{display:none}.venda .pv,.minhas .pv{border-radius:16px;background:radial-gradient(circle at 50% 38%,#ffffff0d,transparent 68%)}.minhas .pv{border:1px dashed #ffffff26}.minhas .pv img{opacity:.5}@media(hover:hover){.pv:hover canvas,.pc:hover canvas{filter:grayscale(1) brightness(.5) contrast(1.3)}}
.guia{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(20px,4vw,56px);margin-top:26px}.guia h3{font:600 22px/1.2 'Chakra Petch',sans-serif;margin:0 0 8px}.guia p{margin:0}
.grade{grid-template-columns:repeat(6,minmax(0,1fr));gap:26px 14px}.pc{text-align:center}.pc img{position:static;margin:0 auto 8px;display:block;width:100%;transition:opacity .9s,filter .5s}.pc b,.pc span{display:block;font-weight:500}.pc span{color:var(--dim);font-size:14.5px;font-weight:400}
.mt{display:grid;grid-template-columns:58px 110px 1fr;gap:16px;align-items:center;padding:12px 0;border-top:1px solid var(--line)}.mt i{height:38px;border-radius:8px;filter:brightness(.62)}.mt b{font-weight:500}.mt span{color:var(--dim);font-size:15px}.fim{text-align:center}.fim .bt{margin-top:8px}
.dentro .sair{visibility:visible;display:none}.dentro header .l{display:none}
@media(max-width:900px),(max-aspect-ratio:1/1){#cena{min-height:max(100dvh,720px);--tr:126px}.pv{width:96px}.pv img{width:84px;height:84px}#abas{width:100%}#abas button{flex:1 1 auto;padding:0 6px;font-size:15px}#palco{width:min(92vw,40dvh,400px);right:50%;transform:translate(50%,-50%);top:calc(50px + min(46vw,20dvh,200px))}#nome{font-size:clamp(27px,7.6vw,40px);min-height:0;margin-bottom:8px}#conta{font-size:15.5px;min-height:0;margin-bottom:12px}#numero{font-size:52px}#ate{font-size:16px}#dias{font-size:13.5px}#barra{margin-top:12px}.a{margin:12px 0 14px}#prateleira{padding-inline:14px}.guia{grid-template-columns:minmax(0,1fr)}.grade{grid-template-columns:repeat(3,minmax(0,1fr))}.mt{grid-template-columns:44px 74px 1fr;gap:12px}}
@media(max-width:360px){#palco:not(.troca){opacity:.55}}@media(max-height:860px) and (min-width:901px){#cena{--tr:136px}.pv img{width:92px;height:92px}#nome{font-size:clamp(34px,3.7vw,52px);margin-bottom:12px}#conta{font-size:16.5px;margin-bottom:14px}#numero{font-size:62px}.a{margin-top:14px}#barra{margin-top:12px}}@media(max-height:700px) and (min-width:901px){#cena{min-height:max(100dvh,560px);--tr:118px}.pv{width:104px}.pv img{width:78px;height:78px}.ficha h1{display:none}#nome{font-size:36px;min-height:0;max-width:11em}#conta{font-size:15.5px;min-height:0}#numero{font-size:48px}#dias{display:none}}
#palco img:not([src]){display:none}#sombra{filter:grayscale(1) brightness(.2) contrast(1.25)}
#clara{--x:50%;--y:42%;-webkit-mask:radial-gradient(circle,#000 0,#0009 24%,transparent 62%) 50% 42%/44% 44% no-repeat;mask:radial-gradient(circle,#000 0,#0009 24%,transparent 62%) 50% 42%/44% 44% no-repeat;animation:passa 11s ease-in-out infinite alternate}
@keyframes passa{0%{-webkit-mask-position:0% 10%;mask-position:0% 10%}35%{-webkit-mask-position:78% 34%;mask-position:78% 34%}70%{-webkit-mask-position:24% 78%;mask-position:24% 78%}100%{-webkit-mask-position:100% 96%;mask-position:100% 96%}}
.mao #clara{animation:none;-webkit-mask-position:var(--x) var(--y);mask-position:var(--x) var(--y)}.parada #clara{animation-play-state:paused}
.pv img,.pc img{filter:grayscale(1) brightness(.4) contrast(1.15)}.pv:hover img,.pc:hover img{filter:grayscale(1) brightness(.5) contrast(1.3)}
#duelos{position:relative;isolation:isolate;overflow:hidden;display:inline-flex;align-items:center;gap:15px;min-height:66px;padding:9px 26px 9px 18px;border-radius:18px;color:#ffe2a4;text-decoration:none;background:linear-gradient(120deg,#33d0ff,#7a5cff 32%,#ff4f7b 62%,#f0c164);box-shadow:0 10px 44px #7a5cff52,0 0 0 1px #ffffff2e;transition:transform .2s,box-shadow .2s}#duelos:before{content:'';position:absolute;inset:2px;z-index:-1;border-radius:16px;background:radial-gradient(120% 160% at 0 0,#1c2b52,#0b0d17 58%)}#duelos:after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(105deg,transparent 40%,#ffffff40 50%,transparent 60%) no-repeat;background-size:260% 100%;animation:lampejo 4.6s ease-in-out infinite}
#duelos svg{width:46px;flex:none;filter:drop-shadow(0 0 9px #f0c16488)}#duelos span{text-align:left}#duelos b{display:block;color:#fff;font:700 27px/1 'Chakra Petch',sans-serif;letter-spacing:.09em}#duelos small{display:block;margin-top:5px;color:#c5cbe0;font-size:14px;line-height:1.2}#duelos:hover{transform:translateY(-3px);box-shadow:0 16px 60px #7a5cff80,0 0 0 1px #ffffff55}@keyframes lampejo{0%,55%{background-position:130% 0}100%{background-position:-60% 0}}.a .bt.sair{min-height:66px;border-radius:18px}
@media(max-width:900px),(max-aspect-ratio:1/1){#duelos{flex:1 1 230px;min-height:60px;padding-inline:14px}#duelos b{font-size:23px}#duelos small{font-size:13px}.ficha .a .bt.sair{display:none}.a .bt.sair{min-height:54px;flex:1 1 100%}}
@media(prefers-reduced-motion:reduce){#clara,#duelos:after{animation:none}}`;
/** Blokun Art antes da primeira Blokita: só silhuetas, a contagem e o que vai existir em cada aba. */
/** A galeria dos cards, num arquivo à parte: quem abre a página antes da primeira Blokita não baixa nada disto. */
function galeria() {
  // só as palavras do card, e nenhum acesso a preferências guardadas: o idioma é o da página
  const usa = ['ui/card-blokita', 'ui/desenhista', 'monolito/galeria', 'monolito/motor'].map((f) => ler(f + '.js')).join('\n'), palavras = Object.fromEntries([...translations, ...guideTranslations].filter(([pt]) => usa.includes(`'${pt}'`)).map(([pt, en]) => [pt, en]));
  const card = ler('styles.css').split('\n').filter((l) => /^\.(cb|metal-)/.test(l)).join('\n'); if (!/\.cb-frente/.test(card) || !/\.metal-5/.test(card)) throw new Error('o estilo do card mudou de lugar');
  const { codigo } = juntar(fileURLToPath(new URL('..', import.meta.url)), 'src/monolito/galeria.js', { no: {
    'src/ui/i18n.js': `const PALAVRAS = ${JSON.stringify(palavras)};\nexport function language() { return document.documentElement.lang === 'en' ? 'en' : 'pt-BR'; }\nexport function t(s, v = {}) { return ((language() === 'en' && PALAVRAS[s]) || s).replace(/\\{(\\w+)\\}/g, (_, k) => v[k] ?? ''); }`,
    'src/monolito/galeria-textos.js': ler('monolito/galeria-textos.js').replace('/*CARD*/', () => card.replace(/[`\\$]/g, '\\$&')),
  } });
  return codigo;
}
const GALERIA = galeria(), CAMINHO_GALERIA = '/arte/galeria.js?v=' + createHash('sha256').update(GALERIA).digest('hex').slice(0, 12);

export function paginaEspera(cod, etiquetas) {
  const m = MONOLITOS[cod], t = ESPERA[cod], n = (v) => v.toLocaleString(m.local), json = (v) => JSON.stringify(v).replace(/</g, '\\u003c'), abas = Object.entries(t.abas);
  const bin = readFileSync(new URL('../src/monolito/blocos.bin', import.meta.url)), desde = bin.readUInt32BE(32 + (RESUMO.total - 1) * 86 + 32);
  const motor = vm.runInNewContext(programaDe('motor') + '\n;Escultura', { document: {} }), X = { ...t.x, luzes: LUZES, chances: motor.FORMAS.map((f) => f[1]), cunhos: motor.CUNHOS.map((c) => [c[2], c[3]]), local: m.local, formas: m.x.formas, metais: m.x.metais, umEm: m.x.umEm, ate2: m.x.ate2, maisForte: m.x.maisForte, abas: Object.fromEntries(abas.map(([k, [, h, p, item]]) => [k, { h, p, item }])) };
  const programa = `const X=${json(X)},GALERIA=${json(CAMINHO_GALERIA)},MARCOS=${json([inicio, ESTREIA])},DE=${Math.floor(RESUMO.total / 500) * 500},ALTURA=${RESUMO.total},DESDE=${desde};\n${ler('monolito/espera.js')}`.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="${m.html}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${createHash('sha256').update(programa).digest('base64')}' 'self' https://blokun.org/arte/galeria.js; worker-src blob:; frame-src 'self' https://blokun.org/arte/; style-src 'unsafe-inline'; font-src 'self' https://blokun.org; img-src 'self' https://blokun.org data:; connect-src wss://relay.blokun.org; base-uri 'none'; form-action 'none'" />
  <meta name="theme-color" content="#07080b" />
  <title>${t.titulo}</title>
  <meta name="description" content="${t.descricao}" />
${etiquetas({ url: 'https://blokun.org/' + m.caminho, lingua: cod, titulo: t.titulo, descricao: t.descricao, imagem: 'og-exposicao.jpg', alt: t.alt, versoes: { en: MONOLITOS.en.caminho, pt: MONOLITOS.pt.caminho, 'x-default': MONOLITOS.en.caminho } })}
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <style>${CSS}${CSS_ESPERA}</style>
</head>
<body>
<main><section id="cena"><div id="palco" class="troca" aria-hidden="true"><img id="sombra" alt=""><img id="clara" alt=""></div>
<header class="w"><a class="m" href="${m.casa}">${logoSVG(28)}Blokun</a><a class="l" href="${m.outra[0]}" hreflang="${m.outra[1]}" lang="${m.outra[1]}">${m.outra[2]}</a></header>
<div class="w ficha"><div><h1>${m.h1}</h1><div aria-live="polite"><p id="nome">${abas[0][1][1]}</p><p id="conta">${abas[0][1][2]}</p></div><div id="relogio" class="mudo"><span id="numero"></span><div><p id="ate"></p><p id="dias"></p></div></div><div id="barra"><i></i></div><p id="marcos"><span id="agora"></span><span id="marco"></span></p><div class="a"><a id="duelos" href="/${cod}/bluncard/"><svg viewBox="0 0 48 40" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="5" y="9" width="17" height="24" rx="3" transform="rotate(-14 13.5 21)"/><rect x="26" y="9" width="17" height="24" rx="3" transform="rotate(14 34.500 21)"/></g><path d="M25.500 6L16 22h6.500L21 35l10.500-17h-7z" fill="currentColor"/></svg><span><b>${t.duelos[0]}</b><small>${t.duelos[1]}</small></span></a><a class="bt sair" href="/">${m.minerar}</a></div></div></div>
<div class="trilho"><div class="w topo"><div id="abas" role="tablist">${abas.map(([k, [x]]) => `<button role="tab" data-aba="${k}" aria-selected="${k === 'nasceram'}">${x}</button>`).join('')}</div></div><div id="prateleira"></div></div></section>
${[[t.guia[0], t.guia[1], 'guia'], [t.quando[0], t.quando[1](n(inicio), n(ESTREIA)), 'quando']].map(([h, l, id]) => `<section class="s" id="${id}"><div class="w"><h2>${h}</h2><div class="guia">${l.map(([a, b]) => `<div><h3>${a}</h3><p>${b}</p></div>`).join('')}</div></div></section>`).join('\n')}
<section class="s"><div class="w"><h2>${t.formasT}</h2><p>${t.formasP}</p><div class="grade" id="formas"></div></div></section>
<section class="s"><div class="w duas"><div><h2>${t.cunhoT}</h2><p>${t.cunhoP}</p></div><div id="cunhos"></div></div></section>
<section class="s fim sair"><div class="w"><h2 id="fim">${t.fim}</h2><a class="bt g" href="/">${m.minerar}</a></div></section></main>
<footer><p class="w" id="nota">${t.aviso}</p></footer>
<script>${programa}</script>
</body>
</html>
`;
}

/** Arquivos da prévia: caminho → conteúdo. */
export function monolitos(etiquetas) {
  const saida = new Map();
  for (const cod of ['en', 'pt']) saida.set(MONOLITOS[cod].caminho + 'index.html', paginaEspera(cod, etiquetas));
  const programa = programaDe('semente', 'motor', 'desenhista').replace(/<\/script/gi, '<\\/script');
  saida.set('arte/peca.html', `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="robots" content="noindex" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${createHash('sha256').update(programa).digest('base64')}'; base-uri 'none'; form-action 'none'" /><title>Blokun Art</title></head><body><script>${programa}</script></body></html>\n`);
  saida.set('arte/galeria.js', GALERIA);
  for (const [, , a] of FONTES) saida.set(`fontes/${a}.woff2`, readFileSync(new URL(`../src/site/fontes/${a}.woff2`, import.meta.url)));
  for (let f = 0; f < 12; f++) for (const g of ['', '-g']) saida.set(`previas/${f}${g}.webp`, readFileSync(new URL(`../src/site/previas/${f}${g}.webp`, import.meta.url)));
  saida.set('og-exposicao.jpg', readFileSync(new URL('../src/site/og-exposicao.jpg', import.meta.url)));
  return saida;
}
