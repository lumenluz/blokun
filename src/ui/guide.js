// Blokun — Mapa Visual Interativo: como o protocolo funciona de ponta a ponta.
import { h } from './dom.js';
import { languagePicker } from './language-picker.js';
import { language, t } from './i18n.js';
import { NET, NETWORKS, COIN } from '../core/params.js';
import { WORD_COUNT } from '../core/seed.js';
import { SIG_BYTES } from '../core/wots.js';
import { logoSVG } from './visual.js';

function diagram(svg, label, text) {
  const graphic = h('div', { class: 'guide-svg', html: svg, 'aria-hidden': 'true' });
  // O SVG é estático. O catálogo preenche apenas o conteúdo de texto.
  for (const node of graphic.querySelectorAll('text')) node.textContent = text(node.textContent);
  return h('figure', { class: 'guide-figure', role: 'img', 'aria-label': text(label) }, graphic);
}

function chip(text, tone = '') {
  return h('span', { class: `guide-chip ${tone}` }, text);
}

// ---- Figuras vetoriais minimalistas (padrão visual Blokun: âmbar + ciano + vidro escuro)

const SVG_IDEOLOGY = `
<svg viewBox="0 0 640 220" xmlns="http://www.w3.org/2000/svg" fill="none">
  <defs>
    <radialGradient id="g-core" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ffb547" stop-opacity=".42"/>
      <stop offset="65%" stop-color="#7ef0ff" stop-opacity=".08"/>
      <stop offset="100%" stop-color="#020306" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle cx="320" cy="110" r="96" fill="url(#g-core)"/>
  <circle cx="320" cy="110" r="64" stroke="#7ef0ff" stroke-opacity=".22" stroke-dasharray="4 5"/>
  <circle cx="320" cy="110" r="92" stroke="#ffb547" stroke-opacity=".18" stroke-dasharray="2 6"/>
  <!-- Servidores / bancos riscados (esquerda) -->
  <g opacity=".45">
    <rect x="48" y="42" width="76" height="44" rx="8" stroke="#7d8191" stroke-width="1.4"/>
    <path d="M62 58h48M62 70h32" stroke="#7d8191" stroke-width="1.4"/>
    <path d="M44 38l84 52" stroke="#ff5d6c" stroke-width="1.8" stroke-linecap="round"/>
    <text x="86" y="106" text-anchor="middle" fill="#7d8191" font-size="11" font-family="sans-serif">Sem servidor central</text>
  </g>
  <g opacity=".45">
    <rect x="48" y="132" width="76" height="44" rx="8" stroke="#7d8191" stroke-width="1.4"/>
    <path d="M66 154h40M86 142v24" stroke="#7d8191" stroke-width="1.4"/>
    <path d="M44 128l84 52" stroke="#ff5d6c" stroke-width="1.8" stroke-linecap="round"/>
    <text x="86" y="196" text-anchor="middle" fill="#7d8191" font-size="11" font-family="sans-serif">Sem dono</text>
  </g>
  <!-- Arquivo central blokun.html -->
  <g>
    <rect x="266" y="64" width="108" height="92" rx="14" fill="#0d1018" stroke="#ffb547" stroke-width="1.8"/>
    <polygon points="320,80 344,94 344,122 320,136 296,122 296,94" fill="#ffb547" fill-opacity=".14" stroke="#ffb547" stroke-width="1.6"/>
    <path d="M320 80v28m0 0l24-14m-24 14l-24-14m24 14v28" stroke="#ffd99a" stroke-width="1.2" opacity=".85"/>
    <text x="320" y="150" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="monospace">blokun.org</text>
  </g>
  <!-- Conexões P2P para aparelhos (direita) -->
  <path d="M374 96 C430 96, 445 58, 502 58" stroke="#7ef0ff" stroke-width="1.5" stroke-dasharray="4 4"/>
  <path d="M374 110 L502 110" stroke="#ffb547" stroke-width="1.6"/>
  <path d="M374 124 C430 124, 445 162, 502 162" stroke="#6ef2b0" stroke-width="1.5" stroke-dasharray="4 4"/>
  <g>
    <rect x="506" y="38" width="84" height="38" rx="9" fill="#0d1018" stroke="#7ef0ff" stroke-opacity=".6"/>
    <text x="548" y="61" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Celular</text>
    <rect x="506" y="91" width="84" height="38" rx="9" fill="#0d1018" stroke="#ffb547" stroke-opacity=".6"/>
    <text x="548" y="114" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Notebook</text>
    <rect x="506" y="144" width="84" height="38" rx="9" fill="#0d1018" stroke="#6ef2b0" stroke-opacity=".6"/>
    <text x="548" y="167" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Explorador</text>
  </g>
</svg>`;

const SVG_MINING = `
<svg viewBox="0 0 640 230" xmlns="http://www.w3.org/2000/svg" fill="none">
  <!-- 3 cubos encadeados -->
  <g>
    <polygon points="82,42 122,62 122,108 82,128 42,108 42,62" fill="#0e121b" stroke="#7ef0ff" stroke-width="1.6"/>
    <path d="M82 42v44m0 0l40-24m-40 24L42 62m40 24v42" stroke="#7ef0ff" stroke-opacity=".45" stroke-width="1.2"/>
    <text x="82" y="147" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="monospace">Bloco #0</text>
    <text x="82" y="162" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">Gênese</text>
  </g>
  <path d="M128 85h46" stroke="#7ef0ff" stroke-width="1.8" stroke-dasharray="4 3"/>
  <polygon points="174,80 182,85 174,90" fill="#7ef0ff"/>
  <g>
    <polygon points="228,42 268,62 268,108 228,128 188,108 188,62" fill="#141312" stroke="#ffb547" stroke-width="1.8"/>
    <path d="M228 42v44m0 0l40-24m-40 24l-40-24m40 24v42" stroke="#ffd99a" stroke-opacity=".55" stroke-width="1.2"/>
    <text x="228" y="147" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="monospace">Bloco #1</text>
    <text x="228" y="162" text-anchor="middle" fill="#ffb547" font-size="10.5" font-family="monospace">+{reward} BLUN</text>
  </g>
  <path d="M274 85h46" stroke="#ffb547" stroke-width="1.8" stroke-dasharray="4 3"/>
  <polygon points="320,80 328,85 320,90" fill="#ffb547"/>
  <g>
    <polygon points="374,42 414,62 414,108 374,128 334,108 334,62" fill="#141312" stroke="#ffb547" stroke-width="1.8"/>
    <path d="M374 42v44m0 0l40-24m-40 24l-40-24m40 24v42" stroke="#ffd99a" stroke-opacity=".55" stroke-width="1.2"/>
    <text x="374" y="147" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="monospace">Bloco #2</text>
    <text x="374" y="162" text-anchor="middle" fill="#ffb547" font-size="10.5" font-family="monospace">+{reward} BLUN</text>
  </g>
  <!-- Curva de Halving à direita -->
  <g>
    <rect x="448" y="34" width="164" height="132" rx="12" fill="#0b0e15" stroke="#ffffff" stroke-opacity=".1"/>
    <text x="530" y="54" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Halving · {halving} blocos</text>
    <path d="M466 138 H596" stroke="#ffffff" stroke-opacity=".15"/>
    <path d="M466 76 H502 V102 H538 V120 H572 V130 H596" stroke="#ffb547" stroke-width="2" fill="none"/>
    <text x="484" y="71" text-anchor="middle" fill="#ffd99a" font-size="9.5" font-family="monospace">{reward}</text>
    <text x="520" y="97" text-anchor="middle" fill="#ffd99a" font-size="9.5" font-family="monospace">{half}</text>
    <text x="555" y="115" text-anchor="middle" fill="#ffd99a" font-size="9.5" font-family="monospace">{quarter}</text>
    <text x="530" y="156" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">Teto: {supply} BLUN</text>
  </g>
  <!-- Barra inferior LWMA -->
  <rect x="42" y="184" width="570" height="32" rx="8" fill="#0b0e15" stroke="#7ef0ff" stroke-opacity=".2"/>
  <text x="327" y="204" text-anchor="middle" fill="#7ef0ff" font-size="11" font-family="sans-serif">LWMA ({window} blocos) ajusta a dificuldade para manter o intervalo-alvo.</text>
</svg>`;

