#!/usr/bin/env node
'use strict';
/*
 * Dünya haritasını üretir -> public/data/world.json
 *
 * Kaynak: Natural Earth 1:10m Admin-1 (il/eyalet) sınırları — kamu malı (public domain).
 * Kullanım:
 *   npm install            (yalnızca harita üretimi için geliştirme bağımlılıkları)
 *   npm run build:map      (kaynak dosyayı indirir, bölgeleri birleştirir, sadeleştirir)
 *
 * Kurallar:
 *  - Türkiye: 26 İBBS Düzey-2 bölgesi.
 *  - Diğer ülkeler: yüzölçümüne göre k bölge (k-means ile il gruplama). Küçük ülkeler tek bölge.
 *  - Faz (açılma sırası): 1 Türkiye ve çevresi, 2 Avrupa/Rusya/Orta Doğu/K. Afrika/Orta Asya, 3 Asya/Afrika/Okyanusya, 4 Amerika.
 */
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const topojson = require('topojson-server');
const topoClient = require('topojson-client');
const simplify = require('topojson-simplify');
const d3 = require('d3-geo');
const countries = require('i18n-iso-countries');

const SRC_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson';
const CACHE = process.env.NE_ADMIN1 || path.join(__dirname, '..', '.cache', 'ne_10m_admin_1.geojson');
const OUT = path.join(__dirname, '..', 'public', 'data', 'world.json');
const WIDTH = 2000;

function download(url, dest) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
    }).on('error', reject);
  });
}

// ---- Türkiye İBBS-2 ----
const TR_NUTS2 = {
  'İstanbul': [34], 'Trakya': [59, 22, 39], 'Balıkesir-Çanakkale': [10, 17], 'İzmir': [35],
  'Aydın-Muğla': [9, 20, 48], 'Manisa-Afyon': [45, 3, 43, 64], 'Bursa-Eskişehir': [16, 26, 11],
  'Kocaeli-Sakarya': [41, 54, 81, 14, 77], 'Ankara': [6], 'Konya': [42, 70], 'Antalya': [7, 32, 15],
  'Adana-Mersin': [1, 33], 'Hatay-Maraş': [31, 46, 80], 'Kapadokya': [71, 68, 51, 50, 40],
  'Kayseri-Sivas': [38, 58, 66], 'Zonguldak': [67, 78, 74], 'Kastamonu': [37, 18, 57],
  'Samsun': [55, 60, 19, 5], 'Trabzon': [61, 52, 28, 53, 8, 29], 'Erzurum': [25, 24, 69],
  'Kars-Ağrı': [4, 36, 76, 75], 'Malatya-Elazığ': [44, 23, 12, 62], 'Van': [65, 49, 13, 30],
  'Gaziantep': [27, 2, 79], 'Diyarbakır-Urfa': [63, 21], 'Mardin-Batman': [47, 72, 73, 56],
};
const TR_OF = {};
for (const [name, codes] of Object.entries(TR_NUTS2)) for (const c of codes) TR_OF[`TR-${String(c).padStart(2, '0')}`] = name;

const PHASE1 = new Set(['TUR', 'CYN', 'CYP', 'GRC', 'BGR', 'GEO', 'ARM', 'AZE', 'IRN', 'IRQ', 'SYR', 'LBN', 'ISR', 'PSX',
  'JOR', 'MKD', 'ALB', 'SRB', 'KOS', 'MNE', 'BIH', 'ROU', 'MDA']);
const CENTRAL_ASIA = new Set(['RUS', 'KAZ', 'UZB', 'TKM', 'KGZ', 'TJK', 'AFG']);
function phaseOf(a3, lon, lat) {
  if (PHASE1.has(a3)) return 1;
  if (lon < -25) return 4;
  if (CENTRAL_ASIA.has(a3)) return 2;
  if (lat > 35 && lon < 60) return 2;
  if (lat > 12 && lat <= 35 && lon > -18 && lon < 63) return 2;
  return 3;
}

const NAME_FIX = { CYN: 'Kuzey Kıbrıs Türk Cumhuriyeti', KOS: 'Kosova', SOL: 'Somaliland', PSX: 'Filistin', SAH: 'Batı Sahra' };
function countryName(p) {
  if (NAME_FIX[p.adm0_a3]) return NAME_FIX[p.adm0_a3];
  const a2 = /^[A-Z]{2}$/.test(p.iso_a2) ? p.iso_a2 : countries.alpha3ToAlpha2(p.adm0_a3);
  return (a2 && countries.getName(a2, 'tr')) || p.admin;
}

