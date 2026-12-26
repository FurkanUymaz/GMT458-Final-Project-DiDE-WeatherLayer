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
  const DISTRICT_SPAN = 7;                   // derece: ilceler sadece bundan yakinda gorunur

  function windToUV(speed, fromDeg) {
    if (!Number.isFinite(speed) || speed <= 0 || !Number.isFinite(fromDeg) || fromDeg < 0 || fromDeg > 360) return { u: 0, v: 0 };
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
      return [`0 < x < ${fmt(a)} ${u}`, `${fmt(a)}–${fmt(b)} ${u}`, `> ${fmt(b)} ${u}`];
    }
    return ['750–999 m', '350–749 m', '< 350 m'];
  }

  const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
  function flowArrow(u, v) {       // ruzgarin GITTIGI yon oku
    if (!Number.isFinite(u) || !Number.isFinite(v) || Math.hypot(u,v) < 0.299999) return "";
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
  const REFRESH_MS = 5 * 60000;
  const MAX_AGE = 2 * 3600000;
  const CACHE = 'dide.ankara.v3';
  const locations = ('Ankara,39.93,32.86;Beytepe,39.866,32.735;Çankaya,39.90,32.86;Etimesgut,39.95,32.68;Yenimahalle,39.97,32.81;Keçiören,39.99,32.86;Mamak,39.93,32.92;Sincan,39.97,32.58;Altındağ,39.95,32.88;Gölbaşı,39.79,32.80;Pursaklar,40.04,32.90;Polatlı,39.58,32.15;Kahramankazan,40.21,32.68;Akyurt,40.130,33.087;Ayaş,40.015,32.332;Bala,39.554,33.123;Beypazarı,40.168,31.921;Çamlıdere,40.490,32.474;Çubuk,40.238,33.033;Elmadağ,39.921,33.230;Evren,39.025,33.807;Güdül,40.211,32.245;Haymana,39.433,32.497;Kalecik,40.097,33.409;Kızılcahamam,40.470,32.650;Nallıhan,40.186,31.351;Şereflikoçhisar,38.939,33.538').split(';').map((item,i) => {
    const [name,lat,lng] = item.split(',');
    return {name,lat:+lat,lng:+lng,kind:i===1?'campus':i?'district':'province'};
  });
  // İlçe merkezlerine uzak alanlarda ek model sorgu noktaları.
  for (const [lat,lng] of [[38.98, 32.06], [40.12, 30.84], [39.19, 33.18], [39.07, 32.56], [39.79, 31.83], [39.28, 32.1], [40.39, 33.37], [38.65, 33.51], [39.28, 32.82], [40.75, 32.59], [39.7, 32.46], [40.48, 32.14], [39.22, 33.51]]) {
    locations.push({lat,lng,kind:'sample',name:lat.toFixed(2)+'° N, '+lng.toFixed(2)+'° E'});
  }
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

  // Gösterge sınırları dahildir. Ölçümü sınıflandırmadan önce yuvarlama.
  function amountLevel(value,type) {
    if (!Number.isFinite(value) || value<=0) return 0;
    const k=SCALE[type];
    if (value < T1*k) return clamp(value/k,0.04,0.249);
    if (value <= T2*k) return clamp(value/k,T1,0.649);
    return clamp(value/k,T2,1);
  }
  // Proje göstergesi: görüş mesafesi metre cinsinden. Eksik veri ayrı gösterilir.
  function fogLevel(m) {
    if (!Number.isFinite(m) || m < 0 || m >= 1000) return 0;
    return m < 350 ? 0.85 : m < 750 ? 0.45 : 0.15;
  }
  
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  
  function classify(cur) {
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const code = num(cur && cur.weather_code);
    const rainMm = num(cur && cur.rain) ?? 0;
    const snowCm = num(cur && cur.snowfall) ?? 0;
    const rawVis = num(cur && cur.visibility);
    const vis = rawVis !== null && rawVis >= 0 ? Math.floor(rawVis) : null;
    const ws = num(cur && cur.wind_speed_10m) ?? 0;
    const wd = num(cur && cur.wind_direction_10m);
  
    const rain = amountLevel(rainMm,'rain');
    const snow = amountLevel(snowCm,'snow');
    const fog = fogLevel(vis);
    return {
      rain, snow, rainMm, snowCm, fog,
      wind: round(clamp(ws / 20, 0, 1), 2), windSpeed: ws, windDir: wd,
      temp: num(cur && cur.temperature_2m), cloud: num(cur && cur.cloud_cover), code,
      visibility: vis,
    };
  }
  
  /** Gercek hava olayi yokken gelistirme/sunum icin sahte, deterministik alan. */
  function demoAllFor(p) {
    const f = (a, b, k) => Math.sin(p.lat * a + b) * Math.cos(p.lng * a - b) + k * Math.sin(p.lat * 61 + b) * Math.cos(p.lng * 57);
    let rain = clamp((f(4, 0, 0.35) - 0.2) * 1.8, 0, 1);
    let snow = clamp((f(3.1, 2, 0.35) - 0.3) * 2.0, 0, 1);
    const demoFog = clamp((f(5.3, 4, 0.35) - 0.35) * 2.2, 0, 1);
    const meters = demoFog > 0 ? Math.round(1000 * (1 - demoFog)) : 20000;
    const fog = fogLevel(meters);
    if (rain > 0 && snow > 0) { if (rain >= snow) snow = 0; else rain = 0; }   // ayni yerde ikisi birden olmasin
    const ws = 2 + 14 * (0.5 + 0.5 * Math.sin(p.lat * 2.3) * Math.cos(p.lng * 2.1));
    return {
      rainMm:round(rain*4,2), snowCm:round(snow*2,2), fog,
      rain:amountLevel(round(rain*4,2),'rain'),snow:amountLevel(round(snow*2,2),'snow'),
      wind: round(clamp(ws / 20, 0, 1), 2), windSpeed: round(ws, 2),
      windDir: Math.round(((p.lat * 40 + p.lng * 25) % 360 + 360) % 360),
      temp: snow > 0 ? -2 : 8, cloud: 100, code: null,
      visibility: meters,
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
        !data.rows.every(c => c && Number.isFinite(c.temperature_2m) && ['wind_speed_10m','rain','snowfall'].every(k=>Number.isFinite(c[k]) && c[k]>=0))) return null;
    return {points:prep(locations.map((p,i)=>({...p,...classify(data.rows[i])}))),
      modelAt:Number.isFinite(data.rows[0].time) ? data.rows[0].time*1000 : Date.parse(data.rows[0].time+'Z'),
      fetchedAt:new Date(data.at).toISOString(),at:data.at,demo:false};
  }
  async function request() {
    const q = new URLSearchParams({
      latitude: locations.map(p=>p.lat).join(','),
      longitude: locations.map(p=>p.lng).join(','),
      current:'temperature_2m,rain,snowfall,cloud_cover,visibility,weather_code,wind_speed_10m,wind_direction_10m',
      wind_speed_unit:'ms',timeformat:'unixtime'
    });
    const ctrl = new AbortController();
    const timer = setTimeout(()=>ctrl.abort(),10000);
    try {
      const r = await fetch('https://api.open-meteo.com/v1/forecast?'+q,
        {signal:ctrl.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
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
  let wakeTimer;
  function refresh(map,force) {
    clearTimeout(wakeTimer);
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
    WX.error=!fresh && now<retryAt;
    if (changed || force) WX.layer._rebuild();
    if (loading || document.hidden) return;
    if (fresh || now<retryAt) {
      const due = Math.max(retryAt, fresh ? saved.at+REFRESH_MS : 0);
      wakeTimer=setTimeout(()=>refresh(map,false),Math.max(1,Math.min(2147483647,due-Date.now())));
      return;
    }
    loading=true;
    request().finally(()=>{
      loading=false;
      if (!WX.demo && WX.layer?._map) refresh(map,true);
    });
  }

  // Yakın görünümde en yakın Ankara noktasını kullan. Harita hareketi ağ isteği üretmez.
  // HDX/OCHA Türkiye COD-AB, Ankara TR-P-06 polygon extracted for spatial filtering.
  // https://data.humdata.org/dataset/cod-ab-tur (CC BY 3.0 IGO)
  // https://creativecommons.org/licenses/by/3.0/igo/
  // via https://github.com/ttezer/turkiye-harita-verisi/dist/geojson/provinces.geojson
  const edges = new Map();
  function insideAnkara(y,x) {
    const row=edges.get(Math.floor(y*100));
    if (!row) return false;
    let inside=false;
    for (const e of row) {
      if (y<e.low || y>e.high) continue;
      if (e.low===e.high) {
        if (x>=Math.min(e.a,e.b) && x<=Math.max(e.a,e.b)) return true;
        continue;
      }
      const cross=e.a+(e.b-e.a)*(y-e.low)/(e.high-e.low);
      if (Math.abs(cross-x)<1e-10) return true;
      if (y<e.high && x<cross) inside=!inside;
    }
    return inside;
  }
  function indexBoundary(ring) {
    for(let i=1;i<ring.length;i++){
      let [a,low]=ring[i-1], [b,high]=ring[i];
      if (low>high) [a,low,b,high]=[b,high,a,low];
      const edge={a,low,b,high};
      for(let k=Math.floor(low*100);k<=Math.floor(high*100);k++){
        if(!edges.has(k)) edges.set(k,[]);
        edges.get(k).push(edge);
      }
    }
  }
  function closestSample(points,lat,lng) {
      let best=null, limit=Infinity;
      for (const p of points) {
        const d=((p.lat-lat)*111)**2+((p.lng-lng)*85)**2;
        if (d<=limit) { limit=d; best=p; }
      }
      return best;
  }
  function areaSampler(map, points) {
    return (x,y,out)=>{
      const ll=map.containerPointToLatLng([x,y]);
      if(!insideAnkara(ll.lat,ll.lng)){
        for(let k=0;k<6;k++) out[k]=0; out[6]=99999; return out;
      }
      const best=closestSample(points,ll.lat,ll.lng);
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
    if (!flowArrow(u,v)) return;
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
    const placed = items.map(({p,q})=>({x:q.x-p._radius,y:q.y-p._radius,w:2*p._radius,h:2*p._radius}));
    ctx.textAlign='start'; ctx.textBaseline = 'middle';
    const hit = (r) => placed.some((o) => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y);
    for (const it of items) {
      if (placed.length >= 90) break;
      const active = it.ev.length > 0 || it.strongWind;
      // etiket metni
      let text;
      if (active && span<1) {
        const parts = it.ev.map((e) => {
          if (e.t === 'fog' && typeof it.p.visibility === 'number' && it.p.visibility < 10000) return `${ICON.fog} ${it.p.visibility} m`;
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
      const rect = { x: it.q.x - tw/2, y: it.q.y + it.p._radius + 3, w: tw, h: th };
      if (hit(rect)) continue;
      placed.push(rect);
      if (active) {
        const c = it.top ? BAND_COL[it.top.t][it.top.b - 1] : [12,126,113];
        ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.strokeStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.lineWidth = 1.6; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        ctx.fillStyle = '#111'; ctx.fillText(text, rect.x + 5, rect.y + th / 2 + 0.5);
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3; ctx.strokeText(text, rect.x + 2, rect.y + th / 2 + 0.5);
        ctx.fillStyle = '#555'; ctx.fillText(text, rect.x + 2, rect.y + th / 2 + 0.5);
      }
    }
  }

  // Daireler görsel işaretlerdir. Hava alanını veya sorgu kapsamını kesmez.
  function drawPlaceRings(ctx, places, map, w, h, R) {
    const xy = places.map(p=>map.latLngToContainerPoint([p.lat,p.lng]));
    ctx.save();
    ctx.textAlign='center'; ctx.textBaseline='middle';
    xy.forEach((q,i)=>{
      if(q.x < -R || q.y < -R || q.x>w+R || q.y>h+R) return;
      const p=places[i];
      let r=R;
      for(let j=0;j<xy.length;j++) if(j!==i)
        r=Math.min(r,0.44*Math.hypot(xy[j].x-q.x,xy[j].y-q.y));
      r=Math.max(3,r); p._radius=r;
      const t=['rain','snow','fog'].filter(k=>WX.show[k] && band(p[k])>0)
        .sort((a,b)=>p[b]-p[a])[0];
      const color=t ? BAND_COL[t][band(p[t])-1].join(',') :
        WX.show.wind && p.windSpeed>=8 ? '12,126,113' : '51,84,119';
      ctx.beginPath();ctx.arc(q.x,q.y,r,0,2*Math.PI);
      ctx.fillStyle='rgba(255,255,255,0.76)';ctx.fill();
      ctx.fillStyle='rgba('+color+',0.15)';ctx.fill();
      ctx.lineWidth=r>=10?2:1;ctx.strokeStyle='rgb('+color+')';ctx.stroke();
      if(r>=14 && Number.isFinite(p.temp)){
        ctx.font='bold '+Math.floor(Math.min(13,r*.60))+'px system-ui';
        ctx.fillStyle='#142536';
        ctx.fillText(Math.round(p.temp)+'°',q.x,q.y,1.75*r);
      }
      if(t && r>=19){
        ctx.font='13px system-ui';ctx.fillText(ICON[t],q.x,q.y-r+1);
      }
    });
    ctx.restore();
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
      clearTimeout(wakeTimer);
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
      const m = this._map;
      if (WX.places && WX.places.demo === WX.demo) {
        return {mode:'grid', sampler:areaSampler(m,WX.places.points), cell:6, fcell:14};
      }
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
      const places = WX.places && WX.places.demo === WX.demo ?
        WX.places.points.filter(p=>p.kind!=='sample' && (p.kind==='district' || viewSpan(m)<0.65)) : [];
      if (!pk) { updateControl(); return; }
      this._mode = pk.mode; this._pickRes = pk;
      this._field = buildScreenField(pk.sampler, w, h, pk.fcell);
      drawRasters(ctxs.heat, fogCtx, pk.sampler, w, h, pk.cell, WX.show);

      if (WX.show.wind) drawWindArrows(ctxs.heat, pk.mode, pk.sampler, places.filter((p) => p.kind !== 'district' || viewSpan(m) <= DISTRICT_SPAN), m, w, h);
      drawPlaceRings(ctxs.lbl, places, m, w, h, PLACE_R);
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
        if (sp < 0.299999 || p.age > p.max || p.x < 0 || p.y < 0 || p.x > w || p.y > h) {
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
      const closest = pl && closestSample(pl,c.lat,c.lng);
      const np = closest ? {place:closest, km:haversineKm(c.lat,c.lng,closest.lat,closest.lng)} : null;
      if (!np || !insideAnkara(c.lat,c.lng)) return null;
      const p = np.place;
      return {name:p.name,km:np.km,temp:p.temp,
        v:{rainMm:p.rainMm,snowCm:p.snowCm,rain:p.rain,snow:p.snow,fog:p.fog,u:p._u,v:p._v,ws:p.windSpeed,vis:p.visibility}};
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
      if(t!=='fog') h += `<div class="sub">${esc(tx('none'))} = 0 ${t==='rain'?'mm':'cm'}</div>`;
      if(t==='fog') h += `<div class="sub">${esc(tx('none'))} ≥ 1000 m</div>`;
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
    const fogTxt = Number.isFinite(v.vis) ? `${bandTxt(v.fog)} · ${v.vis} m`
      : langText('Veri yok','No data','Dato assente');
    return (Number.isFinite(pr.temp) ? '<div><span>🌡️</span><b>'+pr.temp.toFixed(1)+' °C</b></div>' : '') + row('rain', bandTxt(v.rain)+' · '+v.rainMm+' mm') + row('snow', bandTxt(v.snow)+' · '+v.snowCm+' cm') + row('fog', fogTxt)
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
      html += '<div class="sub">Ankara · <a href="https://data.humdata.org/dataset/cod-ab-tur" target="_blank" rel="noopener noreferrer">HDX/OCHA</a> · <a href="https://creativecommons.org/licenses/by/3.0/igo/" target="_blank" rel="noopener noreferrer">CC BY 3.0 IGO</a></div>';
      if (!WX.demo) {
        if (WX.places) {
          const stamp = new Date(WX.places.fetchedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
          const label = WX.error ? langText('Son kayıt','Last saved','Ultimo dato') : langText('Son sorgu','Last check','Ultima verifica');
          html += '<div class="sub">'+esc(label)+' '+esc(stamp)+' · <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a></div>';
          const clock=ms=>new Date(ms).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
          if (Number.isFinite(WX.places.modelAt)) html+='<div class="sub">'+langText('Veri saati','Data time','Ora dati')+' '+esc(clock(WX.places.modelAt))+'</div>';
          if (!WX.error) html+='<div class="sub">'+langText('Sonraki sorgu','Next check','Prossima verifica')+' '+esc(clock(WX.places.at+REFRESH_MS))+'</div>';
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
    document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(map,true); });
    setInterval(() => ensureEntry(map), 1500);
    setInterval(() => { refresh(map, false); if (WX.layer) updateControl(); }, 30000);   // veri yenileme + geri sayim
    let tm = null;
    map.on('moveend', () => { clearTimeout(tm); tm = setTimeout(() => refresh(map, false), 700); });
    root.DideWeather = { WX, entry };
  }

  indexBoundary([
    [32.593863,40.752336],[32.596599,40.751933],[32.601509,40.751933],[32.606996,40.751933],[32.611906,40.751837],[32.618645,40.750682],[32.628176,40.749912],[32.635108,40.749912],
    [32.638959,40.749719],[32.645024,40.749526],[32.650223,40.749526],[32.656481,40.749045],[32.665145,40.748756],[32.676505,40.746831],[32.683918,40.744039],[32.694797,40.736915],
    [32.702691,40.731427],[32.705195,40.728924],[32.708757,40.725362],[32.713089,40.717371],[32.716458,40.709477],[32.72108,40.700042],[32.724738,40.693303],[32.728878,40.688104],
    [32.733402,40.683965],[32.735713,40.68175],[32.74226,40.677033],[32.748614,40.674915],[32.751694,40.673856],[32.758722,40.670005],[32.767194,40.665769],[32.77557,40.662207],
    [32.792899,40.655853],[32.807051,40.652195],[32.809265,40.651521],[32.816005,40.64998],[32.827461,40.647959],[32.83497,40.646611],[32.839688,40.644974],[32.851529,40.642086],
    [32.853793,40.641622],[32.855284,40.641316],[32.863467,40.638524],[32.86857,40.636695],[32.87242,40.634962],[32.87916,40.631881],[32.883107,40.630437],[32.889172,40.626586],
    [32.892734,40.623409],[32.897451,40.619173],[32.900243,40.615418],[32.903805,40.609642],[32.905346,40.605984],[32.905827,40.601844],[32.905827,40.598474],[32.905153,40.59472],
    [32.904287,40.591832],[32.902746,40.588751],[32.899569,40.585574],[32.895141,40.582878],[32.891579,40.579701],[32.889461,40.577391],[32.889172,40.574695],[32.889364,40.568149],
    [32.890038,40.562661],[32.890038,40.56035],[32.892445,40.551301],[32.895526,40.546198],[32.897933,40.539748],[32.900532,40.536186],[32.906405,40.53195],[32.910737,40.529254],
    [32.925178,40.524248],[32.930088,40.523093],[32.933361,40.523189],[32.938271,40.523093],[32.946454,40.521841],[32.954734,40.520686],[32.957141,40.519627],[32.960606,40.515198],
    [32.963013,40.510481],[32.968404,40.502202],[32.976864,40.495222],[32.980041,40.4932],[32.984013,40.490601],[32.988489,40.488362],[32.992966,40.486341],[32.997298,40.485546],
    [33.002208,40.485402],[33.008346,40.485258],[33.018093,40.484391],[33.022498,40.483814],[33.032967,40.480925],[33.038166,40.479409],[33.049213,40.479842],[33.061921,40.481359],
    [33.066543,40.483308],[33.078529,40.487135],[33.088132,40.489518],[33.098457,40.490095],[33.109215,40.489662],[33.11723,40.488074],[33.124595,40.486413],[33.127772,40.485402],
    [33.131581,40.484886],[33.132032,40.484824],[33.134343,40.484175],[33.137303,40.481142],[33.141924,40.475293],[33.145462,40.471539],[33.151166,40.465835],[33.154488,40.462297],
    [33.158603,40.457314],[33.16503,40.448794],[33.168784,40.442368],[33.172033,40.437603],[33.176366,40.432115],[33.180481,40.428794],[33.183803,40.4267],[33.187774,40.424678],
    [33.190734,40.422367],[33.193334,40.419624],[33.196583,40.415725],[33.202071,40.408576],[33.204165,40.404966],[33.205248,40.402511],[33.207342,40.395652],[33.20893,40.389225],
    [33.210085,40.385832],[33.211529,40.381716],[33.213262,40.377528],[33.215284,40.373701],[33.217089,40.370597],[33.219689,40.366553],[33.227414,40.354423],[33.233119,40.346553],
    [33.237451,40.340054],[33.239473,40.335722],[33.241205,40.332473],[33.243299,40.330451],[33.245321,40.329007],[33.247632,40.328429],[33.253841,40.328501],[33.258607,40.329079],
    [33.26756,40.331462],[33.290305,40.338466],[33.298392,40.341137],[33.299258,40.342076],[33.302579,40.346841],[33.305251,40.350235],[33.311749,40.359261],[33.316876,40.366192],
    [33.317598,40.370091],[33.321497,40.384388],[33.324746,40.390742],[33.325685,40.391464],[33.330667,40.394352],[33.33601,40.397673],[33.342148,40.398251],[33.358899,40.398034],
    [33.369224,40.398395],[33.375867,40.39854],[33.387275,40.397818],[33.398034,40.39659],[33.41067,40.394713],[33.416509,40.393319],[33.416681,40.393279],[33.417024,40.393197],
    [33.425111,40.389731],[33.436158,40.384099],[33.442223,40.380705],[33.454823,40.373509],[33.458385,40.369177],[33.462236,40.365422],[33.465509,40.363689],[33.47995,40.358875],
    [33.493139,40.353773],[33.500942,40.35084],[33.506714,40.348671],[33.514608,40.346649],[33.520962,40.345108],[33.531071,40.344146],[33.53781,40.343472],[33.546571,40.343568],
    [33.553888,40.34559],[33.559568,40.347419],[33.571024,40.348478],[33.577378,40.348382],[33.579592,40.348189],[33.588064,40.347708],[33.594322,40.346745],[33.600484,40.344049],
    [33.60703,40.341161],[33.612903,40.340102],[33.613025,40.340094],[33.621279,40.339525],[33.628595,40.337118],[33.636201,40.335674],[33.645539,40.331727],[33.65929,40.324226],
    [33.658994,40.324048],[33.658179,40.323532],[33.657802,40.323275],[33.657441,40.323013],[33.657103,40.322742],[33.656796,40.322462],[33.656529,40.322168],[33.656317,40.321858],
    [33.65616,40.321499],[33.656068,40.321122],[33.656029,40.320731],[33.656034,40.320331],[33.656077,40.319927],[33.65616,40.319521],[33.656288,40.319093],[33.656448,40.318667],
    [33.656631,40.318242],[33.656828,40.317818],[33.657426,40.316589],[33.657586,40.31626],[33.65791,40.315546],[33.658057,40.315186],[33.658204,40.314786],[33.658348,40.314334],
    [33.658462,40.313979],[33.658687,40.313166],[33.658892,40.312349],[33.659082,40.311531],[33.659256,40.31071],[33.659415,40.309862],[33.659471,40.30953],[33.659628,40.308587],
    [33.659819,40.307311],[33.659929,40.306458],[33.66001,40.305604],[33.660035,40.305173],[33.660051,40.304741],[33.660054,40.30458],[33.660065,40.303876],[33.660064,40.302575],
    [33.660049,40.300836],[33.66003,40.299967],[33.659986,40.299103],[33.659947,40.298675],[33.659888,40.298251],[33.659803,40.297834],[33.659682,40.297427],[33.659529,40.297064],
    [33.659339,40.296714],[33.659113,40.296377],[33.658852,40.296057],[33.658519,40.295725],[33.658149,40.295417],[33.657747,40.295132],[33.657319,40.294873],[33.656864,40.294644],
    [33.656381,40.294452],[33.655881,40.294307],[33.655359,40.294196],[33.654822,40.294108],[33.654275,40.294038],[33.65208,40.293806],[33.651552,40.293735],[33.651044,40.293647],
    [33.650566,40.293534],[33.650128,40.293386],[33.649818,40.293227],[33.649745,40.293189],[33.649419,40.292925],[33.649151,40.29261],[33.648926,40.292257],[33.648732,40.291877],
    [33.648559,40.291478],[33.648402,40.291065],[33.648117,40.290215],[33.647733,40.28891],[33.647502,40.288032],[33.647398,40.287591],[33.647304,40.28715],[33.647224,40.286706],
    [33.647118,40.285878],[33.646996,40.284636],[33.646947,40.284226],[33.646885,40.283822],[33.646802,40.283425],[33.646691,40.283038],[33.64654,40.282665],[33.646323,40.282285],
    [33.646057,40.281928],[33.645753,40.281594],[33.645415,40.281288],[33.645104,40.281059],[33.645046,40.281016],[33.644645,40.28079],[33.644208,40.280623],[33.643765,40.28053],
    [33.643294,40.280488],[33.642803,40.280482],[33.642298,40.280501],[33.640216,40.280657],[33.639694,40.280678],[33.639176,40.280676],[33.638665,40.280642],[33.63813,40.28056],
    [33.637602,40.28044],[33.63708,40.280292],[33.63693,40.280243],[33.636563,40.280124],[33.63605,40.27994],[33.635538,40.279747],[33.634519,40.27934],[33.631476,40.278073],
    [33.630468,40.277644],[33.62947,40.277208],[33.628979,40.276983],[33.628497,40.276751],[33.628027,40.27651],[33.627573,40.276254],[33.627427,40.27616],[33.627143,40.275978],
    [33.62674,40.275678],[33.626361,40.275359],[33.625998,40.275025],[33.625648,40.274681],[33.62497,40.273974],[33.624309,40.273253],[33.621041,40.269615],[33.620494,40.269011],
    [33.618742,40.267076],[33.616759,40.264904],[33.614095,40.262005],[33.613438,40.261274],[33.612806,40.260532],[33.612507,40.260155],[33.612258,40.259813],[33.612228,40.259771],
    [33.611978,40.259389],[33.611751,40.259001],[33.611546,40.258608],[33.611367,40.258214],[33.611216,40.257818],[33.611103,40.257422],[33.611038,40.257028],[33.611038,40.256637],
    [33.611118,40.256241],[33.611265,40.255849],[33.611462,40.255462],[33.611697,40.255078],[33.611963,40.254699],[33.611974,40.254684],[33.612253,40.254326],[33.612567,40.25396],
    [33.612904,40.253603],[33.613265,40.253256],[33.613646,40.252919],[33.614038,40.252588],[33.61565,40.251295],[33.616425,40.25065],[33.616787,40.250323],[33.617119,40.249992],
    [33.61741,40.249655],[33.617643,40.249308],[33.617798,40.248947],[33.617857,40.248577],[33.617839,40.248194],[33.617764,40.247801],[33.61765,40.247402],[33.617507,40.246998],
    [33.617343,40.24659],[33.616979,40.245769],[33.616386,40.244535],[33.615967,40.243721],[33.615746,40.24332],[33.615514,40.242926],[33.615265,40.242542],[33.614993,40.24217],
    [33.61469,40.241816],[33.61434,40.241476],[33.613957,40.241154],[33.61355,40.240846],[33.613126,40.240547],[33.612691,40.240254],[33.610451,40.23882],[33.610008,40.238529],
    [33.609572,40.238231],[33.609147,40.237925],[33.608754,40.237623],[33.608372,40.237314],[33.608001,40.236997],[33.607639,40.236675],[33.607287,40.236347],[33.606949,40.236013],
    [33.606626,40.235673],[33.606325,40.235324],[33.606051,40.234965],[33.605808,40.234586],[33.6056,40.234195],[33.605426,40.233797],[33.605288,40.233393],[33.605192,40.232985],
    [33.605147,40.232573],[33.605156,40.232196],[33.605205,40.231817],[33.605284,40.231436],[33.605342,40.231216],[33.605385,40.231054],[33.605627,40.230289],[33.60606,40.229036],
    [33.606196,40.228617],[33.60632,40.228197],[33.606425,40.227775],[33.606503,40.227352],[33.606548,40.226936],[33.606564,40.22652],[33.606557,40.226103],[33.606529,40.225687],
    [33.60648,40.225274],[33.606409,40.224864],[33.606313,40.22446],[33.606185,40.224065],[33.606017,40.22368],[33.605928,40.223528],[33.605806,40.223318],[33.605557,40.222966],
    [33.605281,40.222622],[33.604983,40.222284],[33.60467,40.221952],[33.604346,40.221623],[33.603674,40.220976],[33.60311,40.220468],[33.603324,40.216098],[33.602961,40.213528],
    [33.602731,40.211947],[33.602668,40.211511],[33.602586,40.210949],[33.60253,40.210559],[33.602331,40.209186],[33.602191,40.202604],[33.602189,40.202457],[33.602166,40.200289],
    [33.60212,40.196021],[33.60072,40.189998],[33.596658,40.180124],[33.594487,40.174802],[33.592666,40.17053],[33.591112,40.166076],[33.588476,40.159749],[33.587045,40.156811],
    [33.584183,40.150409],[33.581396,40.147245],[33.579814,40.146191],[33.576198,40.142425],[33.57424,40.139035],[33.572734,40.135269],[33.571905,40.130825],[33.572508,40.124573],
    [33.573336,40.119376],[33.576048,40.11335],[33.578307,40.108605],[33.581245,40.100621],[33.583613,40.094139],[33.584574,40.08878],[33.585468,40.08081],[33.585468,40.077856],
    [33.585261,40.072978],[33.585055,40.069199],[33.585188,40.065908],[33.583108,40.062315],[33.579956,40.059352],[33.571636,40.052166],[33.567853,40.049392],[33.563567,40.047123],
    [33.560037,40.045043],[33.557957,40.0429],[33.556381,40.039811],[33.554805,40.038172],[33.550897,40.035209],[33.544845,40.029473],[33.539925,40.024282],[33.539109,40.023422],
    [33.534192,40.018883],[33.530473,40.016235],[33.523476,40.012895],[33.515849,40.010625],[33.508095,40.009554],[33.501918,40.009112],[33.49656,40.008608],[33.491265,40.007284],
    [33.487357,40.006087],[33.484079,40.004889],[33.478658,40.002368],[33.473678,40.001422],[33.468635,40.001044],[33.464664,40.000476],[33.460882,39.999972],[33.458927,39.999972],
    [33.455334,40.00035],[33.45338,39.999909],[33.44632,39.998144],[33.442538,39.996505],[33.429364,39.990958],[33.424636,39.989067],[33.420412,39.987428],[33.417828,39.986104],
    [33.415117,39.984528],[33.413289,39.982448],[33.408057,39.978162],[33.404654,39.976082],[33.397593,39.973749],[33.395692,39.973036],[33.395072,39.972804],[33.383284,39.967509],
    [33.378368,39.965113],[33.372883,39.962214],[33.371055,39.960386],[33.370309,39.958873],[33.368965,39.955679],[33.36762,39.952401],[33.365939,39.948955],[33.364678,39.947106],
    [33.360308,39.941223],[33.35787,39.938617],[33.355349,39.935003],[33.350894,39.931977],[33.345431,39.92912],[33.342994,39.928279],[33.338035,39.926851],[33.336438,39.926178],
    [33.334673,39.924749],[33.332152,39.922144],[33.330975,39.920799],[33.330786,39.920532],[33.330597,39.920265],[33.326863,39.915536],[33.324997,39.913613],[33.321278,39.909579],
    [33.319576,39.906742],[33.318504,39.904158],[33.317685,39.901195],[33.316929,39.897602],[33.316172,39.893946],[33.314946,39.890369],[33.311812,39.885583],[33.308366,39.88096],
    [33.306349,39.877935],[33.305509,39.875077],[33.305509,39.872808],[33.306013,39.866084],[33.305845,39.860789],[33.304584,39.854906],[33.303239,39.851796],[33.301222,39.848854],
    [33.299541,39.84524],[33.298617,39.842382],[33.297188,39.839525],[33.296263,39.837003],[33.295171,39.83381],[33.293742,39.832213],[33.29122,39.830532],[33.289455,39.829439],
    [33.287943,39.828683],[33.28643,39.827842],[33.284497,39.826749],[33.28332,39.825825],[33.2829,39.824228],[33.282648,39.823135],[33.283152,39.822211],[33.28374,39.821707],
    [33.283656,39.820362],[33.282816,39.819269],[33.282227,39.817924],[33.282143,39.816412],[33.281471,39.815235],[33.283385,39.810749],[33.284568,39.808565],[33.286115,39.806745],
    [33.290028,39.804015],[33.29476,39.799556],[33.299947,39.794551],[33.303223,39.791184],[33.305589,39.789273],[33.30923,39.78536],[33.310504,39.782902],[33.312142,39.778352],
    [33.313689,39.773893],[33.313962,39.768615],[33.31378,39.764884],[33.31287,39.762973],[33.311414,39.760152],[33.306408,39.756057],[33.300493,39.752599],[33.295761,39.749687],
    [33.292212,39.747139],[33.290756,39.745319],[33.287844,39.741315],[33.284204,39.736947],[33.279017,39.734034],[33.272192,39.730849],[33.268193,39.728646],[33.264639,39.72457],
    [33.257722,39.71911],[33.251928,39.715061],[33.250709,39.714209],[33.244826,39.71236],[33.24096,39.709335],[33.238102,39.707149],[33.236085,39.703283],[33.234488,39.698913],
    [33.233143,39.693786],[33.232975,39.691096],[33.23348,39.686306],[33.235245,39.682355],[33.240371,39.676472],[33.24844,39.671849],[33.254491,39.66916],[33.263232,39.666134],
    [33.276428,39.662688],[33.287354,39.65941],[33.289035,39.659158],[33.295339,39.657561],[33.301054,39.655712],[33.307526,39.652939],[33.3124,39.646467],[33.315006,39.638398],
    [33.317443,39.628481],[33.317443,39.618479],[33.317695,39.607048],[33.318452,39.601501],[33.319881,39.593517],[33.321562,39.588558],[33.323327,39.581918],[33.324335,39.574774],
    [33.326436,39.569143],[33.329042,39.563428],[33.332824,39.556452],[33.337195,39.54023],[33.3398,39.529976],[33.3425,39.516109],[33.342689,39.514596],[33.343572,39.505329],
    [33.344202,39.495307],[33.345841,39.487175],[33.34893,39.480304],[33.352649,39.476585],[33.358125,39.473011],[33.365577,39.470257],[33.365755,39.470191],[33.374809,39.468439],
    [33.380692,39.46677],[33.380741,39.466757],[33.385323,39.465601],[33.391882,39.465639],[33.391888,39.465626],[33.39301,39.463182],[33.393378,39.462359],[33.393718,39.461533],
    [33.393867,39.461118],[33.393996,39.4607],[33.394095,39.460279],[33.394156,39.459891],[33.394191,39.4595],[33.394206,39.459108],[33.394204,39.458714],[33.394188,39.458319],
    [33.394159,39.457924],[33.394116,39.45753],[33.394061,39.457149],[33.394059,39.457136],[33.393978,39.456702],[33.393776,39.455838],[33.393545,39.454977],[33.391564,39.4481],
    [33.391169,39.446818],[33.390948,39.446192],[33.390871,39.445973],[33.390701,39.445556],[33.390511,39.445146],[33.390304,39.444755],[33.390078,39.444369],[33.389837,39.443988],
    [33.389326,39.443233],[33.38879,39.442484],[33.386866,39.439882],[33.386607,39.439515],[33.386364,39.439148],[33.386147,39.43878],[33.385969,39.43841],[33.385846,39.438036],
    [33.385791,39.437654],[33.385803,39.437273],[33.385876,39.436898],[33.38601,39.436535],[33.386212,39.436193],[33.386457,39.435905],[33.386752,39.435635],[33.387083,39.43538],
    [33.387443,39.435136],[33.387823,39.434902],[33.38822,39.434675],[33.389057,39.434237],[33.390356,39.433592],[33.39056,39.433486],[33.390781,39.433371],[33.391195,39.433142],
    [33.391478,39.432972],[33.391595,39.432902],[33.391972,39.432644],[33.392346,39.432348],[33.392694,39.432033],[33.393023,39.431704],[33.393337,39.431364],[33.393639,39.431015],
    [33.393929,39.43066],[33.394208,39.4303],[33.394473,39.429934],[33.394722,39.429564],[33.39495,39.429188],[33.395149,39.428806],[33.39531,39.428416],[33.395417,39.428049],
    [33.395489,39.427675],[33.395532,39.427297],[33.395549,39.426916],[33.395541,39.426534],[33.395507,39.426133],[33.395507,39.426131],[33.395447,39.425733],[33.395361,39.425338],
    [33.395244,39.42495],[33.395092,39.42457],[33.394894,39.424194],[33.394658,39.423829],[33.394392,39.423477],[33.394097,39.423136],[33.393817,39.422849],[33.393518,39.422573],
    [33.393202,39.422309],[33.392869,39.422058],[33.392517,39.421823],[33.39208,39.421569],[33.391622,39.421336],[33.391149,39.421116],[33.390664,39.420907],[33.389672,39.420512],
    [33.388664,39.420135],[33.387231,39.419617],[33.386774,39.419446],[33.386327,39.419268],[33.385892,39.41908],[33.385475,39.418877],[33.385084,39.418653],[33.384715,39.418396],
    [33.384378,39.418116],[33.384075,39.417817],[33.383805,39.417501],[33.383576,39.417169],[33.383394,39.416821],[33.38327,39.416468],[33.383191,39.416104],[33.383149,39.415732],
    [33.383145,39.415612],[33.383138,39.415354],[33.383154,39.414973],[33.383198,39.414592],[33.38327,39.414211],[33.383383,39.413799],[33.383525,39.413391],[33.383689,39.412986],
    [33.383869,39.412584],[33.384064,39.412186],[33.384272,39.411792],[33.384392,39.411582],[33.384493,39.411404],[33.384731,39.411023],[33.384988,39.410653],[33.385272,39.410295],
    [33.385576,39.409963],[33.385744,39.4098],[33.385905,39.409644],[33.386251,39.409335],[33.386611,39.409033],[33.387359,39.408445],[33.387743,39.408158],[33.388581,39.407557],
    [33.393696,39.404023],[33.398788,39.400473],[33.399648,39.399888],[33.400523,39.399318],[33.40094,39.399061],[33.40179,39.398562],[33.402657,39.398087],[33.403097,39.39786],
    [33.403543,39.397644],[33.403996,39.397442],[33.404458,39.397259],[33.404932,39.397101],[33.405424,39.396973],[33.405928,39.396875],[33.406439,39.396802],[33.406956,39.396753],
    [33.407476,39.396729],[33.407996,39.396734],[33.408516,39.396771],[33.409034,39.396838],[33.409544,39.396933],[33.410046,39.397058],[33.41054,39.397214],[33.411024,39.397393],
    [33.4115,39.397587],[33.412897,39.398184],[33.413354,39.398364],[33.413805,39.398521],[33.414251,39.398644],[33.414688,39.398717],[33.415115,39.398724],[33.415556,39.398644],
    [33.415986,39.398488],[33.416407,39.398278],[33.416822,39.398029],[33.417231,39.397752],[33.417635,39.397455],[33.418032,39.397145],[33.418421,39.396824],[33.418799,39.396495],
    [33.419161,39.396158],[33.419457,39.395859],[33.419479,39.395837],[33.419807,39.395462],[33.42007,39.395098],[33.420271,39.394718],[33.420382,39.394384],[33.42045,39.394039],
    [33.420487,39.393684],[33.420502,39.393323],[33.420494,39.392472],[33.420426,39.390741],[33.420414,39.389874],[33.420427,39.389443],[33.420457,39.389013],[33.420513,39.388587],
    [33.420597,39.388169],[33.420707,39.387754],[33.420834,39.387341],[33.420975,39.38693],[33.421126,39.386521],[33.421305,39.386067],[33.421449,39.385704],[33.421791,39.384891],
    [33.422153,39.384083],[33.422542,39.383275],[33.422959,39.382468],[33.423607,39.381265],[33.424492,39.379668],[33.424944,39.378873],[33.425632,39.377706],[33.426568,39.376157],
    [33.427279,39.374999],[33.427762,39.37423],[33.428522,39.373062],[33.429296,39.3719],[33.430084,39.370744],[33.430626,39.369981],[33.430906,39.369604],[33.431199,39.369223],
    [33.431807,39.368473],[33.432441,39.367737],[33.433111,39.367012],[33.433814,39.366299],[33.435255,39.364893],[33.438521,39.361737],[33.439623,39.360699],[33.439998,39.36036],
    [33.440381,39.36003],[33.440775,39.359709],[33.441183,39.359403],[33.441613,39.359118],[33.442039,39.358873],[33.442483,39.358646],[33.442656,39.358565],[33.442941,39.358432],
    [33.443409,39.358229],[33.443885,39.358032],[33.444851,39.357655],[33.445829,39.35729],[33.44604,39.357214],[33.447304,39.356758],[33.449624,39.35595],[33.450037,39.355794],
    [33.450438,39.355624],[33.450895,39.3554],[33.451333,39.355154],[33.451758,39.354891],[33.452169,39.354612],[33.452568,39.354322],[33.452916,39.35405],[33.453255,39.35377],
    [33.453908,39.35319],[33.454266,39.35285],[33.454961,39.352155],[33.45564,39.351449],[33.458667,39.348251],[33.460526,39.34631],[33.46138,39.345418],[33.462045,39.344707],
    [33.462575,39.344105],[33.462679,39.343987],[33.462975,39.343622],[33.463249,39.343251],[33.463492,39.342871],[33.463692,39.34248],[33.463839,39.342082],[33.463944,39.341673],
    [33.46402,39.341255],[33.464073,39.340832],[33.464139,39.339973],[33.464175,39.339105],[33.464196,39.338234],[33.464208,39.33736],[33.464203,39.336487],[33.464189,39.336052],
    [33.464163,39.335618],[33.464119,39.335186],[33.464051,39.334757],[33.463951,39.334328],[33.463941,39.334297],[33.463824,39.333903],[33.463676,39.333484],[33.463509,39.33307],
    [33.463325,39.332665],[33.463122,39.332272],[33.462897,39.331893],[33.46276,39.3317],[33.462644,39.331537],[33.462354,39.331211],[33.462015,39.330926],[33.461614,39.330689],
    [33.461164,39.330494],[33.460679,39.330328],[33.460168,39.330185],[33.459639,39.330057],[33.459098,39.32994],[33.458549,39.329831],[33.457994,39.329728],[33.456877,39.329537],
    [33.455757,39.329369],[33.455198,39.329297],[33.454677,39.329242],[33.45464,39.329238],[33.454085,39.329197],[33.453533,39.329178],[33.452985,39.32919],[33.452492,39.329233],
    [33.451035,39.329433],[33.450555,39.329484],[33.450078,39.329504],[33.44964,39.329486],[33.449209,39.329433],[33.448787,39.329348],[33.448378,39.32923],[33.447988,39.329078],
    [33.447597,39.328878],[33.447228,39.328645],[33.446878,39.328387],[33.446543,39.328109],[33.446224,39.327814],[33.44592,39.327506],[33.445886,39.327468],[33.445634,39.327186],
    [33.445367,39.326853],[33.445104,39.326477],[33.444863,39.32609],[33.444639,39.325694],[33.44443,39.325292],[33.444233,39.324886],[33.44405,39.324476],[33.443881,39.324063],
    [33.44373,39.323647],[33.443607,39.323249],[33.443504,39.322849],[33.443422,39.322451],[33.443364,39.322054],[33.443333,39.32166],[33.443338,39.321273],[33.443389,39.320894],
    [33.443469,39.320603],[33.443585,39.320322],[33.443737,39.320051],[33.443995,39.319709],[33.444304,39.319386],[33.444651,39.319078],[33.445027,39.318781],[33.445421,39.318497],
    [33.445832,39.318222],[33.446255,39.317953],[33.447127,39.317434],[33.447574,39.317185],[33.448012,39.316953],[33.448903,39.316506],[33.450264,39.315866],[33.451186,39.31546],
    [33.4517,39.315245],[33.453251,39.314617],[33.454273,39.314192],[33.454772,39.313969],[33.455258,39.313736],[33.455724,39.313487],[33.456163,39.313214],[33.456546,39.31293],
    [33.456897,39.312621],[33.457216,39.312292],[33.457504,39.311942],[33.457762,39.311577],[33.457994,39.311199],[33.4582,39.31081],[33.458374,39.310423],[33.458526,39.310028],
    [33.458656,39.309629],[33.458764,39.309225],[33.45885,39.308818],[33.458909,39.308407],[33.458938,39.307984],[33.458943,39.307559],[33.458896,39.30586],[33.458906,39.305441],
    [33.458942,39.305037],[33.459009,39.304641],[33.459117,39.304256],[33.459261,39.303913],[33.459445,39.303585],[33.459669,39.303274],[33.459933,39.302983],[33.460276,39.302685],
    [33.460661,39.302411],[33.461076,39.302156],[33.461515,39.301916],[33.461971,39.301688],[33.462463,39.301462],[33.462965,39.301245],[33.463987,39.300826],[33.470181,39.298391],
    [33.475819,39.296129],[33.477361,39.295519],[33.478398,39.29513],[33.478922,39.294946],[33.479452,39.294775],[33.479975,39.294622],[33.480503,39.294482],[33.481036,39.294355],
    [33.481573,39.29424],[33.482114,39.294139],[33.482657,39.294055],[33.483203,39.293991],[33.483752,39.293947],[33.484301,39.293923],[33.484849,39.29392],[33.485397,39.293944],
    [33.485954,39.293998],[33.486509,39.294077],[33.487061,39.294174],[33.487588,39.29428],[33.489166,39.294613],[33.489694,39.294709],[33.490225,39.294786],[33.490711,39.294835],
    [33.4912,39.294864],[33.491689,39.294874],[33.492178,39.294865],[33.492666,39.294834],[33.493199,39.294775],[33.493729,39.294695],[33.494258,39.294599],[33.494786,39.294492],
    [33.495839,39.294254],[33.497413,39.293867],[33.4995,39.293325],[33.50053,39.293038],[33.501037,39.292886],[33.501535,39.292725],[33.501846,39.292613],[33.502022,39.29255],
    [33.502492,39.292357],[33.502941,39.29214],[33.503374,39.291885],[33.503783,39.291605],[33.504176,39.291306],[33.504557,39.290993],[33.505296,39.290342],[33.505473,39.290177],
    [33.506019,39.289672],[33.508885,39.286958],[33.511413,39.284594],[33.512128,39.283916],[33.512337,39.283711],[33.512824,39.283231],[33.513157,39.282883],[33.513475,39.282529],
    [33.513771,39.282166],[33.514037,39.281793],[33.514243,39.281448],[33.514421,39.281093],[33.514575,39.280731],[33.514706,39.280363],[33.514814,39.279991],[33.514897,39.279615],
    [33.514951,39.279235],[33.514974,39.278823],[33.514968,39.278407],[33.514943,39.27799],[33.514793,39.27632],[33.514776,39.275905],[33.514782,39.275492],[33.514821,39.275083],
    [33.514906,39.274666],[33.515028,39.274253],[33.515182,39.273845],[33.515361,39.273441],[33.515564,39.273042],[33.515795,39.272638],[33.516043,39.272238],[33.516304,39.271841],
    [33.517127,39.270662],[33.51754,39.270089],[33.518937,39.268154],[33.519101,39.267927],[33.519929,39.26675],[33.520458,39.265956],[33.52071,39.265555],[33.52118,39.26475],
    [33.521624,39.263935],[33.522267,39.262703],[33.526576,39.254282],[33.526901,39.253647],[33.52839,39.250772],[33.535339,39.237729],[33.535996,39.236509],[33.536445,39.235699],
    [33.536913,39.234897],[33.537159,39.234501],[33.53768,39.233722],[33.538227,39.232954],[33.539356,39.231431],[33.541101,39.229106],[33.543916,39.225356],[33.544762,39.224213],
    [33.545591,39.223061],[33.545859,39.222674],[33.546392,39.221876],[33.547936,39.219459],[33.548461,39.21866],[33.548732,39.218267],[33.549013,39.21788],[33.549308,39.217503],
    [33.549623,39.217138],[33.549966,39.216791],[33.550341,39.216467],[33.550743,39.216161],[33.551164,39.215867],[33.5516,39.215583],[33.552046,39.215305],[33.552956,39.214761],
    [33.558048,39.211825],[33.56128,39.209952],[33.572344,39.203517],[33.575101,39.201897],[33.577843,39.200251],[33.583467,39.19686],[33.586678,39.194924],[33.591075,39.192272],
    [33.599735,39.187039],[33.60157,39.185952],[33.602503,39.185428],[33.602979,39.185176],[33.603941,39.184701],[33.604922,39.184247],[33.605912,39.183803],[33.627309,39.174407],
    [33.635277,39.170917],[33.636261,39.170468],[33.636747,39.170237],[33.637226,39.17],[33.637695,39.169753],[33.638153,39.169493],[33.63857,39.169233],[33.638977,39.168962],
    [33.639375,39.168681],[33.639766,39.168394],[33.640537,39.167808],[33.641678,39.166914],[33.6464,39.16317],[33.653632,39.157461],[33.655256,39.156207],[33.656513,39.155286],
    [33.658658,39.153783],[33.666251,39.148522],[33.677798,39.140519],[33.690992,39.131371],[33.692275,39.130469],[33.693969,39.129262],[33.703449,39.122471],[33.712133,39.116249],
    [33.713406,39.115359],[33.714676,39.114493],[33.716381,39.113349],[33.717672,39.112504],[33.718548,39.111959],[33.718995,39.111697],[33.719451,39.111445],[33.719916,39.111206],
    [33.720391,39.110978],[33.721357,39.110542],[33.722337,39.110121],[33.727284,39.108071],[33.729269,39.107261],[33.730767,39.106674],[33.732779,39.105928],[33.736103,39.104727],
    [33.737837,39.104101],[33.739351,39.103548],[33.740353,39.103168],[33.740849,39.102972],[33.741341,39.10277],[33.741827,39.102559],[33.742298,39.102341],[33.743222,39.10188],
    [33.744133,39.101401],[33.745035,39.100911],[33.746366,39.10016],[33.747224,39.099641],[33.747635,39.099371],[33.748029,39.099091],[33.748398,39.098796],[33.748733,39.098481],
    [33.749041,39.098126],[33.749312,39.09775],[33.749557,39.097359],[33.749784,39.096956],[33.750201,39.09613],[33.750786,39.094867],[33.753265,39.089365],[33.754009,39.087669],
    [33.754524,39.086408],[33.755021,39.085142],[33.755844,39.082988],[33.756802,39.080483],[33.757298,39.079216],[33.757653,39.078383],[33.757846,39.077973],[33.758056,39.077571],
    [33.758289,39.077179],[33.758352,39.077089],[33.758553,39.076803],[33.758855,39.076444],[33.758887,39.076411],[33.75919,39.0761],[33.759547,39.075767],[33.759922,39.075443],
    [33.760309,39.075126],[33.76111,39.074507],[33.761418,39.074282],[33.76152,39.074208],[33.761939,39.073916],[33.762365,39.073634],[33.762802,39.073368],[33.763253,39.073121],
    [33.763723,39.072901],[33.764209,39.072717],[33.764713,39.072559],[33.76523,39.07242],[33.765756,39.072295],[33.766828,39.072071],[33.767911,39.071865],[33.77227,39.071084],
    [33.773905,39.070811],[33.774999,39.070653],[33.775549,39.070588],[33.776112,39.070534],[33.777245,39.070457],[33.778949,39.070379],[33.785016,39.070173],[33.792043,39.069935],
    [33.79375,39.06989],[33.794889,39.069876],[33.795456,39.069877],[33.79716,39.069905],[33.798863,39.069949],[33.823277,39.070658],[33.825548,39.070706],[33.826684,39.070713],
    [33.827819,39.070706],[33.83009,39.070675],[33.837474,39.070552],[33.843157,39.070472],[33.844292,39.07045],[33.845425,39.070414],[33.845989,39.070387],[33.84655,39.07035],
    [33.847109,39.070299],[33.847662,39.070229],[33.848202,39.070137],[33.848737,39.070026],[33.849269,39.069902],[33.850327,39.069627],[33.851045,39.069424],[33.852434,39.06903],
    [33.85453,39.06841],[33.855562,39.068085],[33.856068,39.067912],[33.856562,39.06773],[33.857042,39.067532],[33.8575,39.067315],[33.857929,39.06707],[33.858329,39.066787],
    [33.858698,39.066475],[33.859046,39.066143],[33.859379,39.065796],[33.860015,39.065073],[33.860934,39.063957],[33.862138,39.06245],[33.862732,39.061694],[33.86331,39.060932],
    [33.863588,39.060548],[33.863855,39.060159],[33.864107,39.059765],[33.864336,39.059371],[33.86455,39.058972],[33.864947,39.058163],[33.865321,39.057345],[33.866405,39.054877],
    [33.86678,39.054061],[33.866976,39.053657],[33.867182,39.053258],[33.867401,39.052864],[33.867638,39.052479],[33.867901,39.052106],[33.868195,39.051745],[33.868515,39.051396],
    [33.868854,39.051055],[33.869205,39.050721],[33.869934,39.050063],[33.870661,39.049433],[33.871056,39.04909],[33.874081,39.046509],[33.875232,39.04556],[33.875625,39.045253],
    [33.876026,39.044954],[33.876438,39.044667],[33.876865,39.044394],[33.877318,39.044136],[33.877788,39.043895],[33.878269,39.043664],[33.878758,39.043442],[33.879751,39.043013],
    [33.88126,39.042388],[33.88681,39.040112],[33.888332,39.039508],[33.889361,39.039132],[33.889883,39.038959],[33.890374,39.038812],[33.890871,39.038674],[33.891371,39.038546],
    [33.892382,39.038309],[33.893402,39.038099],[33.893916,39.038006],[33.894432,39.037924],[33.894934,39.037856],[33.895138,39.037832],[33.895033,39.037422],[33.895029,39.037417],
    [33.888277,39.030042],[33.884212,39.030208],[33.879317,39.029959],[33.872763,39.028051],[33.860899,39.020584],[33.855921,39.017598],[33.848371,39.011873],[33.844223,39.008472],
    [33.839079,39.004157],[33.835097,39.001088],[33.830036,38.996939],[33.823565,38.993289],[33.818421,38.9908],[33.814107,38.988975],[33.809875,38.988975],[33.799422,38.989224],
    [33.794776,38.988975],[33.787226,38.989473],[33.781585,38.991298],[33.778349,38.991962],[33.776773,38.991962],[33.761507,38.99221],[33.749062,38.991298],[33.743836,38.989887],
    [33.737613,38.988643],[33.727824,38.985573],[33.723924,38.983001],[33.721103,38.981093],[33.720274,38.980171],[33.71961,38.976438],[33.719693,38.969967],[33.720191,38.966316],
    [33.72268,38.963661],[33.726496,38.960675],[33.730561,38.958352],[33.732967,38.956775],[33.737199,38.950968],[33.74201,38.944994],[33.750058,38.937777],[33.75358,38.934831],
    [33.754621,38.93396],[33.759516,38.929397],[33.76607,38.924336],[33.773786,38.919607],[33.778598,38.918114],[33.780755,38.916538],[33.782995,38.914464],[33.785401,38.910896],
    [33.788554,38.906001],[33.790628,38.902766],[33.798012,38.894303],[33.801413,38.89115],[33.801911,38.890072],[33.801828,38.888745],[33.800998,38.887002],[33.79909,38.883933],
    [33.797846,38.88078],[33.795357,38.875802],[33.790462,38.865266],[33.787641,38.860288],[33.785816,38.855476],[33.784239,38.850664],[33.78341,38.846267],[33.782995,38.84469],
    [33.781585,38.834652],[33.781336,38.828595],[33.780838,38.822539],[33.780257,38.819054],[33.78034,38.814076],[33.780257,38.803374],[33.779096,38.793335],[33.777685,38.782218],
    [33.777104,38.780061],[33.775694,38.77724],[33.773371,38.772096],[33.769887,38.766372],[33.767481,38.76239],[33.764411,38.754923],[33.762005,38.74729],[33.759267,38.74198],
    [33.757525,38.740155],[33.755202,38.738496],[33.751551,38.737085],[33.74732,38.735094],[33.743836,38.733518],[33.741513,38.730946],[33.740351,38.727959],[33.739024,38.725802],
    [33.737696,38.723894],[33.733963,38.721571],[33.730893,38.720161],[33.726164,38.717921],[33.722763,38.715764],[33.718946,38.712777],[33.71289,38.708877],[33.704027,38.70401],
    [33.700266,38.700692],[33.689535,38.694054],[33.674461,38.685382],[33.672849,38.684714],[33.656956,38.678124],[33.641586,38.672574],[33.577546,38.653362],[33.548226,38.650503],
    [33.525032,38.648239],[33.488222,38.649075],[33.487462,38.649092],[33.485082,38.650496],[33.454161,38.668732],[33.40971,38.696886],[33.403504,38.702614],[33.403209,38.70296],
    [33.397472,38.709681],[33.395962,38.711451],[33.393082,38.714825],[33.386797,38.722185],[33.373516,38.7412],[33.371858,38.743573],[33.362453,38.757031],[33.362288,38.757791],
    [33.359175,38.75967],[33.356432,38.762155],[33.355383,38.765654],[33.358442,38.775526],[33.359162,38.777852],[33.359548,38.779162],[33.359779,38.780038],[33.359881,38.780478],
    [33.359969,38.78092],[33.360118,38.781808],[33.360304,38.783145],[33.36352,38.809018],[33.364134,38.813957],[33.364372,38.815742],[33.364512,38.816631],[33.364592,38.817075],
    [33.364683,38.817517],[33.364885,38.8184],[33.365217,38.819721],[33.373072,38.849624],[33.373526,38.851384],[33.373845,38.852707],[33.374129,38.854039],[33.374479,38.855819],
    [33.379872,38.883873],[33.381679,38.893223],[33.382094,38.895451],[33.382239,38.896344],[33.382354,38.897236],[33.38244,38.898128],[33.38251,38.899021],[33.383667,38.916455],
    [33.383806,38.918691],[33.383868,38.920029],[33.383915,38.921804],[33.384002,38.926687],[33.384079,38.932017],[33.384106,38.933349],[33.384141,38.934235],[33.38417,38.934676],
    [33.384211,38.935116],[33.384267,38.935554],[33.384347,38.935989],[33.384451,38.93641],[33.384576,38.936829],[33.384718,38.937246],[33.38487,38.937661],[33.385196,38.93849],
    [33.386059,38.940557],[33.386765,38.942205],[33.387136,38.94302],[33.387332,38.943421],[33.38754,38.943816],[33.387765,38.944203],[33.388013,38.944577],[33.388293,38.944934],
    [33.388359,38.945003],[33.389681,38.956111],[33.389657,38.956259],[33.391571,38.961333],[33.392918,38.968912],[33.393631,38.972926],[33.395389,38.982813],[33.395214,38.984742],
    [33.39484,38.988857],[33.393704,39.001359],[33.393649,39.001963],[33.392048,39.019568],[33.387275,39.036752],[33.373909,39.061574],[33.361976,39.07494],[33.342405,39.081145],
    [33.328998,39.082976],[33.327547,39.083174],[33.305709,39.081026],[33.28161,39.082284],[33.267564,39.087042],[33.25669,39.09112],[33.247854,39.094745],[33.244116,39.097463],
    [33.2363,39.102221],[33.230863,39.106638],[33.224519,39.112416],[33.200859,39.118108],[33.189135,39.12397],[33.181064,39.128982],[33.170445,39.135439],[33.159061,39.143849],
    [33.15048,39.151326],[33.144873,39.156168],[33.14122,39.160416],[33.139351,39.163559],[33.135613,39.17214],[33.132894,39.180381],[33.132894,39.191935],[33.132554,39.201365],
    [33.130855,39.209775],[33.130855,39.216062],[33.128816,39.221754],[33.128136,39.225068],[33.128221,39.228296],[33.129666,39.231949],[33.13162,39.234753],[33.133489,39.237471],
    [33.136292,39.240445],[33.139775,39.242654],[33.142834,39.243333],[33.149376,39.243418],[33.155662,39.244693],[33.15957,39.245372],[33.172314,39.248346],[33.177241,39.252084],
    [33.181829,39.255992],[33.183443,39.258625],[33.185227,39.264742],[33.184972,39.2695],[33.184802,39.272813],[33.183188,39.275192],[33.179025,39.276636],[33.174438,39.277401],
    [33.168236,39.277401],[33.162629,39.27859],[33.154813,39.280459],[33.147591,39.282073],[33.142239,39.283348],[33.138246,39.284282],[33.136887,39.284452],[33.134848,39.282583],
    [33.132979,39.278335],[33.13162,39.275022],[33.13111,39.271029],[33.127797,39.266866],[33.122529,39.262788],[33.117517,39.25854],[33.113694,39.253868],[33.104519,39.249195],
    [33.095343,39.244777],[33.088887,39.242144],[33.084129,39.238661],[33.080476,39.233563],[33.078097,39.231269],[33.07266,39.228551],[33.070281,39.225747],[33.069262,39.222689],
    [33.067987,39.218356],[33.066118,39.215298],[33.06289,39.211899],[33.059917,39.209266],[33.057283,39.206547],[33.054649,39.204253],[33.05244,39.202299],[33.045134,39.199411],
    [33.038253,39.198221],[33.03443,39.198476],[33.028483,39.198986],[33.022876,39.20043],[33.018458,39.203064],[33.016079,39.206292],[33.014295,39.209351],[33.010812,39.216657],
    [33.008178,39.223199],[33.006904,39.227956],[33.006054,39.233308],[33.006224,39.23985],[33.007159,39.245372],[33.008263,39.25013],[33.009962,39.255142],[33.011152,39.258371],
    [33.012851,39.265082],[33.012851,39.268565],[33.012511,39.271624],[33.012001,39.275447],[33.011491,39.278505],[33.007668,39.286066],[33.002401,39.28836],[32.995859,39.290739],
    [32.994186,39.291125],[32.992546,39.291503],[32.986089,39.289889],[32.982012,39.288275],[32.97496,39.284707],[32.968843,39.284367],[32.962557,39.284367],[32.956949,39.284622],
    [32.952022,39.284367],[32.950068,39.281734],[32.94684,39.276806],[32.945735,39.273153],[32.945056,39.270434],[32.945141,39.265592],[32.944291,39.261259],[32.941827,39.256332],
    [32.939448,39.253953],[32.935625,39.251744],[32.931972,39.24928],[32.927979,39.247156],[32.923562,39.246647],[32.918974,39.246137],[32.915321,39.246137],[32.912687,39.246647],
    [32.909969,39.249025],[32.907505,39.251574],[32.901558,39.254038],[32.892977,39.257606],[32.884227,39.261344],[32.878875,39.264317],[32.86868,39.267631],[32.863243,39.268395],
    [32.856871,39.270264],[32.848715,39.272218],[32.83903,39.272898],[32.832234,39.274087],[32.827221,39.274342],[32.824248,39.273408],[32.821869,39.271454],[32.81915,39.267631],
    [32.817451,39.262958],[32.814563,39.259985],[32.81091,39.257266],[32.806152,39.254038],[32.803094,39.250979],[32.80097,39.247071],[32.798846,39.243503],[32.797062,39.238831],
    [32.796807,39.237216],[32.796637,39.232714],[32.796892,39.228721],[32.796637,39.225407],[32.796552,39.221584],[32.796042,39.217846],[32.795447,39.214193],[32.796722,39.206377],
    [32.799355,39.202214],[32.803773,39.196352],[32.806747,39.191765],[32.812694,39.184543],[32.816602,39.18072],[32.820085,39.175793],[32.822634,39.171375],[32.824672,39.168232],
    [32.825097,39.165513],[32.825182,39.161096],[32.822718,39.157697],[32.816602,39.154044],[32.812099,39.150901],[32.808446,39.147418],[32.802584,39.14249],[32.797741,39.139941],
    [32.791455,39.139517],[32.786102,39.139007],[32.777012,39.136628],[32.766222,39.134759],[32.756962,39.133315],[32.749146,39.13204],[32.736488,39.129152],[32.726208,39.126773],
    [32.719327,39.124734],[32.714158,39.125244],[32.710307,39.12717],[32.707249,39.129095],[32.704077,39.129548],[32.700339,39.129095],[32.693656,39.128416],[32.686972,39.128416],
    [32.681422,39.126717],[32.677457,39.124904],[32.673379,39.121846],[32.667489,39.118334],[32.662732,39.114936],[32.657747,39.110745],[32.653443,39.106554],[32.652423,39.1061],
    [32.647892,39.102476],[32.640756,39.096019],[32.635319,39.090922],[32.632034,39.088656],[32.626937,39.08186],[32.623538,39.078688],[32.620706,39.076649],[32.615722,39.07393],
    [32.612098,39.072231],[32.608699,39.069852],[32.605188,39.067247],[32.601563,39.064642],[32.59522,39.059997],[32.590454,39.05682],[32.589443,39.056146],[32.582873,39.051842],
    [32.57517,39.048104],[32.568034,39.045158],[32.564409,39.044705],[32.559198,39.043799],[32.554101,39.043119],[32.550702,39.04142],[32.543453,39.038022],[32.536543,39.033378],
    [32.532918,39.031565],[32.527028,39.026921],[32.522723,39.021937],[32.515587,39.016726],[32.509088,39.00673],[32.507049,39.003926],[32.504076,38.999678],[32.501952,38.99577],
    [32.500337,38.993901],[32.49507,38.989229],[32.488019,38.984131],[32.48479,38.982008],[32.481902,38.979374],[32.477399,38.975721],[32.472302,38.973852],[32.467714,38.973002],
    [32.463891,38.972577],[32.459304,38.973512],[32.452932,38.974531],[32.449788,38.975296],[32.442822,38.976146],[32.438149,38.97657],[32.431098,38.978439],[32.426595,38.979629],
    [32.423452,38.981243],[32.420903,38.983452],[32.415636,38.988379],[32.410029,38.993477],[32.403997,38.997979],[32.3989,39.000188],[32.393547,39.001548],[32.386241,39.003926],
    [32.380889,39.007919],[32.378085,39.010213],[32.374347,39.013102],[32.373838,39.01531],[32.373158,39.018964],[32.372818,39.023636],[32.372818,39.02542],[32.371204,39.028224],
    [32.36891,39.028649],[32.365597,39.027969],[32.360329,39.027714],[32.354213,39.027289],[32.348011,39.026185],[32.342574,39.025845],[32.336542,39.025335],[32.330425,39.022702],
    [32.325497,39.018794],[32.318531,39.014461],[32.312584,39.010808],[32.307996,39.007749],[32.304258,39.005116],[32.299161,39.003671],[32.294488,39.003332],[32.29024,39.001548],
    [32.284209,38.999509],[32.277327,38.997894],[32.270361,38.997215],[32.264669,38.997809],[32.258467,38.999848],[32.255972,39.000135],[32.250534,39.002683],[32.242209,39.007016],
    [32.22972,39.010839],[32.216977,39.013643],[32.206697,39.016361],[32.192764,39.018825],[32.188007,39.016191],[32.184608,39.013388],[32.18172,39.00999],[32.178491,39.005912],
    [32.177557,39.002259],[32.177132,38.996652],[32.177047,38.991469],[32.176707,38.986457],[32.175433,38.979575],[32.172629,38.974563],[32.168552,38.970315],[32.164049,38.966492],
    [32.159886,38.962754],[32.150626,38.958591],[32.142045,38.955618],[32.134399,38.953494],[32.130491,38.952984],[32.12225,38.95188],[32.115624,38.95154],[32.114286,38.951744],
    [32.107298,38.952814],[32.098972,38.954003],[32.086314,38.955872],[32.077223,38.957657],[32.068473,38.9608],[32.058533,38.966832],[32.048508,38.972524],[32.042901,38.977197],
    [32.03585,38.983993],[32.028459,38.989175],[32.024466,38.991214],[32.019028,38.995037],[32.013166,38.998775],[32.006455,39.004977],[31.99609,39.014577],[31.981223,39.029869],
    [31.975191,39.032588],[31.970858,39.033353],[31.964741,39.035731],[31.960493,39.037855],[31.956416,39.040149],[31.952593,39.044567],[31.94809,39.051788],[31.944607,39.063002],
    [31.944012,39.071158],[31.941123,39.075236],[31.936791,39.079229],[31.930249,39.086195],[31.923537,39.092822],[31.920394,39.095796],[31.911644,39.103102],[31.904507,39.109389],
    [31.895247,39.114486],[31.884373,39.121877],[31.876302,39.126975],[31.86942,39.130543],[31.864238,39.133091],[31.857526,39.134621],[31.851579,39.135385],[31.844698,39.135385],
    [31.843765,39.135487],[31.841058,39.139171],[31.838563,39.142698],[31.838204,39.144676],[31.837797,39.146914],[31.837703,39.14743],[31.838821,39.152247],[31.840112,39.154225],
    [31.843122,39.15801],[31.844671,39.159559],[31.845445,39.161193],[31.845703,39.163172],[31.846305,39.165236],[31.847854,39.171086],[31.848252,39.173257],[31.853042,39.176368],
    [31.861425,39.177752],[31.864119,39.178197],[31.869229,39.181398],[31.872327,39.185567],[31.873281,39.185592],[31.876261,39.185672],[31.878209,39.184795],[31.881618,39.18326],
    [31.88684,39.183909],[31.888203,39.185506],[31.889962,39.187567],[31.89329,39.191374],[31.893672,39.191793],[31.894002,39.192122],[31.894371,39.192454],[31.894757,39.192775],
    [31.895156,39.193088],[31.895565,39.193395],[31.896398,39.193999],[31.898522,39.195479],[31.900238,39.196647],[31.901115,39.197229],[31.90288,39.198381],[31.908495,39.202022],
    [31.908589,39.202083],[31.909917,39.202944],[31.909994,39.202995],[31.912611,39.204691],[31.913922,39.205565],[31.914773,39.206165],[31.915187,39.206475],[31.915588,39.206792],
    [31.91598,39.207116],[31.916233,39.207335],[31.916746,39.207777],[31.917499,39.208449],[31.919738,39.210483],[31.921219,39.211847],[31.921942,39.212538],[31.922294,39.212888],
    [31.922635,39.213244],[31.922962,39.213608],[31.923253,39.213958],[31.923531,39.214315],[31.924061,39.215043],[31.924813,39.216156],[31.925294,39.216907],[31.92574,39.217646],
    [31.926145,39.218374],[31.926334,39.218741],[31.92651,39.21911],[31.926669,39.219482],[31.926807,39.219858],[31.926918,39.220238],[31.927002,39.220661],[31.927057,39.221089],
    [31.927092,39.22152],[31.927186,39.222905],[31.927194,39.222976],[31.927196,39.222992],[31.927226,39.223246],[31.927299,39.223654],[31.927397,39.224056],[31.927523,39.224449],
    [31.927679,39.22483],[31.927872,39.225195],[31.928111,39.225539],[31.92839,39.225844],[31.92871,39.226128],[31.929062,39.226395],[31.929438,39.226647],[31.929835,39.226885],
    [31.930249,39.227111],[31.930677,39.227322],[31.931121,39.227517],[31.931605,39.227702],[31.932103,39.227871],[31.93261,39.228028],[31.93364,39.228317],[31.934161,39.228452],
    [31.935208,39.22871],[31.936262,39.228952],[31.936804,39.229068],[31.939522,39.229619],[31.940602,39.229849],[31.941138,39.229972],[31.941669,39.230105],[31.942194,39.23025],
    [31.942808,39.230444],[31.942902,39.230475],[31.943228,39.230586],[31.943737,39.230769],[31.944244,39.230959],[31.945249,39.231352],[31.946748,39.23196],[31.94774,39.232375],
    [31.94872,39.232803],[31.949204,39.233024],[31.94968,39.233254],[31.950147,39.233495],[31.950597,39.233747],[31.951037,39.23401],[31.951899,39.234557],[31.952745,39.235121],
    [31.954421,39.236269],[31.956625,39.2378],[31.956745,39.237884],[31.956822,39.237938],[31.958997,39.239463],[31.959834,39.240041],[31.960685,39.240609],[31.961111,39.240881],
    [31.961543,39.241149],[31.962417,39.241674],[31.963304,39.242184],[31.963753,39.242431],[31.964207,39.242669],[31.964666,39.242895],[31.965133,39.243105],[31.965609,39.243291],
    [31.96609,39.243444],[31.966578,39.243568],[31.967069,39.243662],[31.967561,39.243721],[31.968048,39.243739],[31.968527,39.243706],[31.969012,39.243609],[31.969485,39.24346],
    [31.96995,39.243273],[31.970409,39.243057],[31.970862,39.242822],[31.97131,39.242571],[31.972161,39.242056],[31.972999,39.241519],[31.973822,39.240968],[31.974624,39.240402],
    [31.975013,39.240112],[31.975227,39.239941],[31.975308,39.239877],[31.975748,39.239503],[31.976095,39.239171],[31.976425,39.238828],[31.976742,39.238477],[31.977351,39.237758],
    [31.97794,39.237027],[31.979396,39.235191],[31.979994,39.23446],[31.979999,39.234455],[31.980295,39.234107],[31.980644,39.233715],[31.98068,39.233676],[31.980931,39.233408],
    [31.981269,39.233071],[31.981633,39.23274],[31.982011,39.232417],[31.982799,39.231793],[31.984019,39.230881],[31.989391,39.226978],[31.99434,39.223337],[31.995179,39.222737],
    [31.995606,39.222443],[31.996039,39.222157],[31.996481,39.221882],[31.996936,39.221623],[31.9974,39.221387],[31.997876,39.221171],[31.998248,39.221019],[31.998305,39.220996],
    [31.998854,39.220794],[31.999352,39.220638],[31.999853,39.220511],[32.000356,39.220423],[32.00086,39.220385],[32.00134,39.220405],[32.001814,39.220473],[32.002284,39.220578],
    [32.002746,39.220715],[32.003194,39.22088],[32.003623,39.221072],[32.004027,39.221292],[32.004397,39.221544],[32.004735,39.221843],[32.005036,39.222172],[32.005308,39.222524],
    [32.005558,39.222892],[32.00579,39.223272],[32.006008,39.22366],[32.006211,39.224055],[32.006399,39.224456],[32.00657,39.224862],[32.006728,39.225287],[32.00687,39.225715],
    [32.006999,39.226146],[32.007232,39.227013],[32.007436,39.227882],[32.007608,39.228754],[32.007676,39.229191],[32.007728,39.229622],[32.007769,39.230055],[32.007903,39.232096],
    [32.007907,39.232159],[32.007986,39.23308],[32.008083,39.233932],[32.008252,39.235208],[32.008562,39.237332],[32.008906,39.239455],[32.009354,39.242],[32.009513,39.242848],
    [32.009688,39.243691],[32.009689,39.243692],[32.009898,39.244552],[32.010017,39.244987],[32.010274,39.245855],[32.010554,39.246719],[32.010703,39.247149],[32.010862,39.247576],
    [32.011498,39.250045],[32.012541,39.254085],[32.015879,39.268472],[32.019304,39.280817],[32.019845,39.295516],[32.020055,39.301228],[32.020226,39.305869],[32.020168,39.306308],
    [32.01954,39.311105],[32.019394,39.312221],[32.018658,39.317838],[32.018291,39.320633],[32.017333,39.321528],[32.016932,39.322646],[32.016079,39.324429],[32.016002,39.324661],
    [32.015924,39.324894],[32.014452,39.325669],[32.014089,39.325829],[32.011817,39.326831],[32.007632,39.330164],[32.00554,39.332178],[32.004455,39.332953],[32.003835,39.333496],
    [32.003718,39.333728],[32.003602,39.333961],[32.003602,39.335743],[32.003215,39.339541],[32.002982,39.341401],[32.002672,39.342098],[32.00182,39.342873],[32.000967,39.343183],
    [31.999262,39.343261],[31.997325,39.343261],[31.996163,39.343416],[31.995465,39.34419],[31.994225,39.34512],[31.992675,39.346128],[31.990505,39.34729],[31.988878,39.347988],
    [31.988025,39.348065],[31.986553,39.3476],[31.984306,39.34698],[31.983957,39.347019],[31.983608,39.347058],[31.981748,39.347833],[31.979733,39.348685],[31.978571,39.349693],
    [31.977563,39.350623],[31.975936,39.35225],[31.974154,39.354343],[31.972914,39.355505],[31.972371,39.356435],[31.972371,39.357132],[31.972914,39.358295],[31.974386,39.360387],
    [31.976091,39.362867],[31.977486,39.365037],[31.978261,39.36589],[31.979036,39.366277],[31.979966,39.366509],[31.981593,39.366974],[31.984538,39.367982],[31.98632,39.368447],
    [31.987095,39.368834],[31.987793,39.369454],[31.988723,39.370772],[31.990815,39.372864],[31.991513,39.374027],[31.9919,39.375189],[31.991745,39.376119],[31.991048,39.376972],
    [31.990118,39.377979],[31.987405,39.380846],[31.985546,39.382629],[31.983686,39.384334],[31.982601,39.385651],[31.981671,39.386426],[31.979733,39.387821],[31.978726,39.388906],
    [31.977718,39.389681],[31.976168,39.390766],[31.974928,39.392006],[31.974735,39.3922],[31.974541,39.392393],[31.973766,39.392936],[31.973069,39.393323],[31.971519,39.393943],
    [31.970744,39.394389],[31.970511,39.395086],[31.970511,39.396016],[31.970744,39.397411],[31.970918,39.398632],[31.971325,39.399213],[31.973243,39.400492],[31.974928,39.401538],
    [31.97859,39.402119],[31.982949,39.402177],[31.98789,39.403398],[31.993179,39.404037],[31.999049,39.405258],[32.001432,39.407466],[32.003131,39.409808],[32.003583,39.410431],
    [32.006489,39.414499],[32.007593,39.41758],[32.007514,39.419405],[32.007477,39.420253],[32.006644,39.421226],[32.006082,39.421881],[32.004164,39.423683],[31.99748,39.427228],
    [31.995896,39.427901],[31.991384,39.430928],[31.991264,39.431008],[31.991277,39.431111],[31.991679,39.434351],[31.991752,39.434943],[31.991928,39.436256],[31.992128,39.437567],
    [31.992372,39.43888],[31.99264,39.44019],[31.993477,39.444139],[31.993843,39.445865],[31.994873,39.450666],[31.99514,39.451976],[31.995237,39.452522],[31.995295,39.45285],
    [31.995359,39.453287],[31.995409,39.453724],[31.995439,39.454163],[31.995446,39.454581],[31.995435,39.454999],[31.995377,39.455837],[31.995243,39.457096],[31.994814,39.460455],
    [31.99472,39.461131],[31.994509,39.462655],[31.994373,39.463533],[31.994214,39.464406],[31.99412,39.464839],[31.994009,39.465269],[31.993878,39.465695],[31.993722,39.46611],
    [31.993545,39.466521],[31.993353,39.466929],[31.992938,39.467739],[31.992884,39.467837],[31.992277,39.468945],[31.990463,39.472154],[31.989793,39.473362],[31.989364,39.474173],
    [31.989259,39.474382],[31.98916,39.474581],[31.988968,39.474992],[31.98879,39.475405],[31.988624,39.475821],[31.988321,39.476659],[31.988056,39.4775],[31.987942,39.477921],
    [31.987846,39.478342],[31.987774,39.478762],[31.987733,39.47918],[31.987737,39.479597],[31.987792,39.480003],[31.987888,39.480406],[31.988016,39.480809],[31.988166,39.48121],
    [31.988509,39.482011],[31.989082,39.483209],[31.989693,39.484399],[31.989745,39.484492],[31.990128,39.485183],[31.990358,39.485571],[31.990604,39.485956],[31.990854,39.486322],
    [31.991124,39.486716],[31.991674,39.487464],[31.992251,39.488199],[31.992552,39.488561],[31.992864,39.488916],[31.99319,39.489265],[31.993547,39.489617],[31.993918,39.489962],
    [31.99545,39.491311],[31.995822,39.49165],[31.996179,39.491992],[31.996511,39.492341],[31.996807,39.492699],[31.997052,39.49307],[31.997214,39.493416],[31.99732,39.493771],
    [31.997366,39.494132],[31.997355,39.494365],[31.997347,39.494518],[31.997267,39.494905],[31.997137,39.495289],[31.996962,39.495667],[31.996744,39.496036],[31.996489,39.496385],
    [31.996202,39.496725],[31.995892,39.497057],[31.995564,39.497383],[31.994872,39.498019],[31.994146,39.498636],[31.993771,39.498936],[31.99336,39.49925],[31.992519,39.49986],
    [31.991226,39.500746],[31.990347,39.501316],[31.989899,39.501592],[31.989444,39.501859],[31.989012,39.502098],[31.988573,39.502329],[31.988128,39.502554],[31.987228,39.50299],
    [31.985857,39.503619],[31.98493,39.504019],[31.984461,39.504211],[31.983493,39.50458],[31.981389,39.505329],[31.981042,39.505453],[31.980067,39.505809],[31.979109,39.506186],
    [31.97864,39.506389],[31.978173,39.506608],[31.977713,39.506838],[31.976809,39.507319],[31.975475,39.508069],[31.974042,39.508897],[31.971128,39.509945],[31.968138,39.510443],
    [31.963593,39.510739],[31.958942,39.511114],[31.952335,39.512146],[31.93871,39.513695],[31.929523,39.514933],[31.924258,39.516688],[31.919613,39.520507],[31.915588,39.524223],
    [31.912388,39.530417],[31.910427,39.535372],[31.908981,39.539707],[31.907536,39.542701],[31.905885,39.546726],[31.90444,39.549926],[31.902582,39.555603],[31.901653,39.557358],
    [31.897627,39.56221],[31.89484,39.565719],[31.892982,39.567268],[31.889988,39.569848],[31.885859,39.574184],[31.884517,39.578106],[31.884001,39.581616],[31.884414,39.589151],
    [31.884517,39.592145],[31.883176,39.595448],[31.879666,39.601228],[31.876776,39.606699],[31.871408,39.618157],[31.866763,39.623628],[31.861808,39.629099],[31.858092,39.63395],
    [31.852415,39.64066],[31.847563,39.647163],[31.843228,39.654595],[31.839099,39.663059],[31.82857,39.678646],[31.819383,39.691962],[31.816493,39.69702],[31.81288,39.702387],
    [31.809371,39.709716],[31.807306,39.71529],[31.805655,39.719935],[31.804313,39.723135],[31.801422,39.728606],[31.799874,39.732425],[31.799461,39.735316],[31.799152,39.740374],
    [31.798429,39.750077],[31.797397,39.756889],[31.796468,39.764425],[31.795848,39.771031],[31.795952,39.774231],[31.797706,39.77836],[31.799874,39.780115],[31.806687,39.785276],
    [31.812984,39.789611],[31.81897,39.792811],[31.82217,39.794463],[31.822298,39.794539],[31.826697,39.797159],[31.827022,39.797353],[31.831667,39.801998],[31.83528,39.804785],
    [31.840338,39.808295],[31.843022,39.809327],[31.853757,39.813559],[31.860019,39.815968],[31.867313,39.817894],[31.871993,39.820509],[31.874459,39.823365],[31.874608,39.823537],
    [31.878186,39.827804],[31.879425,39.830006],[31.88003,39.831471],[31.881074,39.832841],[31.881921,39.833688],[31.882378,39.834601],[31.882378,39.835775],[31.882639,39.83628],
    [31.883291,39.837535],[31.884464,39.838839],[31.885507,39.839491],[31.887268,39.840535],[31.887985,39.841056],[31.888572,39.842099],[31.888963,39.842686],[31.890006,39.842947],
    [31.890332,39.843143],[31.890658,39.843338],[31.890919,39.84399],[31.890984,39.844251],[31.89105,39.844512],[31.891571,39.845294],[31.892141,39.845797],[31.89268,39.846272],
    [31.892811,39.846433],[31.893267,39.84699],[31.893593,39.847837],[31.89431,39.84875],[31.895157,39.849924],[31.896005,39.850902],[31.897374,39.851423],[31.898483,39.85188],
    [31.897628,39.852586],[31.897789,39.85294],[31.89791,39.853294],[31.897979,39.853645],[31.897985,39.853992],[31.897918,39.854319],[31.897885,39.854649],[31.897605,39.854944],
    [31.897375,39.855234],[31.897102,39.855502],[31.896785,39.855743],[31.896419,39.855954],[31.896015,39.856134],[31.895583,39.856286],[31.895128,39.856412],[31.894595,39.856525],
    [31.894046,39.856614],[31.893486,39.856684],[31.89292,39.85674],[31.892349,39.856785],[31.891776,39.85682],[31.891202,39.856845],[31.890627,39.856859],[31.890064,39.85686],
    [31.888963,39.856839],[31.888938,39.856839],[31.887255,39.856775],[31.884967,39.856668],[31.884461,39.856645],[31.883738,39.856604],[31.882856,39.856554],[31.881812,39.85648],
    [31.881558,39.856456],[31.880774,39.856384],[31.88026,39.856321],[31.879749,39.856246],[31.879191,39.856144],[31.878638,39.856026],[31.87754,39.855759],[31.876451,39.855466],
    [31.875367,39.855157],[31.87429,39.854835],[31.873756,39.854667],[31.873225,39.854492],[31.8727,39.854309],[31.872253,39.854143],[31.871368,39.853794],[31.869096,39.852874],
    [31.868137,39.852503],[31.86717,39.852145],[31.866682,39.851972],[31.865636,39.851622],[31.86458,39.851286],[31.863519,39.850958],[31.862454,39.850637],[31.861385,39.850328],
    [31.86031,39.850043],[31.859769,39.849917],[31.859224,39.849808],[31.858674,39.849723],[31.858141,39.84967],[31.857605,39.849639],[31.857066,39.849627],[31.856525,39.84963],
    [31.855984,39.849646],[31.855938,39.849649],[31.855445,39.849676],[31.85491,39.84972],[31.854379,39.849782],[31.853857,39.849866],[31.853345,39.849978],[31.853243,39.850008],
    [31.852847,39.850124],[31.852361,39.850299],[31.852176,39.850374],[31.851885,39.850494],[31.851415,39.850705],[31.850952,39.850928],[31.850497,39.851161],[31.850049,39.851403],
    [31.849611,39.851653],[31.849186,39.851913],[31.848781,39.852185],[31.8484,39.852473],[31.848055,39.85278],[31.847768,39.853091],[31.847517,39.85342],[31.847298,39.853762],
    [31.847108,39.854114],[31.84695,39.854472],[31.846827,39.854836],[31.846747,39.855202],[31.84672,39.85557],[31.846756,39.855952],[31.846847,39.856335],[31.846982,39.856716],
    [31.847151,39.857094],[31.847348,39.857468],[31.847571,39.857838],[31.847819,39.8582],[31.848108,39.858574],[31.848419,39.858939],[31.848744,39.859299],[31.849422,39.860007],
    [31.85015,39.860727],[31.850474,39.861049],[31.851191,39.861729],[31.851557,39.862061],[31.85193,39.862386],[31.852313,39.862701],[31.852711,39.863001],[31.853129,39.863281],
    [31.853565,39.863533],[31.85402,39.863766],[31.85449,39.863985],[31.85497,39.864194],[31.855951,39.864592],[31.856947,39.864976],[31.858452,39.86554],[31.861484,39.86665],
    [31.863034,39.86719],[31.863337,39.867291],[31.865703,39.868074],[31.86676,39.868434],[31.867279,39.868622],[31.867784,39.868817],[31.868269,39.869023],[31.868726,39.869245],
    [31.869141,39.86949],[31.869498,39.869764],[31.86975,39.870034],[31.869945,39.870328],[31.870083,39.870637],[31.870161,39.870957],[31.87017,39.871282],[31.870112,39.871583],
    [31.869997,39.871882],[31.869836,39.872179],[31.869585,39.872538],[31.86929,39.872891],[31.868964,39.87324],[31.868617,39.873585],[31.867992,39.874169],[31.867887,39.874267],
    [31.86449,39.877301],[31.860785,39.88068],[31.860032,39.881337],[31.859882,39.881461],[31.859648,39.881654],[31.859254,39.881959],[31.858847,39.882246],[31.858422,39.882508],
    [31.857971,39.882735],[31.857478,39.882924],[31.856959,39.883074],[31.85642,39.883193],[31.855868,39.883287],[31.855305,39.883356],[31.854734,39.8834],[31.854431,39.88341],
    [31.854192,39.883418],[31.853647,39.883417],[31.853099,39.883403],[31.852549,39.88338],[31.851449,39.883315],[31.850351,39.883233],[31.849258,39.883134],[31.848716,39.883076],
    [31.848178,39.883008],[31.847646,39.882928],[31.847122,39.882831],[31.846608,39.882711],[31.846141,39.882575],[31.845683,39.882419],[31.845563,39.882373],[31.845231,39.882249],
    [31.844585,39.881983],[31.842877,39.881281],[31.840835,39.880463],[31.838269,39.879459],[31.83801,39.879362],[31.836722,39.878875],[31.836128,39.878664],[31.835682,39.878507],
    [31.835157,39.878335],[31.834627,39.878176],[31.83409,39.878035],[31.833564,39.87792],[31.833032,39.877821],[31.832495,39.877734],[31.831955,39.877656],[31.830867,39.877518],
    [31.828678,39.877279],[31.827031,39.877122],[31.826245,39.877061],[31.824759,39.876946],[31.819642,39.87659],[31.814525,39.876221],[31.812822,39.876114],[31.81169,39.87607],
    [31.811126,39.876063],[31.810565,39.876073],[31.810007,39.876106],[31.809452,39.876166],[31.8089,39.876248],[31.808351,39.876347],[31.807803,39.876457],[31.807545,39.876515],
    [31.806712,39.876701],[31.805622,39.876963],[31.803994,39.877375],[31.803145,39.877603],[31.802914,39.877665],[31.801378,39.87811],[31.799851,39.878575],[31.798336,39.879056],
    [31.797339,39.879396],[31.796849,39.879576],[31.796367,39.879766],[31.795896,39.87997],[31.795434,39.880193],[31.794984,39.88043],[31.794542,39.880678],[31.794411,39.880756],
    [31.793675,39.881195],[31.792402,39.882001],[31.791571,39.882554],[31.791163,39.882837],[31.790762,39.883124],[31.790372,39.883419],[31.789995,39.883724],[31.789632,39.884044],
    [31.789282,39.884373],[31.788797,39.884863],[31.78861,39.885052],[31.78796,39.885745],[31.784462,39.889613],[31.783819,39.890313],[31.783586,39.890561],[31.783174,39.891],
    [31.782524,39.891672],[31.781861,39.892335],[31.781176,39.892984],[31.780822,39.893301],[31.780454,39.893614],[31.779959,39.894011],[31.779695,39.894223],[31.778915,39.894819],
    [31.778124,39.895407],[31.776922,39.896278],[31.774409,39.89804],[31.773581,39.898638],[31.773178,39.898943],[31.772787,39.899256],[31.772412,39.899578],[31.77206,39.899913],
    [31.771743,39.900256],[31.771449,39.900612],[31.77117,39.900977],[31.770904,39.901349],[31.770648,39.901727],[31.770157,39.902493],[31.76969,39.90327],[31.769468,39.903663],
    [31.769056,39.904451],[31.768866,39.904846],[31.768504,39.905641],[31.768159,39.906441],[31.767825,39.907245],[31.767684,39.907601],[31.766866,39.909664],[31.766537,39.910467],
    [31.766188,39.911265],[31.765797,39.912071],[31.765374,39.912865],[31.765149,39.913258],[31.764914,39.913646],[31.764665,39.914028],[31.764398,39.914403],[31.764112,39.914766],
    [31.763809,39.915122],[31.763552,39.915408],[31.763494,39.915473],[31.762837,39.916162],[31.761815,39.917178],[31.760762,39.918177],[31.760057,39.918813],[31.760005,39.91886],
    [31.7586,39.920088],[31.758464,39.920207],[31.753809,39.924229],[31.752291,39.925512],[31.75186,39.925877],[31.75067,39.926848],[31.749855,39.927476],[31.749825,39.927498],
    [31.749435,39.927778],[31.749002,39.928069],[31.748582,39.928331],[31.747711,39.928828],[31.746377,39.92955],[31.745497,39.930042],[31.74504,39.930314],[31.744415,39.930708],
    [31.744146,39.930877],[31.743271,39.931458],[31.742414,39.932053],[31.741995,39.932357],[31.741587,39.932667],[31.741192,39.932985],[31.740816,39.933313],[31.740467,39.933656],
    [31.740161,39.934005],[31.739881,39.934368],[31.739622,39.934741],[31.739381,39.935123],[31.739156,39.93551],[31.738948,39.935904],[31.738802,39.93621],[31.738758,39.936302],
    [31.738592,39.936705],[31.738454,39.937114],[31.738354,39.93751],[31.738281,39.937911],[31.738227,39.938315],[31.738189,39.938722],[31.738173,39.938987],[31.738164,39.939131],
    [31.738146,39.939951],[31.738153,39.9404],[31.73819,39.941299],[31.738207,39.941585],[31.738301,39.943097],[31.738487,39.94579],[31.738561,39.946686],[31.738657,39.947579],
    [31.738658,39.947591],[31.738719,39.948024],[31.738797,39.948467],[31.73889,39.948895],[31.738997,39.949321],[31.739238,39.950171],[31.739556,39.951186],[31.7399,39.952288],
    [31.74015,39.953137],[31.740264,39.953562],[31.740366,39.953989],[31.740451,39.954418],[31.740514,39.954842],[31.740526,39.95495],[31.740561,39.955268],[31.740622,39.956124],
    [31.740663,39.957413],[31.740661,39.958704],[31.74062,39.959564],[31.74058,39.960004],[31.740553,39.960208],[31.740462,39.960883],[31.740386,39.96132],[31.740297,39.961756],
    [31.740193,39.962189],[31.740085,39.962566],[31.739962,39.962939],[31.739824,39.963309],[31.739667,39.963672],[31.739489,39.964028],[31.739284,39.964375],[31.739023,39.964744],
    [31.738733,39.965102],[31.73842,39.965451],[31.73809,39.965794],[31.737747,39.966131],[31.737034,39.966788],[31.736665,39.967107],[31.736287,39.967415],[31.735898,39.967709],
    [31.735517,39.967973],[31.735124,39.968215],[31.734719,39.96843],[31.734301,39.968611],[31.733868,39.968748],[31.733381,39.968833],[31.732882,39.968856],[31.73238,39.968815],
    [31.732119,39.968761],[31.73188,39.968711],[31.73178,39.968681],[31.731384,39.968559],[31.730892,39.968372],[31.730401,39.968164],[31.728915,39.967494],[31.728407,39.967281],
    [31.727925,39.967096],[31.727435,39.966924],[31.726939,39.966762],[31.726439,39.966608],[31.725427,39.966325],[31.724916,39.966197],[31.724402,39.966079],[31.723886,39.965974],
    [31.723365,39.965886],[31.722863,39.965822],[31.722841,39.965819],[31.722313,39.965769],[31.721784,39.965734],[31.721254,39.965712],[31.721072,39.965708],[31.720724,39.965702],
    [31.720196,39.965706],[31.71967,39.965727],[31.719149,39.965767],[31.718633,39.965831],[31.718105,39.965929],[31.717584,39.966053],[31.717067,39.966195],[31.716554,39.96635],
    [31.715534,39.966687],[31.71452,39.967044],[31.713511,39.96741],[31.712008,39.967977],[31.711023,39.968376],[31.71054,39.968588],[31.710069,39.968811],[31.709605,39.969042],
    [31.709147,39.969281],[31.708246,39.969775],[31.707368,39.970291],[31.70694,39.970559],[31.706523,39.970835],[31.70612,39.971122],[31.705719,39.971435],[31.705422,39.971684],
    [31.705332,39.97176],[31.704957,39.972093],[31.704595,39.972433],[31.704228,39.972776],[31.703521,39.973474],[31.703174,39.973828],[31.702501,39.974544],[31.702178,39.974909],
    [31.701869,39.975281],[31.701573,39.975665],[31.701291,39.976055],[31.701019,39.97645],[31.700754,39.976854],[31.700494,39.977249],[31.699482,39.978864],[31.698819,39.97997],
    [31.69875,39.980085],[31.698288,39.980907],[31.698079,39.981307],[31.697679,39.982114],[31.697294,39.982925],[31.696542,39.984554],[31.695994,39.98578],[31.69565,39.9866],
    [31.695493,39.987011],[31.695351,39.987424],[31.695229,39.98784],[31.695137,39.988258],[31.695086,39.988631],[31.695058,39.989006],[31.695058,39.989011],[31.69505,39.989382],
    [31.695058,39.98976],[31.69508,39.990138],[31.695115,39.990516],[31.695165,39.990915],[31.69523,39.991313],[31.695309,39.991708],[31.695405,39.9921],[31.695521,39.992488],
    [31.695664,39.992869],[31.695853,39.993274],[31.696072,39.99367],[31.696315,39.994058],[31.696579,39.99444],[31.696862,39.994814],[31.697163,39.995179],[31.697485,39.995534],
    [31.697809,39.995855],[31.69815,39.996166],[31.698505,39.996469],[31.698872,39.996763],[31.699248,39.997048],[31.699635,39.997324],[31.700031,39.99759],[31.700878,39.998121],
    [31.701291,39.998394],[31.701668,39.998672],[31.702028,39.998964],[31.702373,39.999269],[31.702705,39.999583],[31.703025,39.999907],[31.703331,40.000239],[31.703642,40.0006],
    [31.704173,40.001266],[31.704233,40.001341],[31.705074,40.002478],[31.705304,40.002804],[31.706169,40.00403],[31.707249,40.005609],[31.707776,40.006402],[31.708279,40.0072],
    [31.708515,40.007604],[31.708734,40.008012],[31.708929,40.008425],[31.709096,40.008845],[31.70924,40.00927],[31.709367,40.0097],[31.709586,40.010568],[31.709683,40.011005],
    [31.70986,40.011883],[31.710012,40.012764],[31.710124,40.013631],[31.710201,40.014483],[31.710259,40.015339],[31.710327,40.016627],[31.710369,40.017921],[31.71037,40.018309],
    [31.710371,40.018356],[31.710372,40.018836],[31.71036,40.019751],[31.710315,40.021107],[31.710287,40.021545],[31.710247,40.02197],[31.71019,40.022375],[31.710108,40.022749],
    [31.70999,40.023081],[31.709821,40.023354],[31.709583,40.023544],[31.709264,40.023633],[31.708876,40.023641],[31.708438,40.02359],[31.707964,40.023496],[31.707466,40.023373],
    [31.70695,40.02323],[31.706423,40.023073],[31.704806,40.022562],[31.701008,40.021332],[31.699934,40.020977],[31.69887,40.020612],[31.697833,40.020226],[31.696822,40.019819],
    [31.695323,40.019186],[31.693839,40.018535],[31.692865,40.018086],[31.692385,40.017853],[31.691913,40.017613],[31.691452,40.017361],[31.691014,40.017102],[31.690587,40.016832],
    [31.690166,40.016555],[31.689752,40.016272],[31.688933,40.015694],[31.687318,40.014517],[31.686116,40.013624],[31.683725,40.011816],[31.682924,40.011219],[31.682109,40.01064],
    [31.681693,40.010362],[31.681267,40.010097],[31.680827,40.009849],[31.68037,40.009625],[31.67989,40.009429],[31.679392,40.009257],[31.67888,40.009102],[31.678359,40.00896],
    [31.677831,40.008828],[31.677297,40.008703],[31.676221,40.00847],[31.675135,40.008257],[31.674589,40.008161],[31.674041,40.008074],[31.67349,40.008],[31.672932,40.007941],
    [31.672372,40.007895],[31.671809,40.007858],[31.67068,40.007803],[31.669548,40.007765],[31.668414,40.007744],[31.667849,40.007742],[31.667284,40.00775],[31.666721,40.007771],
    [31.666162,40.00781],[31.66563,40.007868],[31.665103,40.007945],[31.664581,40.008037],[31.664066,40.008144],[31.663561,40.008266],[31.663068,40.008405],[31.662593,40.008563],
    [31.662141,40.008748],[31.661722,40.008965],[31.661313,40.009242],[31.660942,40.009557],[31.6606,40.009898],[31.660281,40.010259],[31.659984,40.010635],[31.659706,40.011023],
    [31.659452,40.01142],[31.659225,40.011827],[31.659035,40.012242],[31.658986,40.012383],[31.658896,40.012643],[31.658793,40.01305],[31.65872,40.01346],[31.658676,40.013871],
    [31.658663,40.01428],[31.658683,40.014684],[31.658745,40.015081],[31.658861,40.015467],[31.659046,40.015854],[31.659287,40.01623],[31.659567,40.016596],[31.659876,40.016954],
    [31.660206,40.017308],[31.660552,40.017656],[31.660909,40.018001],[31.661647,40.018679],[31.662026,40.019011],[31.663069,40.019899],[31.663407,40.020198],[31.66373,40.020501],
    [31.664034,40.020813],[31.664099,40.020889],[31.66431,40.021137],[31.664572,40.021506],[31.6648,40.02189],[31.665002,40.022284],[31.665183,40.022686],[31.665347,40.023095],
    [31.665495,40.023507],[31.665627,40.023923],[31.66574,40.024342],[31.665833,40.024763],[31.665897,40.025188],[31.665929,40.025599],[31.665937,40.026012],[31.66593,40.026312],
    [31.665927,40.026426],[31.665906,40.026842],[31.665755,40.028927],[31.665727,40.029788],[31.665723,40.030648],[31.665734,40.031509],[31.665779,40.032798],[31.665839,40.033654],
    [31.665885,40.034079],[31.665948,40.034502],[31.666033,40.034922],[31.666143,40.035331],[31.666274,40.035736],[31.666421,40.036138],[31.666751,40.036937],[31.667115,40.03773],
    [31.667308,40.038123],[31.667723,40.0389],[31.667949,40.039282],[31.668197,40.039669],[31.668731,40.040429],[31.669293,40.041179],[31.671329,40.043783],[31.672185,40.044907],
    [31.672706,40.04564],[31.673176,40.046356],[31.67361,40.047082],[31.673787,40.047411],[31.673808,40.047448],[31.673987,40.047818],[31.674143,40.048192],[31.674267,40.048572],
    [31.674354,40.048955],[31.674408,40.049342],[31.674438,40.049734],[31.674446,40.050128],[31.674436,40.050523],[31.67441,40.05092],[31.674366,40.051316],[31.674303,40.051711],
    [31.674214,40.052123],[31.674106,40.052532],[31.673982,40.05294],[31.673843,40.053345],[31.673691,40.053747],[31.673523,40.054144],[31.673348,40.054515],[31.673157,40.054879],
    [31.672948,40.055235],[31.672718,40.055581],[31.672464,40.055912],[31.672178,40.056225],[31.671813,40.05655],[31.671412,40.056852],[31.670982,40.057136],[31.670532,40.057406],
    [31.670065,40.057663],[31.669587,40.057906],[31.669097,40.058134],[31.668596,40.058342],[31.668084,40.058525],[31.667559,40.058673],[31.667029,40.058777],[31.666489,40.058844],
    [31.665944,40.058881],[31.6654,40.058889],[31.664891,40.05887],[31.664392,40.058822],[31.663909,40.058739],[31.663449,40.058612],[31.663001,40.058428],[31.662579,40.058198],
    [31.662181,40.057935],[31.661802,40.057646],[31.661442,40.057338],[31.661102,40.057013],[31.660787,40.056675],[31.6605,40.056322],[31.660251,40.055953],[31.660053,40.055584],
    [31.659888,40.055202],[31.659748,40.054811],[31.659625,40.054414],[31.659513,40.054013],[31.658415,40.049663],[31.658068,40.048341],[31.657705,40.047025],[31.657442,40.046153],
    [31.657297,40.045721],[31.657139,40.045292],[31.656963,40.044868],[31.656786,40.044496],[31.656594,40.044128],[31.65639,40.043764],[31.656176,40.043403],[31.655721,40.042689],
    [31.655233,40.041986],[31.654646,40.041216],[31.654033,40.040457],[31.653408,40.039702],[31.65151,40.03745],[31.650864,40.036709],[31.650534,40.036345],[31.650462,40.036269],
    [31.650195,40.035987],[31.649845,40.035639],[31.649478,40.035303],[31.649088,40.034985],[31.648675,40.034692],[31.64824,40.034417],[31.647788,40.034155],[31.647324,40.033901],
    [31.646852,40.033654],[31.645892,40.033172],[31.643587,40.032051],[31.641517,40.031045],[31.637639,40.02914],[31.636667,40.028671],[31.636021,40.028373],[31.635687,40.028219],
    [31.635191,40.028006],[31.63469,40.027805],[31.63418,40.027622],[31.633659,40.027463],[31.633121,40.027334],[31.632759,40.027265],[31.632571,40.027229],[31.632012,40.027142],
    [31.631448,40.027068],[31.630879,40.027003],[31.62916,40.026838],[31.626857,40.026641],[31.624553,40.026448],[31.622825,40.026316],[31.621673,40.026247],[31.621096,40.026224],
    [31.62053,40.026212],[31.619396,40.026209],[31.617695,40.026235],[31.612019,40.026371],[31.60975,40.026432],[31.608617,40.026473],[31.607487,40.026532],[31.606923,40.026573],
    [31.605773,40.026686],[31.604626,40.026825],[31.602909,40.027056],[31.582893,40.029856],[31.580081,40.030274],[31.574486,40.031132],[31.572271,40.03148],[31.57225,40.031483],
    [31.571135,40.031669],[31.570026,40.03187],[31.569475,40.03198],[31.567831,40.032335],[31.565648,40.032836],[31.556924,40.034869],[31.55535,40.035222],[31.555284,40.035237],
    [31.554186,40.035468],[31.55251,40.035786],[31.550827,40.036084],[31.546589,40.036815],[31.544086,40.037246],[31.541834,40.037617],[31.540703,40.03778],[31.540135,40.03785],
    [31.539558,40.03791],[31.538398,40.038008],[31.53665,40.038124],[31.534312,40.038255],[31.533143,40.038303],[31.53256,40.038318],[31.531979,40.038322],[31.531896,40.03832],
    [31.531401,40.03831],[31.530827,40.038277],[31.530309,40.038223],[31.529797,40.038147],[31.529292,40.038053],[31.528798,40.03794],[31.528317,40.037809],[31.527853,40.037656],
    [31.527413,40.037477],[31.527003,40.037266],[31.5266,40.036993],[31.526232,40.036683],[31.52589,40.036348],[31.525566,40.035994],[31.525254,40.035628],[31.524745,40.034988],
    [31.524653,40.034872],[31.523182,40.032964],[31.522594,40.032228],[31.521701,40.031132],[31.520199,40.029316],[31.518687,40.027506],[31.517495,40.026111],[31.516582,40.025074],
    [31.515951,40.024395],[31.515624,40.024062],[31.515274,40.023725],[31.514914,40.023393],[31.514547,40.023066],[31.514047,40.022642],[31.513793,40.022425],[31.513013,40.021805],
    [31.512611,40.021507],[31.512196,40.021219],[31.511769,40.020945],[31.511327,40.020687],[31.510868,40.020452],[31.51047,40.020277],[31.51043,40.02026],[31.509977,40.020087],
    [31.509513,40.019933],[31.509039,40.019794],[31.508557,40.019672],[31.508067,40.019568],[31.507561,40.019482],[31.507049,40.019415],[31.506534,40.019362],[31.506016,40.019324],
    [31.505496,40.0193],[31.504976,40.019291],[31.504456,40.019302],[31.503879,40.019337],[31.503303,40.019394],[31.502729,40.019465],[31.501583,40.019636],[31.500445,40.019835],
    [31.499881,40.019945],[31.499323,40.020062],[31.498773,40.02019],[31.498233,40.020334],[31.497709,40.020498],[31.497205,40.020691],[31.496733,40.020916],[31.496281,40.021169],
    [31.495844,40.021443],[31.495418,40.021731],[31.494999,40.022029],[31.494175,40.022643],[31.488491,40.027051],[31.47872,40.034564],[31.477097,40.03584],[31.475478,40.037139],
    [31.473865,40.038448],[31.471049,40.040759],[31.47024,40.041414],[31.469421,40.042049],[31.469078,40.042297],[31.468725,40.042532],[31.468356,40.042746],[31.467902,40.04296],
    [31.467424,40.043142],[31.466929,40.043292],[31.466421,40.043411],[31.465905,40.043495],[31.465384,40.043537],[31.464913,40.043533],[31.464443,40.043495],[31.463977,40.043426],
    [31.463518,40.043328],[31.463071,40.043203],[31.462641,40.043047],[31.462213,40.042849],[31.461809,40.04262],[31.461428,40.042364],[31.461074,40.042084],[31.460739,40.041774],
    [31.460429,40.041445],[31.460138,40.041103],[31.459861,40.04075],[31.459597,40.040391],[31.459345,40.040025],[31.459104,40.039655],[31.458876,40.03928],[31.458662,40.038901],
    [31.458468,40.038516],[31.458284,40.038099],[31.458276,40.038078],[31.458119,40.037678],[31.457968,40.037252],[31.457403,40.035545],[31.457252,40.035124],[31.457086,40.034707],
    [31.456901,40.034298],[31.456688,40.033899],[31.456455,40.033535],[31.456195,40.03318],[31.455914,40.032835],[31.455615,40.032497],[31.4553,40.032167],[31.454971,40.031845],
    [31.454626,40.031533],[31.454264,40.031232],[31.453853,40.030922],[31.453424,40.030625],[31.452983,40.030336],[31.452078,40.029776],[31.451157,40.029228],[31.450265,40.028706],
    [31.445597,40.025971],[31.440525,40.02296],[31.439131,40.02215],[31.438201,40.021639],[31.437729,40.021394],[31.437251,40.021158],[31.436764,40.020936],[31.436265,40.020732],
    [31.435784,40.020561],[31.435292,40.020408],[31.434792,40.020268],[31.434285,40.020141],[31.433773,40.020025],[31.433257,40.019921],[31.432735,40.019831],[31.432185,40.019751],
    [31.431632,40.019683],[31.430518,40.019573],[31.428837,40.019439],[31.427717,40.019367],[31.426601,40.019315],[31.426047,40.019304],[31.425497,40.019307],[31.424953,40.01933],
    [31.424417,40.019381],[31.423922,40.019462],[31.423439,40.019573],[31.42297,40.019713],[31.422518,40.019885],[31.42209,40.020086],[31.421678,40.020312],[31.421277,40.020555],
    [31.420885,40.020811],[31.419714,40.021615],[31.419311,40.021881],[31.418898,40.022134],[31.418469,40.022364],[31.417997,40.022572],[31.417505,40.022749],[31.416996,40.022895],
    [31.416474,40.023007],[31.415953,40.023082],[31.415425,40.023126],[31.414893,40.023143],[31.414361,40.023135],[31.413831,40.023099],[31.413307,40.023031],[31.412787,40.022927],
    [31.412277,40.02279],[31.411779,40.022625],[31.411294,40.022433],[31.410814,40.022209],[31.410348,40.021963],[31.409895,40.021699],[31.409455,40.021419],[31.409027,40.021125],
    [31.408615,40.020817],[31.408229,40.020505],[31.407855,40.020182],[31.406759,40.019195],[31.406391,40.018872],[31.406015,40.018561],[31.405656,40.018286],[31.405286,40.01803],
    [31.404907,40.017798],[31.404518,40.017596],[31.404116,40.017436],[31.403728,40.017331],[31.403336,40.017273],[31.402947,40.017265],[31.40257,40.017314],[31.402159,40.017444],
    [31.401771,40.01764],[31.401404,40.017887],[31.401077,40.018155],[31.400959,40.018266],[31.400766,40.018449],[31.40047,40.018764],[31.400188,40.019094],[31.399921,40.019436],
    [31.399671,40.019789],[31.399417,40.020188],[31.399181,40.020595],[31.399164,40.020626],[31.398958,40.021007],[31.398535,40.021841],[31.397511,40.023925],[31.397073,40.024737],
    [31.396837,40.025132],[31.396582,40.025515],[31.396301,40.025883],[31.395984,40.026229],[31.39566,40.026522],[31.395305,40.026795],[31.394927,40.027055],[31.394529,40.027302],
    [31.394118,40.02754],[31.393694,40.027768],[31.393259,40.027989],[31.39279,40.028214],[31.390879,40.029083],[31.39041,40.029308],[31.389954,40.029541],[31.38957,40.029757],
    [31.389203,40.029983],[31.388859,40.030223],[31.388544,40.030478],[31.388265,40.030751],[31.388016,40.031066],[31.387815,40.0314],[31.387659,40.03175],[31.387548,40.032111],
    [31.38748,40.032525],[31.38747,40.032942],[31.387519,40.033359],[31.387611,40.033707],[31.387744,40.034048],[31.387913,40.03438],[31.387933,40.034411],[31.388119,40.0347],
    [31.388363,40.035005],[31.388656,40.035302],[31.388986,40.035579],[31.389345,40.035838],[31.38973,40.036077],[31.390163,40.03631],[31.390616,40.036525],[31.391083,40.036726],
    [31.391562,40.036915],[31.392048,40.037095],[31.39215,40.03713],[31.392542,40.037266],[31.392719,40.037322],[31.393591,40.037597],[31.395184,40.038059],[31.397845,40.0388],
    [31.398911,40.039087],[31.399952,40.039358],[31.401517,40.039749],[31.402563,40.039994],[31.403086,40.040108],[31.403611,40.040213],[31.404136,40.040306],[31.404663,40.040382],
    [31.405191,40.040435],[31.405646,40.040457],[31.4061,40.040457],[31.406554,40.040437],[31.407005,40.040397],[31.407452,40.040333],[31.40788,40.040249],[31.408304,40.040146],
    [31.408723,40.040027],[31.409138,40.039894],[31.40955,40.03975],[31.411414,40.039064],[31.41194,40.038884],[31.412466,40.038717],[31.412995,40.038567],[31.413524,40.038442],
    [31.414056,40.038352],[31.414589,40.038308],[31.415102,40.03832],[31.415616,40.038375],[31.416132,40.038462],[31.416648,40.038572],[31.417166,40.038698],[31.417683,40.038836],
    [31.418721,40.039134],[31.420795,40.03977],[31.42234,40.040271],[31.423353,40.040632],[31.42385,40.040827],[31.424354,40.041042],[31.424851,40.041269],[31.425828,40.041748],
    [31.426789,40.042248],[31.427264,40.042506],[31.427732,40.042769],[31.428191,40.043039],[31.428637,40.043318],[31.429064,40.04361],[31.429463,40.043919],[31.429797,40.04422],
    [31.430098,40.044537],[31.430365,40.044869],[31.430591,40.045215],[31.430765,40.045563],[31.4309,40.04592],[31.430998,40.046284],[31.431061,40.04665],[31.431086,40.047015],
    [31.431068,40.047376],[31.430998,40.047729],[31.430844,40.048121],[31.430619,40.048494],[31.430331,40.048844],[31.429994,40.049158],[31.429611,40.049444],[31.42919,40.049702],
    [31.428734,40.049927],[31.428263,40.05011],[31.427769,40.050263],[31.427258,40.05039],[31.426734,40.050493],[31.426201,40.050572],[31.425661,40.050625],[31.425115,40.05066],
    [31.424016,40.050694],[31.42181,40.050719],[31.420711,40.050756],[31.419684,40.050829],[31.418663,40.050932],[31.417607,40.051063],[31.416518,40.051219],[31.415434,40.051388],
    [31.414358,40.051571],[31.413298,40.051778],[31.412779,40.051896],[31.412271,40.052029],[31.411779,40.052183],[31.411336,40.052351],[31.410914,40.052543],[31.410518,40.052764],
    [31.410144,40.053018],[31.409794,40.053297],[31.40946,40.053593],[31.409137,40.053901],[31.40818,40.054843],[31.407848,40.055149],[31.4075,40.055445],[31.407117,40.055736],
    [31.406716,40.056013],[31.406301,40.056279],[31.405873,40.056535],[31.405436,40.056784],[31.404991,40.057024],[31.404538,40.057257],[31.404056,40.057491],[31.403569,40.057718],
    [31.402582,40.058159],[31.398087,40.060088],[31.397085,40.060512],[31.39608,40.060926],[31.395065,40.061315],[31.394551,40.061493],[31.394031,40.061653],[31.393501,40.06179],
    [31.392958,40.061897],[31.392407,40.061978],[31.391848,40.062041],[31.391284,40.062088],[31.390718,40.062123],[31.390148,40.062145],[31.389578,40.062155],[31.389015,40.062152],
    [31.38789,40.062118],[31.386767,40.062055],[31.386208,40.062012],[31.385652,40.061961],[31.385355,40.061928],[31.385099,40.061899],[31.384552,40.061821],[31.384011,40.061724],
    [31.383478,40.061602],[31.382951,40.06146],[31.38243,40.061303],[31.381397,40.06096],[31.380374,40.060595],[31.379356,40.060218],[31.378344,40.05983],[31.377309,40.059419],
    [31.372683,40.057534],[31.371137,40.056916],[31.370098,40.056518],[31.369574,40.056328],[31.369044,40.056146],[31.368512,40.055975],[31.367975,40.055812],[31.366892,40.055504],
    [31.365802,40.055208],[31.363613,40.054631],[31.354301,40.052195],[31.352653,40.051774],[31.350007,40.051121],[31.348984,40.050857],[31.348477,40.050717],[31.347976,40.050566],
    [31.347459,40.050396],[31.34695,40.050213],[31.346449,40.050018],[31.345956,40.049812],[31.345472,40.049593],[31.345001,40.04936],[31.344592,40.049137],[31.344193,40.048904],
    [31.343422,40.048417],[31.342332,40.04767],[31.34204,40.047471],[31.341713,40.047267],[31.341374,40.047086],[31.341196,40.047012],[31.340952,40.046912],[31.34051,40.046782],
    [31.340049,40.046702],[31.339568,40.046675],[31.339076,40.046693],[31.338576,40.046745],[31.338071,40.046822],[31.337563,40.04692],[31.337054,40.047033],[31.336547,40.04716],
    [31.336042,40.0473],[31.335542,40.047454],[31.335054,40.047621],[31.334572,40.047801],[31.334097,40.04799],[31.333629,40.048187],[31.333167,40.048392],[31.332715,40.048606],
    [31.332275,40.048829],[31.331849,40.049064],[31.331442,40.049314],[31.331061,40.049584],[31.330735,40.049855],[31.33043,40.050143],[31.33014,40.050443],[31.330017,40.05058],
    [31.329944,40.050661],[31.325753,40.054077],[31.325104,40.054606],[31.325,40.054654],[31.324537,40.054855],[31.324065,40.055045],[31.323549,40.055234],[31.323024,40.055413],
    [31.32196,40.055747],[31.320885,40.056066],[31.311717,40.058711],[31.310234,40.059116],[31.309283,40.05935],[31.30874,40.059469],[31.307645,40.059685],[31.306543,40.059882],
    [31.304883,40.060155],[31.303774,40.060321],[31.302663,40.06046],[31.302106,40.060513],[31.301549,40.060549],[31.301047,40.060563],[31.300544,40.060562],[31.300042,40.060549],
    [31.299539,40.060524],[31.299037,40.060489],[31.298537,40.060443],[31.298038,40.060386],[31.297496,40.060308],[31.296956,40.060219],[31.295881,40.060018],[31.293202,40.059468],
    [31.292129,40.059259],[31.29159,40.059163],[31.29105,40.059076],[31.290508,40.059001],[31.289981,40.058944],[31.289452,40.058898],[31.288922,40.058862],[31.28839,40.058834],
    [31.287324,40.058799],[31.286258,40.058793],[31.285725,40.058803],[31.285147,40.058828],[31.28457,40.058864],[31.28342,40.058964],[31.282846,40.059027],[31.281855,40.059159],
    [31.28087,40.059316],[31.280381,40.059406],[31.279896,40.059503],[31.279414,40.059611],[31.278908,40.059739],[31.278406,40.059878],[31.277411,40.060178],[31.275932,40.06066],
    [31.274043,40.061295],[31.273132,40.061588],[31.272672,40.061725],[31.272208,40.061852],[31.271711,40.061972],[31.27121,40.06208],[31.270705,40.062176],[31.270197,40.062263],
    [31.269686,40.06234],[31.269173,40.062406],[31.268657,40.06246],[31.26809,40.062502],[31.26752,40.062532],[31.266949,40.062551],[31.265804,40.062568],[31.264658,40.062562],
    [31.264084,40.06255],[31.262925,40.062508],[31.261767,40.062451],[31.250774,40.061824],[31.239203,40.061184],[31.237469,40.061078],[31.236317,40.060991],[31.235742,40.060938],
    [31.23517,40.060876],[31.234607,40.060803],[31.234047,40.060722],[31.232371,40.060445],[31.2307,40.060145],[31.22235,40.058616],[31.215652,40.057415],[31.213976,40.057108],
    [31.212865,40.056887],[31.212314,40.056766],[31.211812,40.056647],[31.210822,40.056385],[31.210337,40.056241],[31.20986,40.056087],[31.209395,40.05592],[31.208946,40.055738],
    [31.208517,40.055534],[31.208127,40.055312],[31.207763,40.055067],[31.207427,40.054799],[31.207125,40.054509],[31.206825,40.054152],[31.20656,40.053772],[31.206318,40.053377],
    [31.205468,40.051858],[31.205033,40.051122],[31.204801,40.050763],[31.204553,40.050413],[31.204284,40.050076],[31.204005,40.049772],[31.203704,40.049485],[31.203382,40.049216],
    [31.203039,40.048968],[31.202674,40.048747],[31.202284,40.048557],[31.201802,40.048385],[31.20129,40.048252],[31.200758,40.04815],[31.200211,40.048072],[31.199653,40.048012],
    [31.199089,40.047967],[31.19852,40.047933],[31.196798,40.047867],[31.189901,40.047679],[31.188756,40.04766],[31.188185,40.047657],[31.187613,40.047662],[31.187043,40.047676],
    [31.186487,40.047703],[31.185932,40.047739],[31.185377,40.047782],[31.184268,40.047882],[31.182607,40.048052],[31.180947,40.048232],[31.179842,40.048359],[31.178738,40.048495],
    [31.177607,40.04865],[31.176479,40.048815],[31.173662,40.049247],[31.171978,40.049526],[31.170864,40.049735],[31.170312,40.049852],[31.169799,40.049973],[31.168782,40.05024],
    [31.168277,40.050383],[31.167274,40.050683],[31.166282,40.051002],[31.165791,40.051172],[31.165306,40.05135],[31.164827,40.051539],[31.164353,40.051736],[31.163418,40.05215],
    [31.162498,40.052584],[31.161597,40.053037],[31.161157,40.053274],[31.160727,40.05352],[31.16031,40.053778],[31.159893,40.054062],[31.15949,40.05436],[31.1591,40.054668],
    [31.158719,40.054984],[31.157982,40.055635],[31.157628,40.05597],[31.157284,40.056311],[31.156955,40.05666],[31.156633,40.05703],[31.156324,40.057408],[31.155738,40.05818],
    [31.155177,40.058966],[31.154638,40.059762],[31.154377,40.060164],[31.153873,40.060979],[31.153133,40.062207],[31.152625,40.06302],[31.152359,40.063419],[31.152079,40.063812],
    [31.151784,40.06419],[31.151472,40.064558],[31.151143,40.064912],[31.150797,40.065251],[31.15043,40.06557],[31.150037,40.06586],[31.149611,40.066113],[31.149162,40.066315],
    [31.148683,40.066482],[31.148181,40.066621],[31.147663,40.06674],[31.147134,40.066842],[31.146595,40.06693],[31.146051,40.067004],[31.145502,40.067064],[31.144949,40.067107],
    [31.144375,40.067132],[31.143799,40.067142],[31.142643,40.067132],[31.141485,40.0671],[31.139171,40.06701],[31.137438,40.06693],[31.13571,40.066828],[31.13227,40.066576],
    [31.131123,40.066512],[31.13055,40.066492],[31.129977,40.066486],[31.129458,40.066495],[31.12894,40.066517],[31.128424,40.066551],[31.12791,40.066596],[31.127399,40.066653],
    [31.126891,40.066724],[31.12639,40.066811],[31.125838,40.066933],[31.125297,40.067077],[31.124768,40.067245],[31.124253,40.067436],[31.123758,40.067656],[31.123296,40.0679],
    [31.122852,40.068167],[31.12242,40.068451],[31.121997,40.068746],[31.120754,40.069644],[31.120341,40.069931],[31.119928,40.070201],[31.119511,40.070446],[31.11909,40.070655],
    [31.118662,40.070812],[31.118226,40.070898],[31.117784,40.070897],[31.117337,40.070822],[31.116892,40.070689],[31.116455,40.070507],[31.116033,40.070282],[31.115644,40.070025],
    [31.115271,40.06974],[31.114911,40.069434],[31.114561,40.069114],[31.114219,40.068784],[31.113883,40.068447],[31.113228,40.06776],[31.112598,40.06706],[31.112297,40.066706],
    [31.112008,40.066347],[31.111736,40.065982],[31.111487,40.06561],[31.111276,40.065248],[31.111084,40.064879],[31.110904,40.064506],[31.110388,40.06338],[31.110206,40.063007],
    [31.110011,40.062639],[31.109775,40.062239],[31.109521,40.061846],[31.109264,40.061472],[31.108976,40.061071],[31.108401,40.060306],[31.107503,40.059173],[31.106881,40.05843],
    [31.106559,40.058065],[31.106226,40.057707],[31.105877,40.057359],[31.105504,40.057017],[31.105115,40.056685],[31.104713,40.056362],[31.1043,40.056047],[31.103877,40.055739],
    [31.103445,40.055441],[31.103002,40.055153],[31.10258,40.054897],[31.102148,40.054653],[31.101706,40.054422],[31.101255,40.054205],[31.100792,40.054006],[31.100316,40.053828],
    [31.099791,40.053667],[31.099253,40.053529],[31.098704,40.053409],[31.098149,40.053301],[31.097025,40.053107],[31.095892,40.052929],[31.090214,40.052068],[31.084549,40.051181],
    [31.082849,40.050924],[31.081715,40.050771],[31.081147,40.050705],[31.080577,40.05065],[31.080007,40.050611],[31.079468,40.050592],[31.078928,40.050587],[31.078388,40.050593],
    [31.077304,40.050625],[31.07622,40.050676],[31.075135,40.050739],[31.074047,40.050813],[31.072415,40.050933],[31.070785,40.051064],[31.069702,40.051161],[31.068623,40.051274],
    [31.068086,40.051342],[31.067552,40.05142],[31.066994,40.051516],[31.066439,40.051624],[31.065335,40.051861],[31.062034,40.052626],[31.060928,40.052863],[31.060374,40.052972],
    [31.059262,40.053174],[31.058145,40.053363],[31.056465,40.053636],[31.054781,40.053896],[31.053655,40.054053],[31.052607,40.05418],[31.051557,40.054289],[31.050507,40.054374],
    [31.049983,40.054404],[31.049461,40.054422],[31.04894,40.054424],[31.048421,40.054405],[31.047911,40.05436],[31.047404,40.054293],[31.0469,40.054209],[31.046399,40.054109],
    [31.045902,40.053996],[31.045408,40.053869],[31.044864,40.053713],[31.044324,40.053544],[31.043787,40.053367],[31.04272,40.052997],[31.034239,40.049938],[31.032129,40.049159],
    [31.030091,40.048365],[31.024505,40.046139],[31.022983,40.045526],[31.021977,40.045105],[31.021481,40.044887],[31.020992,40.044662],[31.020512,40.044425],[31.020035,40.044169],
    [31.019569,40.0439],[31.019115,40.043621],[31.018673,40.043333],[31.018244,40.043037],[31.017831,40.042731],[31.017441,40.042413],[31.01708,40.04208],[31.016761,40.041727],
    [31.016493,40.041354],[31.016264,40.040961],[31.016065,40.040555],[31.015887,40.040139],[31.015725,40.039716],[31.015574,40.039287],[31.015301,40.038422],[31.015066,40.037548],
    [31.01497,40.037108],[31.014893,40.036667],[31.01484,40.036232],[31.014808,40.035796],[31.01479,40.035359],[31.014786,40.034922],[31.014794,40.034486],[31.014814,40.03405],
    [31.014836,40.033772],[31.014848,40.033617],[31.014893,40.033245],[31.0149,40.033186],[31.014941,40.032952],[31.014974,40.03276],[31.015022,40.032561],[31.015076,40.032339],
    [31.015217,40.031927],[31.015395,40.031536],[31.015604,40.031153],[31.016056,40.030398],[31.016271,40.030023],[31.016437,40.029694],[31.016574,40.029366],[31.016669,40.029037],
    [31.016697,40.028846],[31.016711,40.028752],[31.016711,40.028471],[31.016667,40.028197],[31.016575,40.027931],[31.016435,40.027679],[31.016249,40.027446],[31.01602,40.027239],
    [31.015752,40.027051],[31.015452,40.026883],[31.015,40.026682],[31.014511,40.026507],[31.013987,40.026348],[31.013445,40.026203],[31.01289,40.026068],[31.011758,40.025815],
    [31.010042,40.025465],[31.008899,40.025258],[31.00833,40.025172],[31.007766,40.025103],[31.007208,40.025059],[31.006748,40.025049],[31.006298,40.025065],[31.005862,40.025111],
    [31.005444,40.025194],[31.00501,40.025333],[31.004612,40.02552],[31.004258,40.025753],[31.003989,40.025998],[31.003761,40.026273],[31.003567,40.026585],[31.003408,40.026917],
    [31.003274,40.027262],[31.00292,40.028361],[31.002804,40.028661],[31.002666,40.028947],[31.002498,40.029212],[31.002289,40.02945],[31.002,40.029678],[31.00166,40.029869],
    [31.001281,40.030028],[31.000869,40.03016],[31.000434,40.030263],[30.999992,40.030339],[30.999537,40.030394],[30.999071,40.030434],[30.998598,40.030463],[30.997485,40.030503],
    [30.99636,40.030521],[30.991851,40.03056],[30.987924,40.030608],[30.975372,40.030827],[30.97366,40.030863],[30.97252,40.030898],[30.971383,40.030953],[30.970816,40.030993],
    [30.969756,40.0311],[30.968808,40.031221],[30.9687,40.031235],[30.967648,40.031392],[30.967567,40.031407],[30.966603,40.031572],[30.965583,40.031774],[30.964568,40.031993],
    [30.960373,40.032941],[30.959258,40.033175],[30.958698,40.033281],[30.958135,40.033376],[30.957329,40.033487],[30.956816,40.033542],[30.956303,40.033585],[30.955789,40.033619],
    [30.955275,40.033643],[30.954763,40.033656],[30.954252,40.033657],[30.953756,40.033642],[30.953264,40.033609],[30.952777,40.033552],[30.952314,40.033471],[30.951857,40.033368],
    [30.951324,40.033228],[30.950796,40.033071],[30.950699,40.033041],[30.950269,40.032904],[30.94922,40.032549],[30.946438,40.031564],[30.946075,40.031436],[30.944506,40.030901],
    [30.942408,40.030218],[30.941358,40.029897],[30.940835,40.029747],[30.940313,40.029609],[30.939794,40.029488],[30.939279,40.029392],[30.93877,40.029331],[30.938271,40.029318],
    [30.93784,40.029357],[30.937425,40.029448],[30.937092,40.029564],[30.936772,40.029711],[30.93637,40.029942],[30.935983,40.030205],[30.935608,40.030492],[30.935242,40.030796],
    [30.934883,40.031112],[30.934186,40.03177],[30.933556,40.032405],[30.932696,40.033302],[30.932112,40.033885],[30.931795,40.034176],[30.931467,40.034457],[30.931104,40.034742],
    [30.930726,40.035015],[30.930334,40.035273],[30.929985,40.035483],[30.929626,40.035683],[30.929259,40.035875],[30.928815,40.036091],[30.928362,40.036298],[30.927901,40.036493],
    [30.927431,40.036676],[30.927002,40.036828],[30.926566,40.03697],[30.926126,40.037104],[30.925234,40.037348],[30.924712,40.037474],[30.924187,40.037589],[30.923658,40.037692],
    [30.923125,40.03778],[30.922633,40.037845],[30.922138,40.037897],[30.921641,40.037934],[30.921298,40.037949],[30.921144,40.037956],[30.920647,40.037961],[30.920167,40.037947],
    [30.919688,40.037916],[30.919137,40.037859],[30.91859,40.037784],[30.918046,40.037696],[30.916479,40.03741],[30.915968,40.037333],[30.915458,40.037285],[30.915012,40.037275],
    [30.914567,40.037293],[30.914125,40.03734],[30.91369,40.037414],[30.913252,40.037519],[30.912823,40.037649],[30.912402,40.037803],[30.911925,40.038007],[30.911459,40.038233],
    [30.911006,40.038479],[30.910615,40.03871],[30.910232,40.038951],[30.909856,40.0392],[30.909485,40.039455],[30.908761,40.039982],[30.907957,40.04061],[30.906784,40.041577],
    [30.906444,40.041869],[30.905637,40.04256],[30.904891,40.043226],[30.903496,40.044532],[30.902778,40.04517],[30.902388,40.045492],[30.902249,40.045602],[30.901988,40.045808],
    [30.901169,40.046428],[30.899915,40.047343],[30.898225,40.048555],[30.89738,40.04915],[30.896534,40.049722],[30.896112,40.049989],[30.895689,40.050236],[30.895267,40.050454],
    [30.894844,40.050631],[30.894421,40.050751],[30.894112,40.050783],[30.893996,40.050794],[30.893586,40.050748],[30.893174,40.050632],[30.892756,40.050466],[30.892407,40.050305],
    [30.892054,40.050128],[30.890651,40.049395],[30.890301,40.049224],[30.889921,40.049053],[30.889533,40.048894],[30.889138,40.048752],[30.888735,40.048628],[30.888328,40.048529],
    [30.887916,40.048453],[30.887498,40.048398],[30.887071,40.048367],[30.886642,40.048359],[30.886215,40.048377],[30.885681,40.048437],[30.885154,40.048535],[30.884743,40.048638],
    [30.884338,40.048761],[30.883942,40.048902],[30.883556,40.049061],[30.883077,40.04929],[30.882613,40.049543],[30.882162,40.049812],[30.881723,40.050095],[30.881295,40.050389],
    [30.881022,40.050589],[30.880878,40.050694],[30.880476,40.051009],[30.880091,40.051336],[30.87974,40.051664],[30.879403,40.052001],[30.878102,40.053383],[30.877757,40.053737],
    [30.877051,40.054437],[30.875602,40.055814],[30.874125,40.057171],[30.873369,40.057833],[30.872982,40.058154],[30.872847,40.05826],[30.872584,40.058466],[30.872173,40.058764],
    [30.871743,40.059043],[30.871653,40.059094],[30.871286,40.059301],[30.87081,40.059537],[30.870318,40.059755],[30.869813,40.059958],[30.869297,40.060145],[30.868771,40.060315],
    [30.868235,40.060465],[30.867718,40.060586],[30.867194,40.060691],[30.866663,40.060783],[30.866129,40.060867],[30.863433,40.061239],[30.862359,40.061401],[30.861828,40.061494],
    [30.861303,40.061599],[30.860785,40.061721],[30.860328,40.061849],[30.859879,40.061992],[30.859438,40.062149],[30.859005,40.062319],[30.858582,40.0625],[30.85817,40.062695],
    [30.857762,40.062911],[30.857201,40.063255],[30.856798,40.063545],[30.856419,40.063854],[30.856069,40.064182],[30.855815,40.064455],[30.855579,40.064738],[30.855361,40.06503],
    [30.855159,40.06533],[30.854929,40.065714],[30.854719,40.066107],[30.854335,40.066909],[30.854036,40.067598],[30.853804,40.06813],[30.852605,40.070994],[30.852269,40.071814],
    [30.851949,40.072635],[30.851689,40.073386],[30.851575,40.073763],[30.851477,40.074141],[30.851399,40.074521],[30.851345,40.074912],[30.851317,40.075304],[30.851315,40.075696],
    [30.85134,40.076087],[30.851398,40.076476],[30.851486,40.076843],[30.851604,40.077208],[30.851745,40.077569],[30.851909,40.077927],[30.852094,40.07828],[30.852324,40.078669],
    [30.852572,40.079053],[30.852832,40.079432],[30.853881,40.080906],[30.854114,40.081258],[30.854348,40.081652],[30.854484,40.08192],[30.854592,40.082219],[30.854583,40.082601],
    [30.854341,40.082891],[30.854031,40.083025],[30.853645,40.08313],[30.853202,40.083213],[30.85272,40.083283],[30.851163,40.083465],[30.850637,40.083536],[30.850123,40.083621],
    [30.849629,40.083728],[30.849166,40.083867],[30.848746,40.084049],[30.848362,40.084297],[30.848036,40.084596],[30.847764,40.084933],[30.847546,40.085302],[30.8474,40.085651],
    [30.847286,40.086015],[30.847193,40.08639],[30.846935,40.087543],[30.846833,40.087927],[30.846719,40.08831],[30.846591,40.08869],[30.846445,40.089065],[30.846286,40.089421],
    [30.846108,40.08977],[30.845912,40.090112],[30.845694,40.090446],[30.845454,40.090768],[30.845145,40.091125],[30.844808,40.091466],[30.844447,40.091795],[30.844066,40.092113],
    [30.84368,40.092409],[30.843282,40.092696],[30.842874,40.092977],[30.842039,40.093523],[30.841966,40.093569],[30.841189,40.094055],[30.840327,40.094576],[30.839453,40.095085],
    [30.83901,40.095333],[30.838123,40.095798],[30.837665,40.096024],[30.832263,40.105683],[30.830311,40.108885],[30.83007,40.10928],[30.830021,40.10936],[30.826344,40.116177],
    [30.823832,40.120482],[30.821718,40.125117],[30.8215,40.125594],[30.82085,40.126756],[30.820245,40.127837],[30.819698,40.128931],[30.819519,40.129287],[30.81854,40.131245],
    [30.817374,40.134474],[30.817285,40.135281],[30.817823,40.137075],[30.81863,40.139138],[30.820424,40.141559],[30.822307,40.144528],[30.825509,40.144784],[30.834443,40.148396],
    [30.836999,40.150512],[30.837199,40.150677],[30.841571,40.153813],[30.846133,40.15828],[30.850125,40.162082],[30.852786,40.164078],[30.857919,40.166835],[30.862956,40.170351],
    [30.866948,40.172442],[30.871415,40.175484],[30.874552,40.176814],[30.879969,40.17748],[30.884911,40.177575],[30.889569,40.177765],[30.895176,40.17919],[30.903635,40.181281],
    [30.915136,40.185273],[30.920078,40.187079],[30.926161,40.191641],[30.930248,40.194588],[30.936521,40.199055],[30.940323,40.201621],[30.942604,40.203617],[30.94498,40.207038],
    [30.9465,40.21008],[30.948877,40.213787],[30.952108,40.215592],[30.957241,40.217398],[30.964523,40.218468],[30.967802,40.218325],[30.971866,40.217327],[30.980063,40.216258],
    [30.989758,40.214618],[30.993108,40.214119],[30.995389,40.214048],[31.002304,40.214547],[31.011143,40.214832],[31.013994,40.215189],[31.022334,40.215616],[31.025827,40.215901],
    [31.030674,40.216971],[31.034666,40.217327],[31.041011,40.217755],[31.043648,40.217826],[31.04764,40.218967],[31.049137,40.220178],[31.052915,40.222388],[31.056123,40.225097],
    [31.057905,40.227307],[31.059402,40.229445],[31.0604,40.232867],[31.060328,40.240922],[31.060043,40.243773],[31.057121,40.247266],[31.053842,40.250474],[31.05263,40.251543],
    [31.051418,40.255179],[31.050848,40.258743],[31.050491,40.262735],[31.051133,40.268865],[31.051917,40.275352],[31.05206,40.281054],[31.052986,40.287541],[31.054483,40.292745],
    [31.055838,40.296238],[31.05819,40.300301],[31.060043,40.303438],[31.061326,40.307501],[31.06211,40.310922],[31.063465,40.315271],[31.066316,40.325607],[31.067956,40.32967],
    [31.069595,40.334018],[31.07266,40.338865],[31.075583,40.343142],[31.076184,40.343638],[31.08207,40.348489],[31.087773,40.353051],[31.093903,40.356758],[31.095899,40.357684],
    [31.105237,40.359965],[31.110156,40.361605],[31.115644,40.362389],[31.119565,40.36246],[31.123272,40.362246],[31.126266,40.361961],[31.129117,40.361605],[31.13204,40.360678],
    [31.134321,40.358825],[31.137029,40.356187],[31.140522,40.353906],[31.145156,40.351483],[31.15036,40.350271],[31.155777,40.349772],[31.160981,40.349914],[31.166755,40.350485],
    [31.171602,40.350342],[31.174738,40.349914],[31.179158,40.349059],[31.182936,40.348061],[31.187926,40.346778],[31.194056,40.346421],[31.196195,40.345994],[31.200258,40.344283],
    [31.20482,40.341004],[31.209454,40.339364],[31.217437,40.337083],[31.227132,40.335159],[31.237967,40.334945],[31.241389,40.335444],[31.248089,40.337867],[31.253649,40.342358],
    [31.258283,40.345352],[31.264413,40.348275],[31.267977,40.349415],[31.272896,40.350627],[31.278599,40.351554],[31.283018,40.352552],[31.293069,40.354477],[31.300839,40.356401],
    [31.310961,40.358825],[31.317377,40.359965],[31.320941,40.36132],[31.324291,40.363244],[31.326956,40.364314],[31.33027,40.364795],[31.334117,40.364979],[31.340199,40.364979],
    [31.351035,40.364979],[31.356072,40.364694],[31.361394,40.36612],[31.368523,40.368115],[31.372515,40.370682],[31.375461,40.371537],[31.380593,40.371537],[31.388957,40.371727],
    [31.396846,40.371727],[31.406541,40.371062],[31.414703,40.37042],[31.421475,40.367997],[31.426678,40.366215],[31.42937,40.36464],[31.430456,40.364005],[31.433308,40.360726],
    [31.437585,40.355166],[31.440792,40.349605],[31.443501,40.341836],[31.444642,40.338842],[31.445711,40.336489],[31.449275,40.329147],[31.452483,40.326795],[31.460039,40.323017],
    [31.464173,40.321163],[31.468379,40.31874],[31.474011,40.314962],[31.48342,40.30819],[31.487768,40.304982],[31.489622,40.303913],[31.492972,40.302059],[31.501241,40.296571],
    [31.505375,40.293078],[31.510021,40.291319],[31.51962,40.285807],[31.52941,40.280959],[31.535302,40.278678],[31.543952,40.274782],[31.562485,40.269554],[31.577312,40.266608],
    [31.585391,40.267178],[31.592044,40.268889],[31.597557,40.27098],[31.60459,40.273451],[31.61457,40.278203],[31.620463,40.281054],[31.62512,40.283431],[31.630917,40.285712],
    [31.635765,40.287327],[31.640422,40.289513],[31.643844,40.2917],[31.650212,40.296072],[31.65772,40.299873],[31.659625,40.30104],[31.663525,40.301716],[31.664821,40.301769],
    [31.667598,40.302302],[31.66972,40.303111],[31.670857,40.30354],[31.673384,40.303995],[31.673411,40.304008],[31.675152,40.304829],[31.676315,40.305107],[31.677755,40.305486],
    [31.678083,40.305562],[31.678412,40.305637],[31.679144,40.305713],[31.679373,40.305742],[31.679549,40.305764],[31.680054,40.305966],[31.680096,40.305988],[31.680294,40.306092],
    [31.680534,40.306219],[31.680985,40.306292],[31.68162,40.306395],[31.681911,40.30656],[31.682202,40.306724],[31.683616,40.307002],[31.684981,40.307482],[31.685284,40.307684],
    [31.685587,40.307886],[31.687457,40.308669],[31.687905,40.30881],[31.688257,40.30892],[31.68831,40.308937],[31.688628,40.309037],[31.68915,40.3092],[31.690006,40.309423],
    [31.690974,40.309676],[31.691474,40.309806],[31.693268,40.310008],[31.695392,40.309982],[31.697336,40.309933],[31.700166,40.309907],[31.703147,40.310211],[31.706366,40.310802],
    [31.706654,40.310874],[31.706941,40.310946],[31.714284,40.312443],[31.719273,40.313726],[31.722838,40.315009],[31.731605,40.319072],[31.735027,40.322423],[31.739447,40.326129],
    [31.743367,40.328838],[31.746005,40.330406],[31.750995,40.333044],[31.75242,40.333543],[31.757196,40.3334],[31.761402,40.33283],[31.767319,40.331547],[31.770241,40.330549],
    [31.778795,40.327341],[31.788062,40.322637],[31.794691,40.320213],[31.797685,40.320213],[31.803602,40.320854],[31.808164,40.32114],[31.814009,40.320641],[31.81907,40.32007],
    [31.823561,40.3195],[31.827553,40.318716],[31.83404,40.315936],[31.840669,40.313441],[31.852146,40.311873],[31.859702,40.31337],[31.862197,40.314582],[31.870893,40.317718],
    [31.878236,40.32114],[31.886362,40.325987],[31.889855,40.328125],[31.894987,40.332117],[31.900334,40.335468],[31.903826,40.337963],[31.906963,40.339816],[31.913307,40.342667],
    [31.920578,40.346303],[31.927136,40.349724],[31.93291,40.351649],[31.938755,40.353217],[31.943318,40.353859],[31.946383,40.354286],[31.950303,40.355213],[31.954438,40.356853],
    [31.961138,40.360346],[31.967198,40.363696],[31.969835,40.365264],[31.97233,40.366262],[31.977249,40.368472],[31.985018,40.371751],[31.992218,40.374317],[31.996067,40.3756],
    [31.998201,40.375885],[32.003315,40.376569],[32.00522,40.378214],[32.007213,40.381766],[32.007646,40.384798],[32.008772,40.388089],[32.011717,40.390601],[32.015095,40.394239],
    [32.017607,40.397184],[32.022111,40.400043],[32.024797,40.402295],[32.026096,40.404461],[32.029388,40.408185],[32.030687,40.410264],[32.031391,40.411065],[32.032592,40.41243],
    [32.035711,40.415028],[32.039176,40.417107],[32.046625,40.420312],[32.052429,40.421092],[32.059618,40.421352],[32.066288,40.421871],[32.078588,40.424124],[32.090715,40.426636],
    [32.097385,40.429408],[32.102842,40.433479],[32.108559,40.439889],[32.112024,40.44448],[32.11393,40.448551],[32.11388,40.450013],[32.11384,40.451208],[32.11365,40.454345],
    [32.113555,40.459857],[32.114315,40.463089],[32.116881,40.467081],[32.118592,40.469457],[32.119637,40.473164],[32.120588,40.478106],[32.121063,40.482098],[32.121253,40.483904],
    [32.121633,40.48628],[32.122394,40.488751],[32.12477,40.491222],[32.128001,40.493218],[32.130092,40.494644],[32.136745,40.49702],[32.142828,40.499776],[32.147295,40.502057],
    [32.149481,40.503103],[32.162027,40.507665],[32.170486,40.511372],[32.175429,40.513653],[32.179421,40.517169],[32.182937,40.521351],[32.185028,40.524298],[32.187119,40.530381],
    [32.190256,40.538174],[32.191586,40.54055],[32.194057,40.543592],[32.199095,40.547774],[32.206603,40.551671],[32.214397,40.554617],[32.223996,40.557468],[32.23122,40.559559],
    [32.234451,40.559749],[32.244621,40.56013],[32.249278,40.56108],[32.259448,40.563836],[32.266957,40.565642],[32.279503,40.568874],[32.285395,40.571345],[32.290528,40.573721],
    [32.295945,40.576097],[32.301363,40.577523],[32.305735,40.578188],[32.309537,40.578473],[32.314669,40.579994],[32.321037,40.58199],[32.326265,40.58332],[32.328451,40.583986],
    [32.331397,40.584271],[32.334153,40.583701],[32.339191,40.581325],[32.346699,40.576382],[32.353257,40.5722],[32.35877,40.568398],[32.367419,40.563646],[32.376828,40.56013],
    [32.381866,40.558894],[32.39042,40.557848],[32.397263,40.558609],[32.405722,40.5607],[32.413611,40.562981],[32.423305,40.567448],[32.427487,40.569444],[32.431574,40.573531],
    [32.433475,40.575337],[32.436231,40.579043],[32.437372,40.58237],[32.438227,40.586457],[32.438132,40.593585],[32.438037,40.598718],[32.438798,40.604801],[32.440318,40.611359],
    [32.440223,40.612879],[32.438988,40.615826],[32.437087,40.618392],[32.433855,40.624095],[32.429863,40.632364],[32.427867,40.638066],[32.427487,40.643864],[32.427899,40.645101],
    [32.428248,40.646145],[32.431384,40.650137],[32.435376,40.654509],[32.440793,40.659831],[32.448302,40.667055],[32.451534,40.669811],[32.455715,40.672282],[32.459517,40.674468],
    [32.463319,40.675419],[32.468547,40.676369],[32.47501,40.67732],[32.485369,40.680171],[32.489742,40.682642],[32.494969,40.686159],[32.502097,40.691671],[32.50799,40.694998],
    [32.514263,40.699275],[32.51677,40.7012],[32.520263,40.704265],[32.524468,40.709896],[32.526037,40.712961],[32.527391,40.715741],[32.530029,40.720446],[32.532096,40.723583],
    [32.536302,40.726719],[32.54122,40.73064],[32.54899,40.733919],[32.554408,40.736057],[32.561251,40.738909],[32.565884,40.741831],[32.568308,40.74454],[32.570019,40.747534],
    [32.571587,40.750956],[32.575721,40.750884],[32.578288,40.75174],[32.582778,40.752096],[32.590905,40.752096],[32.593863,40.752336]
  ]);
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