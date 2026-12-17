// Blokun — mercado P2P: formato, validação e ordenação das ofertas.
//
// O Blokun não intermedia nada. Uma oferta é só um anúncio público assinado (evento Nostr
// "substituível com parâmetro", NIP-33), com prazo de validade (NIP-40). Quem compra e quem vende
// combinam o pagamento entre si; o BLUN vai de carteira para carteira pela rede normal.
// Tudo o que chega de fora é conferido aqui: assinatura, campos, limites e prazo.
// Nenhum texto vindo da rede vira link livre: contato só como @usuário do Telegram/X ou e-mail.

export const KIND_OFERTA = 30747;
export const TAG_MERCADO = 'blokun-1-mercado';
export const VALIDADE_S = 7 * 24 * 3600;        // uma oferta vale no máximo 7 dias
export const MAX_ATIVAS_POR_AUTOR = 3;
export const MAX_OFERTAS = 300;
export const MOEDAS = Object.freeze(['BRL', 'USD', 'EUR', 'USDT', 'BTC']);
const CASAS_PRECO = { BRL: 2, USD: 2, EUR: 2, USDT: 4, BTC: 8 };
const MAX_BLUN = 21_000_000n * 100_000_000n;
const LIMITE = { pagamento: 60, nota: 140, contato: 64 };

const DEC = /^(\d{1,12})(?:[.,](\d{1,8}))?$/;

/** "12,5" → 1250000000n com `casas` decimais; null se inválido ou com casas demais. */
export function parseDecimal(text, casas) {
  const m = DEC.exec(String(text ?? '').trim());
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > casas) return null;
  return BigInt(m[1]) * 10n ** BigInt(casas) + BigInt((frac + '0'.repeat(casas)).slice(0, casas) || '0');
}

/** 1250000000n, 8 → "12.5" (texto canônico, sem zeros à direita). */
export function formatDecimal(value, casas) {
  const base = 10n ** BigInt(casas);
  const inteiro = value / base, frac = (value % base).toString().padStart(casas, '0').replace(/0+$/, '');
  return frac ? `${inteiro}.${frac}` : `${inteiro}`;
}

const HANDLE = { telegram: /^[A-Za-z][A-Za-z0-9_]{4,31}$/, x: /^[A-Za-z0-9_]{1,15}$/ };
const EMAIL = /^[A-Za-z0-9._%+-]{1,48}@[A-Za-z0-9-]{1,40}(?:\.[A-Za-z0-9-]{1,40}){1,4}$/;

