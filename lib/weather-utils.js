'use strict';
/**
 * Saf (pure) yardimci fonksiyonlar: bbox dogrulama, grid uretimi, hava sinifi.
 * Ag/Express bagimliligi yoktur, bu yuzden birim testi kolaydir.
 */

const STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10];

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const FOG_CODES = new Set([45, 48]);

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/** Sorgu parametrelerinden (south,west,north,east) bbox uretir; gecersizse null. */
function parseBBox(q) {
  const s = Number(q && q.south), w = Number(q && q.west);
  const n = Number(q && q.north), e = Number(q && q.east);
  if ([s, w, n, e].some((v) => !Number.isFinite(v))) return null;
  const bbox = {
    south: clamp(s, -85, 85), west: clamp(w, -180, 180),
    north: clamp(n, -85, 85), east: clamp(e, -180, 180),
  };
  if (bbox.south >= bbox.north || bbox.west >= bbox.east) return null;
  return bbox;
}

/**
 * Bbox'i sabit bir adim izgarasina oturtur ve ~target x target nokta uretir.
 * Adim sabit oldugu icin yakin bolgeler ayni noktalari (ve ayni cache anahtarini) uretir.
 * maxPoints asilirsa null doner (bbox cok genis).
 */
function buildGrid(bbox, maxPoints = 64, target = 6) {
  const span = Math.max(bbox.north - bbox.south, bbox.east - bbox.west);
  let idx = STEPS.findIndex((s) => span / s <= target);
  if (idx < 0) idx = STEPS.length - 1;
  for (; idx < STEPS.length; idx++) {
    const step = STEPS[idx];
    const lat0 = Math.floor(bbox.south / step), lat1 = Math.ceil(bbox.north / step);
    const lng0 = Math.floor(bbox.west / step), lng1 = Math.ceil(bbox.east / step);
    const count = (lat1 - lat0 + 1) * (lng1 - lng0 + 1);
    if (count > maxPoints) continue;
    const points = [];
    for (let i = lat0; i <= lat1; i++) {
      for (let j = lng0; j <= lng1; j++) {
        points.push({ lat: round(clamp(i * step, -85, 85), 4), lng: round(clamp(j * step, -180, 180), 4) });
      }
    }
    const key = `${step}|${lat0}|${lat1}|${lng0}|${lng1}`;
    return { step, key, points };
  }
  return null;
}

/** Open-Meteo "current" kaydini 0-1 yogunluklara ceviri (sis/yagmur/kar/ruzgar). */
function classify(cur) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const code = num(cur && cur.weather_code);
  const rainMm = num(cur && cur.rain) ?? 0;
  const snowCm = num(cur && cur.snowfall) ?? 0;
  const vis = num(cur && cur.visibility);
  const ws = num(cur && cur.wind_speed_10m) ?? 0;
  const wd = num(cur && cur.wind_direction_10m);

  let rain = clamp(rainMm / 4, 0, 1);
  if (code !== null && RAIN_CODES.has(code)) rain = Math.max(rain, 0.3);

  let snow = clamp(snowCm / 2, 0, 1);
  if (code !== null && SNOW_CODES.has(code)) snow = Math.max(snow, 0.3);

  let fog = 0;
  if (vis !== null && vis < 1000) fog = clamp(1 - vis / 1000, 0.3, 1);
  if (code !== null && FOG_CODES.has(code)) fog = Math.max(fog, 0.6);

  return {
    rain: round(rain, 2), snow: round(snow, 2), fog: round(fog, 2),
    wind: round(clamp(ws / 20, 0, 1), 2), windSpeed: round(ws, 2), windDir: wd,
    temp: num(cur && cur.temperature_2m), cloud: num(cur && cur.cloud_cover), code,
    visibility: vis,
  };
}

/** Gercek hava olayi yokken gelistirme/sunum icin sahte, deterministik alan. */
function demoAllFor(p) {
  const f = (a, b, k) => Math.sin(p.lat * a + b) * Math.cos(p.lng * a - b) + k * Math.sin(p.lat * 61 + b) * Math.cos(p.lng * 57);
  let rain = clamp((f(4, 0, 0.35) - 0.2) * 1.8, 0, 1);
  let snow = clamp((f(3.1, 2, 0.35) - 0.3) * 2.0, 0, 1);
  const fog = clamp((f(5.3, 4, 0.35) - 0.35) * 2.2, 0, 1);
  if (rain > 0 && snow > 0) { if (rain >= snow) snow = 0; else rain = 0; }   // ayni yerde ikisi birden olmasin
  const ws = 2 + 14 * (0.5 + 0.5 * Math.sin(p.lat * 2.3) * Math.cos(p.lng * 2.1));
  return {
    rain: round(rain, 2), snow: round(snow, 2), fog: round(fog, 2),
    wind: round(clamp(ws / 20, 0, 1), 2), windSpeed: round(ws, 2),
    windDir: Math.round(((p.lat * 40 + p.lng * 25) % 360 + 360) % 360),
    temp: snow > 0 ? -2 : 8, cloud: 100, code: null,
    visibility: fog > 0 ? Math.round(1000 * (1 - fog)) : 20000,
  };
}

function demoField(points, type) {
  return points.map((p) => {
    if (type === 'all') return { ...p, ...demoAllFor(p) };
    const v = 0.55 + 0.45 * Math.sin(p.lat * 7) * Math.cos(p.lng * 7);
    const base = { ...p, rain: 0, snow: 0, fog: 0, wind: 0, windSpeed: 0, windDir: null, temp: null, cloud: null, code: null, visibility: null };
    const val = round(clamp(v, 0.05, 1), 2);
    if (type === 'rain' || type === 'snow' || type === 'fog') base[type] = val;
    if (type === 'wind') {
      base.wind = val; base.windSpeed = round(val * 20, 2);
      base.windDir = Math.round(((Math.sin(p.lat * 3) + Math.cos(p.lng * 3)) * 45 + 270 + 360) % 360);
    }
    return base;
  });
}

module.exports = { STEPS, parseBBox, buildGrid, classify, demoField };