const SVG_QUANTUM = `
<svg viewBox="0 0 640 230" xmlns="http://www.w3.org/2000/svg" fill="none">
  <!-- Lado esquerdo: Curva Elíptica (Bitcoin) -->
  <rect x="24" y="20" width="280" height="190" rx="14" fill="#120c10" stroke="#ff5d6c" stroke-opacity=".35"/>
  <text x="164" y="46" text-anchor="middle" fill="#ff9ba5" font-size="12.5" font-weight="600" font-family="sans-serif">Assinaturas de curva elíptica</text>
  <text x="164" y="63" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="monospace">Bitcoin · ECDSA e Schnorr</text>
  <!-- Onda quântica atravessando -->
  <path d="M46 116 Q76 92 106 116 T166 116 T226 116 T282 116" stroke="#ff5d6c" stroke-width="2" stroke-dasharray="4 3"/>
  <rect x="138" y="94" width="52" height="44" rx="8" fill="#1e1015" stroke="#ff5d6c" stroke-width="1.6"/>
  <path d="M150 94v-8a14 14 0 0128 0v8" stroke="#ff5d6c" stroke-width="1.6"/>
  <path d="M152 106l24 20M176 106l-24 20" stroke="#ff5d6c" stroke-width="2"/>
  <text x="164" y="162" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Vulnerável ao algoritmo de Shor</text>
  <text x="164" y="180" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="sans-serif">Uma chave pública exposta pode revelar a privada</text>
  <text x="164" y="196" text-anchor="middle" fill="#ff5d6c" font-size="10" font-family="monospace">Risco com computadores quânticos futuros</text>

  <!-- Lado direito: Blokun (W-OTS+) -->
  <rect x="336" y="20" width="280" height="190" rx="14" fill="#091318" stroke="#6ef2b0" stroke-opacity=".45"/>
  <text x="476" y="46" text-anchor="middle" fill="#6ef2b0" font-size="12.5" font-weight="600" font-family="sans-serif">Blokun Pós-Quântico (W-OTS+)</text>
  <text x="476" y="63" text-anchor="middle" fill="#7ef0ff" font-size="10.5" font-family="monospace">Apenas SHA-256 · Uso único</text>
  <!-- Onda quântica barrada no escudo -->
  <path d="M356 116 Q380 96 404 116 T438 116" stroke="#ff5d6c" stroke-width="2" stroke-dasharray="3 3"/>
  <path d="M448 84 L486 96 V122 C486 140 468 150 448 156 C428 150 410 140 410 122 V96 Z" transform="translate(28 -2)" fill="#6ef2b0" fill-opacity=".14" stroke="#6ef2b0" stroke-width="1.8"/>
  <path d="M466 116l8 8 15-16" stroke="#6ef2b0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- Chave nova de troco -->
  <rect x="530" y="98" width="64" height="34" rx="7" fill="#0d1720" stroke="#7ef0ff" stroke-opacity=".65"/>
  <text x="562" y="114" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">1 uso</text>
  <text x="562" y="126" text-anchor="middle" fill="#eef0f6" font-size="9" font-family="sans-serif">e descarta</text>
  <text x="476" y="162" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Assinaturas baseadas em hash</text>
  <text x="476" y="180" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="sans-serif">O troco vai para uma chave nova</text>
  <text x="476" y="196" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">O uso único da chave é essencial</text>
</svg>`;

const SVG_CHANNELS = `
<svg viewBox="0 0 640 200" xmlns="http://www.w3.org/2000/svg" fill="none">
  <rect x="18" y="72" width="118" height="56" rx="12" fill="#0d1018" stroke="#ffb547" stroke-width="1.6"/>
  <text x="77" y="97" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Sua carteira</text>
  <text x="77" y="114" text-anchor="middle" fill="#ffb547" font-size="10" font-family="monospace">PIN autoriza</text>
  <path d="M136 100 L160 100" stroke="#ffb547" stroke-width="1.6"/>
  <rect x="182" y="48" width="112" height="34" rx="9" fill="#0d1018" stroke="#7d8191" stroke-opacity=".7"/>
  <text x="238" y="70" text-anchor="middle" fill="#c9ccd4" font-size="10.5" font-family="monospace">relay.blokun.org</text>
  <rect x="182" y="118" width="112" height="34" rx="9" fill="#0d1018" stroke="#7d8191" stroke-opacity=".7"/>
  <text x="238" y="140" text-anchor="middle" fill="#c9ccd4" font-size="10.5" font-family="sans-serif">Relays Nostr públicos</text>
  <path d="M182 65 L160 100 L182 135" stroke="#ffb547" stroke-width="1.2" stroke-opacity=".6"/>
  <path d="M294 65 C330 65, 330 100, 360 100 M294 135 C330 135, 330 100, 360 100" stroke="#7ef0ff" stroke-width="1.3" stroke-dasharray="4 3"/>
  <rect x="360" y="72" width="122" height="56" rx="12" fill="#0d1018" stroke="#7ef0ff" stroke-width="1.6"/>
  <text x="421" y="97" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Cada aparelho</text>
  <text x="421" y="114" text-anchor="middle" fill="#7ef0ff" font-size="10" font-family="monospace">valida sozinho</text>
  <path d="M482 100 L516 100" stroke="#6ef2b0" stroke-width="1.6"/>
  <rect x="516" y="72" width="106" height="56" rx="12" fill="#0a1614" stroke="#6ef2b0" stroke-width="1.6"/>
  <text x="569" y="97" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Bloco</text>
  <text x="569" y="114" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">confirmado</text>
</svg>`;

