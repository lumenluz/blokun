// Prévia do Bluncard (blokun.org/pt/bluncard/ e /en/bluncard/). A página de fora tem o texto e guarda o saldo e as cartas de treino; o jogo
// roda dentro dela numa moldura isolada (sandbox sem mesma origem): não vê a carteira, nem as chaves, nem o armazenamento do site.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { logoSVG } from '../src/ui/brand.js';
import { RELAYS_JOGO } from '../src/bluncard/canal.js';
const ler = (n) => readFileSync(new URL('../src/' + n, import.meta.url)), FONTES = [['Chakra Petch', 600, 'chakra-petch-latin-600-normal'], ['Chakra Petch', 700, 'chakra-petch-latin-700-normal'], ['Inter', 400, 'inter-latin-400-normal'], ['Inter', 500, 'inter-latin-500-normal']];
const fontes = FONTES.map(([f, p, a]) => `@font-face{font-family:'${f}';font-weight:${p};font-display:swap;src:url(/fontes/${a}.woff2) format('woff2')}`).join(''), selo = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`, fecha = (s) => s.replace(/<\/script/gi, '<\\/script');
export const BLUNCARD = {
  pt: {
    caminho: 'pt/bluncard/', html: 'pt-BR', casa: '/', outra: ['/en/bluncard/', 'en', 'English'], titulo: 'Bluncard: o duelo de cartas da Blokun', alt: 'Mesa de duelo com cartas e esculturas 3D de luz',
    descricao: 'Escolha suas Blokitas e duele com Ataque, Defesa ou Reverte. Jogo grátis de cartas em 3D, com a força que veio da mineração.',
    regras: 'Como funciona', previa: 'Prévia. As moedas e as cartas são de treino, sem valor.',
    blocos: [['A força vem da mineração', 'Cada carta é uma Blokita, a peça em 3D que nasce de um bloco da rede Blokun. A força dela é o grau de mineração: quantas vezes a prova venceu o alvo do bloco. A mais forte das 72 cartas marca 1.654×, e muitas ficam perto de 1×. Ninguém escolheu esses números.'],
      ['Ataque, Defesa ou Reverte', 'Escolha de 1 a 5 cartas do seu baralho e a jogada de cada uma. No Ataque, a mais forte vence. Na Defesa, a força dobra, mas só segura. O Reverte vale uma vez por duelo: se a carta que ataca você for mais forte, a força volta contra ela e você vence. Se for mais fraca, você perde.'],
      ['Salas abertas', 'Crie uma sala e escolha quantas cartas e o que está em jogo: moedas de treino, divididas entre as cartas, ou as próprias cartas de treino. Ela entra na lista, com as iniciais da sua chave de jogo, e quem gostar entra. Cada um escolhe sem ver a jogada do outro: os aparelhos lacram as duas e só depois abrem.'],
      ['Só treino', 'O jogo é grátis. As moedas e as cartas de treino não têm valor, não são BLUN nem Blokitas de verdade, e não podem ser compradas, enviadas nem trocadas fora do jogo. O jogo roda separado da carteira e não tem acesso a ela. No duelo a dois, as mensagens passam por servidores públicos da rede Nostr.']],
    voltar: 'Abrir a Blokun', semJs: 'O jogo precisa de JavaScript.',
  },
  en: {
    caminho: 'en/bluncard/', html: 'en', casa: '/', outra: ['/pt/bluncard/', 'pt-BR', 'Português'], titulo: 'Bluncard: the Blokun card duel', alt: 'Duel table with cards and 3D sculptures of light',
    descricao: 'Pick your Blokites and duel with Attack, Defense or Reverse. A free 3D card game where strength comes from mining.',
    regras: 'How it works', previa: 'Preview. Coins and cards are for practice and have no value.',
    blocos: [['Strength comes from mining', 'Every card is a Blokite, the 3D piece born from a block on the Blokun network. Its strength is the mining grade: how many times the proof beat the target of the block. The strongest of the 72 cards reads 1,654×, and many sit near 1×. Nobody chose these numbers.'],
      ['Attack, Defense or Reverse', 'Pick 1 to 5 cards from your deck and a move for each one. In Attack, the stronger card wins. In Defense, strength doubles, but it only holds. Reverse works once per duel: if the card attacking you is stronger, its strength turns back and you win. If it is weaker, you lose.'],
      ['Open rooms', 'Create a room and choose how many cards and what is at play: practice coins, split across the cards, or the practice cards themselves. It joins the list with the initials of your game key, and anyone who likes it can enter. Each player picks without seeing the other’s move: the devices seal both and only then open them.'],
      ['Practice only', 'The game is free. Practice coins and cards have no value, are not real BLUN or real Blokites, and cannot be bought, sent or traded outside the game. The game runs apart from the wallet and has no access to it. In two-player duels, messages travel through public servers of the Nostr network.']],
    voltar: 'Open Blokun', semJs: 'The game needs JavaScript.',
  },
};
const T = {
  pt: { LANG: 'pt-BR', INICIO: 'Voltar ao início', SOM: 'Som', AJUDA: 'Como jogar', VOCE: 'Você', TREINO: 'Treino', VALENDO: 'Valendo', SUB: 'Quantas cartas de cada lado?', COMO: 'Como funciona', CARTAS: 'Cartas', JOGAR: 'Jogar', DESAFIA: 'Salas', SORTEAR: 'Abrir meu baralho', TIPO: 'O que está em jogo', MOEDAS: 'Moedas', TROCA: 'Trocar cartas', DUELAR: 'Duelar', MAO: 'Suas cartas', ESQ: 'Cartas anteriores', DIR: 'Próximas cartas', FECHAR: 'Fechar', TAM: 'Cartas de cada lado', MENOS: 'Menos moedas de treino', MAIS: 'Mais moedas de treino', VALOR: 'Moedas de treino em jogo', UNIDADE: 'Trocar entre BLUN e Kostab', SALDO: 'Saldo de treino', RECARGA: 'Recarregar 100 BLUN de treino', LEGAL: 'Jogo grátis. As moedas e as cartas são de treino, sem valor.', ERRO: 'Este aparelho não conseguiu abrir a arena. Tente em outro navegador, com a aceleração gráfica ligada.' },
  en: { LANG: 'en', INICIO: 'Back to start', SOM: 'Sound', AJUDA: 'How to play', VOCE: 'You', TREINO: 'Practice', VALENDO: 'For real', SUB: 'How many cards per side?', COMO: 'How it works', CARTAS: 'Cards', JOGAR: 'Play', DESAFIA: 'Rooms', SORTEAR: 'Open my deck', TIPO: 'What is at play', MOEDAS: 'Coins', TROCA: 'Change cards', DUELAR: 'Duel', MAO: 'Your cards', ESQ: 'Previous cards', DIR: 'Next cards', FECHAR: 'Close', TAM: 'Cards per side', MENOS: 'Fewer practice coins', MAIS: 'More practice coins', VALOR: 'Practice coins at play', UNIDADE: 'Switch between BLUN and Kostab', SALDO: 'Practice balance', RECARGA: 'Refill 100 practice BLUN', LEGAL: 'Free game. Coins and cards are for practice and have no value.', ERRO: 'This device could not open the arena. Try another browser, with graphics acceleration on.' },
};
function jogo(cod) {
  const programa = fecha(ler('bluncard/pronto.js').toString()), assinatura = fecha(ler('vendor/noble-schnorr.js').toString()); let h = ler('bluncard/modelo.html').toString(); for (const k in T[cod]) h = h.replaceAll(`__${k}__`, T[cod][k]);
  h = h.replace('__CABECA__', () => `<meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" /><meta name="robots" content="noindex" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${selo(assinatura)} ${selo(programa)}; style-src 'unsafe-inline'; font-src 'self' https://blokun.org; img-src 'self' https://blokun.org; connect-src 'self' https://blokun.org ${RELAYS_JOGO.join(' ')}; base-uri 'none'; form-action 'none'" />
