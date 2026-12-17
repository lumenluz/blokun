import { startRelay, startNode, waitFor, check } from './harness.mjs';
const relay = await startRelay({ ratePerMinute: 100000 });
const a = await startNode({ relays: [relay.url], name: 'miner' });
const b = await startNode({ relays: [relay.url], name: 'exchange' });
try {
  const minerAddr = await a.rpc('getnewaddress');
  console.log('miner addr', minerAddr);
  const t0 = Date.now();
  await a.rpc('generatetoaddress', 30, minerAddr);
  console.log('generated 30 in', Date.now() - t0, 'ms; balance', await a.rpc('getbalance'));
  await waitFor(async () => (await b.rpc('getblockcount')) === 30, { what: 'exchange sync' });
  console.log('exchange synced', await b.rpc('getblockcount'));
  const dep = await b.rpc('getnewaddress', 'user-1');
  const txid = await a.rpc('sendtoaddress', dep, '12.5');
  console.log('deposit txid', txid);
  await waitFor(async () => (await b.rpc('listsinceblock')).transactions.some((t) => t.txid === txid), { what: 'exchange sees mempool deposit' });
  await a.rpc('generatetoaddress', 1, minerAddr);
  await waitFor(async () => (await b.rpc('gettransaction', txid)).confirmations === 1, { what: 'confirmation' });
  console.log(JSON.stringify(await b.rpc('gettransaction', txid), null, 1).slice(0, 600));
  console.log('balances', JSON.stringify(await b.rpc('getbalances')));
} finally { await a.stop(); await b.stop(); await relay.close(); }