const SVG_MINERS = `
<svg viewBox="0 0 640 250" xmlns="http://www.w3.org/2000/svg" fill="none">
  <defs>
    <linearGradient id="m-flow" x1="0" x2="1"><stop offset="0" stop-color="#7ef0ff" stop-opacity=".15"/><stop offset="1" stop-color="#ffb547" stop-opacity=".8"/></linearGradient>
    <radialGradient id="m-pool" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#ffb547" stop-opacity=".3"/><stop offset="1" stop-color="#ffb547" stop-opacity="0"/></radialGradient>
  </defs>
  <g>
    <rect x="16" y="22" width="150" height="54" rx="12" fill="#0d1119" stroke="#7ef0ff" stroke-opacity=".55"/>
    <rect x="30" y="34" width="18" height="30" rx="4" stroke="#7ef0ff" stroke-width="1.4"/><circle cx="39" cy="59" r="1.6" fill="#7ef0ff"/>
    <text x="60" y="46" fill="#eef0f6" font-size="11.5" font-weight="600" font-family="sans-serif">Navegador</text>
    <text x="60" y="62" fill="#7ef0ff" font-size="10.5" font-family="monospace">sem instalar nada</text>
  </g>
  <g>
    <rect x="16" y="98" width="150" height="54" rx="12" fill="#0d1119" stroke="#ffb547" stroke-opacity=".6"/>
    <rect x="28" y="113" width="26" height="22" rx="3" stroke="#ffb547" stroke-width="1.4"/><circle cx="37" cy="124" r="4" stroke="#ffb547"/><circle cx="47" cy="124" r="4" stroke="#ffb547"/>
    <text x="62" y="122" fill="#eef0f6" font-size="11.5" font-weight="600" font-family="sans-serif">Placa de vídeo</text>
    <text x="62" y="138" fill="#ffb547" font-size="10.5" font-family="monospace">Windows · Linux</text>
  </g>
  <g>
    <rect x="16" y="174" width="150" height="54" rx="12" fill="#0d1119" stroke="#6ef2b0" stroke-opacity=".55"/>
    <path d="M30 210h26a7 7 0 000-14 10 10 0 00-19-3 6 6 0 00-7 17z" stroke="#6ef2b0" stroke-width="1.4"/>
    <text x="64" y="198" fill="#eef0f6" font-size="11.5" font-weight="600" font-family="sans-serif">Nuvem</text>
    <text x="64" y="214" fill="#6ef2b0" font-size="10.5" font-family="monospace">vast.ai · 1 comando</text>
  </g>
  <path d="M166 49 C210 49, 214 112, 246 118 M166 125 L246 125 M166 201 C210 201, 214 138, 246 132" stroke="url(#m-flow)" stroke-width="2"/>
  <circle cx="330" cy="125" r="78" fill="url(#m-pool)"/>
  <rect x="246" y="86" width="168" height="78" rx="16" fill="#141210" stroke="#ffb547" stroke-width="1.8"/>
  <text x="330" y="112" text-anchor="middle" fill="#ffd99a" font-size="12.5" font-weight="600" font-family="sans-serif">Pool oficial</text>
  <text x="330" y="130" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="monospace">sem custódia · PPLNS 6 h</text>
  <text x="330" y="146" text-anchor="middle" fill="#ffb547" font-size="10.5" font-family="monospace">taxa da pool 2%</text>
  <path d="M330 164 V198" stroke="#7d8191" stroke-dasharray="3 4"/>
  <text x="330" y="214" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="monospace">ou sozinho · 0% de taxa</text>
  <path d="M414 125 H448" stroke="#ffb547" stroke-width="2"/><polygon points="448,120 457,125 448,130" fill="#ffb547"/>
  <polygon points="498,92 530,108 530,144 498,160 466,144 466,108" fill="#141312" stroke="#ffb547" stroke-width="1.8"/>
  <path d="M498 92v34m0 0l32-18m-32 18l-32-18m32 18v34" stroke="#ffd99a" stroke-opacity=".6" stroke-width="1.2"/>
  <text x="498" y="180" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Bloco novo</text>
  <path d="M534 125 H566" stroke="#6ef2b0" stroke-width="1.8"/>
  <rect x="566" y="100" width="62" height="50" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".8"/>
  <text x="597" y="122" text-anchor="middle" fill="#6ef2b0" font-size="10" font-weight="600" font-family="sans-serif">Direto</text>
  <text x="597" y="137" text-anchor="middle" fill="#eef0f6" font-size="10" font-family="sans-serif">na carteira</text>
</svg>`;

const SVG_TIMELINE = `
<svg viewBox="0 0 640 260" xmlns="http://www.w3.org/2000/svg" fill="none">
  <defs>
    <linearGradient id="t-risk" x1="0" x2="1"><stop offset="0" stop-color="#ff5d6c" stop-opacity="0"/><stop offset=".35" stop-color="#ff5d6c" stop-opacity=".18"/><stop offset="1" stop-color="#ff5d6c" stop-opacity=".42"/></linearGradient>
    <radialGradient id="t-q" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ff5d6c" stop-opacity=".55"/><stop offset="1" stop-color="#ff5d6c" stop-opacity="0"/></radialGradient>
    <radialGradient id="t-b" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#6ef2b0" stop-opacity=".5"/><stop offset="1" stop-color="#6ef2b0" stop-opacity="0"/></radialGradient>
  </defs>
  <rect x="150" y="112" width="470" height="20" rx="10" fill="url(#t-risk)"/>
  <text x="390" y="155" text-anchor="middle" fill="#ff9ba5" font-size="10" font-family="monospace">chaves públicas de curva elíptica gravadas para sempre</text>
  <path d="M24 122 H616" stroke="#ffffff" stroke-opacity=".22" stroke-width="1.5"/>
  <g>
    <circle cx="44" cy="122" r="7" fill="#0d1119" stroke="#ff9ba5" stroke-width="1.8"/>
    <text x="44" y="96" text-anchor="middle" fill="#ff9ba5" font-size="13" font-weight="700" font-family="monospace">1994</text>
    <text x="44" y="184" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Algoritmo de Shor</text>
    <text x="44" y="199" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">quebra curvas</text>
    <text x="44" y="211" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">elípticas (teoria)</text>
  </g>
  <g>
    <circle cx="160" cy="122" r="7" fill="#0d1119" stroke="#ffb547" stroke-width="1.8"/>
    <text x="160" y="96" text-anchor="middle" fill="#ffb547" font-size="13" font-weight="700" font-family="monospace">2009</text>
    <text x="160" y="184" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Bitcoin nasce</text>
    <text x="160" y="199" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">assina com ECDSA</text>
    <text x="160" y="211" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">(curva elíptica)</text>
  </g>
  <g>
    <circle cx="300" cy="122" r="7" fill="#0d1119" stroke="#7ef0ff" stroke-width="1.8"/>
    <text x="300" y="96" text-anchor="middle" fill="#7ef0ff" font-size="13" font-weight="700" font-family="monospace">2024</text>
    <text x="300" y="184" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">NIST publica padrões</text>
    <text x="300" y="199" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">pós-quânticos</text>
    <text x="300" y="211" text-anchor="middle" fill="#7d8191" font-size="10" font-family="monospace">FIPS 203 · 204 · 205</text>
  </g>
  <g>
    <circle cx="430" cy="122" r="26" fill="url(#t-b)"/>
    <circle cx="430" cy="122" r="9" fill="#6ef2b0"/>
    <text x="430" y="90" text-anchor="middle" fill="#6ef2b0" font-size="14" font-weight="700" font-family="monospace">2026</text>
    <text x="430" y="184" text-anchor="middle" fill="#6ef2b0" font-size="11" font-weight="600" font-family="sans-serif">Blokun nasce</text>
    <text x="430" y="199" text-anchor="middle" fill="#eef0f6" font-size="10" font-family="sans-serif">pós-quântico</text>
    <text x="430" y="211" text-anchor="middle" fill="#eef0f6" font-size="10" font-family="sans-serif">desde o bloco 0</text>
  </g>
  <g>
    <circle cx="566" cy="122" r="34" fill="url(#t-q)"/>
    <circle cx="566" cy="122" r="11" fill="#1a0c10" stroke="#ff5d6c" stroke-width="2" stroke-dasharray="3 3"/>
    <text x="566" y="127" text-anchor="middle" fill="#ff5d6c" font-size="12" font-weight="700" font-family="monospace">Q</text>
    <text x="566" y="86" text-anchor="middle" fill="#ff5d6c" font-size="13" font-weight="700" font-family="monospace">Dia Q</text>
    <text x="566" y="184" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Computador quântico</text>
    <text x="566" y="199" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">grande o bastante</text>
    <text x="566" y="211" text-anchor="middle" fill="#ff9ba5" font-size="10" font-family="sans-serif">data desconhecida</text>
  </g>
  <text x="320" y="246" text-anchor="middle" fill="#7d8191" font-size="10" font-family="sans-serif">Quem ainda assina com curva elíptica precisa migrar antes do Dia Q. O Blokun já começou do lado seguro.</text>
</svg>`;

