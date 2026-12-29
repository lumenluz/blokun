// Prévia da exposição Monolitos (blokun.org/pt/monolitos/ e /en/monoliths/). As peças são calculadas em 3D no aparelho,
// a partir de blocos reais guardados em src/monolito/dados.json. Página separada do app: não vê carteira nem chaves.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { logoSVG } from '../src/ui/brand.js';
import { NOBLE_ARGON2_SRC } from '../src/vendor/noble-argon2-src.js';
import { NETWORKS } from '../src/core/params.js';

const ler = (n) => readFileSync(new URL('../src/' + n, import.meta.url), 'utf8');
const { inicio, janela } = NETWORKS.principal?.raiz ?? Object.values(NETWORKS).find((n) => n.id === 'blokun-1').raiz;
/** Primeira altura em que o Endereço Raiz pode ativar: uma janela para sinalizar e outra de espera. */
export const ESTREIA = inicio + 2 * janela;
const FONTES = [['Chakra Petch', 600, 'chakra-petch-latin-600-normal'], ['Chakra Petch', 700, 'chakra-petch-latin-700-normal'], ['IBM Plex Mono', 400, 'ibm-plex-mono-latin-400-normal'], ['Inter', 400, 'inter-latin-400-normal'], ['Inter', 500, 'inter-latin-500-normal']];
const D = JSON.parse(ler('monolito/dados.json'));

