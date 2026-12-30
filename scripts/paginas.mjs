// Páginas de apresentação (blokun.org/en/ e /pt/), prévias de link, mapa do site e robots.txt.
// São HTML puro: sem programa, sem rede, leves. O app fica em blokun.org/ e não depende delas.
import { readFileSync } from 'node:fs';
import { logoSVG } from '../src/ui/brand.js';
import { monolitos, MONOLITOS } from './monolitos.mjs';
import { BLUNCARD, bluncard } from './bluncard.mjs';

const SITE = 'https://blokun.org/';
const REPO = 'https://github.com/lumenluz/blokun';
const arte = (nome) => readFileSync(new URL('../src/site/' + nome, import.meta.url));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Etiquetas que buscadores e prévias de link leem. Precisam ficar no começo do <head>. */
export function etiquetas({ url, lingua, titulo, descricao, imagem, alt, versoes = { en: 'en/', pt: 'pt/', 'x-default': '' } }) {
  const og = { 'og:type': 'website', 'og:site_name': 'Blokun', 'og:title': titulo, 'og:description': descricao, 'og:url': url, 'og:locale': lingua === 'pt' ? 'pt_BR' : 'en_US',
    'og:image': SITE + imagem, 'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': alt };
  const x = { 'twitter:card': 'summary_large_image', 'twitter:site': '@blokunorg' };
  return [
    `<link rel="canonical" href="${url}" />`,
    ...Object.entries(versoes).map(([l, u]) => `<link rel="alternate" hreflang="${l}" href="${SITE}${u}" />`),
    ...Object.entries(og).map(([p, c]) => `<meta property="${p}" content="${esc(c)}" />`),
    ...Object.entries(x).map(([p, c]) => `<meta name="${p}" content="${esc(c)}" />`),
  ].map((l) => '  ' + l).join('\n');
}

