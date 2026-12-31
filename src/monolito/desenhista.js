// Quadro isolado que só desenha: recebe o hash de um bloco e devolve a imagem da peça. Não vê carteira, chaves nem rede.
{ let fila = Promise.resolve();
  addEventListener('message', (m) => { const { blokita: id, hash, forca, lado, giro = 0 } = m.data ?? {}; if (m.source !== parent || !/^[0-9a-f]{64}$/.test(hash) || !(forca >= 0) || !(lado === 0 || lado >= 32 && lado <= 1000) || !(Math.abs(giro) <= 1)) return;
    const faz = async () => {
      const e = Escultura.ler(await Monolito.seedDe(hash)), k = Escultura.cunho(Math.max(1, forca)); e.metal = k.metal; const r = { blokita: id, forma: e.familia, metal: k.i, nivel: e.nivel, chance: e.chance, cor: e.luz.map((v) => Math.round(255 * Math.min(1, v) ** .7)), tom: k.metal }; let img = null; if (!lado) return parent.postMessage(r, '*');
      try { const t = await Escultura.desenhar(e, lado, lado, { aa: 2, giro }); if (t) {
          const c = document.createElement('canvas'); c.width = c.height = lado; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(t, 0, 0); const q = x.getImageData(0, 0, lado, lado), d = q.data, meio = lado / 2;
          for (let y = 0, i = 0; y < lado; y++) for (let z = 0; z < lado; z++, i += 4) { const m = Math.max(d[i], d[i + 1], d[i + 2]), longe = Math.hypot(z - meio, y - meio) / meio, a = Math.max(0, Math.min(1, (m - 9) / 74)) * Math.max(0, Math.min(1, (1 - longe) * 9)); d[i + 3] = 255 * a; if (m) { const k = Math.min(255 / m, 1 / Math.max(a, .35)); d[i] *= k; d[i + 1] *= k; d[i + 2] *= k; } }
          x.putImageData(q, 0, 0); img = await createImageBitmap(c); } } catch { /* sem 3D: a tela mostra só o nome */ }
      parent.postMessage({ ...r, img }, '*', img ? [img] : []);
    }, falha = () => parent.postMessage({ blokita: id, falhou: true }, '*');
    // só os dados (lado 0) são conta rápida: não esperam os desenhos da frente, que num aparelho lento levam segundos
    if (lado) fila = fila.then(faz).catch(falha); else faz().catch(falha); });
  parent.postMessage({ blokita: 'pronto' }, '*'); }