export const MONOLITOS = {
  pt: {
    caminho: 'pt/monolitos/', html: 'pt-BR', local: 'pt-BR', outra: ['/en/monoliths/', 'en', 'English'], casa: '/pt/',
    titulo: 'Monolitos da Blokun: cada bloco minerado esconde uma escultura',
    descricao: 'Prévia da exposição. Esculturas em 3D calculadas a partir de blocos reais da Blokun, com forma, luz e metal decididos pela mineração.',
    alt: 'Três cards da exposição Monolitos, com esculturas de vidro e luz geradas por blocos da Blokun',
    h1: 'Cada bloco minerado esconde uma escultura', sub: 'O bloco decide a forma, a luz e o metal. Ninguém escolhe. Na estreia, a peça será de quem achar o bloco, sozinho ou pela pool.',
    previa: 'Prévia com blocos reais. Estas peças ainda não têm dono.', verificar: 'Verificar matemática',
    est: (n) => `Estreia a partir do bloco ${n}`, estP: ['A exposição começa junto com o Endereço Raiz, o endereço único que cada minerador vai usar. Desse bloco em diante, cada bloco achado entra aqui com sua peça.', 'É a data mais cedo. Para ativar, 907 blocos de uma janela de 1.008 precisam avisar que já usam a versão nova.'], minerar: 'Minerar agora',
    prox: 'O próximo ainda está vazio', proxP: ['Enquanto ninguém acha o bloco, a peça não existe. O card mostra prévias do que pode sair, com a mesma chance que a rede dá.', 'Quando o bloco for achado, o card se preenche com a peça e o endereço de quem achou.'], agoraPrevia: 'Prévia agora',
    formasP: 'Da mais rara à mais comum. Cada forma muda por dentro a cada bloco, então as peças da mesma família saem diferentes.',
    cunho: 'O metal mede a dificuldade', cunhoP: ['Todo bloco precisa vencer um alvo. Alguns vencem por muito mais. Quanto mais forte a prova, mais nobre o metal da moldura.', (n) => `Uma prova 1.000 vezes mais forte pede, em média, 1.000 vezes mais trabalho. Aqui estão as que já saíram nos ${n} primeiros blocos.`],
    selecao: (n) => `Uma seleção de ${n} blocos reais, da prova mais forte à mais simples. Toque em um card para abrir.`, todas: 'Mostrar todas',
    aviso: 'As peças são arte gerada por código. Não têm preço, não são investimento, e ainda não existe troca entre pessoas.', semJs: 'As peças são calculadas no aparelho. Ative o JavaScript para vê-las.',
    x: { formas: ['Monolito', 'Superfície Mínima', 'Nó', 'Fractal', 'Supernova', 'Torre', 'Cristal', 'Astrolábio', 'Árvore', 'Flor', 'Horizonte', 'Núcleo'], metais: ['Aço', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Plasma'], peca: '{f} de {m}', conta: 'Forma: 1 em {f} blocos. Metal: 1 em {m}. Os dois juntos: 1 em {j}.', pelaPool: 'Achado pela pool, por', sozinho: 'Achado minerando sozinho, por', dele: 'Ver as {n} peças deste minerador',
      agora: 'Nada aqui é imagem pronta: a peça é calculada agora, no seu aparelho.', confere: 'Confere. O bloco gera a forma {f}, a prova é {n} vezes mais forte que o exigido, e o selo gravado nele aponta {d}.', naoConfere: 'Não confere.', sem3d: 'Este aparelho não conseguiu calcular o 3D. Os dados do card continuam certos.', parar: 'Parar o giro', girar: 'Girar', arraste: 'Peça em 3D, arraste para girar',
      pecasDe: '{n} peças de {d}', achadas: 'Peças já achadas', vezes: 'Vezes que já saiu: {n}', ninguem: 'Ninguém achou ainda', placar: '{n} de 12 formas já saíram', verHoje: 'Ver com os blocos de hoje', verEstreia: 'Ver como abre na estreia', ate2: 'prova até 2 vezes o exigido', maisForte: 'prova {n} vezes mais forte, ou mais', umEm: '1 em {n}', faltam: 'Faltam {n} blocos, cerca de {d} dias a 10 minutos por bloco.', chegou: 'A rede já passou deste bloco. A estreia espera só a ativação do Endereço Raiz.' },
  },
  en: {
    caminho: 'en/monoliths/', html: 'en', local: 'en-US', outra: ['/pt/monolitos/', 'pt-BR', 'Português'], casa: '/en/',
    titulo: 'Blokun Monoliths: every mined block hides a sculpture',
    descricao: 'Exhibition preview. 3D sculptures computed from real Blokun blocks, with form, light and metal decided by mining.',
    alt: 'Three cards from the Monoliths exhibition, with glass and light sculptures generated by Blokun blocks',
    h1: 'Every mined block hides a sculpture', sub: 'The block decides the form, the light and the metal. Nobody picks them. Once the exhibition opens, the piece goes to whoever finds the block, solo or through the pool.',
    previa: 'Preview with real blocks. These pieces have no owner yet.', verificar: 'Verify the math',
    est: (n) => `Opens from block ${n}`, estP: ['The exhibition starts together with the Root Address, the single address each miner will use. From that block on, every block found enters here with its piece.', 'That is the earliest date. To activate, 907 blocks in a window of 1,008 must signal that they run the new version.'], minerar: 'Mine now',
    prox: 'The next one is still empty', proxP: ['Until someone finds the block, the piece does not exist. The card shows previews of what may come out, with the same odds the network gives.', 'When the block is found, the card fills with the piece and the address of whoever found it.'], agoraPrevia: 'Preview right now',
    formasP: 'From rarest to most common. Each form changes inside with every block, so pieces of the same family come out different.',
    cunho: 'The metal measures the difficulty', cunhoP: ['Every block has to beat a target. Some beat it by far more. The stronger the proof, the nobler the metal of the frame.', (n) => `A proof 1,000 times stronger takes, on average, 1,000 times more work. These are the ones found in the first ${n} blocks.`],
    selecao: (n) => `A selection of ${n} real blocks, from the strongest proof to the simplest. Tap a card to open it.`, todas: 'Show all',
    aviso: 'The pieces are art generated by code. They have no price, are not an investment, and cannot be traded between people yet.', semJs: 'The pieces are computed on your device. Turn on JavaScript to see them.',
    x: { formas: ['Monolith', 'Minimal Surface', 'Torus Knot', 'Fractal', 'Supernova', 'Twisted Tower', 'Crystal', 'Astrolabe', 'Merkle Tree', 'Quantum Bloom', 'Event Horizon', 'The Core'], metais: ['Steel', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Plasma'], peca: '{f} in {m}', conta: 'Form: 1 in {f} blocks. Metal: 1 in {m}. Both together: 1 in {j}.', pelaPool: 'Found through the pool by', sozinho: 'Found mining solo by', dele: 'See this miner’s {n} pieces',
      agora: 'Nothing here is a ready-made picture: the piece is being computed now, on your device.', confere: 'It checks out. The block produces the form {f}, the proof is {n} times stronger than required, and the seal written in it points to {d}.', naoConfere: 'It does not check out.', sem3d: 'This device could not compute the 3D. The card data is still correct.', parar: 'Stop spinning', girar: 'Spin', arraste: '3D piece, drag to rotate',
      pecasDe: '{n} pieces from {d}', achadas: 'Pieces already found', vezes: 'Times found so far: {n}', ninguem: 'Nobody has found it yet', placar: '{n} of 12 forms have appeared', verHoje: 'See it with today’s blocks', verEstreia: 'See it on opening day', ate2: 'proof up to 2 times the requirement', maisForte: 'proof {n} times stronger, or more', umEm: '1 in {n}', faltam: '{n} blocks to go, about {d} days at 10 minutes per block.', chegou: 'The network has passed this block. The opening only waits for the Root Address to activate.' },
  },
};

const CSS = `${FONTES.map(([f, p, a]) => `@font-face{font-family:'${f}';font-weight:${p};font-display:swap;src:url(/fontes/${a}.woff2) format('woff2')}`).join('')}
:root{color-scheme:dark;--ink:#f1eee6;--dim:#a6a9b1;--line:#ffffff1f;--gold:#e8bd62}*{box-sizing:border-box;min-width:0}[hidden]{display:none!important}html{background:#07080b}body{margin:0;background:#07080b;color:var(--ink);font:17px/1.55 Inter,system-ui,sans-serif;overflow-x:clip;-webkit-text-size-adjust:100%}
.w{max-width:1200px;margin:auto;padding-inline:max(4vw,16px)}h1{font-size:clamp(34px,4.6vw,54px);line-height:1.05;letter-spacing:-.03em;font-weight:500;margin:0 0 18px;text-wrap:balance}h2{font-size:clamp(27px,3.4vw,40px);line-height:1.12;letter-spacing:-.025em;font-weight:500;margin:0 0 14px;text-wrap:balance}
p{margin:0 0 16px;max-width:58ch;color:var(--dim);text-wrap:pretty}a{color:var(--gold);text-underline-offset:3px}svg{display:block;width:100%;height:auto}button,.bt{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:48px;padding:0 22px;border-radius:14px;border:1px solid #ffffff30;background:#13151b;display:inline-flex;align-items:center;text-decoration:none}.g{background:linear-gradient(#f0d088,#cc9d45);color:#17120a;border:0}:focus-visible{outline:2px solid var(--gold);outline-offset:3px}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-block:18px}.m{display:flex;align-items:center;gap:12px;color:var(--ink);text-decoration:none;letter-spacing:.32em;min-height:44px}.m svg{width:30px}.l{min-height:44px;display:flex;align-items:center;color:var(--dim)}
.pc{position:relative;display:block;width:100%;padding:0;border:0;background:none;border-radius:4%;text-align:left}.pc canvas{position:absolute;left:8%;top:16.5%;width:84%;height:63%;-webkit-mask:radial-gradient(closest-side,#000 82%,transparent);mask:radial-gradient(closest-side,#000 82%,transparent)}#card,#proximo{aspect-ratio:3/4}#card canvas{touch-action:pan-y;cursor:grab}.vazio canvas{filter:grayscale(1) brightness(.8);opacity:0;transition:opacity 1.1s}.vazio.acesa canvas{opacity:.42}button.pc{transition:transform .25s}button.pc:hover{transform:translateY(-5px)}
#topo{display:grid;grid-template-columns:minmax(0,540px) minmax(0,1fr);gap:clamp(24px,5vw,72px);align-items:center;padding-bottom:64px}.a{display:flex;flex-wrap:wrap;gap:10px;margin-block:20px 14px}#nome,#forma{font-size:22px;color:var(--ink);font-weight:500;margin-bottom:4px}#prova{min-height:4.6em;font-size:16px}#prova.ok{color:#8bd3de}#dono{margin:4px 0 0;padding-top:16px;border-top:1px solid var(--line);display:grid;gap:4px}#dono dt{color:var(--dim);font-size:15px}#dono dd{margin:0;font:400 15px/1.5 'IBM Plex Mono',monospace;overflow-wrap:anywhere}#dono button{margin-top:10px;justify-self:start}.pv{color:var(--ink)}
.s{border-top:1px solid var(--line);padding-block:clamp(44px,6vw,80px)}.duas{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,400px);gap:clamp(28px,5vw,72px);align-items:center}.est{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:clamp(20px,5vw,72px)}#falta{font-size:20px;color:var(--gold)}
.grade{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:22px;margin-top:26px}.forma p{display:grid;margin:10px 2px 0;font-size:15px}.forma b{color:var(--ink);font-weight:500}
.l3{display:grid;grid-template-columns:54px minmax(0,1fr) auto;column-gap:16px;padding:14px 0;border-top:1px solid var(--line);align-items:center;font-variant-numeric:tabular-nums}.l3 i{grid-row:span 2;width:54px;height:40px;border-radius:8px}.l3 b{font-weight:500}.l3 span{color:var(--dim);font-size:15px}.l3 b+span{grid-column:2;grid-row:2}.l3 span+b{grid-column:3;grid-row:1;text-align:right}.l3 b+span:last-child{grid-column:3;grid-row:2;text-align:right}
footer{border-top:1px solid var(--line);padding-block:28px 48px;font-size:15px}
@media(max-width:900px){#topo,.duas,.est{grid-template-columns:minmax(0,1fr)}#card,#proximo{width:100%;max-width:520px;margin:auto}.grade{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 10px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

function pagina(cod, etiquetas) {
  const t = MONOLITOS[cod], n = (v) => v.toLocaleString(t.local), json = (v) => JSON.stringify(v).replace(/</g, '\\u003c'), ps = (l) => l.map((p) => `<p>${typeof p === 'function' ? p(n(D.total)) : p}</p>`).join('');
  const programa = `${NOBLE_ARGON2_SRC}\n${['semente', 'motor', 'card', 'achador'].map((f) => ler(`monolito/${f}.js`)).join('\n')}\nconst X=${json({ ...t.x, local: t.local })},ESTREIA=${ESTREIA},B=${json(D.blocos)},P=${json(D.provas)},CF=${json(D.formas)},CC=${json(D.cunhos)};\n${ler('monolito/exposicao.js')}`.replace(/<\/script/gi, '<\\/script');
  const hash = createHash('sha256').update(programa).digest('base64');
  return `<!doctype html>
<html lang="${t.html}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src https://relay.blokun.org; base-uri 'none'; form-action 'none'" />
  <meta name="theme-color" content="#07080b" />
  <title>${t.titulo}</title>
  <meta name="description" content="${t.descricao}" />
${etiquetas({ url: 'https://blokun.org/' + t.caminho, lingua: cod, titulo: t.titulo, descricao: t.descricao, imagem: `og-monolitos.jpg`, alt: t.alt, versoes: { en: MONOLITOS.en.caminho, pt: MONOLITOS.pt.caminho, 'x-default': MONOLITOS.en.caminho } })}
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <style>${CSS}</style>
</head>
<body>
<header class="w"><a class="m" href="${t.casa}">${logoSVG(30)}Blokun</a><a class="l" href="${t.outra[0]}" hreflang="${t.outra[1]}" lang="${t.outra[1]}">${t.outra[2]}</a></header>
<main><section class="w" id="topo"><div id="card"></div><div><h1>${t.h1}</h1><p>${t.sub}</p><p class="pv">${t.previa}</p><noscript><p>${t.semJs}</p></noscript><p id="nome"></p><p id="conta"></p><div class="a"><button class="g" id="verificar">${t.verificar}</button><button id="girar">${t.x.girar}</button></div><p id="prova" role="status"></p><dl id="dono"></dl></div></section>
<section class="s"><div class="w est"><div><h2>${t.est(n(ESTREIA))}</h2><p id="falta" hidden></p></div><div>${ps(t.estP)}<a class="bt g" href="/">${t.minerar}</a></div></div></section>
<section class="s"><div class="w duas"><div><h2>${t.prox}</h2>${ps(t.proxP)}<p style="margin:22px 0 2px">${t.agoraPrevia}</p><p id="forma"></p></div><div id="proximo"></div></div></section>
<section class="s"><div class="w"><h2 id="placar">${t.x.placar.replace('{n}', Object.keys(D.formas).length)}</h2><p>${t.formasP}</p><button id="estreia">${t.x.verEstreia}</button><div class="grade" id="formas"></div></div></section>
<section class="s"><div class="w duas"><div><h2>${t.cunho}</h2>${ps(t.cunhoP)}</div><div id="cunhos"></div></div></section>
<section class="s" id="expo"><div class="w"><h2 id="titulo">${t.x.achadas}</h2><p>${t.selecao(D.blocos.length)}</p><button id="todas" hidden>${t.todas}</button><div class="grade" id="grade"></div></div></section></main>
<footer><p class="w">${t.aviso}</p></footer>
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
  saida.set('og-monolitos.jpg', readFileSync(new URL('../src/site/og-monolitos.jpg', import.meta.url)));
  return saida;
}