<title>Bluncard</title>`).replace('__FONTES__', () => fontes).replace('__SCHNORR__', () => assinatura).replace('__JOGO__', () => programa); if (/__[A-Z]+__/.test(h.slice(0, h.indexOf('<script')))) throw new Error('Bluncard: sobrou texto sem tradução'); return h;
}
const moldura = fecha(`${ler('ui/bluncard-moldura.js').toString().replace(/^export /gm, '')}\nconst q = document.getElementById('jogo'); ligaBluncard(q); q.src = 'jogo.html';`);
const CSS = `${fontes}:root{color-scheme:dark}*{box-sizing:border-box}html{background:#02040a;scroll-behavior:smooth}body{margin:0;color:#eef1f5;font:17px/1.6 Inter,system-ui,sans-serif;overflow-x:clip}a{color:#f0c164;text-underline-offset:3px}:focus-visible{outline:2px solid #f0c164;outline-offset:3px}
header{height:56px;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:0 max(18px,2.4vw);background:#02040a}.m{display:flex;align-items:center;gap:11px;color:inherit;text-decoration:none;letter-spacing:.3em;min-height:44px}nav{display:flex;gap:20px}nav a{display:flex;align-items:center;min-height:44px;color:#b9c2ce;text-decoration:none}nav a:hover{color:#fff}
iframe{display:block;width:100%;height:calc(100dvh - 56px);min-height:360px;border:0;background:#02040a}main section{max-width:1120px;margin:auto;padding:72px max(20px,4vw) 88px}h1{font:700 clamp(30px,4vw,48px)/1.08 'Chakra Petch',sans-serif;letter-spacing:-.02em;margin:0 0 12px;text-wrap:balance}.p{color:#ffe3a6;margin:0 0 44px}.g{display:grid;grid-template-columns:1fr 1fr;gap:40px 64px}h2{font:600 23px/1.2 'Chakra Petch',sans-serif;margin:0 0 8px}.g p{margin:0;color:#bcc5d1;max-width:58ch;text-wrap:pretty}.b{display:inline-flex;align-items:center;min-height:52px;padding:0 28px;margin-top:48px;font:700 18px 'Chakra Petch',sans-serif;color:#231600;text-decoration:none;background:linear-gradient(#fff0c8,#f1c166 38%,#c98526);clip-path:polygon(14px 0,100% 0,calc(100% - 14px) 100%,0 100%)}
@media(max-width:720px){.g{grid-template-columns:1fr;gap:32px}main section{padding-block:48px 64px}nav{gap:14px;font-size:15px}.m{letter-spacing:.2em}}@media(max-height:480px){header{height:44px}iframe{height:calc(100dvh - 44px);min-height:300px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}`;
function pagina(cod, etiquetas) {
  const t = BLUNCARD[cod]; return `<!doctype html>
<html lang="${t.html}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${selo(moldura)}; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'none'" />
  <meta name="theme-color" content="#02040a" />
  <title>${t.titulo}</title>
  <meta name="description" content="${t.descricao}" />
${etiquetas({ url: 'https://blokun.org/' + t.caminho, lingua: cod, titulo: t.titulo, descricao: t.descricao, imagem: 'og-bluncard.jpg', alt: t.alt, versoes: { en: BLUNCARD.en.caminho, pt: BLUNCARD.pt.caminho, 'x-default': BLUNCARD.en.caminho } })}
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <style>${CSS}</style>
</head>
<body>
<header><a class="m" href="${t.casa}">${logoSVG(28)}Blokun</a><nav><a href="#regras">${t.regras}</a><a href="${t.outra[0]}" hreflang="${t.outra[1]}" lang="${t.outra[1]}">${t.outra[2]}</a></nav></header>
<main><iframe id="jogo" title="Bluncard" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe><noscript><p>${t.semJs}</p></noscript>
<section id="regras"><h1>${t.titulo}</h1><p class="p">${t.previa}</p><div class="g">${t.blocos.map(([a, b]) => `<div><h2>${a}</h2><p>${b}</p></div>`).join('')}</div><a class="b" href="${t.casa}">${t.voltar}</a></section></main>
<script>${moldura}</script>
</body>
</html>
`;
}
/** Arquivos da prévia: caminho → conteúdo. */
export function bluncard(etiquetas) {
  const s = new Map(); for (const c of ['en', 'pt']) { s.set(BLUNCARD[c].caminho + 'index.html', pagina(c, etiquetas)); s.set(BLUNCARD[c].caminho + 'jogo.html', jogo(c)); }
  for (const p of ['holo', 'holop', 'retrato', 'moeda']) for (const f of readdirSync(new URL(`../src/bluncard/${p}/`, import.meta.url))) s.set(`bluncard/${p}/${f}`, ler(`bluncard/${p}/${f}`));
  for (const [, , a] of FONTES) s.set(`fontes/${a}.woff2`, ler(`site/fontes/${a}.woff2`)); s.set('og-bluncard.jpg', ler('site/og-bluncard.jpg')); return s;
}