const SVG_RAIZ = `
<svg class="guide-svg-estreito" viewBox="0 0 360 236" xmlns="http://www.w3.org/2000/svg" fill="none">
  <rect x="95" y="10" width="170" height="48" rx="12" fill="#17130a" stroke="#ffc861" stroke-width="1.6"/>
  <text x="180" y="31" text-anchor="middle" fill="#ffc861" font-size="13" font-weight="600" font-family="sans-serif">Endereço fixo</text>
  <text x="180" y="47" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="monospace">blk1…</text>
  <path d="M180 58 V74 H92 V92" stroke="#ffc861" stroke-opacity=".7" stroke-width="1.5"/><circle cx="92" cy="96" r="4.5" fill="#ffc861"/>
  <path d="M180 58 V74 H268 V92" stroke="#ffc861" stroke-opacity=".7" stroke-width="1.5"/><circle cx="268" cy="96" r="4.5" fill="#ffc861"/>
  <path d="M92 100 V112 H48 V130" stroke="#ffc861" stroke-opacity=".45" stroke-width="1.3"/>
  <rect x="9" y="130" width="78" height="34" rx="9" fill="#0b1418" stroke="#7ef0ff" stroke-opacity=".7"/>
  <text x="48" y="151" text-anchor="middle" fill="#7ef0ff" font-size="11" font-family="monospace">chave 1</text>
  <path d="M48 164 V184" stroke="#7ef0ff" stroke-opacity=".6" stroke-width="1.3"/>
  <rect x="9" y="184" width="78" height="34" rx="9" fill="#17130a" stroke="#ffc861" stroke-opacity=".7"/>
  <text x="48" y="205" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">moeda A</text>
  <path d="M92 100 V112 H136 V130" stroke="#ffc861" stroke-opacity=".45" stroke-width="1.3"/>
  <rect x="97" y="130" width="78" height="34" rx="9" fill="#0b1418" stroke="#7ef0ff" stroke-opacity=".7"/>
  <text x="136" y="151" text-anchor="middle" fill="#7ef0ff" font-size="11" font-family="monospace">chave 2</text>
  <path d="M136 164 V184" stroke="#7ef0ff" stroke-opacity=".6" stroke-width="1.3"/>
  <rect x="97" y="184" width="78" height="34" rx="9" fill="#17130a" stroke="#ffc861" stroke-opacity=".7"/>
  <text x="136" y="205" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">moeda B</text>
  <path d="M268 100 V112 H224 V130" stroke="#ffc861" stroke-opacity=".45" stroke-width="1.3"/>
  <rect x="185" y="130" width="78" height="34" rx="9" fill="#0b1418" stroke="#7ef0ff" stroke-opacity=".7"/>
  <text x="224" y="151" text-anchor="middle" fill="#7ef0ff" font-size="11" font-family="monospace">chave 3</text>
  <path d="M224 164 V184" stroke="#7ef0ff" stroke-opacity=".6" stroke-width="1.3"/>
  <rect x="185" y="184" width="78" height="34" rx="9" fill="#17130a" stroke="#ffc861" stroke-opacity=".7"/>
  <text x="224" y="205" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">moeda C</text>
  <path d="M268 100 V112 H312 V130" stroke="#ffc861" stroke-opacity=".45" stroke-width="1.3"/>
  <rect x="273" y="130" width="78" height="34" rx="9" fill="#0b1418" stroke="#8a90a0" stroke-opacity=".7" stroke-dasharray="4 3"/>
  <text x="312" y="151" text-anchor="middle" fill="#8a90a0" font-size="11" font-family="monospace">chave 4</text>
  <path d="M312 164 V184" stroke="#8a90a0" stroke-opacity=".6" stroke-width="1.3"/>
  <rect x="273" y="184" width="78" height="34" rx="9" fill="#17130a" stroke="#8a90a0" stroke-opacity=".7" stroke-dasharray="4 3"/>
  <text x="312" y="205" text-anchor="middle" fill="#8a90a0" font-size="11.5" font-family="sans-serif">livre</text>
</svg>`;

const SVG_HARVEST = `
<svg viewBox="0 0 640 250" xmlns="http://www.w3.org/2000/svg" fill="none">
  <text x="24" y="26" fill="#ff9ba5" font-size="11.5" font-weight="600" font-family="sans-serif">Redes de curva elíptica</text>
  <rect x="20" y="36" width="600" height="84" rx="14" fill="#140c10" stroke="#ff5d6c" stroke-opacity=".3"/>
  <rect x="36" y="56" width="112" height="44" rx="9" fill="#1a1014" stroke="#ff9ba5" stroke-opacity=".6"/>
  <text x="92" y="75" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Chave pública</text>
  <text x="92" y="90" text-anchor="middle" fill="#ff9ba5" font-size="10" font-family="monospace">exposta na cadeia</text>
  <path d="M150 78 H184" stroke="#ff5d6c" stroke-width="1.6"/><polygon points="184,74 191,78 184,82" fill="#ff5d6c"/>
  <rect x="194" y="56" width="112" height="44" rx="9" fill="#1a1014" stroke="#ff9ba5" stroke-opacity=".6"/>
  <text x="250" y="75" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Guardada</text>
  <text x="250" y="90" text-anchor="middle" fill="#ff9ba5" font-size="10" font-family="monospace">para sempre</text>
  <path d="M308 78 H342" stroke="#ff5d6c" stroke-width="1.6" stroke-dasharray="4 3"/><polygon points="342,74 349,78 342,82" fill="#ff5d6c"/>
  <circle cx="380" cy="78" r="22" fill="#1a0c10" stroke="#ff5d6c" stroke-width="1.8"/>
  <path d="M368 78a12 5 0 1024 0a12 5 0 10-24 0M374 69l12 18M386 69l-12 18" stroke="#ff5d6c" stroke-width="1.2"/>
  <text x="380" y="113" text-anchor="middle" fill="#ff5d6c" font-size="10" font-family="monospace">Dia Q</text>
  <path d="M404 78 H438" stroke="#ff5d6c" stroke-width="1.6"/><polygon points="438,74 445,78 438,82" fill="#ff5d6c"/>
  <rect x="448" y="56" width="156" height="44" rx="9" fill="#2a0e14" stroke="#ff5d6c" stroke-width="1.6"/>
  <text x="526" y="75" text-anchor="middle" fill="#ff9ba5" font-size="10.5" font-weight="600" font-family="sans-serif">Chave privada calculada</text>
  <text x="526" y="90" text-anchor="middle" fill="#eef0f6" font-size="10" font-family="monospace">moedas em risco</text>

  <text x="24" y="148" fill="#6ef2b0" font-size="11.5" font-weight="600" font-family="sans-serif">Blokun</text>
  <rect x="20" y="158" width="600" height="84" rx="14" fill="#08130f" stroke="#6ef2b0" stroke-opacity=".35"/>
  <rect x="36" y="178" width="112" height="44" rx="9" fill="#0b1814" stroke="#6ef2b0" stroke-opacity=".7"/>
  <text x="92" y="197" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Chave de uso único</text>
  <text x="92" y="212" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">só hashes SHA-256</text>
  <path d="M150 200 H184" stroke="#6ef2b0" stroke-width="1.6"/><polygon points="184,196 191,200 184,204" fill="#6ef2b0"/>
  <rect x="194" y="178" width="112" height="44" rx="9" fill="#0b1814" stroke="#6ef2b0" stroke-opacity=".7"/>
  <text x="250" y="197" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="sans-serif">Troco em</text>
  <text x="250" y="212" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">chave nova</text>
  <path d="M308 200 H342" stroke="#ff5d6c" stroke-width="1.6" stroke-dasharray="4 3"/>
  <path d="M380 180 L404 188 V204 C404 216 392 222 380 226 C368 222 356 216 356 204 V188 Z" fill="#6ef2b0" fill-opacity=".16" stroke="#6ef2b0" stroke-width="1.8"/>
  <path d="M370 202l7 7 13-14" stroke="#6ef2b0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M404 200 H438" stroke="#6ef2b0" stroke-width="1.6"/><polygon points="438,196 445,200 438,204" fill="#6ef2b0"/>
  <rect x="448" y="178" width="156" height="44" rx="9" fill="#0b1f18" stroke="#6ef2b0" stroke-width="1.6"/>
  <text x="526" y="197" text-anchor="middle" fill="#6ef2b0" font-size="10.5" font-weight="600" font-family="sans-serif">Shor não se aplica</text>
  <text x="526" y="212" text-anchor="middle" fill="#eef0f6" font-size="10" font-family="monospace">moedas protegidas</text>
</svg>`;

