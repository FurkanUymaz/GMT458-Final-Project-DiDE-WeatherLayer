'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PLACES } = require('../lib/places');

test('PLACES: 81 il + ilceler, gecerli ve benzersiz', () => {
  const prov = PLACES.filter((p) => p.kind === 'province');
  assert.equal(prov.length, 81);
  assert.ok(PLACES.length > 81);
  assert.equal(new Set(PLACES.map((p) => p.name)).size, PLACES.length);
  assert.ok(PLACES.every((p) => p.lat > 35 && p.lat < 43 && p.lng > 25 && p.lng < 45));
  assert.ok(PLACES.some((p) => p.name === 'Etimesgut') && PLACES.some((p) => p.name === 'Beytepe'));
});