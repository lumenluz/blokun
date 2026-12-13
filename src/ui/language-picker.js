import { h, svgIcon } from './dom.js';
import { LANGUAGES, language, t, setLanguage, applyDocumentLanguage } from './i18n.js';

export function languagePicker(onChange) {
  const button = h('button', { class: 'language-button', type: 'button', 'aria-expanded': 'false',
    'aria-label': t('Escolher idioma'), title: t('Escolher idioma') }, svgIcon('globe', 20));
  const panel = h('div', { class: 'language-options', role: 'group', 'aria-label': t('Idioma'), hidden: true },
    LANGUAGES.map(option => h('button', {
      type: 'button', lang: option.code, 'aria-pressed': String(option.code === language()),
      onclick() {
        if (option.code !== language() && setLanguage(option.code)) {
          applyDocumentLanguage();
          onChange();
        } else {
          close();
        }
      },
    }, h('span', { 'aria-hidden': 'true' }, option.flag), option.name)));
  const host = h('div', { class: 'language-picker' }, button, panel);

  function close() {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.focus();
  }
  button.onclick = () => {
    if (!panel.hidden) { close(); return; }
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    panel.querySelector('button[aria-pressed="true"]').focus();
  };
  host.onkeydown = event => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); event.stopPropagation(); close(); }
  };
  host.onfocusout = event => {
    if (!host.contains(event.relatedTarget)) {
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
  };
  return host;
}