// Bilinen zengin kaynak bölgeleri (oynanış lezzeti için)
const RICH = {
  oil: ['SAU', 'IRQ', 'IRN', 'KWT', 'ARE', 'QAT', 'RUS', 'VEN', 'NGA', 'LBY', 'DZA', 'KAZ', 'AZE', 'NOR', 'USA', 'CAN', 'OMN', 'AGO', 'TKM'],
  gold: ['ZAF', 'AUS', 'RUS', 'CHN', 'PER', 'GHA', 'CAN', 'USA', 'UZB', 'MLI', 'SDN', 'TUR', 'BRA', 'MNG'],
  ore: ['AUS', 'BRA', 'CHN', 'IND', 'RUS', 'UKR', 'SWE', 'KAZ', 'ZAF', 'CAN', 'TUR', 'IRN', 'CHL', 'POL'],
};

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const toVec = ([lon, lat]) => {
  const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
};
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const R = 6371;
function haversine([lon1, lat1], [lon2, lat2]) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Ağırlıklı k-means (küre üzerinde)
function cluster(items, k) {
  if (k >= items.length) return items.map((_, i) => i);
  const pts = items.map((it) => toVec(it.centroid));
  const cent = [pts[items.reduce((b, it, i) => (it.area > items[b].area ? i : b), 0)]];
  while (cent.length < k) {
    let best = 0, bd = -1;
    pts.forEach((p, i) => {
      const d = Math.min(...cent.map((c) => dist2(p, c))) * Math.sqrt(items[i].area + 1);
      if (d > bd) { bd = d; best = i; }
    });
    cent.push(pts[best]);
  }
  let assign = [];
  for (let iter = 0; iter < 25; iter++) {
    assign = pts.map((p) => cent.reduce((b, c, j) => (dist2(p, c) < dist2(p, cent[b]) ? j : b), 0));
    for (let j = 0; j < k; j++) {
      const s = [0, 0, 0];
      let w = 0;
      assign.forEach((a, i) => { if (a === j) { const ww = items[i].area + 1; s[0] += pts[i][0] * ww; s[1] += pts[i][1] * ww; s[2] += pts[i][2] * ww; w += ww; } });
      if (w) cent[j] = s.map((v) => v / w);
    }
  }
  return assign;
}

// d3-geo dış halkaların saat yönünde olmasını bekler; Natural Earth (RFC 7946) tersini kullanır.
function rewind(geom) {
  const fixPoly = (rings) => {
    if (d3.geoArea({ type: 'Polygon', coordinates: rings }) > 2 * Math.PI) return rings.map((r) => r.slice().reverse());
    return rings;
  };
  if (geom.type === 'Polygon') return { type: 'Polygon', coordinates: fixPoly(geom.coordinates) };
  if (geom.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: geom.coordinates.map(fixPoly) };
  return geom;
}

const SUFFIX = /\s+(ili|İli|eyaleti|Eyaleti|ilçesi|İlçesi|Valiliği|Yönetimi|Rayonu|Kantonu|Bölgesi|Vilayeti|Muhafazası|Oblastı|oblastı|Krayı|Departmanı|Bölgesel Birimi|County|Province|Region|Governorate|Prefecture|District)$/;
const cleanName = (n) => String(n || '').replace(SUFFIX, '').trim();