const T = {
  en: {
    html: 'en', outra: ['/pt/', 'pt-BR', 'Português'],
    titulo: 'Blokun (BLUN): post-quantum coin you can mine in the browser',
    descricao: 'Open the site and mine. Blokun is a proof-of-work coin signed with hashes instead of elliptic curves. No premine, 21 million maximum, open source.',
    alt: 'Blokun: post-quantum money. Open the site and mine.',
    h1: '<span>Post-quantum money.</span> Open the site and mine.',
    sub: 'Nothing to install. Your browser creates the wallet, mines, and checks every block by itself.',
    abrir: 'Open Blokun', rede: 'See the network live', tela: 'Blokun opening screen on a phone, with the button to create a new wallet',
    fatos: [['21,000,000', 'BLUN at most'], ['0', 'coins created before launch'], ['50 BLUN', 'per block, halving every 210,000 blocks'], ['10 min', 'target between blocks']],
    comecar: 'Start mining in three steps',
    passos: [['Create a wallet', 'Open blokun.org. No e-mail, no sign-up.'], ['Write down the 17 words on paper', 'They are the only way to recover the wallet. Nobody can reset them for you.'], ['Press mine', 'The browser joins the official pool by default, and the pool pays miners directly in each block it finds.']],
    placa: 'Have an NVIDIA card? The desktop miner for Windows and the Linux command are much faster than a browser. Both use public addresses only, never your words.',
    porque: 'Why it signs with hashes',
    porqueP: ['Most coins today use elliptic-curve signatures. A large enough quantum computer could break that kind of signature, and changing it later means convincing every holder to move.', 'Blokun has used W-OTS+ since its first block. The signature rests on SHA-256, and there is no public-key curve to attack.'],
    justo: 'How coins are created',
    justoP: ['Every BLUN is mined. The first block pays nobody and is anchored to a Bitcoin block, so it could not have been prepared earlier.', 'Mining uses Argon2id with 4 MiB per attempt, so Bitcoin’s SHA-256 machines do not work here. Graphics cards still mine faster than processors.'],
    perguntas: 'Before you start',
    faq: [['Can I mine on a phone?', 'Yes, with the page open and visible. It is slow, and phones pause pages in the background.'],
      ['What does the pool charge?', '2% of each pool block. Mining solo has no fee. The pool never holds your coins.'],
      ['Is BLUN listed on an exchange?', 'No. It has no market price, and any “BLUN” token on sale is not Blokun.'],
      ['Has the cryptography been audited?', 'Not by a professional firm yet. The code is open under the MIT licence, and anyone can review it.'],
      ['How big is the network?', 'Young and small. Blocks, miners’ rewards and mining power are public in the explorer, and the whole chain can be downloaded.']],
    canais: 'Official channels', monolitos: 'Blokun Art', codigo: 'Source code', protocolo: 'Protocol', aviso: 'Nothing on this page is an investment offer.',
  },
  pt: {
    html: 'pt-BR', outra: ['/en/', 'en', 'English'],
    titulo: 'Blokun (BLUN): moeda pós-quântica que você minera no navegador',
    descricao: 'Abra o site e minere. A Blokun é uma moeda com prova de trabalho, assinada com hashes em vez de curvas elípticas. Sem pré-mineração e com código aberto.',
    alt: 'Blokun: dinheiro pós-quântico. Abra o site e minere.',
    h1: '<span>Dinheiro <i>pós-quântico.</i></span> Abra o site e minere.',
    sub: 'Nada para instalar. O navegador cria a carteira, minera e confere cada bloco sozinho.',
    abrir: 'Abrir a Blokun', rede: 'Ver a rede ao vivo', tela: 'Tela de abertura da Blokun no celular, com o botão de criar carteira nova',
    fatos: [['21.000.000', 'de BLUN no máximo'], ['0', 'moedas criadas antes do lançamento'], ['50 BLUN', 'por bloco, metade a cada 210.000 blocos'], ['10 min', 'de meta entre blocos']],
    comecar: 'Comece a minerar em três passos',
    passos: [['Crie uma carteira', 'Abra blokun.org. Sem e-mail e sem cadastro.'], ['Anote as 17 palavras no papel', 'Só elas recuperam a carteira. Ninguém consegue gerar outras para você.'], ['Toque em minerar', 'O navegador entra na pool oficial por padrão, e ela paga os mineradores direto em cada bloco que encontra.']],
    placa: 'Tem placa NVIDIA? O minerador para Windows e o comando para Linux são muito mais rápidos que o navegador. Os dois usam só endereços públicos, nunca as suas palavras.',
    porque: 'Por que ela assina com hashes',
    porqueP: ['A maioria das moedas de hoje usa assinaturas de curva elíptica. Um computador quântico grande o bastante poderia quebrar esse tipo de assinatura, e trocar depois exige convencer cada dono a mover as moedas.', 'A Blokun usa W-OTS+ desde o primeiro bloco. A assinatura depende do SHA-256, e não há curva de chave pública para atacar.'],
    justo: 'Como as moedas são criadas',
    justoP: ['Todo BLUN é minerado. O primeiro bloco não paga ninguém e está preso a um bloco do Bitcoin, então não poderia ter sido preparado antes.', 'A mineração usa Argon2id, com 4 MiB por tentativa, então as máquinas SHA-256 do Bitcoin não funcionam aqui. Placas de vídeo ainda mineram mais rápido que processadores.'],
    perguntas: 'Antes de começar',
    faq: [['Dá para minerar no celular?', 'Dá, com a página aberta e visível. É lento, e o celular pausa páginas em segundo plano.'],
      ['Quanto a pool cobra?', '2% de cada bloco da pool. Minerar sozinho não tem taxa. A pool nunca segura suas moedas.'],
      ['O BLUN está em alguma corretora?', 'Não. Ele não tem cotação, e qualquer token “BLUN” à venda não é a Blokun.'],
      ['A criptografia foi auditada?', 'Ainda não por uma empresa especializada. O código é aberto, com licença MIT, e qualquer pessoa pode revisar.'],
      ['Qual é o tamanho da rede?', 'Jovem e pequena. Blocos, recompensas e força de mineração são públicos na Transparência, e a cadeia inteira pode ser baixada.']],
    canais: 'Canais oficiais', monolitos: 'Blokun Art', codigo: 'Código-fonte', protocolo: 'Protocolo', aviso: 'Nada nesta página é oferta de investimento.',
  },
};

