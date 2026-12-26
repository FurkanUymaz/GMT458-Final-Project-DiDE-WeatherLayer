// DiDE Ankara • Open-Meteo • Tarayıcı sürümü 1.0
(function (root) {
  'use strict';

  /* ================= Saf yardimcilar (Node'da test edilebilir) ================= */
  const T1 = 0.25, T2 = 0.65;                  // hafif/orta/siddetli esikleri (0-1 yogunluk)
  const SCALE = { rain: 4, snow: 2 };          // yogunluk 1.0 = 4 mm yagmur, 2 cm kar
  const BAND_COL = {
    rain: [[140, 200, 255], [40, 110, 230], [10, 40, 160]],
    snow: [[200, 225, 255], [110, 160, 240], [60, 90, 200]],
    fog: [[210, 214, 218], [165, 172, 180], [110, 118, 128]],
  };
  const BAND_ALPHA = [0.38, 0.52, 0.66];
  const WIND_STOPS = [[170, 220, 200], [80, 170, 200], [60, 100, 190], [120, 60, 170], [80, 0, 110]];   // kirmizi/sari yok: sicaklik gibi okunmasin
  const WIND_MAX = 20;                         // m/s
  const PLACE_SPAN = 3;                        // derece: bundan genis gorunum = yer modu
  const DISTRICT_SPAN = 1.6;                   // derece: ilceler sadece bundan yakinda gorunur

  function windToUV(speed, fromDeg) {
    if (speed == null || fromDeg == null) return { u: 0, v: 0 };
    const r = (fromDeg * Math.PI) / 180;          // windDir: ruzgarin GELDIGI yon
    return { u: -speed * Math.sin(r), v: -speed * Math.cos(r) };  // u: dogu, v: kuzey
  }

  function buildGridIndex(points) {
    if (!points || !points.length) return null;
    const lat0 = points[0].lat;
    let nLng = 0;
    while (nLng < points.length && points[nLng].lat === lat0) nLng++;
    const nLat = Math.floor(points.length / nLng);
    if (nLat * nLng !== points.length) return null;
    const lng0 = points[0].lng;
    const stepLat = nLat > 1 ? points[nLng].lat - lat0 : 1;
    const stepLng = nLng > 1 ? points[1].lng - lng0 : 1;
    return { lat0, lng0, nLat, nLng, stepLat, stepLng, points };
  }

  /** Bilineer ornekleme; tek bir ozellik icin. */
  function sampleGrid(idx, lat, lng, getter) {
    let fi = (lat - idx.lat0) / idx.stepLat;
    let fj = (lng - idx.lng0) / idx.stepLng;
    fi = Math.min(Math.max(fi, 0), idx.nLat - 1);
    fj = Math.min(Math.max(fj, 0), idx.nLng - 1);
    const i0 = Math.floor(fi), j0 = Math.floor(fj);
    const i1 = Math.min(i0 + 1, idx.nLat - 1), j1 = Math.min(j0 + 1, idx.nLng - 1);
    const ti = fi - i0, tj = fj - j0;
    const g = (i, j) => getter(idx.points[i * idx.nLng + j]);
    const a = g(i0, j0), b = g(i0, j1), c = g(i1, j0), d = g(i1, j1);
    return (a * (1 - tj) + b * tj) * (1 - ti) + (c * (1 - tj) + d * tj) * ti;
  }

  /** Bilineer ornekleme; birden cok sayisal ozellik icin (agirliklar bir kez hesaplanir). */
  function sampleGridMulti(idx, lat, lng, keys, out) {
    let fi = (lat - idx.lat0) / idx.stepLat;
    let fj = (lng - idx.lng0) / idx.stepLng;
    fi = Math.min(Math.max(fi, 0), idx.nLat - 1);
    fj = Math.min(Math.max(fj, 0), idx.nLng - 1);
    const i0 = Math.floor(fi), j0 = Math.floor(fj);
    const i1 = Math.min(i0 + 1, idx.nLat - 1), j1 = Math.min(j0 + 1, idx.nLng - 1);
    const ti = fi - i0, tj = fj - j0;
    const P = idx.points;
    const a = P[i0 * idx.nLng + j0], b = P[i0 * idx.nLng + j1], c = P[i1 * idx.nLng + j0], d = P[i1 * idx.nLng + j1];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      out[k] = (a[key] * (1 - tj) + b[key] * tj) * (1 - ti) + (c[key] * (1 - tj) + d[key] * tj) * ti;
    }
    return out;
  }

  const lerp = (a, b, t) => a + (b - a) * t;
  function rampStops(stops, v) {
    const t = Math.min(1, Math.max(0, v)) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i;
    return [lerp(stops[i][0], stops[i + 1][0], f), lerp(stops[i][1], stops[i + 1][1], f), lerp(stops[i][2], stops[i + 1][2], f)];
  }
  function rampColor(type, v) {
    if (type === 'wind') return rampStops(WIND_STOPS, v);
    const c = BAND_COL[type] || BAND_COL.rain;
    return rampStops([c[0], c[1], c[2]], v);
  }

  /** 0: yok, 1: hafif, 2: orta, 3: siddetli */
  function band(v) { return v < 0.02 ? 0 : v < T1 ? 1 : v < T2 ? 2 : 3; }

  const fmt = (n) => String(Math.round(n * 10) / 10);
  function legendRanges(type) {
    if (type === 'rain' || type === 'snow') {
      const k = SCALE[type], u = type === 'rain' ? 'mm' : 'cm', a = T1 * k, b = T2 * k;
      return [`< ${fmt(a)} ${u}`, `${fmt(a)}–${fmt(b)} ${u}`, `> ${fmt(b)} ${u}`];
    }
    const a = Math.round(1000 * (1 - T1)), b = Math.round(1000 * (1 - T2));
    return [`${a}–1000 m`, `${b}–${a} m`, `< ${b} m`];
  }

  const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
  function flowArrow(u, v) {       // ruzgarin GITTIGI yon oku
    const bearing = ((Math.atan2(u, v) * 180) / Math.PI + 360) % 360;
    return ARROWS[Math.round(bearing / 45) % 8];
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371, d2r = Math.PI / 180;
    const dLat = (lat2 - lat1) * d2r, dLng = (lng2 - lng1) * d2r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * d2r) * Math.cos(lat2 * d2r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  /** Verilen noktaya en yakin yer ve km cinsinden uzakligi. */
  function nearestPlace(places, lat, lng) {
    let best = null;
    for (const p of places || []) {
      const d = haversineKm(lat, lng, p.lat, p.lng);
      if (!best || d < best.km) best = { place: p, km: d };
    }
    return best;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { windToUV, buildGridIndex, sampleGrid, sampleGridMulti, rampColor, band, legendRanges, flowArrow, haversineKm, nearestPlace, T1, T2 };
    return;
  }
  if (typeof root.L === 'undefined') return;
  const L = root.L;

  /* ================= Metinler (i18n dosyalarinda weather_* anahtari varsa o kullanilir) ================= */
  const TXT = {
    en: { weather: 'Weather', rain: 'Rain', snow: 'Snow', fog: 'Fog', wind: 'Wind', title: 'Live weather', demo: 'Demo data', none: 'none', updated: 'Updated', next: 'next refresh', min: 'min', zoomIn: 'Zoom in to load detail.', error: 'Weather service unavailable.', limit: 'Weather service is busy, retrying shortly.', light: 'Light', moderate: 'Moderate', heavy: 'Heavy', windNote: 'Arrows point where the wind is heading.', center: 'Map center', legend: 'Legend', windSpeed: 'Wind speed' },
    tr: { weather: 'Hava durumu', rain: 'Yağmur', snow: 'Kar', fog: 'Sis', wind: 'Rüzgâr', title: 'Canlı hava durumu', demo: 'Demo verisi', none: 'yok', updated: 'Güncelleme', next: 'sonraki yenileme', min: 'dk', zoomIn: 'Ayrıntı için yakınlaştırın.', error: 'Hava servisi kullanılamıyor.', limit: 'Hava servisi yoğun, kısa süre sonra yeniden denenecek.', light: 'Hafif', moderate: 'Orta', heavy: 'Şiddetli', windNote: 'Oklar rüzgârın gittiği yönü gösterir.', center: 'Harita merkezi', legend: 'Gösterge', windSpeed: 'Rüzgâr hızı' },
    it: { weather: 'Meteo', rain: 'Pioggia', snow: 'Neve', fog: 'Nebbia', wind: 'Vento', title: 'Meteo in tempo reale', demo: 'Dati demo', none: 'assente', updated: 'Aggiornato', next: 'prossimo aggiornamento', min: 'min', zoomIn: 'Ingrandisci per i dettagli.', error: 'Servizio meteo non disponibile.', limit: 'Servizio meteo occupato, nuovo tentativo a breve.', light: 'Debole', moderate: 'Moderata', heavy: 'Intensa', windNote: 'Le frecce indicano dove va il vento.', center: 'Centro mappa', legend: 'Legenda', windSpeed: 'Velocità del vento' },
  };
  function tx(k) {
    let lang = 'en';
    try { lang = String(root.getLanguage ? root.getLanguage() : 'en').toLowerCase().slice(0, 2); } catch (e) {}
    if (typeof root.t === 'function') {
      try { const v = root.t('weather_' + k); if (v && v !== 'weather_' + k) return v; } catch (e) {}
    }
    return (TXT[lang] || TXT.en)[k] || TXT.en[k] || k;
  }
  const bandName = (b) => tx(['', 'light', 'moderate', 'heavy'][b]);
  const ICON = { rain: '🌧', snow: '❄', fog: '🌫', wind: '💨' };
  const TYPES = ['rain', 'snow', 'fog', 'wind'];

  /* ================= Paylasilan durum + veri ================= */
  const REFRESH_MS = 30 * 60000;
  const MAX_AGE = 2 * 3600000;
  const CACHE = 'dide.ankara.v1';
  const locations = ('Ankara,39.93,32.86;Beytepe,39.866,32.735;Çankaya,39.90,32.86;Etimesgut,39.95,32.68;Yenimahalle,39.97,32.81;Keçiören,39.99,32.86;Mamak,39.93,32.92;Sincan,39.97,32.58;Altındağ,39.95,32.88;Gölbaşı,39.79,32.80;Pursaklar,40.04,32.90;Polatlı,39.58,32.15;Kahramankazan,40.21,32.68').split(';').map((item,i) => {
    const [name,lat,lng] = item.split(',');
    return {name,lat:+lat,lng:+lng,kind:i?'district':'province'};
  });
  const langText = (tr,en,it) => {
    const lang = String(root.getLanguage?.() || 'en').slice(0,2).toLowerCase();
    return lang === 'tr' ? tr : lang === 'it' ? it : en;
  };
  const WX = {
    map: null, layer: null, demo: false, places: null,
    show: { rain: true, snow: true, fog: true, wind: true },
    error: null, collapsed: false, legendOpen: false, ctl: null, cross: null,
  };
  const KEYS = ['rain', 'snow', 'fog', '_u', '_v', 'windSpeed', '_vis'];     // ornekleyicinin doldurdugu sirayla

  function viewSpan(map) { const b = map.getBounds(); return Math.max(b.getNorth() - b.getSouth(), b.getEast() - b.getWest()); }
  const modeOf = (map) => (viewSpan(map) > PLACE_SPAN ? 'places' : 'grid');
  function prep(points) {        // ornekleme icin sayisal alanlari onceden hesapla
    for (const p of points) {
      const uv = windToUV(p.windSpeed, p.windDir);
      p._u = uv.u; p._v = uv.v;
      p._vis = typeof p.visibility === 'number' ? p.visibility : 99999;
      p.windSpeed = p.windSpeed || 0;
    }
    return points;
  }

  const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);
  const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
  const FOG_CODES = new Set([45, 48]);
  
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  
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
  
  let saved = null, loading = false, retryAt = 0, attempts = 0;
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Bellek yeterli */ }
  }
  function record(data) {
    if (!data || !Number.isFinite(data.at) || data.at > Date.now() ||
        Date.now()-data.at >= MAX_AGE || !Array.isArray(data.rows) ||
        data.rows.length !== locations.length ||
        !data.rows.every(c => c && ['temperature_2m','wind_speed_10m','rain','snowfall','weather_code'].every(k=>Number.isFinite(c[k])))) return null;
    return {points:prep(locations.map((p,i)=>({...p,...classify(data.rows[i])}))),
      fetchedAt:new Date(data.at).toISOString(),at:data.at,demo:false};
  }
  async function request() {
    const q = new URLSearchParams({
      latitude: locations.map(p=>p.lat).join(','),
      longitude: locations.map(p=>p.lng).join(','),
      current:'temperature_2m,rain,snowfall,cloud_cover,visibility,weather_code,wind_speed_10m,wind_direction_10m',
      wind_speed_unit:'ms'
    });
    const ctrl = new AbortController();
    const timer = setTimeout(()=>ctrl.abort(),10000);
    try {
      const r = await fetch('https://api.open-meteo.com/v1/forecast?'+q,
        {signal:ctrl.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if (!r.ok) {
        const h = r.headers.get('Retry-After');
        const until = Number.isFinite(Number(h)) ? Date.now()+1000*Number(h) : Date.parse(h);
        if (r.status===429) retryAt = Math.max(Date.now()+300000,until||0);
        throw Error('weather_'+r.status);
      }
      const json = await r.json();
      const data = {at:Date.now(),rows:json.map(r=>r.current)};
      const rec = record(data);
      if (!rec) throw Error('invalid_weather');
      saved = rec;
      write(CACHE,data);
      retryAt = attempts = 0;
      write(CACHE+'.retry',0);
    } catch {
      retryAt = Math.max(retryAt,Date.now()+Math.min(900000,60000*2**Math.min(attempts++,4)));
      write(CACHE+'.retry',retryAt);
    } finally {
      clearTimeout(timer);
    }
  }
  function refresh(map,force) {
    if (!WX.layer?._map) return;
    if (WX.demo) {
      if (!WX.places?.demo) {
        WX.error=null;
        WX.places={demo:true,points:prep(locations.map(p=>({...p,...demoAllFor(p)})))};
        WX.layer._rebuild();
      }
      return;
    }
    const now=Date.now();
    const cached=read(CACHE);
    if (cached && (!saved || cached.at>saved.at)) saved=record(cached)||saved;
    if (saved && now-saved.at>=MAX_AGE) saved=null;
    const fresh=saved && now-saved.at<REFRESH_MS;
    retryAt=Math.max(retryAt,Number(read(CACHE+'.retry'))||0);
    const changed=WX.places!==saved;
    WX.places=saved;
    WX.error=!fresh && (saved || now<retryAt);
    if (changed || force) WX.layer._rebuild();
    if (fresh || loading || now<retryAt) return;
    loading=true;
    request().finally(()=>{
      loading=false;
      if (!WX.demo && WX.layer?._map) refresh(map,true);
    });
  }

  // Yakın görünümde en yakın Ankara noktasını kullan. Harita hareketi ağ isteği üretmez.
  function areaSampler(map, points) {
    return (x,y,out)=>{
      const ll=map.containerPointToLatLng([x,y]);
      let best=null, limit=900;
      for (const p of points) {
        const d=((p.lat-ll.lat)*111)**2+((p.lng-ll.lng)*85)**2;
        if (d<=limit) { limit=d; best=p; }
      }
      for(let k=0;k<KEYS.length;k++) out[k]=best ? best[KEYS[k]] : (k===6?99999:0);
      return out;
    };
  }

  function placeSampler(map, places, R) {
    const pts = places.map((p) => { const q = map.latLngToContainerPoint([p.lat, p.lng]); return { x: q.x, y: q.y, p }; });
    const R2 = R * R;
    return (x, y, out) => {
      let best = null, bd = R2;
      for (const q of pts) { const dx = q.x - x, dy = q.y - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = q.p; } }
      if (!best) { for (let k = 0; k < KEYS.length; k++) out[k] = 0; out[6] = 99999; return out; }
      for (let k = 0; k < KEYS.length; k++) out[k] = best[KEYS[k]];
      return out;
    };
  }

  function buildScreenField(sampler, w, h, cell) {
    const cols = Math.ceil(w / cell) + 1, rows = Math.ceil(h / cell) + 1, n = cols * rows;
    const f = { cell, cols, rows, rain: new Float32Array(n), snow: new Float32Array(n), fog: new Float32Array(n), U: new Float32Array(n), V: new Float32Array(n), max: { rain: 0, snow: 0, fog: 0, wind: 0 } };
    const out = new Array(KEYS.length).fill(0);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        sampler(c * cell, r * cell, out);
        const k = r * cols + c;
        f.rain[k] = out[0]; f.snow[k] = out[1]; f.fog[k] = out[2]; f.U[k] = out[3]; f.V[k] = out[4];
        if (out[0] > f.max.rain) f.max.rain = out[0];
        if (out[1] > f.max.snow) f.max.snow = out[1];
        if (out[2] > f.max.fog) f.max.fog = out[2];
        if (out[5] > f.max.wind) f.max.wind = out[5];
      }
    }
    return f;
  }
  function cellIndex(f, x, y) {
    const c = Math.min(f.cols - 1, Math.max(0, Math.round(x / f.cell)));
    const r = Math.min(f.rows - 1, Math.max(0, Math.round(y / f.cell)));
    return r * f.cols + c;
  }

  /** Yagmur/kar/sis bantli alanlari cizer. fog -> fogCtx (ayrica maske olarak kullanilir), kar+yagmur -> ctx. */
  function drawRasters(ctx, fogCtx, sampler, w, h, cell, show) {
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
    const mk = () => { const c = document.createElement('canvas'); c.width = cols; c.height = rows; const x = c.getContext('2d'); return { c, x, img: x.createImageData(cols, rows) }; };
    const L3 = { fog: mk(), snow: mk(), rain: mk() };
    const out = new Array(KEYS.length).fill(0);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        sampler(c * cell + cell / 2, r * cell + cell / 2, out);
        const o = (r * cols + c) * 4;
        [['fog', out[2]], ['snow', out[1]], ['rain', out[0]]].forEach(([t, v]) => {
          if (!show[t]) return;
          const b = band(v);
          if (b === 0) return;
          const col = BAND_COL[t][b - 1], d = L3[t].img.data;
          d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = Math.round(255 * BAND_ALPHA[b - 1]);
        });
      }
    }
    const put = (t, target) => { L3[t].x.putImageData(L3[t].img, 0, 0); target.imageSmoothingEnabled = true; target.drawImage(L3[t].c, 0, 0, cols * cell, rows * cell); };
    put('fog', fogCtx);
    ctx.drawImage(fogCtx.canvas, 0, 0);
    put('snow', ctx);
    put('rain', ctx);
  }

  function drawArrow(ctx, x, y, u, v, sp) {
    const len = 8 + 24 * Math.min(1, sp / WIND_MAX);
    const ang = Math.atan2(-v, u);
    const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
    const hs = 4 + Math.min(1, sp / WIND_MAX) * 4;
    const col = rampColor('wind', sp / WIND_MAX).map(Math.round);
    const draw = (style, lw) => {
      ctx.strokeStyle = style; ctx.fillStyle = style; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(ang - 0.5) * hs, y2 - Math.sin(ang - 0.5) * hs);
      ctx.lineTo(x2 - Math.cos(ang + 0.5) * hs, y2 - Math.sin(ang + 0.5) * hs);
      ctx.closePath(); ctx.fill();
    };
    draw('rgba(255,255,255,0.85)', 3.4);
    draw(`rgb(${col[0]},${col[1]},${col[2]})`, 1.6);
  }

  /** Ruzgar oklari: yakin modda sabit izgara, yer modunda her yerin kendi oku. */
  function drawWindArrows(ctx, mode, sampler, places, map, w, h) {
    if (mode === 'places') {
      for (const p of places) {
        if (p.windSpeed < 0.3) continue;
        const q = map.latLngToContainerPoint([p.lat, p.lng]);
        if (q.x < 0 || q.y < 0 || q.x > w || q.y > h) continue;
        drawArrow(ctx, q.x, q.y, p._u, p._v, p.windSpeed);
      }
      return;
    }
    const out = new Array(KEYS.length).fill(0), step = 70;
    for (let y = step / 2; y < h; y += step) {
      for (let x = step / 2; x < w; x += step) {
        sampler(x, y, out);
        if (out[5] < 0.3) continue;
        drawArrow(ctx, x, y, out[3], out[4], out[5]);
      }
    }
  }

  /** Yer isaretleri + etiketler. Olayli yerler renkli kutu, olaysizlar soluk isim. */
  function drawPlaces(ctx, mode, places, map, w, h) {
    const span = viewSpan(map);
    const items = [];
    for (const p of places) {
      if (p.kind === 'district' && span > DISTRICT_SPAN) continue;
      const q = map.latLngToContainerPoint([p.lat, p.lng]);
      if (q.x < 6 || q.y < 6 || q.x > w - 6 || q.y > h - 6) continue;
      const ev = [];
      for (const t of ['rain', 'snow', 'fog']) {
        if (!WX.show[t]) continue;
        const b = band(p[t] || 0);
        if (b > 0) ev.push({ t, b, v: p[t] });
      }
      const strongWind = WX.show.wind && p.windSpeed >= 8;
      const top = ev.reduce((m, e) => (e.v > (m ? m.v : -1) ? e : m), null);
      items.push({ p, q, ev, strongWind, top, score: ev.length ? 100 + top.v * 10 : strongWind ? 50 + p.windSpeed : 0 });
    }
    items.sort((a, b) => b.score - a.score);
    const placed = [];
    ctx.textBaseline = 'middle';
    const hit = (r) => placed.some((o) => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y);
    for (const it of items) {
      if (placed.length >= 90) break;
      const active = it.ev.length > 0 || it.strongWind;
      // isaret noktasi
      const dotCol = it.top ? BAND_COL[it.top.t][it.top.b - 1] : it.strongWind ? rampColor('wind', it.p.windSpeed / WIND_MAX).map(Math.round) : [150, 150, 150];
      ctx.fillStyle = `rgb(${dotCol[0]},${dotCol[1]},${dotCol[2]})`;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(it.q.x, it.q.y, active ? 4.5 : 2.8, 0, 6.2832); ctx.fill(); ctx.stroke();
      // etiket metni
      let text;
      if (active) {
        const parts = it.ev.map((e) => {
          if (e.t === 'fog' && typeof it.p.visibility === 'number' && it.p.visibility < 10000) return `${ICON.fog} ${Math.round(it.p.visibility / 10) * 10} m`;
          return `${ICON[e.t]} ${bandName(e.b)}`;
        });
        if (it.strongWind) parts.push(`${flowArrow(it.p._u, it.p._v)} ${it.p.windSpeed.toFixed(1)} m/s`);
        text = `${it.p.name} · ${parts.join(' · ')}`;
        ctx.font = '600 11px system-ui, sans-serif';
      } else {
        text = it.p.name;
        ctx.font = '500 10px system-ui, sans-serif';
      }
      const tw = ctx.measureText(text).width + (active ? 10 : 4), th = active ? 16 : 12;
      const rect = { x: it.q.x + 7, y: it.q.y - th / 2, w: tw, h: th };
      if (hit(rect)) continue;
      placed.push(rect);
      if (active) {
        const c = it.top ? BAND_COL[it.top.t][it.top.b - 1] : dotCol;
        ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.lineWidth = 1.6; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        ctx.fillStyle = '#111'; ctx.fillText(text, rect.x + 5, rect.y + th / 2 + 0.5);
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3; ctx.strokeText(text, rect.x + 2, rect.y + th / 2 + 0.5);
        ctx.fillStyle = '#555'; ctx.fillText(text, rect.x + 2, rect.y + th / 2 + 0.5);
      }
    }
  }

  /** Yer modunda her olayli yerin etrafina halka + simge. */
  function drawPlaceRings(ctx, places, map, w, h, R) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
    for (const p of places) {
      if (p.kind === 'district') continue;
      const q = map.latLngToContainerPoint([p.lat, p.lng]);
      if (q.x < -R || q.y < -R || q.x > w + R || q.y > h + R) continue;
      let top = null;
      for (const t of ['rain', 'snow', 'fog']) {
        if (!WX.show[t]) continue;
        const b = band(p[t] || 0);
        if (b > 0 && (!top || p[t] > top.v)) top = { t, b, v: p[t] };
      }
      if (!top) continue;
      const c = BAND_COL[top.t][top.b - 1];
      ctx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(q.x, q.y, R, 0, 6.2832); ctx.stroke();
      ctx.fillStyle = '#111'; ctx.fillText(ICON[top.t], q.x, q.y - R - 9);
    }
    ctx.textAlign = 'start';
  }

  let _fogTex = null;
  function fogTexture() {
    if (_fogTex) return _fogTex;
    const S = 512, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const c = cv.getContext('2d');
    for (let i = 0; i < 16; i++) {
      const x = Math.random() * S, y = Math.random() * S, r = 70 + Math.random() * 90;
      for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
        const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        g.addColorStop(0, 'rgba(240,243,246,0.6)');
        g.addColorStop(1, 'rgba(240,243,246,0)');
        c.fillStyle = g;
        c.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
    _fogTex = cv;
    return cv;
  }

  /* ================= Katman ================= */
  const PLACE_R = 26;     // yer modunda olay diski (piksel)

  const WeatherLayer = L.Layer.extend({
    initialize: function () { this._rain = []; this._snow = []; this._wind = []; this._field = null; this._mode = null; },

    onAdd: function (map) {
      this._map = map;
      let pane = map.getPane('weatherPane');
      if (!pane) { pane = map.createPane('weatherPane'); pane.style.zIndex = 450; pane.style.pointerEvents = 'none'; }
      this._heat = L.DomUtil.create('canvas', 'dide-wx-heat', pane);
      this._fx = L.DomUtil.create('canvas', 'dide-wx-fx', pane);
      this._windCv = L.DomUtil.create('canvas', 'dide-wx-wind', pane);
      this._lbl = L.DomUtil.create('canvas', 'dide-wx-lbl', pane);
      this._fogMask = document.createElement('canvas');
      this._cvs = [this._heat, this._fx, this._windCv, this._lbl];
      this._cvs.forEach((c) => { c.style.position = 'absolute'; c.style.pointerEvents = 'none'; });
      map.on('moveend zoomend resize', this._onMoved, this);
      map.on('zoomstart', this._hide, this);
      WX.layer = this;
      this._last = performance.now();
      this._onMoved();
      this._loop = (now) => {
        if (!this._map) return;
        try { this._tick(now); } catch (e) { console.warn('[WEATHER] tick', e); }
        this._raf = requestAnimationFrame(this._loop);
      };
      this._raf = requestAnimationFrame(this._loop);
      refresh(map, false);
      addCross(map);
      updateControl();
    },

    onRemove: function (map) {
      cancelAnimationFrame(this._raf);
      map.off('moveend zoomend resize', this._onMoved, this);
      map.off('zoomstart', this._hide, this);
      (this._cvs || []).forEach((c) => { if (c.parentNode) c.parentNode.removeChild(c); });
      this._map = null; this._field = null; this._rain = []; this._snow = []; this._wind = [];
      if (WX.layer === this) WX.layer = null;
      removeCross();
      updateControl();
    },

    bringToFront: function () { return this; },
    bringToBack: function () { return this; },

    _hide: function () { (this._cvs || []).forEach((c) => { c.style.visibility = 'hidden'; }); },

    _onMoved: function () {
      const m = this._map; if (!m) return;
      const s = m.getSize(), tl = m.containerPointToLayerPoint([0, 0]);
      this._cvs.forEach((c) => {
        if (c.width !== s.x) c.width = s.x;
        if (c.height !== s.y) c.height = s.y;
        L.DomUtil.setPosition(c, tl);
        c.style.visibility = 'visible';
      });
      if (this._fogMask.width !== s.x) this._fogMask.width = s.x;
      if (this._fogMask.height !== s.y) this._fogMask.height = s.y;
      this._rebuild();
      refresh(m, false);
    },

    /** Gorunum icin kullanilacak ornekleyici ve modu belirler. */
    _pick: function () {
      const m = this._map, mode = modeOf(m);
      if (mode === 'grid' && WX.places && WX.places.demo === WX.demo) {
        return {mode:'grid', sampler:areaSampler(m,WX.places.points), cell:8, fcell:20};
      }
      if (WX.places && WX.places.demo === WX.demo) return { mode: 'places', sampler: placeSampler(m, WX.places.points.filter((p) => p.kind !== 'district' || viewSpan(m) <= DISTRICT_SPAN), PLACE_R), cell: 4, fcell: 10 };
      return null;
    },

    _rebuild: function () {
      const m = this._map; if (!m) return;
      const w = this._heat.width, h = this._heat.height;
      const ctxs = { heat: this._heat.getContext('2d'), fx: this._fx.getContext('2d'), wind: this._windCv.getContext('2d'), lbl: this._lbl.getContext('2d') };
      Object.values(ctxs).forEach((c) => c.clearRect(0, 0, w, h));
      const fogCtx = this._fogMask.getContext('2d'); fogCtx.clearRect(0, 0, w, h);
      this._field = null; this._rain = []; this._wind = []; this._snow = []; this._mode = null; this._pickRes = null;
      const pk = this._pick();
      const places = WX.places && WX.places.demo === WX.demo ? WX.places.points : [];
      if (!pk) { updateControl(); return; }
      this._mode = pk.mode; this._pickRes = pk;
      this._field = buildScreenField(pk.sampler, w, h, pk.fcell);
      drawRasters(ctxs.heat, fogCtx, pk.sampler, w, h, pk.cell, WX.show);
      if (pk.mode === 'places') drawPlaceRings(ctxs.heat, places, m, w, h, PLACE_R);
      if (WX.show.wind) drawWindArrows(ctxs.heat, pk.mode, pk.sampler, places.filter((p) => p.kind !== 'district' || viewSpan(m) <= DISTRICT_SPAN), m, w, h);
      drawPlaces(ctxs.lbl, pk.mode, places, m, w, h);
      this._initParticles();
      updateControl();
    },

    _spawn: function (initial) {
      const w = this._fx.width, h = this._fx.height;
      return { x: Math.random() * w, y: initial ? Math.random() * h : -12, px: 0, py: 0, th: Math.random(), s: 0.6 + Math.random() * 0.8, ph: Math.random() * 6.28, age: 0, max: 60 + Math.random() * 90 };
    },

    _initParticles: function () {
      const f = this._field; this._rain = []; this._snow = []; this._wind = [];
      if (!f) return;
      const area = this._fx.width * this._fx.height;
      if (WX.show.rain && f.max.rain >= 0.02) for (let i = 0, n = Math.min(900, Math.round(area / 1400)); i < n; i++) this._rain.push(this._spawn(true));
      if (WX.show.snow && f.max.snow >= 0.02) for (let i = 0, n = Math.min(500, Math.round(area / 2200)); i < n; i++) this._snow.push(this._spawn(true));
      if (WX.show.wind && this._mode === 'grid') for (let i = 0, n = Math.min(1200, Math.round(area / 1100)); i < n; i++) this._wind.push(this._spawn(true));
    },

    _tick: function (now) {
      const dt = Math.min(0.05, (now - this._last) / 1000); this._last = now;
      const f = this._field;
      const fx = this._fx.getContext('2d'), wc = this._windCv.getContext('2d'), w = this._fx.width, h = this._fx.height;
      fx.clearRect(0, 0, w, h);
      if (!f) { wc.clearRect(0, 0, w, h); return; }

      // sis: dokuyu kaydir, sis maskesiyle kes
      if (WX.show.fog && f.max.fog >= 0.02) {
        if (!this._pattern) this._pattern = fx.createPattern(fogTexture(), 'repeat');
        const ox = ((now / 1000) * 9) % 512, oy = ((now / 1000) * 3) % 512;
        fx.save(); fx.translate(ox, oy); fx.fillStyle = this._pattern; fx.fillRect(-ox, -oy, w, h); fx.restore();
        fx.globalCompositeOperation = 'destination-in';
        fx.drawImage(this._fogMask, 0, 0);
        fx.globalCompositeOperation = 'source-over';
      }
      // yagmur
      if (this._rain.length) {
        fx.strokeStyle = 'rgba(30,70,190,0.8)'; fx.lineWidth = 1.4; fx.beginPath();
        for (const p of this._rain) {
          const sp = 520 * p.s;
          p.y += sp * dt; p.x += sp * 0.22 * dt;
          if (p.y > h + 10 || p.x > w + 10) { p.x = Math.random() * w - 60; p.y = -12; p.th = Math.random(); continue; }
          const I = f.rain[cellIndex(f, p.x, p.y)];
          if (I < 0.02 || I < p.th * 0.8) continue;
          fx.moveTo(p.x, p.y); fx.lineTo(p.x - 4 * p.s, p.y - 16 * p.s);
        }
        fx.stroke();
      }
      // kar
      if (this._snow.length) {
        fx.fillStyle = 'rgba(255,255,255,0.95)'; fx.strokeStyle = 'rgba(70,110,170,0.55)'; fx.lineWidth = 0.8;
        for (const p of this._snow) {
          p.y += 40 * p.s * dt; p.x += Math.sin(now / 900 + p.ph) * 18 * dt + 6 * dt;
          if (p.y > h + 6 || p.x > w + 6) { p.x = Math.random() * w - 20; p.y = -6; p.th = Math.random(); continue; }
          const I = f.snow[cellIndex(f, p.x, p.y)];
          if (I < 0.02 || I < p.th * 0.8) continue;
          fx.beginPath(); fx.arc(p.x, p.y, 1.3 + 1.8 * p.s, 0, 6.2832); fx.fill(); fx.stroke();
        }
      }
      // ruzgar (iz birakan parcaciklar, yalnizca yakin modda)
      if (!this._wind.length) { wc.clearRect(0, 0, w, h); return; }
      wc.globalCompositeOperation = 'destination-out';
      wc.fillStyle = 'rgba(0,0,0,0.07)'; wc.fillRect(0, 0, w, h);
      wc.globalCompositeOperation = 'source-over';
      for (const p of this._wind) {
        const k = cellIndex(f, p.x, p.y);
        const u = f.U[k], v = f.V[k], sp = Math.hypot(u, v);
        if (sp < 0.05 || p.age > p.max || p.x < 0 || p.y < 0 || p.x > w || p.y > h) {
          p.x = Math.random() * w; p.y = Math.random() * h; p.age = 0; p.px = p.x; p.py = p.y; p.th = Math.random(); continue;
        }
        const mag = 30 + sp * 14;
        p.px = p.x; p.py = p.y;
        p.x += (u / sp) * mag * dt; p.y -= (v / sp) * mag * dt; p.age++;
        if (p.th > Math.min(1, Math.max(0.1, sp / 12))) continue;      // yogunluk hiza orantili
        const c = rampColor('wind', sp / WIND_MAX).map(Math.round);
        wc.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.9)`;
        wc.lineWidth = 1 + Math.min(1.8, sp / 8);
        wc.beginPath(); wc.moveTo(p.px, p.py); wc.lineTo(p.x, p.y); wc.stroke();
      }
    },

    /** Harita merkezindeki anlik degerler. Yakin modda ince grid, uzak modda en yakin yerin kendi degeri. */
    probe: function () {
      const m = this._map; if (!m) return null;
      const c = m.getCenter();
      const pl = WX.places && WX.places.demo === WX.demo ? WX.places.points : null;
      const np = pl ? nearestPlace(pl, c.lat, c.lng) : null;
      if (!np || np.km > 30) return null;
      const p = np.place;
      return {name:p.name,km:np.km,temp:p.temp,
        v:{rain:p.rain,snow:p.snow,fog:p.fog,u:p._u,v:p._v,ws:p.windSpeed,vis:p._vis}};
    },
  });

  /* ================= Merkez isareti ================= */
  function addCross(map) {
    if (WX.cross) return;
    const d = document.createElement('div');
    d.className = 'dide-wx-cross';
    d.style.cssText = 'position:absolute;left:50%;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;pointer-events:none;z-index:500;'
      + 'background:linear-gradient(#222,#222) center/2px 100% no-repeat,linear-gradient(#222,#222) center/100% 2px no-repeat;opacity:.55';
    map.getContainer().appendChild(d);
    WX.cross = d;
  }
  function removeCross() { if (WX.cross && WX.cross.parentNode) WX.cross.parentNode.removeChild(WX.cross); WX.cross = null; }

  /* ================= Denetim kutusu ================= */
  function injectCss() {
    if (document.getElementById('dide-wx-css')) return;
    const st = document.createElement('style');
    st.id = 'dide-wx-css';
    st.textContent = '.dide-wx-ctl{background:rgba(255,255,255,.95);border-radius:10px;padding:8px 10px;font:12px/1.45 system-ui,sans-serif;box-shadow:0 1px 6px rgba(0,0,0,.25);width:256px;color:#111;max-height:62vh;overflow:auto}'
      + '.dide-wx-ctl b.hd{display:block;cursor:pointer;user-select:none}.dide-wx-ctl .blk{margin-top:7px}'
      + '.dide-wx-ctl .sub{color:#555;font-size:11px;margin-top:3px}.dide-wx-ctl .warn{color:#b45309;margin-top:5px}'
      + '.dide-wx-ctl .ctr{border:1px solid #ddd;border-radius:8px;padding:5px 7px;margin-top:6px}.dide-wx-ctl .ctr div{display:flex;justify-content:space-between}'
      + '.dide-wx-ctl .big{font-size:17px;font-weight:700}.dide-wx-ctl .chips label{display:inline-flex;gap:3px;align-items:center;margin:6px 8px 0 0;cursor:pointer}'
      + '.dide-wx-ctl .lg{cursor:pointer;color:#245;margin-top:7px;user-select:none}'
      + '.dide-wx-chips{display:flex;flex-wrap:wrap;gap:2px 8px;margin-top:2px}.dide-wx-chips small{color:#555}'
      + '.dide-wx-sw{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:4px;vertical-align:-2px;border:1px solid rgba(0,0,0,.2)}'
      + '.dide-wx-bar{height:10px;border-radius:5px;margin-top:3px;border:1px solid rgba(0,0,0,.2)}'
      + '.dide-wx-ticks{display:flex;justify-content:space-between;font-size:10px;color:#555}';
    document.head.appendChild(st);
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function legendHtml() {
    const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${rampColor('wind', t).map(Math.round).join(',')}) ${t * 100}%`).join(',');
    const names = [tx('light'), tx('moderate'), tx('heavy')];
    let h = '';
    ['rain', 'snow', 'fog'].forEach((t) => {
      const r = legendRanges(t);
      h += `<div class="blk"><b>${ICON[t]} ${esc(tx(t))}</b><div class="dide-wx-chips">` + [0, 1, 2].map((i) => `<span><i class="dide-wx-sw" style="background:rgb(${BAND_COL[t][i].join(',')})"></i>${esc(names[i])} <small>${esc(r[i])}</small></span>`).join('') + '</div></div>';
    });
    h += `<div class="blk"><b>${ICON.wind} ${esc(tx('windSpeed'))}</b><div class="dide-wx-bar" style="background:linear-gradient(to right,${stops})"></div>`
      + '<div class="dide-wx-ticks"><span>0</span><span>5</span><span>10</span><span>15</span><span>20+ m/s</span></div>'
      + `<div class="sub">${esc(tx('windNote'))}</div></div>`;
    return h;
  }

  function centerRows(pr) {
    if (!pr) return WX.places ? langText('Ankara kapsama alanı dışında','Outside Ankara coverage','Fuori copertura') : WX.error ? '—' : '…';
    const v = pr.v;
    const row = (t, val) => `<div><span>${ICON[t]} ${esc(tx(t))}</span><span>${esc(val)}</span></div>`;
    const bandTxt = (x) => (band(x) > 0 ? bandName(band(x)) : tx('none'));
    const fogTxt = band(v.fog) > 0 && v.vis < 10000 ? `${bandName(band(v.fog))} · ${Math.round(v.vis / 10) * 10} m` : bandTxt(v.fog);
    return (Number.isFinite(pr.temp) ? '<div><span>🌡️</span><b>'+pr.temp.toFixed(1)+' °C</b></div>' : '') + row('rain', bandTxt(v.rain)) + row('snow', bandTxt(v.snow)) + row('fog', fogTxt)
      + `<div><span>${ICON.wind} ${esc(tx('wind'))}</span><span class="big">${flowArrow(v.u, v.v)} ${v.ws.toFixed(1)} m/s</span></div>`;
  }

  function updateControl() {
    const map = WX.map; if (!map) return;
    if (!WX.layer) { if (WX.ctl && WX.ctl._map) map.removeControl(WX.ctl); return; }
    injectCss();
    if (!WX.ctl) {
      const C = L.Control.extend({
        options: { position: 'bottomright' },
        onAdd: function () {
          const d = L.DomUtil.create('div', 'dide-wx-ctl');
          L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
          return d;
        },
      });
      WX.ctl = new C();
    }
    if (!WX.ctl._map) WX.ctl.addTo(map);
    const div = WX.ctl.getContainer();
    let html = `<b class="hd" id="dide-wx-toggle">${WX.collapsed ? '▸' : '▾'} ${esc(WX.demo ? tx('demo') : WX.error ? tx('weather') : tx('title'))}</b>`;
    if (!WX.collapsed) {
      const pr = WX.layer.probe();
      let where = '';
      if (pr && pr.name) where = pr.km >= 3 ? ` · ${esc(pr.name)} (~${Math.round(pr.km)} km)` : ` · ${esc(pr.name)}`;
      html += `<div class="ctr"><div class="sub" style="display:block">📍 ${esc(tx('center'))}${where}</div>${centerRows(pr)}</div>`;
      html += '<div class="chips">' + TYPES.map((t) => `<label><input type="checkbox" data-t="${t}" ${WX.show[t] ? 'checked' : ''}>${ICON[t]}</label>`).join('') + '</div>';
      html += `<div class="lg" id="dide-wx-lg">${WX.legendOpen ? '▾' : '▸'} ${esc(tx('legend'))}</div>` + (WX.legendOpen ? legendHtml() : '');
      html += `<label style="display:flex;gap:6px;align-items:center;margin-top:8px;cursor:pointer"><input type="checkbox" id="dide-wx-demo" ${WX.demo ? 'checked' : ''}> ${esc(tx('demo'))}</label>`;
      if (!WX.demo) {
        if (WX.places) {
          const stamp = new Date(WX.places.fetchedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
          const label = WX.error ? langText('Son kayıt','Last saved','Ultimo dato') : tx('updated');
          html += '<div class="sub">'+esc(label)+' '+esc(stamp)+' · <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a></div>';
        }
        if (WX.error) {
          html += '<div class="sub">'+(WX.places
            ? langText('Canlı veri yenilenemedi.','Refresh unavailable.','Aggiornamento non disponibile.')
            : langText('Canlı veri alınamadı. Demo verisini seçebilirsin.','Live data unavailable. Try demo data.','Dati non disponibili. Prova la demo.'))+'</div>';
        }
      }
    }
    div.innerHTML = html;
    const q = (s) => div.querySelector(s);
    if (q('#dide-wx-toggle')) q('#dide-wx-toggle').onclick = (e) => { e.stopPropagation(); WX.collapsed = !WX.collapsed; updateControl(); };
    if (q('#dide-wx-lg')) q('#dide-wx-lg').onclick = (e) => { e.stopPropagation(); WX.legendOpen = !WX.legendOpen; updateControl(); };
    div.querySelectorAll('input[data-t]').forEach((cb) => { cb.onchange = () => { WX.show[cb.getAttribute('data-t')] = cb.checked; WX.layer && WX.layer._rebuild(); }; });
    if (q('#dide-wx-demo')) q('#dide-wx-demo').onchange = (e) => { WX.demo = e.target.checked; WX.places = null; refresh(map, true); updateControl(); };
  }

  /* ================= Katman cekmecesine kayit (TEK satir) ================= */
  const entry = { table: `☁ ${tx('weather')}`, geomType: 'weather', layer: new WeatherLayer(), visible: false, z: 300, __weather: true };

  function ensureEntry(map) {
    let changed = false;
    if (!__geomLayers.includes(entry)) { __geomLayers.push(entry); changed = true; }   // diger kod listeyi temizlediyse geri ekle
    if (entry.visible && !map.hasLayer(entry.layer)) map.addLayer(entry.layer);
    if (changed) { try { renderLayerList(map); } catch (err) { console.warn('[WEATHER] renderLayerList', err); } }
  }

  function init(map) {
    WX.map = map;
    try { ensureLayerDrawer(map, 'layer-list'); } catch (e) {}
    ensureEntry(map);
    // Dil degisince cekmece satiri ve sag alttaki kutu yeni dilde yeniden yazilsin
    window.addEventListener('languagechange', () => {
      entry.table = `☁ ${tx('weather')}`;
      try { renderLayerList(map); } catch (err) { /* liste henuz hazir degil */ }
      if (WX.layer) updateControl();
    });
    setInterval(() => ensureEntry(map), 1500);
    setInterval(() => { refresh(map, false); if (WX.layer) updateControl(); }, 30000);   // veri yenileme + geri sayim
    let tm = null;
    map.on('moveend', () => { clearTimeout(tm); tm = setTimeout(() => refresh(map, false), 700); });
    root.DideWeather = { WX, entry };
  }

  let tries = 0;
  const iv = setInterval(() => {
    tries++;
    try {
      if (typeof map !== 'undefined' && map && typeof __geomLayers !== 'undefined' && typeof renderLayerList === 'function') {
        clearInterval(iv); init(map);
      }
    } catch (e) { /* app.js henuz hazir degil */ }
    if (tries > 240) clearInterval(iv);
  }, 250);
})(typeof window !== 'undefined' ? window : globalThis);