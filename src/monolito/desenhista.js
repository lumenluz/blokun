// Quadro isolado que só desenha: recebe o hash de um bloco e devolve a imagem da peça. Não vê carteira, chaves nem rede.
{ let fila = Promise.resolve();
  addEventListener('message', (m) => { const { blokita: id, hash, forca, lado } = m.data ?? {}; if (m.source !== parent || !/^[0-9a-f]{64}$/.test(hash) || !(forca >= 0) || !(lado >= 32 && lado <= 1000)) return;
    fila = fila.then(async () => {
      const e = Escultura.ler(await Monolito.seedDe(hash)), k = Escultura.cunho(Math.max(1, forca)); e.metal = k.metal; const r = { blokita: id, forma: e.familia, metal: k.i, cor: e.luz.map((v) => Math.round(255 * Math.min(1, v))) }; let img = null;
      try { const t = await Escultura.desenhar(e, lado, lado, { aa: 2 }); img = t && await createImageBitmap(t); } catch { /* sem 3D: a tela mostra só o nome */ }
      parent.postMessage({ ...r, img }, '*', img ? [img] : []);
    }).catch(() => parent.postMessage({ blokita: id, falhou: true }, '*')); });
  parent.postMessage({ blokita: 'pronto' }, '*'); }
