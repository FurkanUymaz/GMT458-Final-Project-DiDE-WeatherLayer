'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { windToUV, buildGridIndex, sampleGrid, sampleGridMulti, rampColor, band, legendRanges, flowArrow, haversineKm, nearestPlace } = require('../public/weather-layer.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('windToUV: ruzgarin geldigi yon -> akis yonu', () => {
  const east = windToUV(10, 90);   // dogudan esiyor -> bati'ya (u<0)
  near(east.u, -10); near(east.v, 0, 1e-9);
  const north = windToUV(5, 0);    // kuzeyden -> guney'e (v<0)
  near(north.u, 0, 1e-9); near(north.v, -5);
  assert.deepEqual(windToUV(null, 10), { u: 0, v: 0 });
});

const pts = [
  { lat: 0, lng: 0, a: 0 }, { lat: 0, lng: 1, a: 10 },
  { lat: 1, lng: 0, a: 20 }, { lat: 1, lng: 1, a: 30 },
];

test('buildGridIndex: satir/sutun sayisini bulur, bozuk grid null', () => {
  const idx = buildGridIndex(pts);
  assert.equal(idx.nLat, 2); assert.equal(idx.nLng, 2);
  assert.equal(buildGridIndex([]), null);
  assert.equal(buildGridIndex(pts.slice(0, 3)), null);
});

test('sampleGrid: bilineer ara deger ve kenar kelepcesi', () => {
  const idx = buildGridIndex(pts);
  near(sampleGrid(idx, 0.5, 0.5, (p) => p.a), 15);
  near(sampleGrid(idx, 0, 0, (p) => p.a), 0);
  near(sampleGrid(idx, 5, 5, (p) => p.a), 30);     // disarida en yakin kenar
  near(sampleGrid(idx, -3, 0.5, (p) => p.a), 5);
});

test('rampColor: sinirlar ve renk kanallari 0-255', () => {
  for (const t of ['rain', 'snow', 'fog', 'wind']) {
    for (const v of [-1, 0, 0.5, 1, 2]) {
      const c = rampColor(t, v);
      assert.ok(c.every((x) => x >= 0 && x <= 255));
    }
  }
  assert.notDeepEqual(rampColor('wind', 0), rampColor('wind', 1));
});

test('band: hafif/orta/siddetli esikleri', () => {
  assert.equal(band(0), 0);
  assert.equal(band(0.1), 1);
  assert.equal(band(0.4), 2);
  assert.equal(band(0.9), 3);
});

test('legendRanges: tur basina uc aralik, birimler dogru', () => {
  assert.deepEqual(legendRanges('rain'), ['0 < x < 1 mm', '1–2.6 mm', '> 2.6 mm']);
  assert.deepEqual(legendRanges('snow'), ['0 < x < 0.5 cm', '0.5–1.3 cm', '> 1.3 cm']);
  assert.deepEqual(legendRanges('fog'), ['750–999 m', '350–749 m', '< 350 m']);
});

test('flowArrow: ruzgarin gittigi yon oku', () => {
  assert.equal(flowArrow(0, -5), '↓');   // kuzeyden eser, guneye gider
  assert.equal(flowArrow(-5, 0), '←');   // dogudan eser, batiya gider
  assert.equal(flowArrow(3, 3), '↗');
});

test('sampleGridMulti: tek tek ornekleme ile ayni sonucu verir', () => {
  const grid = [{ lat: 0, lng: 0, a: 0, b: 1 }, { lat: 0, lng: 1, a: 10, b: 2 }, { lat: 1, lng: 0, a: 20, b: 3 }, { lat: 1, lng: 1, a: 30, b: 4 }];
  const idx = buildGridIndex(grid);
  const out = [];
  sampleGridMulti(idx, 0.25, 0.75, ['a', 'b'], out);
  near(out[0], sampleGrid(idx, 0.25, 0.75, (p) => p.a));
  near(out[1], sampleGrid(idx, 0.25, 0.75, (p) => p.b));
});

test('haversineKm / nearestPlace: Ankara-Istanbul ~350 km, en yakin yer dogru', () => {
  const d = haversineKm(39.93, 32.86, 41.01, 28.98);
  assert.ok(d > 330 && d < 370, String(d));
  const places = [{ name: 'Etimesgut', lat: 39.95, lng: 32.68 }, { name: 'Beytepe', lat: 39.866, lng: 32.735 }];
  const r = nearestPlace(places, 39.87, 32.74);
  assert.equal(r.place.name, 'Beytepe');
  assert.ok(r.km < 2);
  assert.equal(nearestPlace([], 0, 0), null);
});

test('ruzgar paleti sicaklik gibi okunmaz: kirmizi baskin renk yok', () => {
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const [r, g, b] = rampColor('wind', t);
    assert.ok(!(r > 200 && g < 120 && b < 120));
  }
});