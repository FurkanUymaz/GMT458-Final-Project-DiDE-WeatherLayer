'use strict';

const express = require('express');

const {
  parseBBox,
  buildGrid,
  classify,
  demoField
} = require('../lib/weather-utils');

const { PLACES } = require('../lib/places');

const router = express.Router();

const TTL_MS =
  Number(process.env.WEATHER_CACHE_TTL_MS) || 30 * 60 * 1000;

const CACHE_ENABLED =
  String(process.env.WEATHER_CACHE || 'true')
    .toLowerCase() !== 'false';

const UPSTREAM =
  process.env.WEATHER_API_URL ||
  'https://api.open-meteo.com/v1/forecast';

const BUDGET_PER_MIN =
  Number(process.env.WEATHER_BUDGET_PER_MIN) || 400;

const COOLDOWN_MS = 60 * 1000;
const TIMEOUT_MS = 8000;
const MAX_STALE_MS = 2 * 60 * 60 * 1000;

const VARS =
  'temperature_2m,precipitation,rain,snowfall,' +
  'cloud_cover,visibility,weather_code,' +
  'wind_speed_10m,wind_direction_10m';

const LIMIT_CODES = new Set([
  'cooldown',
  'budget',
  'rate_limited'
]);

const cache = new Map();
const inflight = new Map();
const spent = [];

let cooldownUntil = 0;

const upErr = (code) => {
  const e = new Error(code);
  e.code = code;
  return e;
};

// Dakikalık koordinat kontrolü
function budgetAllows(n) {
  const now = Date.now();

  while (spent.length && now - spent[0].t > 60000) {
    spent.shift();
  }

  return spent.reduce((a, b) => a + b.n, 0) + n
    <= BUDGET_PER_MIN;
}

// Open-Meteo üzerinden canlı veri alma
async function fetchUpstream(points) {

  if (Date.now() < cooldownUntil) {
    throw upErr('cooldown');
  }

  if (!budgetAllows(points.length)) {
    throw upErr('budget');
  }

  spent.push({
    t: Date.now(),
    n: points.length
  });

  const lat = points.map(p => p.lat).join(',');
  const lng = points.map(p => p.lng).join(',');

  const url =
    `${UPSTREAM}?latitude=${lat}` +
    `&longitude=${lng}` +
    `&current=${VARS}` +
    `&wind_speed_unit=ms`;

  const ctrl = new AbortController();

  const timer = setTimeout(
    () => ctrl.abort(),
    TIMEOUT_MS
  );

  try {
    const r = await fetch(url, {
      signal: ctrl.signal
    });

    if (r.status === 429) {

      const retry = r.headers.get('retry-after');

      const delay = Number.isFinite(Number(retry))
        ? Number(retry) * 1000
        : Date.parse(retry) - Date.now();

      cooldownUntil =
        Date.now() + Math.max(COOLDOWN_MS, delay || 0);

      throw upErr('rate_limited');
    }

    if (!r.ok) {
      throw upErr(`upstream_${r.status}`);
    }

    const json = await r.json();

    const arr = Array.isArray(json)
      ? json
      : [json];

    if (arr.length !== points.length) {
      throw upErr('upstream_length_mismatch');
    }

    return arr.map((rec, i) => {

      if (!rec?.current) {
        throw upErr('missing_current');
      }

      const meta = points[i].name
        ? {
            name: points[i].name,
            kind: points[i].kind
          }
        : {};

      return {
        ...meta,
        lat: points[i].lat,
        lng: points[i].lng,
        ...classify(rec.current)
      };
    });

  } finally {
    clearTimeout(timer);
  }
}

