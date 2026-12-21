import { t } from './i18n.js';
// Blokun — micro-helpers de DOM (sem framework).

/** h('div', { class: 'x', onclick }, ...filhos) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  appendAll(el, children);
  return el;
}

function appendAll(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function svgIcon(name, size = 20) {
  const paths = {
    wallet: '<circle cx="12" cy="12" r="3.2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" opacity=".7"/>',
    send: '<path d="M4 12h12M12 6l6 6-6 6"/><path d="M20 5v14" opacity=".5"/>',
    receive: '<path d="M20 12H8M12 6l-6 6 6 6"/><path d="M4 5v14" opacity=".5"/>',
    mine: '<circle cx="12" cy="12" r="2.6" fill="currentColor"/><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/>',
    audit: '<rect x="8" y="2" width="8" height="5" rx="1.5"/><rect x="8" y="9.5" width="8" height="5" rx="1.5"/><rect x="8" y="17" width="8" height="5" rx="1.5"/><path d="M12 7v2.5M12 14.5V17"/>',
    sound: '<path d="M3 12h2l2-5 3 10 3-14 3 14 2-5h3"/>',
    light: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h3v3H8zM13 13h3v3h-3zM13 8h3M8 16h3"/>',
    text: '<path d="M5 6h14M5 12h14M5 18h9"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 14l2 2 4-4"/>',
    play: '<path d="M7 5l12 7-12 7z" fill="currentColor"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4h12"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    plane: '<path d="M10 3l2 0 2 7 7 3v2l-7-1-1 5 3 2v1l-4-1-4 1v-1l3-2-1-5-7 1v-2l7-3z"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M3 3l18 18M10.6 5.1 12 5c6 0 10 7 10 7a21 21 0 0 1-3.2 3.6M6.2 6.2A22 22 0 0 0 2 12s4 7 10 7c1.8 0 3.4-.6 4.9-1.5"/>',
    upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    star: '<path d="M12 2v6M12 16v6M2 12h6M16 12h6"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    chain: '<rect x="8" y="2" width="8" height="6" rx="1.5"/><rect x="8" y="16" width="8" height="6" rx="1.5"/><path d="M12 8v8"/>',
    vault: '<rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="12.5" r="3.5"/><path d="M12 9v1M12 15v1M8.5 12.5h1M14.5 12.5h1"/>',
  };
  const span = document.createElement('span');
  span.className = 'ico';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
  return span;
}

let toastHost;
export function toast(msg, kind = 'info', ms = 3800) {
  if (!toastHost) { toastHost = h('div', { class: 'toasts' }); document.body.append(toastHost); }
  const t = h('div', { class: `toast ${kind}` }, svgIcon(kind === 'ok' ? 'check' : kind === 'err' ? 'alert' : 'shield', 18), h('span', {}, msg));
  toastHost.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

export async function copyText(text, { notify = true } = {}) {
  let copied;
  try { await navigator.clipboard.writeText(text); copied = true; }
  catch {
    const ta = h('textarea', {}, text); document.body.append(ta); ta.select();
    try { copied = document.execCommand('copy'); }
    catch { copied = false; }
    finally { ta.remove(); }
  }
  if (notify) toast(copied ? t('Copiado') : t('Não foi possível copiar'), copied ? 'ok' : 'err', copied ? 1500 : 3800);
  return copied;
}

export function downloadBlob(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

export function fmtLMN(v) { return `${v.toLocaleString('pt-BR')} BLUN`; }

export function fmtTime(t) {
  return new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function fmtDuration(s) {
  if (!isFinite(s)) return '—';
  if (s < 1) return '< 1 s';
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

/** Grupo de "chips" de escolha. */
export function chips(options, value, onChange) {
  const wrap = h('div', { class: 'chips' });
  const render = (v) => {
    wrap.replaceChildren(...options.map((o) => h('button', {
      class: `chip ${o.value === v ? 'on' : ''}`,
      onclick: () => { render(o.value); onChange(o.value); },
    }, o.icon ? svgIcon(o.icon, 16) : null, o.label)));
  };
  render(value);
  return wrap;
}

export function card(title, sub, ...children) {
  return h('section', { class: 'card' },
    title ? h('header', { class: 'card-h' }, h('h3', {}, title), sub ? h('p', {}, sub) : null) : null,
    ...children);
}
