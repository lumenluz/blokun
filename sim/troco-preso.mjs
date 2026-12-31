// Quanto do saldo espera 12 blocos depois de perder uma aposta, com e sem a divisão.   node sim/troco-preso.mjs [sorteios]
// Usa a escolha de moedas do app (juntar) e a divisão do app (repartir). Confere que nenhum kostab some.
import { juntar } from '../src/monolito/negocio.js';
import { FICHA, FICHAS, PARTES, repartir } from '../src/monolito/duelo.js';
const TAXA = 10_000, COIN = 1e8, N = +(process.argv[2] ?? 200_000); let q = 31122026; const R = () => (q = q * 48271 % 2147483647) / 2147483647, r = {};
for (let i = 0; i < N; i++) {
  const saldo = Math.floor((3 + R() * 197) * COIN), resto = saldo - FICHAS * FICHA - TAXA, aposta = Math.floor((.01 + R() * .2) * resto), faixa = saldo < 20 * COIN ? '3 a 20 BLUN' : saldo < 80 * COIN ? '20 a 80 BLUN' : '80 a 200 BLUN', partes = repartir(resto); if (partes.length > PARTES || partes.reduce((a, b) => a + b, 0) !== resto) throw new Error('kostab perdido');
  for (const [nome, l] of [['uma moeda', [resto]], ['dividido', partes]]) { const { troco } = juntar(l.map((value, k) => ({ value, key: String(k) })), aposta + TAXA), o = r[faixa] ??= { sorteios: 0, 'uma moeda': 0, dividido: 0 }; o[nome] += troco / saldo * 100; if (nome === 'dividido') o.sorteios++; }
}
for (const o of Object.values(r)) for (const k of ['uma moeda', 'dividido']) o[k] = `${(o[k] / o.sorteios).toFixed(1)}% preso`; console.log('Média do saldo que fica esperando depois de perder uma aposta de 1% a 21% do saldo'); console.table(r); console.log('✓ nenhum kostab sumiu na divisão');
