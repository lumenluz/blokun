// Estudos das famílias para a sala de espera, gerados aqui quando a escultura ainda não está pronta.
// O desenho de uma peça minerada continua a ser calculado pelo motor a partir do bloco.
const Silhuetas = (() => {
  const volta = 2 * Math.PI, { cos, sin } = Math;
  function pintar(canvas, forma) {
    canvas.width = canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.translate(40, 40);
    ctx.lineWidth = 1.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const caminho = (pontos, fechar = false, cor = '#aebac7') => {
      ctx.beginPath();
      ctx.moveTo(...pontos[0]);
      for (const ponto of pontos.slice(1)) ctx.lineTo(...ponto);
      if (fechar) { ctx.closePath(); ctx.fillStyle = '#66768b27'; ctx.fill(); }
      ctx.strokeStyle = cor;
      ctx.stroke();
    };
    const curva = (ponto, fechar = true) => caminho(Array.from({ length: 73 }, (_, i) => ponto(i * volta / 72)), fechar);
    const aro = (rx, ry, giro) => curva(a => [rx * cos(a) * cos(giro) - ry * sin(a) * sin(giro), rx * cos(a) * sin(giro) + ry * sin(a) * cos(giro)]);
    const caixa = (r, y, altura) => {
      const cima = [[-r, y], [0, y - r / 2], [r, y], [0, y + r / 2]];
      caminho(cima, true);
      caminho([cima[0], cima[3], [0, y + altura + r / 2], [-r, y + altura]], true);
      caminho([cima[3], cima[2], [r, y + altura], [0, y + altura + r / 2]], true);
    };
    switch (forma) {
      case 0: caixa(24, -15, 29); caixa(12, -8, 16); break;
      case 1:
        for (let k = -2; k <= 2; k++) curva(a => [24 * cos(a), 14 * sin(a) + 6 * k * cos(2 * a)]);
        break;
      case 2:
        curva(a => [(20 + 6 * cos(3 * a)) * cos(2 * a), (15 + 5 * cos(3 * a)) * sin(2 * a) + 7 * sin(3 * a)]);
        curva(a => [(15 + 6 * cos(3 * a)) * cos(2 * a), (11 + 5 * cos(3 * a)) * sin(2 * a) + 7 * sin(3 * a)]);
        break;
      case 3: {
        const fractal = (x, y, r, nivel) => {
          caminho(Array.from({ length: 3 }, (_, i) => [x + r * sin(i * volta / 3), y - r * cos(i * volta / 3)]), true);
          if (nivel) for (let i = 0; i < 3; i++) fractal(x + r * sin(i * volta / 3) / 2, y - r * cos(i * volta / 3) / 2, r / 2, nivel - 1);
        };
        fractal(0, 5, 29, 2);
        break;
      }
      case 4:
        curva(a => { const r = 15 + 12 * cos(a * 6) ** 4; return [r * cos(a), r * sin(a)]; });
        aro(10, 10, 0);
        break;
      case 5:
        for (let k = 0; k < 5; k++) caixa(13 + 4 * sin(k), -20 + k * 8, 4);
        break;
      case 6:
        caminho([[0, -29], [22, -8], [15, 23], [0, 30], [-17, 20], [-22, -8]], true);
        caminho([[0, -29], [9, -4], [0, 30], [-9, -4], [0, -29]]);
        break;
      case 7:
        for (let k = 0; k < 4; k++) aro(27, 9, k * Math.PI / 4);
        aro(6, 6, 0);
        break;
      case 8: {
        const ramo = (x, y, a, r, nivel) => {
          const u = x + r * sin(a), v = y - r * cos(a);
          caminho([[x, y], [u, v]]);
          if (nivel) for (const delta of [-.48, .48]) ramo(u, v, a + delta, r * .73, nivel - 1);
        };
        ramo(0, 27, 0, 19, 5);
        break;
      }
      case 9:
        curva(a => { const r = 17 + 9 * cos(7 * a); return [r * cos(a), r * sin(a)]; });
        for (let i = 0; i < 27; i++) {
          const r = 2.3 * Math.sqrt(i), a = i * 2.39996;
          ctx.fillStyle = '#aebac7'; ctx.fillRect(r * cos(a), r * sin(a), 1.4, 1.4);
        }
        break;
      case 10:
        aro(11, 11, 0);
        for (let r = 16; r <= 30; r += 4) aro(r, r * .28, -.38);
        break;
      case 11: caixa(24, -10, 21); caixa(10, -9, 12); break;
    }
    return true;
  }
  return { pintar };
})();