const CSS = `:root{--ink:#eeebe2;--dim:#a5a6ad;--line:#ffffff1c;--gold:#e8bd62;color-scheme:dark}
*{box-sizing:border-box}html{background:#07080b}body{margin:0;color:var(--ink);background:radial-gradient(900px 620px at 78% 12%,#1b1a18,transparent 70%),#07080b;font:17px/1.6 Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--gold);text-underline-offset:3px}a:focus-visible{outline:2px solid var(--gold);outline-offset:4px;border-radius:6px}
.c{max-width:1080px;margin-inline:auto;padding-inline:24px}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-top:20px;padding-bottom:20px}
.m{display:flex;align-items:center;gap:12px;color:var(--ink);text-decoration:none;letter-spacing:.32em;font-size:17px;min-height:44px}
.l{min-height:44px;display:flex;align-items:center;color:var(--dim)}
.h{display:grid;grid-template-columns:1.25fr .75fr;gap:56px;align-items:center;padding-top:48px;padding-bottom:72px}
h1{font-size:clamp(38px,5vw,60px);line-height:1.06;letter-spacing:-.03em;font-weight:600;margin:0 0 22px;text-wrap:balance}h1 span{display:block}h1 i{font-style:normal;white-space:nowrap}
.s{font-size:20px;color:var(--dim);margin:0 0 34px;max-width:34em;text-wrap:pretty}
.b{display:flex;flex-wrap:wrap;gap:12px}.b a{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:0 28px;border-radius:14px;text-decoration:none;font-weight:600}
.b .g{background:linear-gradient(#f0d088,#cc9d45);color:#17120a}.b .o{color:var(--ink);border:1px solid #ffffff2e;font-weight:500}
.t{justify-self:center;width:min(100%,290px);padding:8px;border-radius:38px;background:#15161b;border:1px solid #ffffff24;box-shadow:0 50px 100px -40px #000}.t img{display:block;width:100%;height:auto;border-radius:30px}
.f{display:grid;grid-template-columns:repeat(4,1fr);gap:28px;margin-block:0;padding-top:28px;padding-bottom:84px}.f div{border-top:1px solid var(--line);padding-top:16px}.f dt{font-size:27px;font-weight:600;color:var(--gold);letter-spacing:-.02em}.f dd{margin:2px 0 0;color:var(--dim);font-size:15px;line-height:1.45}
h2{font-size:clamp(27px,3.4vw,38px);line-height:1.15;letter-spacing:-.02em;font-weight:600;margin:0 0 26px;text-wrap:balance}
section{padding-bottom:84px}ol{list-style:none;counter-reset:p;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:28px}ol li{counter-increment:p}ol li:before{content:counter(p);display:grid;place-items:center;width:38px;height:38px;border-radius:11px;border:1px solid #e8bd6266;color:var(--gold);font-weight:600;margin-bottom:16px}
h3{font-size:19px;margin:0 0 6px;font-weight:600}ol p{margin:0;color:var(--dim)}.n{margin:32px 0 0;color:var(--dim);max-width:44em}
.d{display:grid;grid-template-columns:1fr 1fr;gap:56px}.d p{color:var(--dim);margin:0 0 16px;max-width:36em}
.q{margin:0}.q div{display:grid;grid-template-columns:.8fr 1.2fr;gap:28px;padding:20px 0;border-top:1px solid var(--line)}.q dt{font-weight:600}.q dd{margin:0;color:var(--dim)}
footer{border-top:1px solid var(--line);color:var(--dim);font-size:15px;padding:30px 0 48px}footer nav{display:flex;flex-wrap:wrap;gap:4px 24px;align-items:center}footer nav a{min-height:44px;display:inline-flex;align-items:center}footer p{margin:14px 0 0}
@media(max-width:820px){.h{grid-template-columns:1fr;gap:44px;padding-top:24px;padding-bottom:56px}.f{grid-template-columns:1fr 1fr;padding-bottom:64px}ol,.d{grid-template-columns:1fr}.d{gap:40px}.q div{grid-template-columns:1fr;gap:4px}section{padding-bottom:64px}.b a{flex:1 1 100%}}`;

