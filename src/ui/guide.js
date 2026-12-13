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
  <path d="M136 100 L182 100" stroke="#ffb547" stroke-width="1.6"/>
  <rect x="182" y="30" width="112" height="34" rx="9" fill="#0d1018" stroke="#7d8191" stroke-opacity=".7"/>
  <text x="238" y="52" text-anchor="middle" fill="#c9ccd4" font-size="10.5" font-family="monospace">relay.damus.io</text>
  <rect x="182" y="83" width="112" height="34" rx="9" fill="#0d1018" stroke="#7d8191" stroke-opacity=".7"/>
  <text x="238" y="105" text-anchor="middle" fill="#c9ccd4" font-size="10.5" font-family="monospace">nos.lol</text>
  <rect x="182" y="136" width="112" height="34" rx="9" fill="#0d1018" stroke="#7d8191" stroke-opacity=".7"/>
  <text x="238" y="158" text-anchor="middle" fill="#c9ccd4" font-size="10.5" font-family="monospace">relay.primal.net</text>
  <path d="M182 47 L160 100 L182 153" stroke="#ffb547" stroke-width="1.2" stroke-opacity=".6"/>
  <path d="M294 47 C330 47, 330 100, 360 100 M294 100 L360 100 M294 153 C330 153, 330 100, 360 100" stroke="#7ef0ff" stroke-width="1.3" stroke-dasharray="4 3"/>
  <rect x="360" y="72" width="122" height="56" rx="12" fill="#0d1018" stroke="#7ef0ff" stroke-width="1.6"/>
  <text x="421" y="97" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Cada aparelho</text>
  <text x="421" y="114" text-anchor="middle" fill="#7ef0ff" font-size="10" font-family="monospace">valida sozinho</text>
  <path d="M482 100 L516 100" stroke="#6ef2b0" stroke-width="1.6"/>
  <rect x="516" y="72" width="106" height="56" rx="12" fill="#0a1614" stroke="#6ef2b0" stroke-width="1.6"/>
  <text x="569" y="97" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Bloco</text>
  <text x="569" y="114" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">confirmado</text>
</svg>`;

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
          ['quantico', 'Blokun vs Bitcoin'],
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
      h('p', { class: 'guide-tech' }, text('Prova de trabalho Argon2id · Halving a cada {halving} blocos · 1 BLUN = {coin} kostab'))),

    h('section', { id: 'guide-quantico', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('03 · PROVA PÓS-QUÂNTICA')),
        h('h2', {}, text('Por que o Blokun resiste à computação quântica'))),
      diagram(SVG_QUANTUM, 'Comparação entre assinaturas de curva elíptica do Bitcoin e assinaturas W-OTS+ de uso único da Blokun', text),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Como as assinaturas diferem')), h('p', {}, text('O Bitcoin usa assinaturas de curva elíptica. Um computador quântico suficientemente potente poderia usar o algoritmo de Shor contra elas. A Blokun usa W-OTS+ com SHA-256 para assinar transações.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Transparência técnica')), h('p', {}, text('Cada chave assina uma só vez e o troco vai para um endereço novo. A segurança do histórico também depende de como a potência de mineração se distribui.')))),
      h('p', { class: 'guide-tech' }, text('W-OTS+ nível 5 · {signature} bytes por assinatura · hashes de 256 bits'))),

    h('section', { id: 'guide-caminhos', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('04 · TRANSPORTE')),
        h('h2', {}, text('Como um pagamento viaja'))),
      diagram(SVG_CHANNELS, 'A carteira assina, os relays repassam, cada aparelho valida e um bloco grava', text),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, text('Assinado no seu aparelho')), h('p', {}, text('A carteira assina no aparelho depois que você autoriza com o PIN.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Relays só repassam')), h('p', {}, text('Pela internet, relays Nostr repassam transações e blocos. A carteira verifica os dados recebidos.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Todo aparelho confere')), h('p', {}, text('O destinatário verifica a assinatura e as regras. A confirmação exige inclusão em um bloco da cadeia aceita.'))),
        h('div', { class: 'guide-card' }, h('b', {}, text('Entrega sem internet')), h('p', {}, text('Os aparelhos podem trocar dados por som, QR ou rádio compatível. A entrega sozinha não confirma o pagamento. Sincronize para conferir a inclusão em bloco.'))))),

    h('section', { id: 'guide-cenarios', class: 'guide-section guide-scenarios' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, text('05 · MAPA DE CENÁRIOS')),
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