const SVG_WOTS = `
<svg viewBox="0 0 640 230" xmlns="http://www.w3.org/2000/svg" fill="none">
  <text x="320" y="24" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Por dentro de uma assinatura W-OTS+</text>
  <text x="70" y="52" text-anchor="middle" fill="#ffb547" font-size="10" font-family="monospace">segredo</text>
  <text x="570" y="52" text-anchor="middle" fill="#7ef0ff" font-size="10" font-family="monospace">chave pública</text>
  <g stroke-width="1.4">
    <path d="M86 74 H554 M86 108 H554 M86 142 H554 M86 176 H554" stroke="#ffffff" stroke-opacity=".12"/>
  </g>
  <g fill="#0d1119" stroke="#7d8191" stroke-opacity=".7">
    <circle cx="70" cy="74" r="7" stroke="#ffb547"/><circle cx="70" cy="108" r="7" stroke="#ffb547"/><circle cx="70" cy="142" r="7" stroke="#ffb547"/><circle cx="70" cy="176" r="7" stroke="#ffb547"/>
    <circle cx="140" cy="74" r="5"/><circle cx="210" cy="74" r="5"/><circle cx="280" cy="74" r="5"/><circle cx="350" cy="74" r="5"/><circle cx="420" cy="74" r="5"/><circle cx="490" cy="74" r="5"/>
    <circle cx="140" cy="108" r="5"/><circle cx="210" cy="108" r="5"/><circle cx="280" cy="108" r="5"/><circle cx="350" cy="108" r="5"/><circle cx="420" cy="108" r="5"/><circle cx="490" cy="108" r="5"/>
    <circle cx="140" cy="142" r="5"/><circle cx="210" cy="142" r="5"/><circle cx="280" cy="142" r="5"/><circle cx="350" cy="142" r="5"/><circle cx="420" cy="142" r="5"/><circle cx="490" cy="142" r="5"/>
    <circle cx="140" cy="176" r="5"/><circle cx="210" cy="176" r="5"/><circle cx="280" cy="176" r="5"/><circle cx="350" cy="176" r="5"/><circle cx="420" cy="176" r="5"/><circle cx="490" cy="176" r="5"/>
    <circle cx="570" cy="74" r="7" stroke="#7ef0ff"/><circle cx="570" cy="108" r="7" stroke="#7ef0ff"/><circle cx="570" cy="142" r="7" stroke="#7ef0ff"/><circle cx="570" cy="176" r="7" stroke="#7ef0ff"/>
  </g>
  <g fill="#ffb547" stroke="#ffd99a"><circle cx="280" cy="74" r="6"/><circle cx="140" cy="108" r="6"/><circle cx="420" cy="142" r="6"/><circle cx="210" cy="176" r="6"/></g>
  <path d="M86 74 H275 M86 108 H135 M86 142 H415 M86 176 H205" stroke="#ffb547" stroke-opacity=".5" stroke-width="2"/>
  <text x="320" y="204" text-anchor="middle" fill="#ffd99a" font-size="10" font-family="sans-serif">● a assinatura revela um ponto de cada cadeia de hash SHA-256</text>
  <text x="320" y="221" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="sans-serif">qualquer pessoa confere aplicando o hash até a chave pública · por isso cada chave assina uma vez só</text>
</svg>`;

const COMPARE_COLUMNS = ['Blokun', 'Bitcoin', 'Ethereum', 'Solana'];
// Cada célula: [texto, tom] · tom: 'bad' (risco), 'warn' (ressalva), 'good' (vantagem), '' (neutro).
const COMPARE_ROWS = [
  ['Assinatura', [['W-OTS+ (hash SHA-256)', 'good'], ['ECDSA / Schnorr (curva elíptica)', 'bad'], ['ECDSA (curva elíptica)', 'bad'], ['Ed25519 (curva elíptica)', 'bad']]],
  ['Algoritmo de Shor (quântico)', [['Não se aplica', 'good'], ['Quebra a assinatura', 'bad'], ['Quebra a assinatura', 'bad'], ['Quebra a assinatura', 'bad']]],
  ['Chave pública exposta', [['Cada chave assina uma vez só', 'good'], ['Sim, ao gastar (no Taproot, no próprio endereço)', 'bad'], ['Sim, após a primeira transação', 'bad'], ['Sim, o endereço é a chave pública', 'bad']]],
  ['Precisa migrar para a era quântica?', [['Não · nasceu pós-quântico', 'good'], ['Sim · propostas em debate', 'warn'], ['Sim · plano em andamento', 'warn'], ['Sim', 'warn']]],
  ['Consenso', [['Prova de trabalho (Argon2id, CPU e GPU)', 'good'], ['Prova de trabalho (SHA-256, ASIC)', ''], ['Prova de participação', ''], ['Prova de participação', '']]],
  ['Lançamento', [['Sem pré-mineração (2026)', 'good'], ['Sem pré-mineração (2009)', 'good'], ['Venda antecipada (2014)', 'warn'], ['Alocações iniciais para equipe e investidores', 'warn']]],
  ['Minerar no navegador', [['Sim, e também GPU e nuvem', 'good'], ['Não', ''], ['Não se aplica', ''], ['Não se aplica', '']]],
];

function compareTable(text) {
  return h('div', { class: 'guide-compare-wrap' },
    h('table', { class: 'guide-compare' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), ...COMPARE_COLUMNS.map(name =>
        h('th', { class: name === 'Blokun' ? 'is-blokun' : '' }, name)))),
      h('tbody', {}, ...COMPARE_ROWS.map(([label, cells]) => h('tr', {},
        h('th', { scope: 'row' }, text(label)),
        ...cells.map(([value, tone], i) => h('td', { class: `${tone ? 'tone-' + tone : ''}${i === 0 ? ' is-blokun' : ''}` }, text(value))))))));
}