function pagina(cod) {
  const t = T[cod], url = `${SITE}${cod}/`;
  const dados = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Blokun', alternateName: ['BLUN', 'blokun.org'], url: SITE, inLanguage: ['en', 'pt-BR'], sameAs: [REPO, 'https://x.com/blokunorg', 'https://t.me/blokunorg'] };
  const pares = (l) => l.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  return `<!doctype html>
<html lang="${t.html}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'" />
  <meta name="theme-color" content="#07080b" />
  <title>${t.titulo}</title>
  <meta name="description" content="${esc(t.descricao)}" />
${etiquetas({ url, lingua: cod, titulo: t.titulo, descricao: t.descricao, imagem: `og-${cod}.jpg`, alt: t.alt })}
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <style>${CSS}</style>
  <script type="application/ld+json">${JSON.stringify(dados)}</script>
</head>
<body>
<header class="c"><a class="m" href="/">${logoSVG(30)}Blokun</a><a class="l" href="${t.outra[0]}" hreflang="${t.outra[1]}" lang="${t.outra[1]}">${t.outra[2]}</a></header>
<main>
<div class="c h"><div><h1>${t.h1}</h1><p class="s">${t.sub}</p><div class="b"><a class="g" href="/">${t.abrir}</a><a class="o" href="/#scan">${t.rede}</a></div></div>
<div class="t"><img src="/${cod}/app.webp" width="780" height="1500" alt="${t.tela}" /></div></div>
<dl class="c f">${pares(t.fatos)}</dl>
<section class="c"><h2>${t.comecar}</h2><ol>${t.passos.map(([a, b]) => `<li><h3>${a}</h3><p>${b}</p></li>`).join('')}</ol><p class="n">${t.placa}</p></section>
<section class="c d"><div><h2>${t.porque}</h2>${t.porqueP.map((p) => `<p>${p}</p>`).join('')}</div><div><h2>${t.justo}</h2>${t.justoP.map((p) => `<p>${p}</p>`).join('')}</div></section>
<section class="c"><h2>${t.perguntas}</h2><dl class="q">${pares(t.faq)}</dl></section>
</main>
<footer><div class="c"><nav aria-label="${t.canais}"><a href="/${MONOLITOS[cod].caminho}">${t.monolitos}</a><a href="/${BLUNCARD[cod].caminho}">Bluncard</a><a href="${REPO}">${t.codigo}</a><a href="${REPO}/blob/main/docs/PROTOCOL.md">${t.protocolo}</a><a href="https://t.me/blokunorg">Telegram</a><a href="https://x.com/blokunorg">X</a></nav><p>${t.canais}: blokun.org · @blokunorg · github.com/lumenluz/blokun</p><p>${t.aviso}</p></div></footer>
</body>
</html>
`;
}

export const ETIQUETAS_INICIO = etiquetas({ url: SITE, lingua: 'en', titulo: T.en.titulo, descricao: T.en.descricao, imagem: 'og-en.jpg', alt: T.en.alt });

/** Arquivos que acompanham o app em blokun.org: caminho → conteúdo. */
export function paginas() {
  const grupos = [{ en: 'en/', pt: 'pt/', 'x-default': '' }, { en: MONOLITOS.en.caminho, pt: MONOLITOS.pt.caminho, 'x-default': MONOLITOS.en.caminho }, { en: BLUNCARD.en.caminho, pt: BLUNCARD.pt.caminho, 'x-default': BLUNCARD.en.caminho }];
  const mapa = grupos.flatMap((g) => [...new Set([g['x-default'], g.en, g.pt])].map((u) => `<url><loc>${SITE}${u}</loc>${Object.entries(g).map(([l, v]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${SITE}${v}"/>`).join('')}</url>`));
  const saida = new Map();
  for (const cod of Object.keys(T)) {
    saida.set(`${cod}/index.html`, pagina(cod));
    saida.set(`${cod}/app.webp`, arte(`app-${cod}.webp`));
    saida.set(`og-${cod}.jpg`, arte(`og-${cod}.jpg`));
  }
  saida.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${mapa.join('\n')}\n</urlset>\n`);
  saida.set('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
  for (const [nome, conteudo] of monolitos(etiquetas)) saida.set(nome, conteudo);
  for (const [nome, conteudo] of bluncard(etiquetas)) saida.set(nome, conteudo);
  return saida;
}
