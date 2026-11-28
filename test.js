// Ejecutar con: node test.js
const assert = require('node:assert');
const { distribute, splitExpense, balances, settle } = require('./calc.js');

// 10,00 € entre 3: nadie pierde un céntimo y el sobrante se ve
const d = distribute(1000, { a: 1, b: 1, c: 1 });
assert.strictEqual(Object.values(d.shares).reduce((s, v) => s + v, 0), 1000);
assert.strictEqual(d.extra.length, 1);

// Escenario 1: cena de 96 € entre 5, con 18 € de vino que Carla no bebe
const people = ['lu', 'ca', 'an', 'ma', 'pa'];
const cena = { amount: 9600, payer: 'lu', mode: 'igual', among: people, lines: [{ amount: 1800, among: people.filter(p => p !== 'ca') }] };
const s = splitExpense(cena);
assert.strictEqual(s.owed.ca, 1560);          // 78 / 5
assert.strictEqual(s.owed.an, 1560 + 450);    // + 18 / 4

// Familias por peso (niño = 0,5): 840 € entre pesos 3, 2 y 2
const casa = splitExpense({ amount: 84000, mode: 'partes', shares: { a: 3, b: 2, c: 2 } });
assert.deepStrictEqual(casa.owed, { a: 36000, b: 24000, c: 24000 });

// Multidivisa: 10.000 HUF a 0,0025 € = 25,00 €
assert.strictEqual(splitExpense({ amount: 1000000, rate: 0.0025, mode: 'igual', among: ['a'] }).total, 2500);

// Liquidación: los saldos suman cero y los pagos los dejan a cero
const trip = { people: people.map(id => ({ id })), expenses: [cena], payments: [] };
const bal = balances(trip);
assert.strictEqual(Object.values(bal).reduce((a, v) => a + v, 0), 0);
const pagos = settle(bal);
assert.strictEqual(pagos.length, 4);
pagos.forEach(p => { bal[p.from] += p.amount; bal[p.to] -= p.amount; });
assert.ok(Object.values(bal).every(v => v === 0));

console.log('OK: todas las comprobaciones pasan');
