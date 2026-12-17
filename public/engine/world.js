// Gerçek dünya haritası: data/world.json (scripts/build-map.js ile üretilir)
// Sabitler modül düzeyinde; veritabanına bağlı kısımlar createWorld() içinde.

export const TERRAIN = { plain: 'Ova', forest: 'Orman', mountain: 'Dağlık', desert: 'Çöl', coast: 'Kıyı' };
export const TERRAIN_DEF = { plain: 1, forest: 1.1, mountain: 1.25, desert: 0.95, coast: 1 };
export const FACTORY = {
  gold: { name: 'Altın Madeni', res: 'gold' },
  oil: { name: 'Petrol Kuyusu', res: 'oil' },
  ore: { name: 'Demir Madeni', res: 'ore' },
};
export const PHASES = {
  1: 'Türkiye, Balkanlar, Kafkasya ve Orta Doğu',
  2: 'Avrupa, Rusya, Kuzey Afrika, Arabistan ve Orta Asya',
  3: 'Asya, Afrika ve Okyanusya',
  4: 'Amerika kıtası',
};

// Komşu ülkeler aynı rengi almasın diye açgözlü boyama
const PALETTE = ['#e5484d', '#3e8ef7', '#30a46c', '#f76b15', '#8e4ec6', '#12a594', '#d6409f', '#ffc53d',
  '#0090ff', '#6e56cf', '#46a758', '#e54666', '#ad7f58', '#00a2c7', '#bd4b00', '#5b5bd6'];

const CAPITALS = { TUR: 'Ankara' };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWorld({ db, config, MAP }) {
  const { get, all, run, tx, meta } = db;
  const BY_ID = new Map(MAP.regions.map((r) => [r.id, r]));

  function generate() {
    const rand = rng(config.WORLD_SEED);
    const now = Date.now();
    const byCountry = new Map();
    for (const r of MAP.regions) {
      if (!byCountry.has(r.a3)) byCountry.set(r.a3, { a3: r.a3, name: r.country, regions: [], adj: new Set() });
      byCountry.get(r.a3).regions.push(r);
    }
    for (const c of byCountry.values()) {
      for (const r of c.regions) for (const n of r.n) { const o = BY_ID.get(n).a3; if (o !== c.a3) c.adj.add(o); }
    }
    const color = new Map();
    const order = [...byCountry.values()].sort((a, b) => b.adj.size - a.adj.size);
    for (const c of order) {
      const used = new Set([...c.adj].map((a) => color.get(a)).filter(Boolean));
      const free = PALETTE.filter((p) => !used.has(p));
      color.set(c.a3, (free.length ? free : PALETTE)[Math.floor(rand() * (free.length || PALETTE.length))]);
    }

    tx(() => {
      const names = new Set();
      for (const c of byCountry.values()) {
        let name = c.name;
        for (let i = 2; names.has(name.toLowerCase()); i++) name = `${c.name} ${i}`;
        names.add(name.toLowerCase());
        const size = c.regions.length;
        const st = run(`INSERT INTO states(name, color, a3, tax, money, gold, oil, ore, election_at, created_at)
                        VALUES(?, ?, ?, 10, ?, ?, ?, ?, ?, ?)`,
        name, color.get(c.a3), c.a3, 15000 + size * 4000, 50 + size * 10, 200 + size * 60, 200 + size * 60,
        now + config.FIRST_ELECTION_MS + Math.floor(rand() * 30) * 60000, now);
        const sid = Number(st.lastInsertRowid);
        // Başkent: en büyük alanlı bölge değil, ülkenin "ağırlık merkezine" en yakın bölge
        const mx = c.regions.reduce((s, r) => s + r.cx, 0) / size, my = c.regions.reduce((s, r) => s + r.cy, 0) / size;
        const capital = c.regions.find((r) => CAPITALS[c.a3] === r.name) || c.regions.reduce((a, b) => ((b.cx - mx) ** 2 + (b.cy - my) ** 2 < (a.cx - mx) ** 2 + (a.cy - my) ** 2 ? b : a));
        for (const r of c.regions) {
          run(`INSERT INTO regions(id, key, name, a3, phase, lon, lat, terrain, state_id, gold, oil, ore, defense)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          r.id, r.key, r.name, r.a3, r.phase, r.lon, r.lat, r.terrain, sid, r.gold, r.oil, r.ore, r === capital ? 3 : 2);
          for (const type of Object.keys(FACTORY)) {
            if (r[type] >= 15) {
              run(`INSERT INTO factories(region_id, owner_id, type, name, level, wage, created_at) VALUES(?, NULL, ?, ?, ?, 75, ?)`,
                r.id, type, `${r.name} ${FACTORY[type].name}`, 1 + Math.floor(rand() * 3), now);
            }
          }
        }
        run('UPDATE states SET capital_id = ? WHERE id = ?', capital.id, sid);
      }
      meta('phase', 1);
      run(`INSERT INTO events(user_id, icon, text, created_at) VALUES(NULL, '🌍', ?, ?)`,
        `Dünya kuruldu. İlk açılan topraklar: ${PHASES[1]}.`, now);
    });
  }

  function ensureWorld() {
    if (!get('SELECT COUNT(*) AS n FROM regions').n) generate();
  }

  const phase = () => Number(meta('phase') || 1);
  const isOpen = (regionId) => (BY_ID.get(regionId)?.phase ?? 99) <= phase();
  const neighborIds = (regionId) => BY_ID.get(regionId)?.n || [];

  function km(a, b) {
    const A = BY_ID.get(a), B = BY_ID.get(b);
    const r = Math.PI / 180;
    const h = Math.sin(((B.lat - A.lat) * r) / 2) ** 2 + Math.cos(A.lat * r) * Math.cos(B.lat * r) * Math.sin(((B.lon - A.lon) * r) / 2) ** 2;
    return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)));
  }

  return { ensureWorld, neighborIds, km, phase, isOpen, PHASES, TERRAIN, TERRAIN_DEF, FACTORY, MAP, BY_ID };
}
