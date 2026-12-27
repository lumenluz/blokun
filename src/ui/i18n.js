import { translations } from './language-catalog.js';
import { guideTranslations } from './guide-catalog.js';
import { zhHansTranslations } from './language-catalog-zh.js';

export const DEFAULT_LANGUAGE = 'pt-BR';
export const LANGUAGE_KEY = 'blokun.language';
export const LANGUAGES = Object.freeze([
  { code: 'pt-BR', name: 'Português', flag: '🇧🇷' },
  { code: 'en', name: 'English', flag: '🇬🇧' },
  { code: 'es', name: 'Español', flag: '🇪🇸' },
  { code: 'zh-Hans', name: '简体中文', flag: '🇸🇬' },
].map(Object.freeze));

export function supportedLanguage(code) {
  return LANGUAGES.some(language => language.code === code);
}

// Idiomas do aparelho, em ordem de preferência. Fora de uma página (testes, nó) não há aparelho para consultar.
const deviceLanguages = () => globalThis.document ? globalThis.navigator?.languages : undefined;

// Vale a escolha salva; sem ela, o primeiro idioma do aparelho que temos; se não temos nenhum, inglês.
export function readLanguage(store, device = deviceLanguages()) {
  try {
    const code = (store ?? globalThis.localStorage)?.getItem(LANGUAGE_KEY);
    if (supportedLanguage(code)) return code;
  } catch { /* armazenamento indisponível */ }
  if (!device?.length) return DEFAULT_LANGUAGE;
  for (const tag of device) {
    const base = String(tag).toLowerCase().split('-')[0];
    const match = LANGUAGES.find(({ code }) => code.toLowerCase().split('-')[0] === base);
    if (match) return match.code;
  }
  return 'en';
}

let activeLanguage = readLanguage();

export function language() { return activeLanguage; }

export function setLanguage(code, store) {
  if (!supportedLanguage(code)) return false;
  activeLanguage = code;
  try { (store ?? globalThis.localStorage)?.setItem(LANGUAGE_KEY, code); } catch { /* preferência só nesta sessão */ }
  return true;
}

export function applyDocumentLanguage(doc = document) {
  doc.documentElement.lang = activeLanguage;
  doc.title = t('Blokun · dinheiro pós-quântico');
  doc.querySelector('meta[name="description"]')?.setAttribute('content',
    t('Blokun — blockchain pós-quântica. Assinaturas por hash, mineração no navegador e cadeia pública conferida em cada aparelho.'));
}

const zhHans = new Map(zhHansTranslations);
const catalog = new Map([...translations, ...guideTranslations].map(([source, en, es]) => [source, { en, es, 'zh-Hans': zhHans.get(source) ?? en }]));
const placeholder = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

// Interpola somente para exibição. Os valores nunca são interpretados como HTML.
export function messageParts(source, values = {}) {
  const text = catalog.get(source)?.[activeLanguage] ?? source;
  return text.split(placeholder).map((part, index) =>
    index % 2 ? (Object.hasOwn(values, part) ? values[part] : '{' + part + '}') : part);
}

export function t(source, values) {
  return messageParts(source, values).join('');
}
