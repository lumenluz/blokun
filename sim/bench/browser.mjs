import { chromium } from 'playwright';
const b = await chromium.launch();
for (const [name, opts] of [['Chromium (desktop deste servidor)', {}], ['Chromium com CPU 4x mais lenta (celular médio)', { cpu: 4 }]]) {
  const p = await b.newPage();
  if (opts.cpu) { const s = await p.context().newCDPSession(p); await s.send('Emulation.setCPUThrottlingRate', { rate: opts.cpu }); }
  await p.goto('http://localhost:5320/sim/bench/index.html');
  await p.waitForFunction(() => window.result, null, { timeout: 600000 });
  console.log(name, JSON.stringify(await p.evaluate(() => window.result)));
  await p.close();
}
await b.close();
