'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

function startApp() {
  const router = require('../routes/weather');
  const app = express();
  app.use('/api/public/weather', router);
  return new Promise((resolve) => {
    const srv = app.listen(0, () => resolve({ srv, port: srv.address().port, router }));
  });
}
const get = (port, path) => new Promise((resolve, reject) => {
  http.get({ port, path }, (res) => {
    let b = ''; res.on('data', (d) => (b += d));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(b) }));
  }).on('error', reject);
});

test('route: MISS sonra HIT, upstream tek kez cagrilir', async () => {
  let calls = 0;
  global.fetch = async (url) => {
    calls++;
    const n = new URL(url).searchParams.get('latitude').split(',').length;
    const rec = { current: { rain: 1, weather_code: 61, wind_speed_10m: 4, wind_direction_10m: 90, visibility: 5000 } };
    return { ok: true, json: async () => (n === 1 ? rec : Array.from({ length: n }, () => rec)) };
  };
  const { srv, port } = await startApp();
  const q = '/api/public/weather/grid?south=39.8&west=32.6&north=40&east=32.9';
  const a = await get(port, q);
  const b = await get(port, q);
  srv.close();
  assert.equal(a.status, 200);
  assert.equal(a.headers['x-weather-cache'], 'MISS');
  assert.equal(b.headers['x-weather-cache'], 'HIT');
  assert.equal(calls, 1);
  assert.ok(a.body.points.length > 1);
  assert.ok(a.body.points[0].rain > 0);
});

test('route: gecersiz bbox 400, demo modu upstream cagirmaz', async () => {
  let calls = 0;
  global.fetch = async () => { calls++; throw new Error('should not be called'); };
  const { srv, port } = await startApp();
  const bad = await get(port, '/api/public/weather/grid?south=1');
  const demo = await get(port, '/api/public/weather/grid?south=39.8&west=32.6&north=40&east=32.9&demo=fog');
  srv.close();
  assert.equal(bad.status, 400);
  assert.equal(demo.status, 200);
  assert.ok(demo.body.points.some((p) => p.fog > 0));
  assert.equal(calls, 0);
});

test('route: upstream hatasinda 502', async () => {
  global.fetch = async () => { throw new Error('network'); };
  const { srv, port, router } = await startApp();
  router._reset();
  const r = await get(port, '/api/public/weather/grid?south=10&west=10&north=10.3&east=10.3');
  srv.close();
  assert.equal(r.status, 502);
});

test('route: 429 -> 503 ve cooldown suresince upstream tekrar cagrilmaz', async () => {
  let calls = 0;
  global.fetch = async () => { calls++; return { ok: false, status: 429, json: async () => ({}) }; };
  const { srv, port, router } = await startApp();
  router._reset();
  const q = '/api/public/weather/grid?south=20&west=20&north=20.3&east=20.3';
  const a = await get(port, q);
  const b = await get(port, q);
  srv.close();
  assert.equal(a.status, 503);
  assert.equal(a.body.error, 'hava_limit');
  assert.equal(b.status, 503);
  assert.equal(calls, 1);
});

test('route: hata aninda bolgeyi kapsayan onbellek STALE olarak doner', async () => {
  const rec = { current: { rain: 0, weather_code: 3, wind_speed_10m: 3, wind_direction_10m: 10, visibility: 20000 } };
  global.fetch = async (url) => {
    const n = new URL(url).searchParams.get('latitude').split(',').length;
    return { ok: true, json: async () => Array.from({ length: n }, () => rec) };
  };
  const { srv, port, router } = await startApp();
  router._reset();
  const wide = await get(port, '/api/public/weather/grid?south=39&west=32&north=40&east=33');
  global.fetch = async () => { throw new Error('network'); };
  const inner = await get(port, '/api/public/weather/grid?south=39.4&west=32.4&north=39.5&east=32.5');
  srv.close();
  assert.equal(wide.headers['x-weather-cache'], 'MISS');
  assert.equal(inner.status, 200);
  assert.equal(inner.headers['x-weather-cache'], 'STALE');
});

test('route: dakikalik butce asilinca 503', async () => {
  const { srv, port, router } = await startApp();
  router._reset();
  global.fetch = async (url) => {
    const n = new URL(url).searchParams.get('latitude').split(',').length;
    const rec = { current: { weather_code: 3 } };
    return { ok: true, json: async () => Array.from({ length: n }, () => rec) };
  };
  let last;
  for (let i = 0; i < 12; i++) last = await get(port, `/api/public/weather/grid?south=${i}&west=${i}&north=${i + 0.3}&east=${i + 0.3}`);
  srv.close();
  assert.equal(last.status, 503);
});

test('places: isimli 93 yer, ikinci istek HIT, upstream tek sefer', async () => {
  let calls = 0, lastN = 0;
  global.fetch = async (url) => {
    calls++;
    lastN = new URL(url).searchParams.get('latitude').split(',').length;
    const rec = { current: { rain: 1.2, weather_code: 61, wind_speed_10m: 5, wind_direction_10m: 200, visibility: 9000 } };
    return { ok: true, json: async () => Array.from({ length: lastN }, () => rec) };
  };
  const { srv, port, router } = await startApp();
  router._reset();
  const a = await get(port, '/api/public/weather/places');
  const b = await get(port, '/api/public/weather/places');
  srv.close();
  assert.equal(a.status, 200);
  assert.equal(a.headers['x-weather-cache'], 'MISS');
  assert.equal(b.headers['x-weather-cache'], 'HIT');
  assert.equal(calls, 1);
  assert.equal(lastN, 93);
  assert.equal(a.body.points.length, 93);
  assert.ok(a.body.points.some((p) => p.name === 'Beytepe' && p.kind === 'district'));
  assert.ok(a.body.points[0].rain > 0);
});

test('places: demo=all hem yerleri hem gridi dondurur, upstream cagrilmaz', async () => {
  let calls = 0;
  global.fetch = async () => { calls++; throw new Error('no'); };
  const { srv, port, router } = await startApp();
  router._reset();
  const pl = await get(port, '/api/public/weather/places?demo=all');
  const gr = await get(port, '/api/public/weather/grid?south=39.8&west=32.6&north=40&east=32.9&demo=all');
  srv.close();
  assert.equal(calls, 0);
  const kinds = (pts, k) => pts.filter((p) => p[k] > 0).length;
  assert.ok(kinds(pl.body.points, 'rain') > 0 && kinds(pl.body.points, 'snow') > 0 && kinds(pl.body.points, 'fog') > 0);
  assert.ok(pl.body.points.some((p) => p.rain === 0 && p.snow === 0 && p.fog === 0), 'acik (olaysiz) yerler de olmali');
  assert.ok(gr.body.points.every((p) => typeof p.windSpeed === 'number'));
});

test('places: bbox yedegi olarak kullanilmaz (grid hatasinda duzensiz nokta donmez)', async () => {
  const rec = { current: { weather_code: 3, wind_speed_10m: 2, wind_direction_10m: 10, visibility: 20000 } };
  global.fetch = async (url) => {
    const n = new URL(url).searchParams.get('latitude').split(',').length;
    return { ok: true, json: async () => Array.from({ length: n }, () => rec) };
  };
  const { srv, port, router } = await startApp();
  router._reset();
  await get(port, '/api/public/weather/places');
  global.fetch = async () => { throw new Error('network'); };
  const r = await get(port, '/api/public/weather/grid?south=39.8&west=32.6&north=40&east=32.9');
  srv.close();
  assert.equal(r.status, 502);
});