async function main() {
  if (!fs.existsSync(CACHE)) {
    console.log('Natural Earth verisi indiriliyor…');
    await download(SRC_URL, CACHE);
  }
  const src = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
  const feats = src.features.filter((f) => f.geometry && f.properties.adm0_a3 !== 'ATA');
  for (const f of feats) f.geometry = rewind(f.geometry);
  console.log(`${feats.length} il/eyalet okundu`);

  // Ülkelere göre grupla
  const byCountry = new Map();
  for (const f of feats) {
    const a3 = f.properties.adm0_a3;
    if (!byCountry.has(a3)) byCountry.set(a3, []);
    const area = d3.geoArea(f) * R * R;
    byCountry.get(a3).push({ f, area, centroid: d3.geoCentroid(f) });
  }

  // Her ile bir bölge anahtarı ata
  const groupName = new Map();
  for (const [a3, items] of byCountry) {
    const total = items.reduce((s, x) => s + x.area, 0);
    let assign;
    if (a3 === 'TUR') {
      assign = items.map((it) => TR_OF[it.f.properties.iso_3166_2]);
    } else {
      const k = Math.max(1, Math.min(items.length, 30, Math.round(Math.sqrt(total / 18000))));
      assign = cluster(items, k).map((x) => `${a3}-${x}`);
    }
    items.forEach((it, i) => { it.f.properties._g = a3 === 'TUR' ? `TUR-${assign[i]}` : assign[i]; });
    // Bölge adı: tek bölgeyse ülke adı, değilse en büyük ilin adı
    const groups = new Map();
    items.forEach((it) => {
      const g = it.f.properties._g;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(it);
    });
    const used = new Set();
    for (const [g, list] of groups) {
      let name;
      if (a3 === 'TUR') name = g.slice(4);
      else if (groups.size === 1) name = countryName(list[0].f.properties);
      else {
        const big = list.reduce((a, b) => (b.area > a.area ? b : a));
        name = cleanName(big.f.properties.name_tr || big.f.properties.name || big.f.properties.name_en);
      }
      let n = name, i = 2;
      while (used.has(n)) n = `${name} ${i++}`;
      used.add(n);
      groupName.set(g, n);
    }
  }

  // Topoloji: ortak sınırlar tek yay (arc) olur -> birleştirme + komşuluk
  console.log('Topoloji kuruluyor…');
  const fc = { type: 'FeatureCollection', features: feats.map((f) => ({ type: 'Feature', properties: { g: f.properties._g }, geometry: f.geometry })) };
  let topo = topojson.topology({ p: fc }, 1e6);
  topo = simplify.presimplify(topo, simplify.sphericalTriangleArea);
  const minWeight = simplify.quantile(topo, Number(process.env.MAP_SIMPLIFY || 0.035));
  topo = simplify.simplify(topo, minWeight);
  // Komşusuna bağlı halkaları (küçük iller) koru, sadece minik ıssız adacıkları at
  const attached = simplify.filterAttached(topo);
  const heavy = simplify.filterWeight(topo, minWeight * 2, simplify.sphericalRingArea);
  topo = simplify.filter(topo, (ring, interior) => attached(ring, interior) || heavy(ring, interior));

  const geoms = topo.objects.p.geometries;
  const neigh = topoClient.neighbors(geoms);
  const keys = [...new Set(geoms.map((g) => g.properties.g))];
  const idx = new Map(keys.map((k, i) => [k, i]));

  const projection = d3.geoMercator().fitWidth(WIDTH, { type: 'LineString', coordinates: [[-180, 0], [180, 0]] });
  projection.clipExtent([[0, projection([0, 83.5])[1]], [WIDTH, projection([0, -57])[1]]]);
  const pathGen = d3.geoPath(projection).digits(1);

  const regions = keys.map((k) => {
    const members = geoms.filter((g) => g.properties.g === k);
    const merged = topoClient.merge(topo, members);
    const feature = { type: 'Feature', geometry: rewind(merged) };
    const p0 = feats.find((f) => f.properties._g === k).properties;
    const [lon, lat] = d3.geoCentroid(feature);
    const d = pathGen(feature);
    const [cx, cy] = pathGen.centroid(feature);
    return {
      key: k, name: groupName.get(k), a3: p0.adm0_a3, country: countryName(p0),
      lon: +lon.toFixed(3), lat: +lat.toFixed(3), cx: +cx.toFixed(1), cy: +cy.toFixed(1),
      area: Math.round(d3.geoArea(feature) * R * R), d, n: new Set(), feature,
    };
  }).filter((r) => r.d);

  // Kara komşulukları
  const rIdx = new Map(regions.map((r, i) => [r.key, i]));
  geoms.forEach((g, i) => {
    const a = rIdx.get(g.properties.g);
    if (a === undefined) return;
    for (const j of neigh[i]) {
      const b = rIdx.get(geoms[j].properties.g);
      if (b !== undefined && a !== b) { regions[a].n.add(b); regions[b].n.add(a); }
    }
  });

  // Deniz bağlantıları: kıyıları 220 km'den yakın bölgeler
  console.log('Deniz bağlantıları hesaplanıyor…');
  const samples = regions.map((r) => {
    const pts = [];
    const walk = (c) => (typeof c[0] === 'number' ? pts.push(c) : c.forEach(walk));
    walk(r.feature.geometry.coordinates);
    const step = Math.max(1, Math.floor(pts.length / 250));
    return pts.filter((_, i) => i % step === 0);
  });
  const grid = new Map();
  samples.forEach((pts, ri) => pts.forEach((p) => {
    const c = `${Math.floor(p[0] / 2)},${Math.floor(p[1] / 2)}`;
    if (!grid.has(c)) grid.set(c, []);
    grid.get(c).push([ri, p]);
  }));
  const SEA_KM = 160;
  const landHops = (a, b, max) => {
    let frontier = new Set([a]);
    const seen = new Set([a]);
    for (let h = 0; h < max; h++) {
      const next = new Set();
      for (const x of frontier) for (const y of regions[x].land) if (!seen.has(y)) { if (y === b) return true; seen.add(y); next.add(y); }
      frontier = next;
    }
    return false;
  };
  regions.forEach((r) => { r.land = new Set(r.n); });
  samples.forEach((pts, ri) => {
    for (const p of pts) {
      const gx = Math.floor(p[0] / 2), gy = Math.floor(p[1] / 2);
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        for (const [rj, q] of grid.get(`${gx + dx},${gy + dy}`) || []) {
          if (rj !== ri && !regions[ri].n.has(rj) && haversine(p, q) < SEA_KM && !landHops(ri, rj, 4)) {
            regions[ri].n.add(rj); regions[rj].n.add(ri);
          }
        }
      }
    }
  });
  // Yalnız kalan adaları en yakın bölgeye bağla
  regions.forEach((r, ri) => {
    if (r.n.size) return;
    let best = -1, bd = Infinity;
    regions.forEach((o, oi) => { if (oi !== ri) { const d = haversine([r.lon, r.lat], [o.lon, o.lat]); if (d < bd) { bd = d; best = oi; } } });
    r.n.add(best); regions[best].n.add(ri);
  });

  // Faz, kaynaklar, arazi
  const rand = seeded(1923);
  const out = regions.map((r, i) => {
    const res = (kind) => {
      let v = rand() < 0.35 ? 0 : Math.floor(10 + rand() * 60);
      if (RICH[kind].includes(r.a3)) v = Math.max(v, Math.floor(45 + rand() * 55));
      return v;
    };
    const absLat = Math.abs(r.lat);
    const t = rand();
    const terrain = r.n.size <= 2 && rand() < 0.5 ? 'coast'
      : absLat > 15 && absLat < 33 && ['SAU', 'EGY', 'LBY', 'DZA', 'MRT', 'MLI', 'NER', 'TCD', 'SDN', 'OMN', 'ARE', 'YEM', 'JOR', 'IRQ', 'AUS'].includes(r.a3) ? 'desert'
        : t < 0.4 ? 'plain' : t < 0.65 ? 'forest' : t < 0.9 ? 'mountain' : 'coast';
    return {
      id: i + 1, key: r.key, name: r.name, a3: r.a3, country: r.country,
      phase: phaseOf(r.a3, r.lon, r.lat), lon: r.lon, lat: r.lat, cx: r.cx, cy: r.cy, area: r.area,
      terrain, gold: res('gold'), oil: res('oil'), ore: res('ore'),
      n: [...r.n].map((j) => j + 1).sort((a, b) => a - b), d: r.d,
    };
  });
  // Faz 1 ile komşu ama faz 1 listesinde olmayan ülkeler 2. faza (kapı) kalır.
  const [x0, y0] = [0, projection([0, 83.5])[1]];
  const y1 = projection([0, -57])[1];
  const data = { version: 1, width: WIDTH, viewBox: [x0, y0, WIDTH, y1 - y0].map((v) => +v.toFixed(1)), regions: out };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(data));
  const phases = [1, 2, 3, 4].map((p) => out.filter((r) => r.phase === p).length);
  console.log(`${out.length} bölge yazıldı (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB). Fazlar: ${phases.join(' / ')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
