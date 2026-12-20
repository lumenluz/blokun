/** Atualiza os endereços da carteira com os dados já validados pelo aparelho. */
export function watchWalletBalance(wallet, chain, { isActive, isCaughtUp, onChange, delay = 350, projectBatches = [] }) {
  let state = null;
  let pending = true;
  let running = false;
  let timer = null;
  let stopped = false;
  const hasHistory = () => chain.height > 0 || chain.mempool.size > 0;
  const canScan = () => !stopped && isActive() && wallet.ready && wallet.protected && hasHistory();

  function schedule() {
    if (state !== wallet.state) pending = true;
    if (!pending || running || timer !== null || !canScan()) return;
    timer = setTimeout(scan, delay);
    onChange();
  }

  async function scan() {
    timer = null;
    if (!canScan()) { onChange(); return; }
    if (wallet.rescanning) { schedule(); return; }
    state = wallet.state;
    const master = wallet.master;
    pending = false;
    running = true;
    onChange();
    try {
      const gap = 500;
      const minIndex = Math.max(state.rescannedUpTo || 0, state.nextKey + gap);
      await wallet.rescan(chain, 10000, gap, { minIndex, projectBatches, markSynced: () => !pending && isCaughtUp() });
    } catch (error) {
      if (wallet.master !== master || !canScan()) pending = true;
      else console.warn('[Blokun] Atualização da carteira:', error.message);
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
    stop() { stopped = true; clearTimeout(timer); timer = null; unsubscribe(); },
  };
}