// Places ve Grid için ortak önbellek
async function live() {

  const key = 'places';

  const old =
    CACHE_ENABLED && cache.get(key);

  if (old && Date.now() - old.at < TTL_MS) {
    return {
      ...old,
      status: 'HIT'
    };
  }

  if (inflight.has(key)) {
    return inflight.get(key);
  }

  const pending = fetchUpstream(PLACES)
    .then(points => {

      const entry = {
        points,
        at: Date.now()
      };

      if (CACHE_ENABLED) {
        cache.set(key, entry);
      }

      return {
        ...entry,
        status: 'MISS'
      };
    })
    .catch(err => {

      console.warn(
        '[WEATHER] Ankara:',
        err.message
      );

      // API çalışmazsa en fazla 2 saatlik eski veriyi kullan
      if (
        old &&
        Date.now() - old.at <= MAX_STALE_MS
      ) {
        return {
          ...old,
          status: 'STALE'
        };
      }

      throw err;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, pending);

  return pending;
}

// En yakın hava durumu noktasını bul
function nearest(p) {

  let best = 30;
  let index = -1;

  PLACES.forEach((q, i) => {

    const km = Math.hypot(
      (q.lat - p.lat) * 111,
      (q.lng - p.lng) * 85
    );

    if (km <= best) {
      best = km;
      index = i;
    }
  });

  return index;
}

// Grid ve Places isteklerini yönet
function handle(isGrid) {

  return async (req, res) => {

    let samples;
    let step;

    if (isGrid) {

      const b = parseBBox(req.query);

      if (!b) {
        return res.status(400).json({
          error: 'gecersiz_bbox'
        });
      }

      // Ankara çalışma alanı
      const area = {
        south: Math.max(39.30, b.south),
        north: Math.min(40.50, b.north),
        west: Math.max(31.79, b.west),
        east: Math.min(33.28, b.east)
      };

      const empty = () => res.json({
        ok: true,
        points: [],
        step: step || 0.05,
        source: 'outside_coverage',
        fetchedAt: null,
        cache: 'NONE'
      });

      if (
        area.south >= area.north ||
        area.west >= area.east
      ) {
        return empty();
      }

      const grid = buildGrid(area);

      if (!grid) {
        return res.status(400).json({
          error: 'bbox_cok_genis'
        });
      }

      step = grid.step;

      samples = grid.points
        .map(p => ({
          ...p,
          index: nearest(p)
        }))
        .filter(p => p.index >= 0);

      if (!samples.length) {
        return empty();
      }
    }

    // Demo verisi
    const demo =
      String(req.query.demo || '').toLowerCase();

    if (
      demo === 'all' ||
      (
        isGrid &&
        ['rain', 'snow', 'fog', 'wind'].includes(demo)
      )
    ) {

      res.set('X-Weather-Cache', 'DEMO');

      return res.json({
        ok: true,
        demo,
        step,
        fetchedAt: new Date().toISOString(),

        points: demoField(
          isGrid
            ? samples.map(({ lat, lng }) => ({
                lat,
                lng
              }))
            : PLACES,
          demo
        )
      });
    }

    // Canlı hava durumu
    try {

      const {
        points,
        at,
        status
      } = await live();

      const data = isGrid
        ? samples.map(({ lat, lng, index }) => {

            const {
              name,
              kind,
              ...values
            } = points[index];

            return {
              ...values,
              lat,
              lng,
              sourcePlace: name
            };
          })
        : points;

      res.set('X-Weather-Cache', status);

      res.set(
        'Cache-Control',
        status === 'STALE'
          ? 'no-store'
          : 'public, max-age=60'
      );

      return res.json({
        ok: true,
        source: 'open-meteo',
        step,
        method: isGrid ? 'nearest' : 'direct',
        cache: status,
        fetchedAt: new Date(at).toISOString(),
        points: data
      });

    } catch (err) {

      if (LIMIT_CODES.has(err.code)) {

        const wait = Math.max(
          1,
          Math.ceil(
            (cooldownUntil - Date.now()) / 1000
          )
        );

        res.set(
          'Retry-After',
          String(err.code === 'budget' ? 60 : wait)
        );

        return res.status(503).json({
          error: 'hava_limit'
        });
      }

      return res.status(502).json({
        error: 'hava_servisi_hatasi'
      });
    }
  };
}

router.get('/places', handle(false));
router.get('/grid', handle(true));

// Testler için
router._cache = cache;

router._reset = () => {
  cache.clear();
  inflight.clear();
  spent.length = 0;
  cooldownUntil = 0;
};

module.exports = router;