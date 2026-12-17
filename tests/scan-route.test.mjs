// Links diretos da Transparência: leitura estrita (nada de entrada estranha vira navegação) e ida e volta.
import assert from 'node:assert/strict';
import { lerRota, rotaDe, linkPublico } from '../src/ui/scan-route.js';
import { NET } from '../src/core/params.js';

const H = 'a'.repeat(64), A = NET.hrp + 'ae3swd3lb6g3fobxuq64gxi7jk5qk2rq5z5zu5v6pxexfkhfvumvp6zpyn2q';
assert.equal(lerRota('#cadeia'), undefined);
assert.equal(lerRota(''), undefined);
assert.equal(lerRota('#scanner'), undefined);
assert.equal(lerRota('#scan'), null);
assert.deepEqual(lerRota('#scan/bloco/1085'), { kind: 'block', ref: '1085' });
assert.deepEqual(lerRota('#scan/bloco/' + H.toUpperCase()), { kind: 'block', ref: H });
assert.deepEqual(lerRota('#scan/tx/' + H), { kind: 'tx', txid: H });
assert.deepEqual(lerRota('#scan/endereco/' + A), { kind: 'addr', text: A });
for (const ruim of ['#scan/bloco/-1', '#scan/bloco/12a', '#scan/tx/123', '#scan/endereco/<img>', '#scan/endereco/' + encodeURIComponent('"><script>'), '#scan/xyz/1', '#scan/tx/%E0%A4%A']) assert.equal(lerRota(ruim), null, ruim);
const chain = { entries: new Map([[H, { height: 7 }], ['b'.repeat(64), { height: 7 }]]), best: { 7: H } };
assert.equal(rotaDe({ kind: 'block', hex: H }, chain), 'scan/bloco/7');
assert.equal(rotaDe({ kind: 'block', hex: 'b'.repeat(64) }, chain), 'scan/bloco/' + 'b'.repeat(64), 'fora da principal vai pelo hash');
assert.equal(rotaDe({ kind: 'tx', txid: H }), 'scan/tx/' + H);
assert.equal(rotaDe(null), 'scan');
for (const v of [{ kind: 'tx', txid: H }, { kind: 'addr', text: A }]) assert.deepEqual(lerRota('#' + rotaDe(v)), v);
if (NET.id === 'blokun-1') assert.equal(linkPublico('scan/tx/' + H), 'https://blokun.org/#scan/tx/' + H);
console.log('✓ Links diretos da Transparência: leitura estrita e ida e volta');
