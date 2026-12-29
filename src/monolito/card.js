// Moldura do card (900 x 1200), toda em curvas calculadas. O centro fica livre para a peça em 3D.
const Card = (() => {
  const EN = { 'Monolito': 'MONOLITH', 'Superfície Mínima': 'MINIMAL SURFACE', 'Nó': 'TORUS KNOT', 'Fractal': 'FRACTAL', 'Supernova': 'SUPERNOVA', 'Torre': 'TWISTED TOWER', 'Cristal': 'CRYSTAL', 'Astrolábio': 'ASTROLABE', 'Árvore': 'MERKLE TREE', 'Flor': 'QUANTUM BLOOM', 'Horizonte': 'EVENT HORIZON', 'Núcleo': 'THE CORE' };
  const NIVEL = { 'Comum': 'COMMON', 'Incomum': 'UNCOMMON', 'Rara': 'RARE', 'Épica': 'EPIC', 'Lendária': 'LEGENDARY', 'Mítica': 'MYTHIC' };
  const mil = (v) => Math.round(v).toLocaleString('en-US'), umEm = (c) => { const v = 10000 / c; return v < 10 ? v.toFixed(1) : mil(v); }, raro = (v) => v < 10 ? v.toFixed(1).replace('.0', '') : mil(v);
  const dois = (v) => String(v).padStart(2, '0'), hms = (s) => `${dois(Math.floor(s / 3600))}h ${dois(Math.floor(s / 60) % 60)}m ${dois(s % 60)}s`;
  const rgb = (c, g = 1) => `rgb(${c.map((v) => Math.round(255 * Math.min(1, v * g))).join()})`;
  /** b: { h, t, d, sorte, dif, dono } ou { h, vazio: true } para o que ainda não foi achado. */
  function svg(b, e, seedHex, id = 'c') {
    const vz = b.vazio, k = vz ? null : Escultura.cunho(b.sorte), m = vz ? [.3, .33, .37] : k.metal, plasma = k?.i === 5, c = rgb(m), nome = EN[e.nome];
    const luz = vz ? '#7b828c' : `rgb(${e.luz.map((v) => Math.round(255 * Math.pow(Math.min(1, v * .82 + .18), .6))).join()})`;
    const data = vz ? '' : new Date(b.t * 1000).toISOString();
    const linhas = vz ? [['FORM', NIVEL[e.nivel] + ' · 1 IN ' + umEm(e.chance)], ['MINT', 'DECIDED BY THE PROOF'], ['FOUND BY', 'WAITING FOR ITS MINER']]
      : [['BLOCK DURATION (Δt)', hms(b.d)], ['FORM', NIVEL[e.nivel] + ' · 1 IN ' + umEm(e.chance)], ['MINT', k.en + ' · 1 IN ' + raro(k.umEm), 1], ['PROOF', (b.sorte < 100 ? b.sorte.toFixed(1) : mil(b.sorte)) + '× THE TARGET', 1], ['FOUND BY', b.dono.slice(0, 11) + '…' + b.dono.slice(-6)]];
    const y0 = vz ? 1012 : 984, tit = vz ? nome : `${nome} <tspan fill="${c}">#${b.h}</tspan>`;
    const tam = nome.length + (vz ? 0 : String(b.h).length) > 17 ? 46 : 54;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1200" role="img" aria-label="${vz ? nome + ', NOT FOUND YET' : `${nome} #${b.h}, ${k.en} MINT`}"><defs>
<linearGradient id="${id}m" x1="0" y1="0" x2="1" y2="1">${plasma ? '<stop offset="0" stop-color="#7df3ff"/><stop offset=".3" stop-color="#7a5cff"/><stop offset=".55" stop-color="#ff6be0"/><stop offset=".8" stop-color="#ffc46b"/><stop offset="1" stop-color="#7dffcf"/>' : `<stop offset="0" stop-color="${rgb(m, 1.12)}"/><stop offset=".28" stop-color="${rgb(m, .42)}"/><stop offset=".52" stop-color="${rgb(m, 1.05)}"/><stop offset=".74" stop-color="${rgb(m, .36)}"/><stop offset="1" stop-color="${rgb(m, .8)}"/>`}</linearGradient>
<radialGradient id="${id}f" gradientUnits="userSpaceOnUse" cx="450" cy="560" r="700"><stop offset="0" stop-color="#101116"/><stop offset="1" stop-color="#07080b"/></radialGradient></defs>
<rect width="900" height="1200" rx="34" fill="url(#${id}m)"/><rect x="${vz ? 4 : 9}" y="${vz ? 4 : 9}" width="${vz ? 892 : 882}" height="${vz ? 1192 : 1182}" rx="28" fill="url(#${id}f)"/>
<rect x="22" y="22" width="856" height="1156" rx="18" fill="none" stroke="${c}" stroke-opacity="${vz ? .5 : .55}" stroke-width="1.5" ${vz ? 'stroke-dasharray="10 12"' : ''}/>
<g font-family="'Chakra Petch',sans-serif"><text x="62" y="84" font-size="20" font-weight="500" fill="#aeb6c0">BLOKUN</text><text x="838" y="84" font-size="20" font-weight="600" fill="${c}" text-anchor="end">${vz ? 'NOT FOUND YET' : k.en + ' MINT'}</text>
<text x="60" y="150" font-size="${tam}" font-weight="700" fill="${vz ? '#8c939d' : '#f4f2ec'}">${tit}</text></g>
<g font-family="'IBM Plex Mono',monospace"><text x="62" y="188" font-size="18" fill="#97a0ab">${vz ? 'PREVIEW OF WHAT A BLOCK CAN REVEAL' : `${data.slice(0, 10)} ${data.slice(11, 19)} UTC <tspan fill="${luz}">· LIGHT ${e.cor}</tspan>`}</text>
<rect x="62" y="${y0 - 34}" width="776" height="${linhas.length * 36 + 20}" rx="12" fill="#090a0e" fill-opacity=".9" stroke="${c}" stroke-opacity=".5"/>
${linhas.map(([a, v, f], i) => `<text x="88" y="${y0 + 3 + i * 36}" font-size="20" fill="#a4adb8">${a}</text><text x="812" y="${y0 + 3 + i * 36}" font-size="20" text-anchor="end" fill="${f ? c : vz ? '#a4adb8' : '#eef1f4'}">${v}</text>`).join('')}</g></svg>`;
  }
  return { svg, hms, EN, NIVEL, umEm, raro };
})();
