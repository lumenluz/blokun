import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translations } from '../src/ui/language-catalog.js';
import { guideTranslations } from '../src/ui/guide-catalog.js';
import { zhHansTranslations } from '../src/ui/language-catalog-zh.js';
import { LANGUAGE_KEY, LANGUAGES, language, messageParts, readLanguage, setLanguage, t } from '../src/ui/i18n.js';
import { formatPaymentAmount, formatPaymentInput, parsePaymentInput } from '../src/ui/payment-locale.js';
import { addressToText } from '../src/core/address.js';
import { toHex } from '../src/core/bytes.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { COIN, parseLMN } from '../src/core/params.js';
import { phraseToSeed, seedToPhrase, WORD_COUNT } from '../src/core/seed.js';
import { decodeTx } from '../src/core/tx.js';

const keys = new Set();
const fields = source => [...source.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map(match => match[1]).sort();
for (const [source, ...variants] of [...translations, ...guideTranslations]) {
  assert.ok(!keys.has(source), 'Chave repetida: ' + source);
  keys.add(source);
  assert.equal(variants.length, 2, 'Inglês e espanhol: ' + source);
  for (const variant of variants) {
    assert.ok(variant.trim());
    assert.deepEqual(fields(variant), fields(source), 'Marcadores de ' + source);
  }
}

const zhKeys = new Set();
for (const [source, text] of zhHansTranslations) {
  assert.ok(keys.has(source), 'zh-Hans: chave inexistente no app: ' + source);
  assert.ok(!zhKeys.has(source), 'zh-Hans: chave repetida: ' + source);
  zhKeys.add(source);
  assert.ok(text.trim(), 'zh-Hans vazio: ' + source);
  assert.deepEqual(fields(text), fields(source), 'zh-Hans: marcadores de ' + source);
  for (const token of source.match(/\bBLUN\b|W-OTS\+/g) ?? []) assert.ok(text.includes(token), 'zh-Hans: ' + token + ' em ' + source);
}
assert.equal(zhKeys.size, keys.size, 'zh-Hans precisa cobrir todo o catálogo');
assert.ok(LANGUAGES.some(({ code }) => code === 'zh-Hans'));

const draft = JSON.parse(readFileSync(new URL('../docs/localizacao/lote-2-rascunho.json', import.meta.url), 'utf8'));
const draftCodes = draft.languages.map(({ code }) => code);
assert.equal(new Set(draftCodes).size, draftCodes.length);
assert.deepEqual(draft.languages.filter(({ dir }) => dir === 'rtl').map(({ code }) => code), ['ar', 'ur']);
for (const code of draftCodes) assert.equal(setLanguage(code), false, 'Rascunho ainda indisponível no seletor: ' + code);
const draftKeys = new Set();
for (const { source, translations: variants } of draft.messages) {
  assert.ok(keys.has(source), 'O texto em português precisa existir no app: ' + source);
  assert.ok(!draftKeys.has(source), 'Texto duplicado no rascunho: ' + source);
  draftKeys.add(source);
  assert.deepEqual(Object.keys(variants).sort(), [...draftCodes].sort());
  for (const [code, text] of Object.entries(variants)) {
    assert.ok(text.trim(), code + ': ' + source);
    assert.deepEqual(fields(text), fields(source), code + ': ' + source);
    assert.doesNotMatch(text, /[\u202a-\u202e\u2066-\u2069]/u, 'Controle bidirecional deve ficar na interface: ' + code);
    for (const token of source.match(/\bBLUN\b|W-OTS\+/g) ?? []) assert.ok(text.includes(token), code + ': ' + token);
  }
}

const store = new Map([['blokun.keys.test', 'fixture']]);
const storage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
assert.equal(readLanguage(storage), 'pt-BR');
assert.equal(setLanguage('xx', storage), false);
assert.equal(setLanguage('en', storage), true);
assert.equal(language(), 'en');
assert.deepEqual([...store], [['blokun.keys.test', 'fixture'], [LANGUAGE_KEY, 'en']]);
assert.equal(t('Enviar {amount} BLUN', { amount: '1.23' }), 'Send 1.23 BLUN');
assert.deepEqual(messageParts('Palavra {word}', { word: 4 }), ['Word ', 4, '']);
assert.equal(t('frase sem tradução'), 'frase sem tradução');
assert.equal(setLanguage('es', { setItem() { throw Error('offline'); } }), true);
assert.equal(readLanguage({ getItem() { throw Error('offline'); } }), 'pt-BR');
// Sem escolha salva, vale o idioma do aparelho. Idioma que ainda não temos cai no inglês.
const vazio = { getItem: () => null };
for (const [aparelho, esperado] of [
  [['pt-BR', 'en-US'], 'pt-BR'], [['pt-PT'], 'pt-BR'], [['en-US', 'pt-BR'], 'en'], [['es-MX'], 'es'],
  [['zh-CN'], 'zh-Hans'], [['zh-Hans-SG'], 'zh-Hans'], [['fr-FR', 'es-ES'], 'es'], [['de-DE'], 'en'],
  [['ptx', 'x'], 'en'], [[], 'pt-BR'], [undefined, 'pt-BR'],
]) assert.equal(readLanguage(vazio, aparelho), esperado, 'idioma do aparelho ' + aparelho);
assert.equal(readLanguage({ getItem: () => 'pt-BR' }, ['en-US']), 'pt-BR', 'a escolha salva vale mais que o aparelho');
assert.equal(readLanguage({ getItem: () => 'klingon' }, ['en-US']), 'en', 'escolha inválida é ignorada');

const seed = Uint8Array.from({ length: 32 }, (_, index) => index);
const legacyPhrase = await seedToPhrase(seed);
assert.equal(legacyPhrase.split(' ').length, WORD_COUNT);
const fixture = new KeyWallet(memoryKeyStore());
await fixture.restore(legacyPhrase);
const canonicalAddress = await addressToText(await fixture.minerAddress());
const canonicalMaster = toHex(fixture.master);
const value = 123_456_789;
const inputs = { 'pt-BR': '1,23456789', en: '1.23456789', es: '1,23456789', 'zh-Hans': '1.23456789' };
const from = '11'.repeat(32);
const recipient = Uint8Array.from({ length: 32 }, () => 29);
const fee = 10_000;
const funding = {
  height: 5, net: { coinbaseMaturity: 1 }, mempool: new Map(),
  allOutputs: new Map(), utxo: new Map(),
  _mempoolSpent: () => new Set(),
};
let referencePayment;
for (const { code } of LANGUAGES) {
  setLanguage(code, storage);
  const wallet = new KeyWallet(memoryKeyStore());
  await wallet.restore(legacyPhrase);
  assert.equal(wallet.phrase, legacyPhrase);
  assert.equal(toHex(wallet.master), canonicalMaster);
  const fundingAddress = await wallet.minerAddress();
  assert.equal(await addressToText(fundingAddress), canonicalAddress);
  assert.deepEqual(await phraseToSeed(wallet.phrase), seed);
  assert.equal(await seedToPhrase(seed), legacyPhrase);
  assert.equal(parsePaymentInput(inputs[code]), value);
  assert.equal(parsePaymentInput(inputs[code], { internet: true }), value);
  assert.equal(formatPaymentAmount(value), inputs[code]);
  assert.equal(formatPaymentInput(123_456_789_012), code === 'en' || code === 'zh-Hans' ? '1234.56789012' : '1234,56789012');
  assert.equal(parsePaymentInput(formatPaymentInput(123_456_789_012)), 123_456_789_012);
  assert.throws(() => parsePaymentInput('1,234.56789', { internet: true }));
  assert.throws(() => parsePaymentInput('0.123456789', { internet: true }));
  // Cada iteração restaura uma cópia isolada da mesma carteira. O UTXO é só um dado de teste.
  funding.utxo.set(from + ':0', { addrHex: toHex(fundingAddress), height: 1, value: 5 * COIN });
  const amount = parsePaymentInput(inputs[code], { internet: true });
  assert.equal(wallet.balance(funding).spendable, 5 * COIN);
  const payment = await wallet.pay(funding, recipient, amount, fee, { channel: 'internet' });
  const { tx } = decodeTx(payment.bytes);
  assert.deepEqual(tx.outputs[0].addr, recipient);
  assert.equal(tx.outputs[0].value, value);
  assert.equal(tx.outputs[1].value, 5 * COIN - value - fee);
  if (referencePayment) assert.deepEqual(payment, referencePayment);
  else referencePayment = payment;
}
assert.equal(parsePaymentInput('1.250,50', { code: 'pt-BR' }), parseLMN('1.250,50'));
assert.equal(parsePaymentInput('1.25', { code: 'pt-BR', internet: true }), 125_000_000);
assert.throws(() => parsePaymentInput('1,25', { code: 'en' }));
assert.throws(() => parsePaymentInput('1.25', { code: 'es' }));
assert.throws(() => parsePaymentInput('1,25', { code: 'zh-Hans' }));
setLanguage('zh-Hans', storage);
assert.equal(t('Enviar {amount} BLUN', { amount: '1.23' }), '发送 1.23 BLUN');
assert.equal(t('frase sem tradução'), 'frase sem tradução');
console.log('✓ Idiomas: catálogos, preferência isolada, recuperação e valores exatos nos fluxos online/offline');
