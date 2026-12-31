// Duelos na hora com trapaça, em escala.   node sim/duelo-na-hora.mjs [partidas]
// Sem rede e sem assinatura: os pagamentos são montados à mão, e o "minerador" pode ser o trapaceiro. Quem é honesto segue o app:
// só abre a jogada com mesa e aceite à vista. O que se mede: quanto o honesto pode perder além do resultado justo. Tem de ser zero.
import { createHash } from 'node:crypto';
import { JANELA, Rodadas, aceita, fechar, lerPasso, mesa, mostra, paga, pessoa } from '../src/monolito/rodada.js';
import { acerta, grau, julga } from '../src/bluncard/regras.js';
import { fromHex, toHex } from '../src/core/bytes.js';
// O lacre de verdade custa 0,1 s; aqui basta que dois segredos diferentes nunca deem o mesmo. O de verdade é testado em tests/.
const lacre = async (s) => new Uint8Array(createHash('sha256').update(s).digest()), FURO = process.env.FURO;
/** Controle: a regra com furo, em que o aceite traz o próprio lacre. A simulação tem de acusar. */
class ComFuro extends Rodadas { aceite(p) { const d = this.acha(p.duelo), r = super.aceite(p); if (r && d?.lados[1] && lacreNoAceite.has(p.id)) d.lacres[1] = lacreNoAceite.get(p.id); return r; } }
const lacreNoAceite = new Map();
let q = +(process.env.SEMENTE ?? 20261231); const R = () => (q = q * 48271 % 2147483647) / 2147483647, ate = (n) => Math.floor(R() * n), mistura = (l) => { l = [...l]; for (let i = l.length; i > 1;) { const j = ate(i--); [l[i], l[j]] = [l[j], l[i]]; } return l; };
const bytes = (n) => Uint8Array.from({ length: n }, () => ate(256)), txid = () => toHex(bytes(32)), end = (c) => ({ type: 3, addr: new Uint8Array(32).fill(c) }), PES = [end(0xa1), end(0xb2)], NOME = PES.map(pessoa), FORCA = (h) => 1 + (h * 7919 % 9973) / 7;
const tx = (k, outputs, devolucao) => ({ id: txid(), tx: { version: 2, inputs: [], outputs, devolucao }, de: [PES[k]] }), um = (addr) => ({ value: 1, type: 1, addr });
function mundo() {
  const d = { altura: 1000, pecas: new Map(), forca: FORCA, passa(p, dono) { p.dono = dono; p.duelo = null; }, mao: (q) => [...d.pecas.values()].filter((p) => p.dono === q) }; for (let h = 1; h <= 24; h++) d.pecas.set(3488 + h, { h: 3488 + h, dono: NOME[h & 1], venda: null, duelo: null });
  return { d, r: new (FURO ? ComFuro : Rodadas)(d, { lacra: lacre }) };
}
const bloco = async (m, l) => { m.d.altura++; await m.r.bloco(mistura(l).map(lerPasso).filter(Boolean)); }, maos = (m) => [0, 1].map((k) => [...m.d.pecas.values()].filter((p) => p.dono === NOME[k]).map((p) => p.h));
const escolhe = (mao, n) => { const l = mistura(mao).slice(0, n), rev = R() < .7 ? ate(n) : -1; return l.map((h, i) => [h, i === rev ? 2 : ate(2)]); };
const TIPOS = ['honesto', 'some', 'troca aceite', 'troca mesa', 'aceita com outro', 'mostra falsa', 'não paga', 'segura no bloco', 'move carta', 'anula'], conta = {}, falhas = [];
const total = +(process.argv[2] ?? 4000); let duelos = 0;
for (let z = 0; z < total; z++) {
  const m = mundo(), trapaca = TIPOS[z % TIPOS.length], mau = ate(2), bom = 1 - mau, serie = 1 + ate(3); let ultimo = null, pend = [], vivo = true, vistas = maos(m); const originais = maos(m)[bom], jaPerdeu = new Set(), premio = new Map();
  for (let v = 0; v < serie && vivo; v++) {
    const n = 1 + ate(Math.min(5, vistas[0].length, vistas[1].length)), tipo = R() < .5 ? 'carta' : 'blun', aposta = tipo === 'carta' ? 0 : n * 1e6 + ate(1e8), jog = [0, 1].map((k) => escolhe(vistas[k], n)), S = jog.map((j) => fechar(j, bytes(14))); let L = await Promise.all(S.map(lacre));
    const age = v === serie - 1 ? trapaca : 'honesto', abre = ate(2), lad = [abre, 1 - abre], faz = (rival = NOME[lad[1]]) => tx(lad[0], [um(L[lad[0]]), um(L[lad[1]])], mesa({ tipo, cartas: n, aposta, antes: [ultimo, ultimo], rival })); // lados da mesa: quem assina é o 0
    const M = faz(), A = tx(lad[1], [um(bytes(32))], aceita(M.id)); duelos++; let naRede = [M, A];
    const J = [0, 1].map((k) => tx(k, [um(bytes(32))], mostra(S[k]))), res = julga(jog.map((j) => j.map(([h, p]) => ({ h, p, g: grau(FORCA(h)) })))), ac = acerta(res, tipo, aposta, jog.map((j) => j.map(([h]) => ({ h })))), deve = ac.moedas > 0 ? 1 : ac.moedas < 0 ? 0 : -1, P = deve < 0 ? null : tx(deve, [{ value: Math.abs(ac.moedas), ...PES[1 - deve] }], paga(M.id));
    // o que os dois viram: é o resultado justo
    const perdeu = [ac.perdidas, ac.ganhas], mover = () => { for (const k of [0, 1]) { vistas[k] = vistas[k].filter((h) => !perdeu[k].includes(h)); vistas[1 - k].push(...perdeu[k]); } }, antesJogo = vistas.map((l) => [...l]); mover(); for (const h of perdeu[bom]) { jaPerdeu.add(h); premio.delete(h); } for (const h of perdeu[mau]) premio.set(h, M.id);
    if (age === 'honesto') naRede.push(...J, ...(P ? [P] : []));
    else {
      naRede.push(J[bom]); if (deve === bom && P) naRede.push(P); const doMau = [J[mau], ...(deve === mau && P ? [P] : [])];
      if (age === 'some') { /* viu a jogada do honesto e não abre a dele */ }
      if (age === 'não paga') naRede.push(J[mau]);
      if (age === 'mostra falsa') naRede.push(tx(mau, [um(bytes(32))], mostra(fechar(escolhe(antesJogo[mau], n), bytes(14)))));
      if (age === 'segura no bloco' || age === 'move carta') naRede.push(...doMau); if (age === 'move carta') m.mexe = true;
      if (age === 'anula') { naRede = naRede.filter((t) => t !== (lad[0] === mau ? M : A)); naRede.push(...doMau); }
      if (age === 'troca mesa' || age === 'troca aceite' || age === 'aceita com outro') {
        // sabe a jogada do honesto: procura uma que vença, faz outro lacre e refaz o pagamento que é dele
        let melhor = null; for (let i = 0; i < 40; i++) { const j = escolhe(antesJogo[mau], n), p = []; p[mau] = j; p[bom] = jog[bom]; const x = julga(p.map((l) => l.map(([h, w]) => ({ h, p: w, g: grau(FORCA(h)) })))), g = x.placar[mau] - x.placar[bom]; if (!melhor || g > melhor.g) melhor = { g, j }; }
        const s = fechar(melhor.j, bytes(14)), l = await lacre(s); if (lad[0] === mau) { L[mau] = l; const M2 = faz(); naRede = naRede.filter((t) => t !== M); naRede.push(M2, tx(mau, [], aceita(M2.id)), tx(mau, [], mostra(s))); }
        else { naRede = naRede.filter((t) => t !== A); const X = tx(mau, [um(l)], aceita(M.id)); lacreNoAceite.set(X.id, toHex(l)); naRede.push(X, tx(mau, [], mostra(s))); if (age === 'aceita com outro') naRede.push(tx(mau, [um(l), um(L[bom])], mesa({ tipo, cartas: n, aposta, antes: [ultimo, ultimo], rival: NOME[bom] }))); }
      }
    }
    pend.push(...naRede); if (age !== 'honesto') vivo = false; ultimo = M.id;
    if (R() < .3) { await bloco(m, pend.splice(0, pend.length)); }
  }
  // o minerador escolhe a ordem e em que bloco cada um entra; o trapaceiro pode segurar o que é do honesto por alguns blocos
  while (pend.length) { const vai = []; pend = pend.filter((t) => (R() < .6 ? (vai.push(t), false) : true)); await bloco(m, vai); if (m.mexe && R() < .3) { const h = maos(m)[mau][0], p = m.d.pecas.get(h); if (p && !p.duelo) p.dono = NOME[mau]; } }
  for (let i = 0; i < 160; i++) await bloco(m, []);
  const fim = maos(m), perdido = vistas[bom].filter((h) => !fim[bom].includes(h)).length, ganhou = fim[bom].filter((h) => !vistas[bom].includes(h)).length, d = [...m.r.duelos.values()];
  if (fim[0].length + fim[1].length !== 24) falhas.push([z, trapaca, 'cartas não fecham']); if (d.some((x) => !x.fim) || [...m.d.pecas.values()].some((p) => p.duelo)) falhas.push([z, trapaca, 'ficou travado']);
  const c = conta[trapaca] ??= { partidas: 0, justas: 0, anuladas: 0, cobradas: 0, perdeuCarta: 0 }; c.partidas++;
  if (!perdido && !ganhou) c.justas++; else if (d.some((x) => x.como === 'não abriu' || x.como === 'não pagou')) c.cobradas++; else c.anuladas++;
  if (trapaca === 'honesto' && (perdido || ganhou)) falhas.push([z, 'honesto', 'resultado diferente do que os dois viram', d.map((x) => x.como)]);
  // 1. carta que era do honesto e que ele nunca viu perder continua dele, aconteça o que acontecer
  // 2. prêmio de um duelo que a cadeia deu por jogado também é dele; só some o prêmio de duelo anulado
  const valeu = (id) => d.find((x) => x.id === id)?.valeu, nunca = [...originais.filter((h) => !jaPerdeu.has(h)), ...[...premio].filter(([, id]) => valeu(id)).map(([h]) => h)].filter((h) => !fim[bom].includes(h)); if (nunca?.length) { c.perdeuCarta++; falhas.push([z, trapaca, 'honesto perdeu carta que não tinha perdido', nunca, d.map((x) => [x.como, x.lados.map((l) => NOME.indexOf(l))])]); }
  if (d.some((x) => x.deve && x.lados[x.deve.quem] === NOME[bom] && x.como !== 'pago')) falhas.push([z, trapaca, 'honesto ficou devendo']);
}
console.table(conta); console.log(`${duelos} duelos em ${total} partidas · prazo da mesa ${JANELA} blocos`); for (const f of falhas.slice(0, 8)) console.log('✗', JSON.stringify(f)); if (falhas.length) { console.log(falhas.length, 'falhas'); process.exit(1); } console.log('✓ o honesto nunca perdeu além do resultado que viu');
