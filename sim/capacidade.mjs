import assert from 'node:assert/strict';

const servicePerMinute = Number(process.argv[2] ?? 60_000);
assert.ok(Number.isSafeInteger(servicePerMinute) && servicePerMinute > 0 && servicePerMinute <= 1_000_000_000);
const days = 30;
const minutes = days * 1440;
const recoveryWindow = 10;
const bufferLimit = servicePerMinute * recoveryWindow;
const disruptions = [5 * 1440, 20 * 1440];

function simulate(clients) {
  let pending = 0, offered = 0, served = 0, excess = 0, peak = 0;
  for (let minute = 0; minute < minutes; minute++) {
    const offset = minute % 5;
    const periodic = Math.floor(clients / 5) + Number(offset < clients % 5);
    let reconnect = 0;
    let outage = false;
    for (const start of disruptions) {
      const elapsed = minute - start;
      if (elapsed >= 0 && elapsed < 5) outage = true;
      const after = elapsed - 5;
      if (after >= 0 && after < recoveryWindow) {
        reconnect += Math.floor(clients / recoveryWindow) + Number(after < clients % recoveryWindow);
      }
    }
    const arriving = periodic + reconnect;
    offered += arriving;
    pending += arriving;
    const completed = Math.min(pending, outage ? 0 : servicePerMinute);
    served += completed;
    pending -= completed;
    excess += Math.max(0, pending - bufferLimit);
    pending = Math.min(pending, bufferLimit);
    peak = Math.max(peak, pending);
  }
  assert.equal(offered, clients * (minutes / 5 + disruptions.length));
  assert.equal(offered, served + excess + pending);
  return { clients, offered, served, excess, pending, peak };
}

const scenarios = [1_000, 10_000, 1_000_000, 1_000_000_000].map(simulate);
console.log(JSON.stringify({ model: 'fila virtual, sem conexões abertas', days, servicePerMinute, bufferLimit, scenarios }, null, 2));