const SCENARIOS = [
  {
    id: 'sem-internet',
    tag: 'Sem internet',
    title: 'E se a minha internet cair?',
    badge: 'Sincronização',
    steps: [
      ['1 · O app abre', 'Depois de instalado e carregado, o Blokun abre sem internet. O saldo e o histórico refletem os dados já verificados neste aparelho.'],
      ['2 · Entrega offline', 'Som, QR ou rádio compatível podem entregar a transação assinada. A entrega é provisória até a inclusão em um bloco da cadeia aceita.'],
      ['3 · Volta e sincroniza', 'Quando recebe blocos novos, o app verifica a cadeia e atualiza o saldo e as confirmações.'],
    ],
    tech: 'App instalável (PWA) · consenso PoW + cadeia com mais trabalho · sincronia pelos relays',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="128" height="48" rx="10" fill="#0d111a" stroke="#ffb547" stroke-opacity=".6"/>
      <text x="78" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Sem rede</text>
      <text x="78" y="57" text-anchor="middle" fill="#ffb547" font-size="9.5" font-family="monospace">Saldo visível</text>
      <path d="M148 44h48" stroke="#7ef0ff" stroke-width="1.6" stroke-dasharray="4 3"/>
      <rect x="200" y="20" width="120" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".6"/>
      <text x="260" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Rede volta</text>
      <text x="260" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">Baixa blocos</text>
      <path d="M326 44h48" stroke="#6ef2b0" stroke-width="1.6"/>
      <rect x="378" y="20" width="128" height="48" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="442" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Mesma cadeia</text>
      <text x="442" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">Conferida por você</text>
    </svg>`,
  },
  {
    id: 'gasto-duplo',
    tag: 'Segurança',
    title: 'E se alguém tentar gastar a mesma moeda duas vezes?',
    badge: 'Anti-fraude',
    steps: [
      ['1 · Modelo UTXO', 'Uma transação gasta saídas anteriores. Uma saída gasta na cadeia aceita não pode ser gasta outra vez nessa cadeia.'],
      ['2 · Trava W-OTS+', 'A carteira marca a chave como usada antes de assinar. Use uma carteira em apenas um aparelho por vez.'],
      ['3 · Bloco decide', 'Dois pagamentos que gastam a mesma saída não podem coexistir na mesma cadeia válida. Confira a inclusão e o número de confirmações.'],
    ],
    tech: 'UTXO estrito + bloqueio de índice W-OTS+ + verificação completa em cada aparelho',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="130" height="48" rx="10" fill="#0d111a" stroke="#ffb547" stroke-opacity=".6"/>
      <text x="79" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Moeda #A (10 BLUN)</text>
      <text x="79" y="57" text-anchor="middle" fill="#ffb547" font-size="9.5" font-family="monospace">1ª assinatura</text>
      <path d="M148 34 L212 24" stroke="#6ef2b0" stroke-width="1.6"/>
      <path d="M148 54 L212 64" stroke="#ff5d6c" stroke-width="1.6" stroke-dasharray="3 3"/>
      <rect x="216" y="8" width="136" height="32" rx="8" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="284" y="28" text-anchor="middle" fill="#6ef2b0" font-size="10.5" font-family="monospace">✓ Aceita no bloco</text>
      <rect x="216" y="48" width="136" height="32" rx="8" fill="#180d11" stroke="#ff5d6c" stroke-opacity=".7"/>
      <text x="284" y="68" text-anchor="middle" fill="#ff5d6c" font-size="10.5" font-family="monospace">✕ Rejeitada (conflito)</text>
      <rect x="372" y="20" width="134" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".5"/>
      <text x="439" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Saldo intacto</text>
      <text x="439" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">Zero inflação</text>
    </svg>`,
  },
  {
    id: 'ataque-hacker',
    tag: 'Ataque cibernético',
    title: 'E se derrubarem o site, o GitHub ou atacarem os relays?',
    badge: 'Zero confiança',
    steps: [
      ['1 · Relays não mandam', 'Os relays Nostr transportam blocos e transações. Eles podem atrasar ou omitir dados. As regras e assinaturas são verificadas pelo aparelho.'],
      ['2 · App conferível', 'Uma cópia instalada e já carregada pode abrir offline com os dados locais. Cada versão publicada tem uma impressão digital SHA-256.'],
      ['3 · Validação local', 'O aparelho só aceita blocos que passam pela prova de trabalho, pelas verificações de integridade e pelas regras da rede.'],
    ],
    tech: 'Validação local · política de segurança de conteúdo (CSP) · impressão digital SHA-256',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="138" height="48" rx="10" fill="#180d11" stroke="#ff5d6c" stroke-opacity=".55"/>
      <text x="83" y="42" text-anchor="middle" fill="#ff9ba5" font-size="11" font-family="sans-serif">Site / Relay cai</text>
      <text x="83" y="57" text-anchor="middle" fill="#7d8191" font-size="9.5" font-family="monospace">ou tenta mentir</text>
      <path d="M158 44h44" stroke="#ff5d6c" stroke-width="1.5" stroke-dasharray="3 3"/>
      <rect x="206" y="20" width="136" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".65"/>
      <text x="274" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Validador local</text>
      <text x="274" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">Confere PoW + W-OTS+</text>
      <path d="M348 44h34" stroke="#6ef2b0" stroke-width="1.6"/>
      <rect x="386" y="20" width="120" height="48" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="446" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">App segue vivo</text>
      <text x="446" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">PWA · hash público</text>
    </svg>`,
  },
  {
    id: 'perder-celular',
    tag: 'Recuperação',
    title: 'E se eu perder ou quebrar o celular?',
    badge: 'palavras secretas',
    steps: [
      ['1 · Protegido por PIN', 'O app cifra a frase no aparelho com AES-GCM. O PIN protege a cópia local. As palavras são necessárias para recuperar a carteira.'],
      ['2 · Frase no papel', 'Digite as {words} palavras exatamente como estão no cartão, na ordem original. Guarde-as em segredo, qualquer que seja o idioma da tela.'],
      ['3 · Regra de ouro', 'Sincronize antes de gastar com a carteira restaurada. Use apenas um aparelho por vez para reduzir o risco de reutilizar uma chave já usada.'],
    ],
    tech: 'PIN local · PBKDF2-SHA256 e AES-GCM · recuperação com {words} palavras',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="132" height="48" rx="10" fill="#0d111a" stroke="#ffb547" stroke-opacity=".6"/>
      <text x="80" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Papel (palavras)</text>
      <text x="80" y="57" text-anchor="middle" fill="#ffb547" font-size="9.5" font-family="monospace">Semente secreta</text>
      <path d="M152 44h44" stroke="#ffb547" stroke-width="1.6"/>
      <rect x="200" y="20" width="136" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".6"/>
      <text x="268" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Novo aparelho</text>
      <text x="268" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">Rescan na cadeia</text>
      <path d="M342 44h38" stroke="#6ef2b0" stroke-width="1.6"/>
      <rect x="384" y="20" width="122" height="48" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="445" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Saldo de volta</text>
      <text x="445" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">Lido do UTXO</text>
    </svg>`,
  },
  {
    id: 'confirmacao',
    tag: 'Dia a dia',
    title: 'Por que um pagamento fica "pendente" antes de confirmar?',
    badge: 'Blocos',
    steps: [
      ['1 · Validação local', 'Ao receber um pagamento, o aparelho valida a assinatura e os dados disponíveis. Um pagamento validado pode ficar na fila local à espera de um bloco.'],
      ['2 · Inclusão em bloco', 'A primeira confirmação vem quando a transação entra em um bloco da cadeia que o aparelho aceita. Mais blocos dão mais confirmações. Uma reorganização pode alterá-las.'],
      ['3 · Maturação', 'Recompensas de mineração seguem uma regra própria. Nesta rede, só podem ser gastas após {maturity} blocos de maturação.'],
    ],
    tech: 'Mempool local · inclusão em bloco · maturação da recompensa: {maturity} blocos',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="136" height="48" rx="10" fill="#0d111a" stroke="#ffb547" stroke-opacity=".6"/>
      <text x="82" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Pagamento chega</text>
      <text x="82" y="57" text-anchor="middle" fill="#ffb547" font-size="9.5" font-family="monospace">Pendente (mempool)</text>
      <path d="M156 44h42" stroke="#ffb547" stroke-width="1.6" stroke-dasharray="4 3"/>
      <rect x="202" y="20" width="136" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".6"/>
      <text x="270" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Novo cubo minerado</text>
      <text x="270" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">Entra na raiz Merkle</text>
      <path d="M344 44h36" stroke="#6ef2b0" stroke-width="1.6"/>
      <rect x="384" y="20" width="122" height="48" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="445" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Confirmado</text>
      <text x="445" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">Gravado na cadeia</text>
    </svg>`,
  },
  {
    id: 'criador',
    tag: 'Autonomia',
    title: 'E se o criador sumir ou tentar controlar a moeda?',
    badge: 'Sem dono',
    steps: [
      ['1 · Zero poder especial', 'Não existe conta administradora, botão de congelar saldo ou taxa escondida no protocolo.'],
      ['2 · Código verificável', 'Todo o código é aberto e gera um arquivo único com hash SHA-256 conferível por qualquer pessoa.'],
      ['3 · Lançamento justo', 'A rede oficial abriu sem pré-mineração, em {launch}. A recompensa é emitida conforme os blocos são aceitos.'],
    ],
    tech: 'Protocolo aberto · 0% pré-mineração na rede oficial · validação independente',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="136" height="48" rx="10" fill="#0d111a" stroke="#7d8191" stroke-opacity=".5"/>
      <text x="82" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Criador sai</text>
      <text x="82" y="57" text-anchor="middle" fill="#7d8191" font-size="9.5" font-family="monospace">Zero chave mestra</text>
      <path d="M156 44h42" stroke="#7ef0ff" stroke-width="1.6"/>
      <rect x="202" y="20" width="136" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".6"/>
      <text x="270" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Regras congeladas</text>
      <text x="270" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">params.js + SHA-256</text>
      <path d="M344 44h36" stroke="#6ef2b0" stroke-width="1.6"/>
      <rect x="384" y="20" width="122" height="48" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="445" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Rede autônoma</text>
      <text x="445" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">Pertence a todos</text>
    </svg>`,
  },
];

