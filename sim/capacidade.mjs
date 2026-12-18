import assert from 'node:assert/strict';

const servicePerMinute = Number(process.argv[2] ?? 60_000);
assert.ok(Number.isSafeInteger(servicePerMinute) && servicePerMinute > 0 && servicePerMinute <= 1_000_000_000);
const days = 30;
const minutes = days * 1440;
const checkInterval = 5;
const disruptions = [5 * 1440, 20 * 1440];
const profiles = [
  { name: 'reinício', duration: 5, availablePercent: 0 },
  { name: 'região degradada', duration: 360, availablePercent: 25 },
  { name: 'isolamento prolongado', duration: 1440, availablePercent: 0 },
];

function share(total, minute, window) {
  return Math.floor(total / window) + Number(minute < total % window);
}

function simulate(clients, capacity, { name, duration, availablePercent }, reconnectWindow, syncPages) {
  const bufferLimit = capacity * 10;
  const degradedCapacity = Math.floor(capacity * availablePercent / 100);
  const recoveryWork = clients * syncPages;
  const recoveryMinutes = disruptions.map(() => null);
  let pending = 0, offered = 0, served = 0, excess = 0, peak = 0;
  for (let minute = 0; minute < minutes; minute++) {
    const periodic = share(clients, minute % checkInterval, checkInterval);
    const episode = minute >= disruptions[1] ? 1 : 0;
    const elapsed = minute - disruptions[episode];
    const after = elapsed - duration;
    const reconnect = after >= 0 && after < reconnectWindow ? share(recoveryWork, after, reconnectWindow) : 0;
    const available = elapsed >= 0 && elapsed < duration ? degradedCapacity : capacity;
    const arriving = periodic + reconnect;
    offered += arriving;
    pending += arriving;
    const completed = Math.min(pending, available);
    served += completed;
    pending -= completed;
    const rejected = Math.max(0, pending - bufferLimit);
    excess += rejected;
    pending -= rejected;
    peak = Math.max(peak, pending);
    if (after >= reconnectWindow - 1 && pending === 0 && recoveryMinutes[episode] === null) {
      recoveryMinutes[episode] = after + 1;
    }
  }
  assert.equal(offered, clients * (minutes / checkInterval + syncPages * disruptions.length));
  assert.equal(offered, served + excess + pending);
  assert.ok(Number.isSafeInteger(offered) && peak <= bufferLimit);
  return { clients, profile: name, outageMinutes: duration, availablePercent, reconnectWindow, syncPages,
    offered, served, excess, pending, peak, recoveryMinutes };
}

const reference = simulate(1000, 60_000, profiles[0], 10, 1);
assert.equal(reference.excess, 0);
assert.deepEqual(reference.recoveryMinutes, [10, 10]);
const saturated = simulate(2_000_000_000, 60_000, profiles[2], 1, 24);
assert.ok(saturated.excess > 0);
assert.deepEqual(saturated.recoveryMinutes, [null, null]);

const scenarios = [];
for (const clients of [1_000, 10_000, 1_000_000, 1_000_000_000, 2_000_000_000]) {
  for (const profile of profiles) {
    for (const reconnectWindow of [1, 10, 60, 360]) {
      for (const syncPages of [1, 4, 24]) {
        scenarios.push(simulate(clients, servicePerMinute, profile, reconnectWindow, syncPages));
      }
    }
  }
}

console.log(JSON.stringify({ model: 'fila virtual de consultas e páginas de sincronização, sem conexões abertas',
  days, servicePerMinute, bufferLimit: servicePerMinute * 10, scenarios }, null, 2));
