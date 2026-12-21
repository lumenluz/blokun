// The version file is small and stays outside the service worker cache.
const CHECK_INTERVAL = 5 * 60 * 1000;
const WAKE_INTERVAL = 30_000;
const BUILD = /^[a-f0-9]{16}$/;
const UPDATE_PARAM = 'blokun-update';

export function watchRelease({ canApply, onAvailable }) {
  const current = document.querySelector('meta[name="blokun-build"]')?.content;
  if (!/^https?:$/.test(location.protocol) || !BUILD.test(current ?? '')) return null;

  const initialUrl = new URL(location.href);
  const attempted = initialUrl.searchParams.get(UPDATE_PARAM);
  if (attempted) {
    initialUrl.searchParams.delete(UPDATE_PARAM);
    history.replaceState(history.state, '', initialUrl);
  }

  let pending = null;
  let checking = null;
  let recheck = null;
  let navigating = false;
  let checkedAt = -Infinity;
  let checked = false;
  const available = build => {
    if (pending === build) return;
    pending = build;
    onAvailable(!!build);
  };

  async function request(url, read) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!response.ok || response.redirected) throw new Error('Versão indisponível');
      return await read(response);
    } finally { clearTimeout(timeout); }
  }

  async function readVersion() {
    const versionUrl = new URL('version.json', document.baseURI);
    versionUrl.searchParams.set('t', String(Math.floor(Date.now() / WAKE_INTERVAL)));
    const { build } = await request(versionUrl, response => response.json());
    if (typeof build !== 'string' || !BUILD.test(build)) throw new Error('Versão inválida');
    available(build === current ? null : build);
  }

  async function apply(force) {
    if (!pending || (pending === attempted && !force) || !canApply()) return;
    const destination = new URL(location.href);
    destination.hash = '';
    // A versão precisa ser servida na mesma URL que será usada para navegar.
    // Se uma publicação ainda não se propagou, a sessão atual continua ativa.
    destination.searchParams.set(UPDATE_PARAM, pending);
    const html = await request(destination, response => response.text());
    if (!html.includes('<meta name="blokun-build" content="' + pending + '" />') || !canApply()) return;
    destination.hash = location.hash;
    location.replace(destination);
    navigating = true;
  }

  function check(force = false) {
    if (document.hidden || navigator.onLine === false) return Promise.resolve('offline');
    if (navigating) return Promise.resolve('available');
    if (checking) {
      if (!force) return checking;
      // Uma volta da rede durante a leitura de uma página antiga pede uma nova consulta.
      recheck ??= checking.then(() => {
        recheck = null;
        return check(true);
      });
      return recheck;
    }
    checking = (async () => {
      try {
        if (force || Date.now() - checkedAt >= WAKE_INTERVAL) {
          checkedAt = Date.now();
          checked = false;
          await readVersion();
          checked = true;
        }
        await apply(force);
        return pending ? 'available' : checked ? 'current' : 'unavailable';
      } catch {
        return pending ? 'available' : 'unavailable';
      }
    })().finally(() => { checking = null; });
    return checking;
  }

  const wake = () => { void check(); };
  document.addEventListener('visibilitychange', wake);
  addEventListener('online', () => { void check(true); });
  addEventListener('pageshow', wake);
  setInterval(() => { void check(true); }, CHECK_INTERVAL);
  wake();
  return { check };
}