function scenarioCard(item, text, open = false) {
  return h('details', { class: 'guide-scenario', open },
    h('summary', { class: 'guide-scenario-head' },
      h('div', { class: 'guide-scenario-title' },
        h('span', { class: 'guide-tag' }, text(item.tag)),
        h('strong', {}, text(item.title))),
      chip(text(item.badge), 'cyan')),
    h('div', { class: 'guide-scenario-body' },
      diagram(item.svg, item.title, text),
      h('div', { class: 'guide-steps' },
        ...item.steps.map(([label, desc]) =>
          h('div', { class: 'guide-step' }, h('b', {}, text(label)), h('span', {}, text(desc))))),
      h('p', { class: 'guide-tech' }, text(item.tech))));
}

export function guideView({ publicMode = false } = {}) {
  const n = value => value.toLocaleString(language());
  const facts = {
    reward: n(NET.initialReward / COIN),
    half: n(NET.initialReward / COIN / 2),
    quarter: n(NET.initialReward / COIN / 4),
    supply: n(NET.maxSupply / COIN),
    halving: n(NET.halvingInterval),
    window: n(NET.lwmaN),
    maturity: n(NET.coinbaseMaturity),
    minutes: t(NET.blockTime === 60 ? '{count} minuto' : '{count} minutos', { count: n(NET.blockTime / 60) }),
    coin: n(COIN),
    words: n(WORD_COUNT),
    signature: n(SIG_BYTES),
    memory: n(NET.pow.memoryKiB / 1024) + ' MiB',
    launch: new Date(NETWORKS.principal.genesisTime * 1000).toLocaleDateString(language(), {
      dateStyle: 'long', timeZone: 'America/Sao_Paulo',
    }),
  };
  const text = source => t(source, facts);
  const root = h('article', { class: 'screen guide' });
  const jump = (id) => {
    const target = root.querySelector(`#guide-${id}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openWallet = publicMode ? h('button', {
    type: 'button',
    class: 'cta guide-open-wallet',
    onclick: () => {
      history.replaceState(null, '', location.pathname + location.search);
      location.reload();
    },
  }, text('Abrir carteira')) : null;

  if (publicMode) root.append(languagePicker(() => {
    const next = guideView({ publicMode });
    root.replaceWith(next);
    next.querySelector('.language-button').focus();
  }));
  root.append(
    h('header', { class: 'guide-hero' },
      h('div', { class: 'guide-mark', html: logoSVG(44) }),
      h('h1', { class: 'guide-title' }, text('Como o Blokun funciona')),
      h('p', { class: 'guide-lead' }, text('Veja como cada aparelho verifica a cadeia, como os BLUN são minerados e quando um pagamento é confirmado.')),
      h('nav', { class: 'guide-nav', 'aria-label': text('Seções do guia') },
        ...[
          ['ideia', 'Ideia'],
          ['mineracao', 'Cubos e Mineração'],
          ['era', 'Era quântica'],
          ['quantico', 'Hoje vs Blokun'],
          ['raiz', 'Próxima atualização'],
          ['caminhos', 'Como o pagamento viaja'],
          ['cenarios', 'E se acontecer…?'],
        ].map(([id, label]) => h('button', { type: 'button', class: 'pill-b', onclick: () => jump(id) }, text(label)))),
      openWallet),

    h('section', { id: 'guide-ideia', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('01 · IDEOLOGIA')),
        h('h2', {}, text('Uma rede pública que você mesmo confere'))),
      diagram(SVG_IDEOLOGY, 'O app Blokun conectando celulares, notebooks e o explorador público sem servidor central', text),
      h('div', { class: 'guide-grid-3' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Zero servidor central')), h('p', {}, text('A carteira roda no seu aparelho. Você entra com o PIN local.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Validado por você')), h('p', {}, text('Seu celular confere cada bloco e cada assinatura sozinho, sem confiar em terceiros.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Código aberto e conferível')), h('p', {}, text('Cada versão publicada tem uma impressão digital SHA-256 para conferir o arquivo distribuído. O código é aberto no GitHub.'))))),

    h('section', { id: 'guide-mineracao', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('02 · CUBOS E EMISSÃO')),
        h('h2', {}, text('Como nasce cada BLUN'))),
      diagram(SVG_MINING, 'Sequência de blocos com recompensa inicial de {reward} BLUN, redução a cada {halving} blocos e ajuste LWMA', text),
      h('div', { class: 'guide-metrics' },
        h('div', {}, h('b', {}, facts.supply), h('span', {}, text('Teto absoluto em BLUN'))),
        h('div', {}, h('b', {}, facts.reward + ' BLUN'), h('span', {}, text('Recompensa inicial por cubo'))),
        h('div', {}, h('b', {}, 'LWMA ' + facts.window), h('span', {}, text('Dificuldade se adapta a cada bloco'))),
        h('div', {}, h('b', {}, text('{maturity} blocos')), h('span', {}, text('Maturação antes de gastar')))),
      h('p', { class: 'guide-note' }, text('A emissão depende dos blocos minerados. A dificuldade se ajusta para um alvo de {minutes} por bloco. A prova Argon2id usa memória a cada tentativa.')),
      diagram(SVG_MINERS, 'Três jeitos de minerar (navegador, placa de vídeo e nuvem) alimentando a pool oficial sem custódia, que paga direto na carteira', text),
      h('div', { class: 'guide-grid-3' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Mineração para todos')), h('p', {}, text('O Argon2id usa {memory} de memória a cada tentativa. Isso dificulta máquinas especializadas (ASIC) e mantém processadores e placas de vídeo comuns competitivos.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Pool sem custódia')), h('p', {}, text('Quando a pool acha um bloco, o próprio bloco paga cada participante direto na carteira. Ninguém segura as moedas de ninguém. A taxa de 2% é pública; minerar sozinho não tem taxa.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Minerador oficial e nuvem')), h('p', {}, text('Minerador de placa de vídeo para Windows e Linux, com código aberto. Para servidores alugados, um comando de uma linha usa só endereços públicos: as palavras secretas nunca saem do seu aparelho.')))),
      h('p', { class: 'guide-tech' }, text('Prova de trabalho Argon2id · Halving a cada {halving} blocos · 1 BLUN = {coin} kostab'))),

    h('section', { id: 'guide-era', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('03 · A ERA QUÂNTICA')),
        h('h2', {}, text('O relógio quântico já está correndo'))),
      diagram(SVG_TIMELINE, 'Linha do tempo: algoritmo de Shor (1994), Bitcoin (2009), padrões pós-quânticos do NIST (2024), Blokun (2026) e o Dia Q, de data desconhecida', text),
      h('p', { class: 'guide-note' }, text('Quase todas as criptomoedas de hoje assinam com curvas elípticas. Um computador quântico grande o bastante, rodando o algoritmo de Shor, calcularia a chave privada a partir da chave pública. Ninguém sabe quando esse dia chega, mas governos e grandes redes já tratam a migração como prioridade.')),
      diagram(SVG_HARVEST, 'Em redes de curva elíptica, a chave pública exposta fica guardada e pode ser quebrada no Dia Q; no Blokun, cada chave é de uso único e baseada só em hash', text),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Guarde agora, quebre depois')), h('p', {}, text('Tudo o que vai para uma blockchain fica lá para sempre. Uma chave pública exposta hoje pode ser atacada no futuro, mesmo que ninguém consiga quebrá-la agora.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Do lado seguro desde o bloco 0')), h('p', {}, text('O Blokun não precisa trocar de assinatura nem pedir que ninguém mova moedas às pressas. Todas as transações, desde a gênese, já usam assinaturas por hash.'))))),


    h('section', { id: 'guide-quantico', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('04 · HOJE VS BLOKUN')),
        h('h2', {}, text('As tecnologias de hoje e a do Blokun'))),
      compareTable(text),
      diagram(SVG_QUANTUM, 'Comparação entre assinaturas de curva elíptica do Bitcoin e assinaturas W-OTS+ de uso único da Blokun', text),
      diagram(SVG_WOTS, 'Cadeias de hash de uma assinatura W-OTS+: a assinatura revela um ponto de cada cadeia e qualquer pessoa confere aplicando o hash até a chave pública', text),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Por que hash resiste')), h('p', {}, text('Contra funções de hash, o melhor ataque quântico conhecido (Grover) só dá um ganho de raiz quadrada. Um hash de 256 bits continua com cerca de 128 bits de segurança, muito além do alcance de qualquer máquina.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Mesma família de construção')), h('p', {}, text('O W-OTS+ é a assinatura de uso único da mesma família usada dentro do XMSS (RFC 8391) e do SLH-DSA, padrão pós-quântico publicado pelo NIST em 2024 (FIPS 205). Os parâmetros do Blokun são próprios e ainda não passaram por auditoria criptográfica externa.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Sem migração, sem pressa')), h('p', {}, text('Redes de curva elíptica terão de trocar as assinaturas e convencer cada dono a mover as moedas antes do Dia Q. No Blokun, as transferências já nascem com assinatura por hash.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('O preço, com transparência')), h('p', {}, text('Assinaturas maiores ({signature} bytes) e cada endereço recebe uma vez. A carteira cuida disso sozinha: gera endereços novos e manda o troco para uma chave nova.')))),
      h('p', { class: 'guide-note' }, text('O que é pós-quântico: as assinaturas que movem moedas. O transporte pelos relays Nostr (assinaturas Schnorr) e o HTTPS do site usam criptografia clássica. Um ataque a essas camadas pode atrasar ou esconder dados, mas não falsifica transferências, que cada carteira confere. Contra um app adulterado, cada versão tem impressão digital SHA-256.')),
      h('p', { class: 'guide-note' }, text('Comparação técnica, não recomendação de investimento. Outras redes também usam assinaturas por hash, como a QRL. O Blokun une isso a prova de trabalho Argon2id, lançamento sem pré-mineração e mineração no navegador.')),
      h('p', { class: 'guide-tech' }, text('W-OTS+ nível 5 · {signature} bytes por assinatura · hashes de 256 bits'))),

    h('section', { id: 'guide-raiz', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('PRÓXIMA ATUALIZAÇÃO · EM TESTES')),
        h('h2', {}, text('Endereço Raiz: um endereço fixo, uma chave nova para cada moeda'))),
      h('p', { class: 'guide-note' }, text('Hoje cada endereço do Blokun recebe uma vez, porque cada chave pós-quântica só pode assinar uma vez. O Endereço Raiz junta muitas chaves de uso único em um só endereço, que você passa sempre igual.')),
      diagram(SVG_RAIZ, 'Um endereço fixo no topo, ligado a várias chaves de uso único; cada moeda recebida fica guardada por uma chave diferente', text),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, text('A cadeia escolhe a chave')), h('p', {}, text('Cada moeda que chega recebe a próxima chave livre, na ordem dos blocos. Todo aparelho confere a mesma conta.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Espaço para muitos pagamentos')), h('p', {}, text('Um endereço comum terá 1.024 chaves: 512 para pagamentos e 512 para mineração. Quando acabarem, a carteira cria outro.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Suas moedas continuam suas')), h('p', {}, text('Os endereços e as 17 palavras de hoje continuam valendo. O histórico, o limite de 21 milhões e a prova de trabalho não mudam.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Só com a rede pronta')), h('p', {}, text('A ativação depende de 90% dos blocos sinalizarem que atualizaram. A data ainda não foi definida e será avisada com antecedência.')))),
      h('p', { class: 'guide-note' }, text('Ainda não está valendo. A contagem dos mineradores começa no bloco 3.200: quando 90% dos blocos de uma semana estiverem a favor, ele liga uma semana depois. Reunir chaves de uso único em uma árvore é uma técnica conhecida, usada no XMSS e pela QRL. No Endereço Raiz do Blokun, é a cadeia que escolhe a chave de cada moeda.'))),

    h('section', { id: 'guide-caminhos', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('05 · TRANSPORTE')),
        h('h2', {}, text('Como um pagamento viaja'))),
      diagram(SVG_CHANNELS, 'A carteira assina, os relays repassam, cada aparelho valida e um bloco grava', text),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Assinado no seu aparelho')), h('p', {}, text('A carteira assina no aparelho depois que você autoriza com o PIN.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Relays só repassam')), h('p', {}, text('Pela internet, relays Nostr repassam transações e blocos. A carteira verifica os dados recebidos.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Todo aparelho confere')), h('p', {}, text('O destinatário verifica a assinatura e as regras. A confirmação exige inclusão em um bloco da cadeia aceita.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Entrega sem internet')), h('p', {}, text('Os aparelhos podem trocar dados por som, QR ou rádio compatível. A entrega sozinha não confirma o pagamento. Sincronize para conferir a inclusão em bloco.'))))),

    h('section', { id: 'guide-cenarios', class: 'guide-section guide-scenarios' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('06 · MAPA DE CENÁRIOS')),
        h('h2', {}, text('E se acontecer…?')),
        h('p', { class: 'whisper' }, text('Toque em cada cenário para abrir o fluxograma visual.'))),
      ...SCENARIOS.map((item, idx) => scenarioCard(item, text, idx === 0))),

    h('footer', { class: 'guide-foot' },
      h('p', { class: 'whisper' }, text('O código-fonte completo e as especificações técnicas estão abertos no GitHub para auditoria pública.')),
      openWallet ? h('button', {
        type: 'button',
        class: 'link',
        onclick: () => {
          history.replaceState(null, '', location.pathname + location.search);
          location.reload();
        },
      }, text('Ir para a carteira')) : null)
  );

  return root;
}

export function guideTab() {
  return guideView({ publicMode: false });
}
