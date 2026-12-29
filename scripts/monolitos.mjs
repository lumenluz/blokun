// Prévia da exposição Monolitos (blokun.org/pt/monolitos/ e /en/monoliths/). As peças são calculadas em 3D no aparelho,
// a partir de blocos reais guardados em src/monolito/dados.json. Página separada do app: não vê carteira nem chaves.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { logoSVG } from '../src/ui/brand.js';
import { NOBLE_ARGON2_SRC } from '../src/vendor/noble-argon2-src.js';
import { NETWORKS } from '../src/core/params.js';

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
    est: (n) => `Estreia a partir do bloco ${n}`, estP: ['Desse bloco em diante, cada Blokita será de quem achar o bloco, sozinho ou pela pool. A estreia vem junto com o Endereço Raiz, o endereço único de cada minerador.', 'É a data mais cedo. Para ativar, 907 blocos de uma janela de 1.008 precisam avisar que já usam a versão nova.'], minerar: 'Minerar agora',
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
    est: (n) => `Opens from block ${n}`, estP: ['From that block on, each Blokite will belong to whoever finds the block, solo or through the pool. The opening comes together with the Root Address, the single address of each miner.', 'That is the earliest date. To activate, 907 blocks in a window of 1,008 must signal that they run the new version.'], minerar: 'Mine now',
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

function pagina(cod, etiquetas) {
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

/** Arquivos da prévia: caminho → conteúdo. */
export function monolitos(etiquetas) {
  const saida = new Map();
  for (const cod of ['en', 'pt']) saida.set(MONOLITOS[cod].caminho + 'index.html', pagina(cod, etiquetas));
  for (const [, , a] of FONTES) saida.set(`fontes/${a}.woff2`, readFileSync(new URL(`../src/site/fontes/${a}.woff2`, import.meta.url)));
  saida.set('og-exposicao.jpg', readFileSync(new URL('../src/site/og-exposicao.jpg', import.meta.url)));
  return saida;
}
