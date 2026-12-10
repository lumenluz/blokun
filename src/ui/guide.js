// Blokun — Mapa Visual Interativo: como o protocolo funciona de ponta a ponta.
import { h, svgIcon } from './dom.js';
import { logoSVG } from './visual.js';

function diagram(svg, label) {
  return h('figure', { class: 'guide-figure', role: 'img', 'aria-label': label },
    h('div', { class: 'guide-svg', html: svg }));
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
    <text x="86" y="106" text-anchor="middle" fill="#7d8191" font-size="11" font-family="sans-serif">Sem servidor</text>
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
    <text x="320" y="150" text-anchor="middle" fill="#eef0f6" font-size="10.5" font-family="monospace">blokun.html</text>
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
    <text x="548" y="167" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Rádio / Offline</text>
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
    <text x="228" y="162" text-anchor="middle" fill="#ffb547" font-size="10.5" font-family="monospace">+50 BLUN</text>
  </g>
  <path d="M274 85h46" stroke="#ffb547" stroke-width="1.8" stroke-dasharray="4 3"/>
  <polygon points="320,80 328,85 320,90" fill="#ffb547"/>
  <g>
    <polygon points="374,42 414,62 414,108 374,128 334,108 334,62" fill="#141312" stroke="#ffb547" stroke-width="1.8"/>
    <path d="M374 42v44m0 0l40-24m-40 24l-40-24m40 24v42" stroke="#ffd99a" stroke-opacity=".55" stroke-width="1.2"/>
    <text x="374" y="147" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="monospace">Bloco #2</text>
    <text x="374" y="162" text-anchor="middle" fill="#ffb547" font-size="10.5" font-family="monospace">+50 BLUN</text>
  </g>
  <!-- Curva de Halving à direita -->
  <g>
    <rect x="448" y="34" width="164" height="132" rx="12" fill="#0b0e15" stroke="#ffffff" stroke-opacity=".1"/>
    <text x="530" y="54" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Halving · 210 mil blocos</text>
    <path d="M466 138 H596" stroke="#ffffff" stroke-opacity=".15"/>
    <path d="M466 76 H502 V102 H538 V120 H572 V130 H596" stroke="#ffb547" stroke-width="2" fill="none"/>
    <text x="484" y="71" text-anchor="middle" fill="#ffd99a" font-size="9.5" font-family="monospace">50</text>
    <text x="520" y="97" text-anchor="middle" fill="#ffd99a" font-size="9.5" font-family="monospace">25</text>
    <text x="555" y="115" text-anchor="middle" fill="#ffd99a" font-size="9.5" font-family="monospace">12,5</text>
    <text x="530" y="156" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">Teto: 21.000.000 BLUN</text>
  </g>
  <!-- Barra inferior LWMA -->
  <rect x="42" y="184" width="570" height="32" rx="8" fill="#0b0e15" stroke="#7ef0ff" stroke-opacity=".2"/>
  <text x="327" y="204" text-anchor="middle" fill="#7ef0ff" font-size="11" font-family="sans-serif">Ajuste LWMA (60 blocos): se mineradores saem, a dificuldade cai sozinha e a rede nunca trava.</text>
</svg>`;

const SVG_QUANTUM = `
<svg viewBox="0 0 640 230" xmlns="http://www.w3.org/2000/svg" fill="none">
  <!-- Lado esquerdo: Curva Elíptica (Bitcoin) -->
  <rect x="24" y="20" width="280" height="190" rx="14" fill="#120c10" stroke="#ff5d6c" stroke-opacity=".35"/>
  <text x="164" y="46" text-anchor="middle" fill="#ff9ba5" font-size="12.5" font-weight="600" font-family="sans-serif">Criptografia clássica (ECDSA)</text>
  <text x="164" y="63" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="monospace">Bitcoin · Curvas elípticas</text>
  <!-- Onda quântica atravessando -->
  <path d="M46 116 Q76 92 106 116 T166 116 T226 116 T282 116" stroke="#ff5d6c" stroke-width="2" stroke-dasharray="4 3"/>
  <rect x="138" y="94" width="52" height="44" rx="8" fill="#1e1015" stroke="#ff5d6c" stroke-width="1.6"/>
  <path d="M150 94v-8a14 14 0 0128 0v8" stroke="#ff5d6c" stroke-width="1.6"/>
  <path d="M152 106l24 20M176 106l-24 20" stroke="#ff5d6c" stroke-width="2"/>
  <text x="164" y="162" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Algoritmo de Shor quebra a curva</text>
  <text x="164" y="180" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="sans-serif">Chave pública exposta pode ser invertida</text>
  <text x="164" y="196" text-anchor="middle" fill="#ff5d6c" font-size="10" font-family="monospace">Vulnerável a computador quântico futuro</text>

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
  <text x="476" y="162" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Sem curva elíptica para quebrar</text>
  <text x="476" y="180" text-anchor="middle" fill="#7d8191" font-size="10.5" font-family="sans-serif">Cada chave assina 1 vez; troco vai para chave nova</text>
  <text x="476" y="196" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">Resistente a Shor · só depende de hash</text>
</svg>`;

const SVG_CHANNELS = `
<svg viewBox="0 0 640 215" xmlns="http://www.w3.org/2000/svg" fill="none">
  <!-- Carteira origem -->
  <rect x="28" y="72" width="110" height="70" rx="14" fill="#10131c" stroke="#ffb547" stroke-width="1.8"/>
  <text x="83" y="103" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Sua Carteira</text>
  <text x="83" y="122" text-anchor="middle" fill="#ffb547" font-size="10" font-family="monospace">Assina local</text>

  <!-- 4 rotas -->
  <path d="M138 90 C190 90, 195 36, 250 36" stroke="#7ef0ff" stroke-width="1.6"/>
  <path d="M138 102 C190 102, 195 84, 250 84" stroke="#6ef2b0" stroke-width="1.6"/>
  <path d="M138 112 C190 112, 195 132, 250 132" stroke="#ffb547" stroke-width="1.6"/>
  <path d="M138 124 C190 124, 195 180, 250 180" stroke="#ffd99a" stroke-width="1.6"/>

  <!-- Nós dos 4 canais -->
  <rect x="250" y="18" width="166" height="36" rx="9" fill="#0b1018" stroke="#7ef0ff" stroke-opacity=".55"/>
  <text x="333" y="40" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Internet · Relays Nostr</text>

  <rect x="250" y="66" width="166" height="36" rx="9" fill="#0b1018" stroke="#6ef2b0" stroke-opacity=".55"/>
  <text x="333" y="88" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Luz · QR animado</text>

  <rect x="250" y="114" width="166" height="36" rx="9" fill="#0b1018" stroke="#ffb547" stroke-opacity=".55"/>
  <text x="333" y="136" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Som · Modem 17-FSK</text>

  <rect x="250" y="162" width="166" height="36" rx="9" fill="#0b1018" stroke="#ffd99a" stroke-opacity=".55"/>
  <text x="333" y="184" text-anchor="middle" fill="#eef0f6" font-size="11.5" font-family="sans-serif">Rádio · Áudio / .blokun</text>

  <!-- Convergência no destino -->
  <path d="M416 36 C460 36, 465 90, 502 90" stroke="#7ef0ff" stroke-width="1.4" stroke-dasharray="3 3"/>
  <path d="M416 84 C460 84, 465 102, 502 102" stroke="#6ef2b0" stroke-width="1.4" stroke-dasharray="3 3"/>
  <path d="M416 132 C460 132, 465 112, 502 112" stroke="#ffb547" stroke-width="1.4" stroke-dasharray="3 3"/>
  <path d="M416 180 C460 180, 465 124, 502 124" stroke="#ffd99a" stroke-width="1.4" stroke-dasharray="3 3"/>

  <rect x="502" y="72" width="110" height="70" rx="14" fill="#10131c" stroke="#6ef2b0" stroke-width="1.8"/>
  <text x="557" y="103" text-anchor="middle" fill="#eef0f6" font-size="12.5" font-weight="600" font-family="sans-serif">Destino</text>
  <text x="557" y="122" text-anchor="middle" fill="#6ef2b0" font-size="10" font-family="monospace">Valida sozinho</text>
</svg>`;

const SCENARIOS = [
  {
    id: 'apagao',
    tag: 'Apagão global',
    title: 'E se a internet mundial cair de vez?',
    badge: 'Offline-first',
    steps: [
      ['1 · Troca física', 'Os aparelhos continuam pagando por QR (luz), som (microfone) ou rádio externo.'],
      ['2 · Blocos locais', 'Qualquer aparelho continua minerando e validando assinaturas sem precisar de rede.'],
      ['3 · Reencontro', 'Quando dois aparelhos se cruzam (ou via rádio), vale a cadeia válida com mais trabalho acumulado.'],
    ],
    tech: 'Consenso PoW + regra da cadeia mais pesada · sincronia por localizador de blocos',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="128" height="48" rx="10" fill="#0d111a" stroke="#ffb547" stroke-opacity=".6"/>
      <text x="78" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Ilha A (Offline)</text>
      <text x="78" y="57" text-anchor="middle" fill="#ffb547" font-size="9.5" font-family="monospace">Som · QR · Rádio</text>
      <path d="M148 44h48" stroke="#7ef0ff" stroke-width="1.6" stroke-dasharray="4 3"/>
      <rect x="200" y="20" width="120" height="48" rx="10" fill="#0d111a" stroke="#7ef0ff" stroke-opacity=".6"/>
      <text x="260" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Encontro</text>
      <text x="260" y="57" text-anchor="middle" fill="#7ef0ff" font-size="9.5" font-family="monospace">Troca de blocos</text>
      <path d="M326 44h48" stroke="#6ef2b0" stroke-width="1.6"/>
      <rect x="378" y="20" width="128" height="48" rx="10" fill="#0a1614" stroke="#6ef2b0" stroke-opacity=".7"/>
      <text x="442" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Mesma Cadeia</text>
      <text x="442" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">Maior trabalho vence</text>
    </svg>`,
  },
  {
    id: 'gasto-duplo',
    tag: 'Segurança',
    title: 'E se alguém tentar gastar a mesma moeda duas vezes?',
    badge: 'Anti-fraude',
    steps: [
      ['1 · Modelo UTXO', 'Cada moeda só existe inteira em um endereço. Ao gastar, ela é marcada como consumida na hora.'],
      ['2 · Trava W-OTS+', 'A carteira bloqueia qualquer tentativa de assinar duas transações com a mesma chave.'],
      ['3 · Caução (Fase 2)', 'Em pagamentos offline sem internet, a Fase 2 cria caução automática que pune o fraudador.'],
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
      ['1 · Relays não mandam', 'Os relays Nostr são apenas correios públicos. Eles não têm chaves e não conseguem criar 1 fóton.'],
      ['2 · App imortal', 'Quem já abriu o Blokun tem o arquivo único salvo no aparelho (PWA ou blokun.html) e pode repassar via Bluetooth/pen drive.'],
      ['3 · Validação local', 'Qualquer bloco adulterado enviado por um atacante falha no SHA-256 e é descartado na hora.'],
    ],
    tech: 'Content Security Policy (CSP) travada · build reproduzível com hash SHA-256',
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
      <text x="446" y="57" text-anchor="middle" fill="#6ef2b0" font-size="9.5" font-family="monospace">file:// · PWA</text>
    </svg>`,
  },
  {
    id: 'perder-celular',
    tag: 'Recuperação',
    title: 'E se eu perder ou quebrar o celular?',
    badge: '9 palavras',
    steps: [
      ['1 · Protegido por PIN', 'No aparelho, a frase secreta fica cifrada com AES-GCM 256 derivada da sua senha.'],
      ['2 · Frase no papel', 'Em outro aparelho, você digita suas 9 palavras e a carteira recalcula todas as chaves matematicamente.'],
      ['3 · Regra de ouro', 'Sincronize a cadeia antes de gastar na carteira restaurada para nunca repetir uma chave já usada.'],
    ],
    tech: 'PBKDF2-SHA256 (310k iterações) + AES-GCM 256 · derivação determinística',
    svg: `<svg viewBox="0 0 520 90" xmlns="http://www.w3.org/2000/svg" fill="none">
      <rect x="14" y="20" width="132" height="48" rx="10" fill="#0d111a" stroke="#ffb547" stroke-opacity=".6"/>
      <text x="80" y="42" text-anchor="middle" fill="#eef0f6" font-size="11" font-family="sans-serif">Papel (9 palavras)</text>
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
      ['1 · Chegada imediata', 'Quando alguém paga (internet, QR ou som), a assinatura W-OTS+ é validada na hora e entra na fila (mempool).'],
      ['2 · Gravação no cubo', 'A confirmação definitiva acontece quando qualquer aparelho da rede encontra o próximo bloco incluindo essa transação.'],
      ['3 · Maturação', 'Moedas recém-mineradas esperam 10 blocos para poderem ser gastas, evitando conflitos em disputas de cadeia.'],
    ],
    tech: 'Mempool local · inclusão em bloco PoW · maturação de coinbase = 10 blocos',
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
      ['3 · Lançamento justo', 'A rede de teste (teste-1) não tem valor e será zerada no lançamento oficial com data pública.'],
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

