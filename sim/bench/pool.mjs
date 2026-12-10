import { chromium } from 'playwright';
const b = await chromium.launch();
for (const [name, cpu] of [['navegador normal', 1], ['CPU 4x mais lenta (celular médio)', 4]]) {
  const p = await b.newPage();
  if (cpu > 1) { const s = await p.context().newCDPSession(p); await s.send('Emulation.setCPUThrottlingRate', { rate: cpu }); }
  await p.goto('http://localhost:5320/sim/bench/pool.html');
  await p.waitForFunction(() => window.result, null, { timeout: 900000 });
  console.log(name, JSON.stringify(await p.evaluate(() => window.result)));
  await p.close();
}
await b.close();
