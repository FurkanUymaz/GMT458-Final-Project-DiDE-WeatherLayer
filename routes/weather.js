'use strict';
/**
 * Hava durumu proxy'si: /api/public/weather/grid
 *  - Tarayici dogrudan Open-Meteo'ya gitmez; sunucu tek istekle butun grid noktalarini ceker.
 *  - Yanit bellekte WEATHER_CACHE_TTL_MS (varsayilan 5 dk) kadar tutulur.
 *  - Open-Meteo her koordinati ayri "cagri" sayar; bu yuzden dakikalik butce (WEATHER_BUDGET_PER_MIN)
 *    ve 429 sonrasi 60 sn bekleme (cooldown) uygulanir. Butce/limit dolunca once ayni bolgeyi kapsayan
 *    onbellekteki veri (STALE) verilir, yoksa 503 doner.
 *  - Giris gerektirmez (misafirler de gorebilir).
 *  - Yanit basligi X-Weather-Cache: HIT | MISS | STALE | DEMO  (yuk testlerinde olculebilir)
 */
const express = require('express');
const { parseBBox, buildGrid, classify, demoField } = require('../lib/weather-utils');
const { PLACES } = require('../lib/places');

const router = express.Router();

const TTL_MS = Number(process.env.WEATHER_CACHE_TTL_MS) || 5 * 60 * 1000;
const CACHE_ENABLED = String(process.env.WEATHER_CACHE || 'true').toLowerCase() !== 'false';
const UPSTREAM = process.env.WEATHER_API_URL || 'https://api.open-meteo.com/v1/forecast';
const BUDGET_PER_MIN = Number(process.env.WEATHER_BUDGET_PER_MIN) || 400;
const COOLDOWN_MS = 60 * 1000;
const TIMEOUT_MS = 8000;
const MAX_CACHE_ENTRIES = 200;
const VARS = 'temperature_2m,precipitation,rain,snowfall,cloud_cover,visibility,weather_code,wind_speed_10m,wind_direction_10m';
const LIMIT_CODES = new Set(['cooldown', 'budget', 'rate_limited']);

const cache = new Map();    // key -> { at, points, bounds }
const inflight = new Map(); // key -> Promise
const spent = [];           // son 60 sn'de harcanan koordinat sayisi
let cooldownUntil = 0;

const upErr = (code) => { const e = new Error(code); e.code = code; return e; };

function budgetAllows(n) {
  const now = Date.now();
  while (spent.length && now - spent[0].t > 60000) spent.shift();
  return spent.reduce((a, b) => a + b.n, 0) + n <= BUDGET_PER_MIN;
}

async function fetchUpstream(points) {
  if (Date.now() < cooldownUntil) throw upErr('cooldown');
  if (!budgetAllows(points.length)) throw upErr('budget');
  spent.push({ t: Date.now(), n: points.length });
  const lat = points.map((p) => p.lat).join(',');
  const lng = points.map((p) => p.lng).join(',');
  const url = `${UPSTREAM}?latitude=${lat}&longitude=${lng}&current=${VARS}&wind_speed_unit=ms`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (r.status === 429) { cooldownUntil = Date.now() + COOLDOWN_MS; throw upErr('rate_limited'); }
    if (!r.ok) throw upErr(`upstream_${r.status}`);
    const json = await r.json();
    const arr = Array.isArray(json) ? json : [json];
    if (arr.length !== points.length) throw upErr('upstream_length_mismatch');
    return arr.map((rec, i) => {
      const meta = points[i].name ? { name: points[i].name, kind: points[i].kind } : {};
      return { ...meta, lat: points[i].lat, lng: points[i].lng, ...classify(rec.current) };
    });
  } finally {
    clearTimeout(timer);
  }
}

function boundsOf(points) {
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  return { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lngs), east: Math.max(...lngs) };
}

function remember(key, points) {
  if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  // 'places' duzenli bir grid degil: bbox yedegi (findCovering) olarak kullanilmaz
  cache.set(key, { at: Date.now(), points, bounds: boundsOf(points), covering: key !== 'places' });
}

/** Istenen bbox'i tamamen kapsayan (eski de olsa) en yeni onbellek kaydi. */
function findCovering(bbox) {
  let best = null;
  for (const e of cache.values()) {
    if (!e.covering) continue;
    const b = e.bounds;
    if (b.south <= bbox.south && b.north >= bbox.north && b.west <= bbox.west && b.east >= bbox.east && (!best || e.at > best.at)) best = e;
  }
  return best;
}

async function getPoints(key, grid, bbox) {
  const hit = CACHE_ENABLED ? cache.get(key) : null;
  if (hit && Date.now() - hit.at < TTL_MS) return { points: hit.points, at: hit.at, status: 'HIT' };
  try {
    let p = inflight.get(key);
    if (!p) {
      p = fetchUpstream(grid.points).finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    const points = await p;
    const at = Date.now();
    if (CACHE_ENABLED) remember(key, points);
    return { points, at, status: 'MISS' };
  } catch (e) {
    if (hit) return { points: hit.points, at: hit.at, status: 'STALE' };
    const cov = CACHE_ENABLED && bbox ? findCovering(bbox) : null;
    if (cov) return { points: cov.points, at: cov.at, status: 'STALE' };
    throw e;
  }
}

router.get('/grid', async (req, res) => {
  const bbox = parseBBox(req.query);
  if (!bbox) return res.status(400).json({ error: 'gecersiz_bbox' });
  const grid = buildGrid(bbox);
  if (!grid) return res.status(400).json({ error: 'bbox_cok_genis' });

  const demo = String(req.query.demo || '').toLowerCase();
  if (['rain', 'snow', 'fog', 'wind', 'all'].includes(demo)) {
    res.set('X-Weather-Cache', 'DEMO');
    return res.json({ ok: true, demo, step: grid.step, fetchedAt: new Date().toISOString(), points: demoField(grid.points, demo) });
  }

  try {
    const { points, at, status } = await getPoints(grid.key, grid, bbox);
    res.set('X-Weather-Cache', status);
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ ok: true, source: 'open-meteo', step: grid.step, cache: status, fetchedAt: new Date(at).toISOString(), points });
  } catch (e) {
    console.warn('[WEATHER] upstream error:', e.message);
    if (LIMIT_CODES.has(e.code)) {
      res.set('Retry-After', '30');
      return res.status(503).json({ error: 'hava_limit' });
    }
    return res.status(502).json({ error: 'hava_servisi_hatasi' });
  }
});

/** Sabit yer listesi (81 il + Ankara ilceleri): gorunumden bagimsiz, tek istek, onbellekli. */
router.get('/places', async (req, res) => {
  if (String(req.query.demo || '').toLowerCase() === 'all') {
    res.set('X-Weather-Cache', 'DEMO');
    return res.json({ ok: true, demo: 'all', fetchedAt: new Date().toISOString(), points: demoField(PLACES, 'all') });
  }
  try {
    const { points, at, status } = await getPoints('places', { points: PLACES }, null);
    res.set('X-Weather-Cache', status);
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ ok: true, source: 'open-meteo', cache: status, fetchedAt: new Date(at).toISOString(), points });
  } catch (e) {
    console.warn('[WEATHER] upstream error (places):', e.message);
    if (LIMIT_CODES.has(e.code)) { res.set('Retry-After', '30'); return res.status(503).json({ error: 'hava_limit' }); }
    return res.status(502).json({ error: 'hava_servisi_hatasi' });
  }
});

// Testler icin
router._cache = cache;
router._reset = () => { cache.clear(); inflight.clear(); spent.length = 0; cooldownUntil = 0; };
module.exports = router;