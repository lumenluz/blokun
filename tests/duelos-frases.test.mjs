// O que a tela diz no fim do duelo tem de ser o que aconteceu com as cartas e o dinheiro.   node tests/duelos-frases.test.mjs
import assert from 'node:assert/strict';
import { fraseDoFim, placarDe } from '../src/ui/duelos.js';
import { setLanguage } from '../src/ui/i18n.js';
setLanguage('pt-BR', { setItem() {} });
const q = (o) => ({ eu: 0, tipo: 'carta', como: 'jogado', deve: null, perdidas: [[], []], ...o }), ve = (o, re) => assert.match(fraseDoFim(q(o)), re);
ve({ perdidas: [[1], [2]] }, /Empate.*levou 1 carta.*entregou 1 carta/); ve({}, /Empate.*Nada mudou/); ve({ perdidas: [[], [2, 3]] }, /venceu e levou 2 cartas/); ve({ perdidas: [[1], [2, 3]] }, /venceu.*levou 2 cartas.*entregou 1 carta/);
ve({ eu: 1, perdidas: [[1], [2, 3]] }, /perdeu.*entregou 2 cartas.*levou 1 carta/); ve({ eu: 1, perdidas: [[], [2]] }, /perdeu 1 carta/); ve({ como: 'não abriu', perdidas: [[], [2, 3]] }, /venceu e levou 2 cartas/);
const b = { tipo: 'blun', deve: { quem: 1, valor: 2e8 } }; ve({ ...b, como: 'pago' }, /venceu e recebeu 2/); ve({ ...b, eu: 1, como: 'pago' }, /perdeu e pagou 2/); ve({ ...b, como: 'não pagou', perdidas: [[], [5]] }, /venceu e levou 1 carta/); ve({ tipo: 'blun', como: 'empate' }, /Empate.*Nada mudou/);
ve({ como: 'ninguém aceitou' }, /Ninguém aceitou/); ve({ como: 'ninguém abriu' }, /Ninguém abriu/);
// o número do resultado é o que decide, com as casas que decidem
assert.equal(placarDe({ g: 28.5, p: 0 }), '28,5×'); assert.equal(placarDe({ g: 11.5, p: 1 }), '23×'); assert.equal(placarDe({ g: 3.84, p: 2 }), '3,84×'); assert.equal(placarDe({ g: 1358, p: 0 }), '1.358×');
console.log('  ✓ fim do duelo: a frase e a força mostradas são as que valeram');
