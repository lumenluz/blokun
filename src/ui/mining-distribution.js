import { scanMiningDistribution, scanMiningWindow, scanPublicationKeys } from './scan-mining.js';

const QUERY_BATCH = 24;
const MAX_QUERIED = 288;
const REFRESH_MS = 15_000;
const sessionCaches = new WeakMap();

export function watchMiningDistribution(ctx, getPeriod, paint, cleanup) {
  const { chain } = ctx;
  if (!sessionCaches.has(ctx)) sessionCaches.set(ctx, new Map());
  const cache = sessionCaches.get(ctx);
  let timer = null, request = null;
  let wasConnected = false;

  function draw(blocks) {
    const keys = new Map(blocks.map(block => [block.hex, cache.get(block.hex)?.key]));
    paint(blocks, scanMiningDistribution(blocks, keys), !!request);
  }

  function cancel() {
    request?.abort();
    request = null;
  }

  async function load(blocks, net) {
    const controller = new AbortController();
    request = controller;
    try {
      for (let i = 0; i < blocks.length && net.connected; i += QUERY_BATCH) {
        const batch = blocks.slice(i, i + QUERY_BATCH);
        const events = await net.readBlockPublications(batch, controller.signal);
        const keys = await scanPublicationKeys(events, batch, chain.net.id, controller.signal);
        if (controller.signal.aborted || !net.connected) return;
        const at = Date.now();
        for (const block of batch) {
          cache.delete(block.hex);
          cache.set(block.hex, { key: keys.get(block.hex), at });
        }
        while (cache.size > MAX_QUERIED * 2) cache.delete(cache.keys().next().value);
        draw(scanMiningWindow(chain, getPeriod()));
      }
    } finally {
      if (request === controller) {
        request = null;
        draw(scanMiningWindow(chain, getPeriod()));
      }
    }
  }

  function update() {
    if (timer === null) return;
    const net = ctx.net;
    wasConnected = !!net?.connected;
    if (document.hidden || !wasConnected) cancel();
    if (document.hidden) return;
    const blocks = scanMiningWindow(chain, getPeriod());
    if (!request && wasConnected) {
      const now = Date.now();
      const needed = blocks.slice(0, MAX_QUERIED).filter(block => {
        const old = cache.get(block.hex);
        return !old || now - old.at >= (old.key ? 10 * 60_000 : 2 * 60_000);
      });
      if (needed.length) void load(needed, net).catch(() => {});
    }
    draw(blocks);
  }

  const onNetwork = () => {
    if (!!ctx.net?.connected !== wasConnected) update();
  };
  const pause = () => {
    clearInterval(timer);
    timer = null;
    cancel();
  };
  cleanup.add(chain.onChange(update));
  globalThis.addEventListener('blokun:net', onNetwork);
  document.addEventListener('visibilitychange', update);
  cleanup.add(() => {
    pause();
    globalThis.removeEventListener('blokun:net', onNetwork);
    document.removeEventListener('visibilitychange', update);
  });
  return {
    resume() {
      if (timer === null) timer = setInterval(update, REFRESH_MS);
      update();
    },
    pause,
    changePeriod() {
      cancel();
      update();
    },
  };
}
