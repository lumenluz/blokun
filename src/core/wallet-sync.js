/** Atualiza os endereços da carteira com os dados já validados pelo aparelho. */
export function watchWalletBalance(wallet, chain, { isActive, isCaughtUp, onChange, delay = 350 }) {
  let state = null;
  let master = null;
  let pending = true;
  let running = false;
  let timer = null;
  let failures = 0;
  let stopped = false;
  const hasHistory = () => chain.height > 0 || chain.mempool.size > 0;
  const canScan = () => !stopped && isActive() && wallet.ready && wallet.protected && hasHistory();

  function schedule() {
    if (state !== wallet.state || master !== wallet.master) {
      pending = true;
      failures = 0;
    }
    if (!pending || running || timer !== null || !canScan()) return;
    const retryDelay = failures ? Math.min(30_000, 1000 * 2 ** (failures - 1)) : delay;
    timer = setTimeout(scan, retryDelay);
    onChange();
  }

  async function scan() {
    timer = null;
    if (!canScan()) { onChange(); return; }
    if (wallet.rescanning) { schedule(); return; }
    state = wallet.state;
    master = wallet.master;
    pending = false;
    running = true;
    onChange();
    try {
      const gap = 500;
      const minIndex = Math.max(state.rescannedUpTo || 0, state.nextKey + gap);
      await wallet.rescan(chain, 10000, gap, { minIndex, markSynced: () => !pending && isCaughtUp() });
      failures = 0;
    } catch (error) {
      pending = true;
      if (wallet.master === master && canScan()) {
        if (!failures) console.warn('[Blokun] Atualização da carteira:', error.message);
        failures = Math.min(failures + 1, 6);
      }
    } finally {
      running = false;
      schedule();
      onChange();
    }
  }

  const unsubscribe = chain.onChange(event => {
    if (event.type === 'tx' || event.type === 'sync' || (event.type === 'block' && event.tipChanged)) {
      pending = true;
      schedule();
    }
  });
  return {
    get updating() { return running || timer !== null; },
    resume() {
      if (!running && wallet.state.needsRescan && isCaughtUp()) pending = true;
      schedule();
    },
    refresh() { pending = true; schedule(); },
    stop() { stopped = true; clearTimeout(timer); timer = null; unsubscribe(); },
  };
}