/** Contato normalizado. Aceita "@fulano", "t.me/fulano", "x.com/fulano" ou e-mail. */
export function normalizarContato(tipo, valor) {
  let v = String(valor ?? '').trim();
  if (tipo === 'telegram') v = v.replace(/^https?:\/\//i, '').replace(/^(t\.me|telegram\.me)\//i, '').replace(/^@/, '');
  if (tipo === 'x') v = v.replace(/^https?:\/\//i, '').replace(/^(www\.)?(x|twitter)\.com\//i, '').replace(/^@/, '');
  if (tipo === 'email') v = v.toLowerCase();
  if ((tipo === 'telegram' || tipo === 'x') && HANDLE[tipo].test(v)) return { tipo, valor: v };
  if (tipo === 'email' && EMAIL.test(v)) return { tipo, valor: v };
  return null;
}

/** Endereço clicável montado por nós (nunca um link vindo da rede). */
export function linkContato({ tipo, valor }) {
  if (tipo === 'telegram') return `https://t.me/${valor}`;
  if (tipo === 'x') return `https://x.com/${valor}`;
  return `mailto:${valor}`;
}

const texto = (v, max) => {
  if (typeof v !== 'string') return null;
  // Sem caracteres de controle nem de direção invisível (evita textos que se disfarçam).
  const limpo = v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return limpo.length <= max ? limpo : null;
};

/**
 * Confere os campos de um formulário e devolve o conteúdo da oferta, ou { erro } em português
 * (a tela traduz). Valores voltam em texto canônico com ponto decimal.
 */
export function montarOferta(f) {
  const lado = f.lado === 'vender' || f.lado === 'comprar' ? f.lado : null;
  if (!lado) return { erro: 'Escolha comprar ou vender.' };
  const moeda = MOEDAS.includes(f.moeda) ? f.moeda : null;
  if (!moeda) return { erro: 'Escolha a moeda do preço.' };
  const preco = parseDecimal(f.preco, CASAS_PRECO[moeda]);
  if (!preco || preco <= 0n) return { erro: 'Preço inválido.' };
  const min = parseDecimal(f.min, 8), max = parseDecimal(f.max, 8);
  if (!min || min <= 0n || !max || max <= 0n) return { erro: 'Informe a quantidade mínima e a máxima de BLUN.' };
  if (min > max) return { erro: 'A quantidade mínima não pode passar da máxima.' };
  if (max > MAX_BLUN) return { erro: 'Quantidade acima do total de BLUN que existirá.' };
  const pagamento = texto(f.pagamento ?? '', LIMITE.pagamento);
  if (!pagamento) return { erro: 'Diga como aceita o pagamento (até 60 letras).' };
  const contato = normalizarContato(f.contatoTipo, f.contato);
  if (!contato) return { erro: 'Contato inválido. Use @usuário do Telegram ou do X, ou um e-mail.' };
  const nota = texto(f.nota ?? '', LIMITE.nota);
  if (nota === null) return { erro: 'Observação longa demais (até 140 letras).' };
  return { oferta: { v: 1, lado, moeda, preco: formatDecimal(preco, CASAS_PRECO[moeda]), min: formatDecimal(min, 8), max: formatDecimal(max, 8), pagamento, contato, nota } };
}

/** Etiquetas do evento: identificador, mercado, validade e lado (para filtrar nos relays). */
export function etiquetas(id, lado, agora) {
  return [['d', id], ['t', TAG_MERCADO], ['expiration', String(agora + VALIDADE_S)], ['lado', lado]];
}

const tag = (ev, k) => ev.tags.find((x) => Array.isArray(x) && x[0] === k)?.[1];

/**
 * Lê um evento já com a assinatura conferida. Devolve a oferta, { cancelada } ou null (descartar).
 */
export function lerEvento(ev, agora) {
  if (!ev || ev.kind !== KIND_OFERTA || !Array.isArray(ev.tags) || typeof ev.content !== 'string') return null;
  if (tag(ev, 't') !== TAG_MERCADO) return null;
  if (!Number.isSafeInteger(ev.created_at) || ev.created_at > agora + 600) return null;
  if (typeof ev.pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(ev.pubkey)) return null;
  const d = tag(ev, 'd');
  if (typeof d !== 'string' || !/^[a-z0-9]{8,32}$/.test(d)) return null;
  const exp = Number(tag(ev, 'expiration'));
  if (!Number.isSafeInteger(exp) || exp <= agora || exp > ev.created_at + VALIDADE_S + 60) return null;
  if (ev.content.length > 1200) return null;
  let c;
  try { c = JSON.parse(ev.content); } catch { return null; }
  if (!c || typeof c !== 'object' || c.v !== 1) return null;
  const base = { id: d, autor: ev.pubkey, criada: ev.created_at, expira: exp };
  if (c.status === 'cancelada') return { ...base, cancelada: true };
  const conf = montarOferta({ lado: c.lado, moeda: c.moeda, preco: c.preco, min: c.min, max: c.max, pagamento: c.pagamento, contatoTipo: c.contato?.tipo, contato: c.contato?.valor, nota: c.nota ?? '' });
  if (conf.erro) return null;
  // O texto canônico tem de ser exatamente o publicado (sem variações que confundam a leitura).
  const o = conf.oferta;
  if (o.lado !== tag(ev, 'lado') || o.preco !== c.preco || o.min !== c.min || o.max !== c.max) return null;
  return { ...base, ...o };
}

/**
 * Junta eventos de vários relays: a versão mais nova de cada (autor, id), sem canceladas nem
 * vencidas, no máximo 3 ativas por autor (as mais novas).
 */
export function consolidar(lidas) {
  const ultima = new Map();
  for (const o of lidas) {
    if (!o) continue;
    const k = `${o.autor}:${o.id}`;
    const ant = ultima.get(k);
    if (!ant || o.criada > ant.criada) ultima.set(k, o);
  }
  const porAutor = new Map();
  const ativas = [];
  for (const o of [...ultima.values()].filter((x) => !x.cancelada).sort((a, b) => b.criada - a.criada)) {
    const n = porAutor.get(o.autor) ?? 0;
    if (n >= MAX_ATIVAS_POR_AUTOR) continue;
    porAutor.set(o.autor, n + 1);
    ativas.push(o);
    if (ativas.length >= MAX_OFERTAS) break;
  }
  return ativas;
}

/** Ofertas de um lado e moeda na ordem que interessa: venda mais barata, compra mais cara. */
export function livro(ofertas, lado, moeda) {
  const casas = CASAS_PRECO[moeda];
  const v = (o) => parseDecimal(o.preco, casas);
  return ofertas.filter((o) => o.lado === lado && o.moeda === moeda)
    .sort((a, b) => (lado === 'vender' ? (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) : (v(a) > v(b) ? -1 : v(a) < v(b) ? 1 : 0)) || b.criada - a.criada);
}

export function casasPreco(moeda) { return CASAS_PRECO[moeda]; }