function scenarioCard(item, open = false) {
  return h('details', { class: 'guide-scenario', open },
    h('summary', { class: 'guide-scenario-head' },
      h('div', { class: 'guide-scenario-title' },
        h('span', { class: 'guide-tag' }, item.tag),
        h('strong', {}, item.title)),
      chip(item.badge, 'cyan')),
    h('div', { class: 'guide-scenario-body' },
      diagram(item.svg, item.title),
      h('div', { class: 'guide-steps' },
        ...item.steps.map(([label, desc]) =>
          h('div', { class: 'guide-step' }, h('b', {}, label), h('span', {}, desc)))),
      h('p', { class: 'guide-tech' }, item.tech)));
}

export function guideView({ publicMode = false } = {}) {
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
  }, 'Abrir carteira') : null;

  root.append(
    h('header', { class: 'guide-hero' },
      h('div', { class: 'guide-mark', html: logoSVG(44) }),
      h('h1', { class: 'guide-title' }, 'Como o Blokun funciona'),
      h('p', { class: 'guide-lead' }, 'Mapa visual do protocolo: dinheiro em matemática pura, protegido contra computação quântica e pronto para operar com ou sem internet.'),
      h('nav', { class: 'guide-nav', 'aria-label': 'Seções do guia' },
        ...[
          ['ideia', 'Ideia'],
          ['mineracao', 'Cubos e Mineração'],
          ['quantico', 'Blokun vs Bitcoin'],
          ['caminhos', '4 Caminhos'],
          ['cenarios', 'E se acontecer…?'],
        ].map(([id, label]) => h('button', { type: 'button', class: 'pill-b', onclick: () => jump(id) }, label))),
      openWallet),

    h('section', { id: 'guide-ideia', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, '01 · IDEOLOGIA'),
        h('h2', {}, 'Dinheiro reduzido a um único arquivo')),
      diagram(SVG_IDEOLOGY, 'Arquivo único blokun.html conectando celulares, notebooks e rádio sem servidores centrais'),
      h('div', { class: 'guide-grid-3' },
        h('div', { class: 'guide-card' }, h('b', {}, 'Zero servidor central'), h('p', {}, 'O app inteiro roda dentro do seu aparelho. Não existe empresa, banco ou login.')),
        h('div', { class: 'guide-card' }, h('b', {}, 'Validado por você'), h('p', {}, 'Seu celular confere cada bloco e cada assinatura sozinho, sem confiar em terceiros.')),
        h('div', { class: 'guide-card' }, h('b', {}, 'Imortal e portável'), h('p', {}, 'Se um site cair, qualquer pessoa repassa o arquivo blokun.html por Bluetooth ou pen drive.')))),

    h('section', { id: 'guide-mineracao', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, '02 · CUBOS E EMISSÃO'),
        h('h2', {}, 'Como nasce cada BLUN')),
      diagram(SVG_MINING, 'Sequência de cubos encadeados com recompensa de 50 BLUN, halving a cada 210 mil blocos e ajuste LWMA'),
      h('div', { class: 'guide-metrics' },
        h('div', {}, h('b', {}, '21.000.000'), h('span', {}, 'Teto absoluto em BLUN')),
        h('div', {}, h('b', {}, '50 BLUN'), h('span', {}, 'Recompensa inicial por cubo')),
        h('div', {}, h('b', {}, 'LWMA 60'), h('span', {}, 'Dificuldade se adapta a cada bloco')),
        h('div', {}, h('b', {}, '10 blocos'), h('span', {}, 'Maturação antes de gastar'))),
      h('p', { class: 'guide-note' }, 'A rede emite um bolo fixo por dia dividido entre quem está minerando. Com poucas pessoas, quem minera recebe uma fatia maior; quando mais gente entra, a dificuldade sobe automaticamente. Na Fase 3, a prova de trabalho migra para Argon2id para que celulares e PCs comuns compitam de forma justa.'),
      h('p', { class: 'guide-tech' }, 'SHA-256 PoW (→ Argon2id Fase 3) · Halving a cada 210.000 blocos · 1 BLUN = 100.000.000 fótons')),

    h('section', { id: 'guide-quantico', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, '03 · PROVA PÓS-QUÂNTICA'),
        h('h2', {}, 'Por que o Blokun resiste à computação quântica')),
      diagram(SVG_QUANTUM, 'Comparação entre ECDSA do Bitcoin vulnerável ao algoritmo de Shor e W-OTS+ do Blokun baseado em hash de uso único'),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, 'Onde o Blokun avança sobre o Bitcoin'), h('p', {}, 'O Bitcoin usa assinaturas de curva elíptica (ECDSA), que um computador quântico suficientemente grande pode quebrar com o algoritmo de Shor. O Blokun usa W-OTS+, baseado apenas em hashes SHA-256 de uso único.')),
        h('div', { class: 'guide-card' }, h('b', {}, 'Transparência técnica'), h('p', {}, 'Cada chave assina uma única vez e é descartada — o troco vai automaticamente para um endereço novo. O Blokun supera o Bitcoin em resistência pós-quântica e autonomia offline; já a força contra ataques de 51% cresce conforme mais pessoas mineram.'))),
      h('p', { class: 'guide-tech' }, 'Assinaturas Winternitz W-OTS+ (304 bytes) · zero curva elíptica nas moedas · verificação pura em SHA-256')),

    h('section', { id: 'guide-caminhos', class: 'panel guide-section' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, '04 · TRANSPORTE'),
        h('h2', {}, '4 caminhos para enviar e sincronizar')),
      diagram(SVG_CHANNELS, 'Uma carteira conectando-se por Internet Nostr, Luz QR, Som 17-FSK e Rádio externo'),
      h('div', { class: 'guide-grid-2' },
        h('div', { class: 'guide-card' }, h('b', {}, 'Internet opcional (Nostr)'), h('p', {}, 'Sincroniza blocos e pagamentos por relays públicos quando há rede — desligável com 1 toque.')),
        h('div', { class: 'guide-card' }, h('b', {}, 'Luz (QR animado)'), h('p', {}, 'Transfere pagamentos e blocos de tela para câmera, 100% em modo avião.')),
        h('div', { class: 'guide-card' }, h('b', {}, 'Som (Modem 17-FSK)'), h('p', {}, 'Converte bytes em ondas sonoras para passar entre celulares, gravador ou fita K7.')),
        h('div', { class: 'guide-card' }, h('b', {}, 'Rádio externo'), h('p', {}, 'Troca pacotes por áudio em rádio HT/LoRa ou por arquivos .blokun entre estações.')))),

    h('section', { id: 'guide-cenarios', class: 'guide-section guide-scenarios' },
      h('div', { class: 'guide-head' },
        h('span', { class: 'guide-kicker' }, '05 · MAPA DE CENÁRIOS'),
        h('h2', {}, 'E se acontecer…?'),
        h('p', { class: 'whisper' }, 'Toque em cada cenário para abrir o fluxograma visual.')),
      ...SCENARIOS.map((item, idx) => scenarioCard(item, idx === 0))),

    h('footer', { class: 'guide-foot' },
      h('p', { class: 'whisper' }, 'Rede atual: teste-1 (moedas de teste sem valor). O código-fonte completo e as especificações técnicas estão abertos no GitHub para auditoria pública.'),
      openWallet ? h('button', {
        type: 'button',
        class: 'link',
        onclick: () => {
          history.replaceState(null, '', location.pathname + location.search);
          location.reload();
        },
      }, 'Ir para a carteira') : null)
  );

  return root;
}

export function guideTab() {
  return guideView({ publicMode: false });
}
