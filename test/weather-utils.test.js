'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBBox, buildGrid, classify, demoField } = require('../lib/weather-utils');

test('parseBBox: gecerli ve gecersiz girdiler', () => {
  assert.deepEqual(parseBBox({ south: '39.8', west: '32.6', north: '40', east: '32.9' }),
    { south: 39.8, west: 32.6, north: 40, east: 32.9 });
  assert.equal(parseBBox({ south: '40', west: '32', north: '39', east: '33' }), null);
  assert.equal(parseBBox({ south: 'a', west: '1', north: '2', east: '3' }), null);
  assert.equal(parseBBox({}), null);
});

test('buildGrid: nokta sayisi sinirli ve noktalar bbox\'i kapsiyor', () => {
  const bbox = { south: 39.8, west: 32.6, north: 40.1, east: 33.0 };
  const g = buildGrid(bbox);
  assert.ok(g.points.length > 0 && g.points.length <= 100);
  const lats = g.points.map((p) => p.lat), lngs = g.points.map((p) => p.lng);
  assert.ok(Math.min(...lats) <= bbox.south && Math.max(...lats) >= bbox.north);
  assert.ok(Math.min(...lngs) <= bbox.west && Math.max(...lngs) >= bbox.east);
});

test('buildGrid: yakin iki bbox ayni cache anahtarini uretir', () => {
  const a = buildGrid({ south: 39.81, west: 32.61, north: 40.05, east: 32.95 });
  const b = buildGrid({ south: 39.82, west: 32.62, north: 40.04, east: 32.94 });
  assert.equal(a.key, b.key);
});

test('buildGrid: asiri genis bbox null doner', () => {
  assert.equal(buildGrid({ south: -85, west: -180, north: 85, east: 180 }, 20), null);
});

test('classify: yagmur, kar, sis, ruzgar', () => {
  assert.ok(classify({ rain: 2, weather_code: 61 }).rain >= 0.5);
  assert.ok(classify({ weather_code: 71, snowfall: 0 }).snow >= 0.3);
  assert.ok(classify({ weather_code: 45 }).fog >= 0.6);
  assert.ok(classify({ visibility: 200 }).fog >= 0.8);
  assert.equal(classify({ visibility: 42180 }).fog, 0);
  const w = classify({ wind_speed_10m: 10, wind_direction_10m: 170 });
  assert.equal(w.wind, 0.5);
  assert.equal(w.windDir, 170);
});

test('classify: eksik/null alanlar hata vermez', () => {
  const c = classify({ visibility: null, weather_code: null });
  assert.equal(c.rain, 0);
  assert.equal(c.fog, 0);
  assert.doesNotThrow(() => classify(undefined));
});

test('demoField: sadece istenen tur dolu', () => {
  const pts = demoField([{ lat: 39.9, lng: 32.7 }], 'snow');
  assert.ok(pts[0].snow > 0);
  assert.equal(pts[0].rain, 0);
});

test('demoField all: farkli olaylar ve olaysiz noktalar uretir', () => {
  const pts = [];
  for (let la = 36; la <= 42; la += 0.5) for (let lo = 26; lo <= 44; lo += 0.5) pts.push({ lat: la, lng: lo });
  const out = demoField(pts, 'all');
  assert.ok(out.some((p) => p.rain > 0) && out.some((p) => p.snow > 0) && out.some((p) => p.fog > 0));
  assert.ok(out.some((p) => p.rain === 0 && p.snow === 0 && p.fog === 0));
  assert.ok(out.every((p) => !(p.rain > 0 && p.snow > 0)));
  assert.ok(out.every((p) => p.windSpeed >= 2 && p.windSpeed <= 16));
  assert.ok(out.filter((p) => p.fog > 0).every((p) => p.visibility < 1000));
});