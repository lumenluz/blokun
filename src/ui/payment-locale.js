import { fmtLMN, parseLMN } from '../core/params.js';
import { DEFAULT_LANGUAGE, language, t } from './i18n.js';

const LOCALE_NUMBER = { en: '.', es: ',', 'zh-Hans': '.' };

export function paymentPlaceholder(code = language()) {
  return '0' + (LOCALE_NUMBER[code] ?? ',') + '00';
}

export function parsePaymentInput(input, { internet = false, code = language() } = {}) {
  const text = String(input).trim();
  // Preserva os formatos que os fluxos em português já aceitavam.
  if (code === DEFAULT_LANGUAGE && !internet) return parseLMN(text);
  const valid = LOCALE_NUMBER[code] === '.' ? /^\d+(?:\.\d{1,8})?$/ : code === 'es' ? /^\d+(?:,\d{1,8})?$/ : /^\d+(?:[,.]\d{1,8})?$/;
  if (!valid.test(text)) throw new Error(t('Confira o valor.'));
  return parseLMN(text.replace('.', ','));
}

export function formatPaymentAmount(value, decimals = 8, code = language()) {
  const original = fmtLMN(value, decimals);
  if (code === DEFAULT_LANGUAGE) return original;
  const [whole, fraction] = original.replaceAll('.', '').split(',');
  const negative = whole.startsWith('−');
  const integer = BigInt(negative ? whole.slice(1) : whole);
  const grouped = integer.toLocaleString(code);
  const separator = LOCALE_NUMBER[code] ?? ',';
  return (negative ? '−' : '') + grouped + (fraction ? separator + fraction : '');
}

export function formatPaymentInput(value, code = language()) {
  const [whole, fraction] = fmtLMN(value).replaceAll('.', '').split(',');
  return fraction ? whole + (LOCALE_NUMBER[code] ?? ',') + fraction : whole;
}
