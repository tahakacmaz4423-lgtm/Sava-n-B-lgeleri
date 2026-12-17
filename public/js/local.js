// Tek oyunculu mod: oyun motoru tarayıcıda, SQLite (sql.js) ile çalışır.
// Sunucuyla aynı kuralları (engine/*.js) kullanır; dünya bot oyuncularla canlı tutulur.
// Kayıt bu cihazın tarayıcısında (IndexedDB) tutulur.
import { SCHEMA, withHelpers } from '../engine/schema.js';
import { makeConfig } from '../engine/config.js';
import { createWorld } from '../engine/world.js';
import { createGame, GameError } from '../engine/game.js';
import { createBots } from '../engine/bots.js';
import { createRouter, gameRoutes } from '../engine/routes.js';

const SAVE_KEY = 'save-v1';
// SQLite'ın saf JavaScript (asm.js) derlemesi: WebAssembly gerektirmez
const SQLJS_URL = 'https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/sql-asm.js';
export const SPEEDS = [
  { v: 1, name: 'Normal', note: 'gerçek süreler (savaş 30 dk)' },
  { v: 5, name: 'Hızlı', note: 'her şey 5 kat hızlı' },
  { v: 20, name: 'Çok hızlı', note: 'deneme için, savaş 1,5 dk' },
];

const loadScript = (src) => new Promise((resolve, reject) => {
  const s = document.createElement('script');
  s.src = src;
  s.onload = resolve;
  s.onerror = () => reject(new Error(`${src} yüklenemedi`));
  document.head.appendChild(s);
});

// ---------- IndexedDB ----------
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('savasin-bolgeleri', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const r = d.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbSet(key, value) {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const t = d.transaction('kv', 'readwrite');
    if (value === undefined) t.objectStore('kv').delete(key); else t.objectStore('kv').put(value, key);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

// ---------- sql.js bağdaştırıcısı ----------
function adapter(sqlDb) {
  let cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) { s = sqlDb.prepare(sql); cache.set(sql, s); }
    return s;
  };
  const norm = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
  const base = {
    get(sql, ...p) {
      const s = stmt(sql);
      try { s.bind(norm(p)); return s.step() ? s.getAsObject() : undefined; } finally { s.reset(); }
    },
    all(sql, ...p) {
      const s = stmt(sql);
      const out = [];
      try { s.bind(norm(p)); while (s.step()) out.push(s.getAsObject()); } finally { s.reset(); }
      return out;
    },
    run(sql, ...p) {
      stmt(sql).run(norm(p));
      return { lastInsertRowid: base.get('SELECT last_insert_rowid() AS id').id, changes: sqlDb.getRowsModified() };
    },
    exec: (sql) => sqlDb.exec(sql),
  };
  return {
    db: withHelpers(base),
    // export() hazır ifadeleri kapatır: önbelleği boşalt
    exportBytes() { for (const s of cache.values()) { try { s.free(); } catch { /* yok */ } } cache = new Map(); return sqlDb.export(); },
  };
}

export async function bootLocal({ onEvent, onProgress, MAP }) {
  onProgress?.('Oyun motoru yükleniyor…');
  if (!window.initSqlJs) await loadScript(SQLJS_URL);
  const SQL = await window.initSqlJs();

  onProgress?.('Kayıt aranıyor…');
  let saved = null, canSave = true;
  try { saved = await idbGet(SAVE_KEY); } catch { canSave = false; }
  const sqlDb = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
  const { db, exportBytes } = adapter(sqlDb);
  db.exec(SCHEMA);

  let meId = Number(db.meta('local_user')) || null;
  const rt = {
    broadcast(type, data, filter) { if (!filter || (meId && filter(meId))) onEvent(type, data); },
    toUser(uid, type, data) { if (uid === meId) onEvent(type, data); },
    onlineCount: () => db.get('SELECT COUNT(*) AS n FROM users').n,
  };

  let config, world, game, bots, router;
  const build = () => {
    const speed = Number(db.meta('speed')) || 5;
    config = makeConfig({ GAME_SPEED: speed, BOTS: 24, PHASE_MODE: 'level', PHASE_LEVELS: '0,6,12,18' });
    world = createWorld({ db, config, MAP });
    game = createGame({ db, config, world, rt });
    bots = createBots({ db, config, world, game });
    router = createRouter(gameRoutes({ game, world, db }));
  };
  build();
  if (!saved) onProgress?.('Dünya kuruluyor…');
  world.ensureWorld();

  // ---------- Kayıt ----------
  let dirty = !saved, saving = false;
  async function save() {
    if (!canSave || !dirty || saving) return;
    saving = true;
    dirty = false;
    try { await idbSet(SAVE_KEY, exportBytes()); } catch { canSave = false; }
    saving = false;
  }
  setInterval(save, 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); else tick(); });
  addEventListener('pagehide', save);

  // ---------- Zamanlayıcı ----------
  let ticking = false;
  function tick() {
    if (ticking || !meId) return;
    ticking = true;
    try { game.tick(); bots.tick(); dirty = true; } catch (e) { console.error('tick', e); } finally { ticking = false; }
  }
  let timer = null;
  const startTicks = () => { clearInterval(timer); timer = setInterval(tick, config.TICK_MS); };

  // ---------- "Sunucu" isteği ----------
  async function request(method, fullPath, body) {
    await Promise.resolve();
    const path = fullPath.split('?')[0];
    const found = router.find(method, path);
    if (!found) throw new Error('Bulunamadı');
    let user = null;
    try {
      if (found.route.auth) {
        if (!meId) throw new GameError('Önce oyuna başla', 401);
        user = game.loadUser(meId);
      }
      const out = found.route.handler({ user, params: found.params, body: body || {} });
      const payload = user && method === 'POST' ? { ...out, me: game.me(game.loadUser(meId)) } : out;
      if (method === 'POST') dirty = true;
      return JSON.parse(JSON.stringify(payload ?? {}));
    } catch (e) {
      if (e instanceof GameError) throw new Error(e.message);
      console.error(e);
      throw new Error('Oyun hatası: ' + e.message);
    }
  }

  return {
    canSave,
    speeds: SPEEDS,
    speed: () => config.SPEED,
    hasPlayer: () => !!meId && !!db.get('SELECT id FROM users WHERE id = ?', meId),
    startRegions: () => request('GET', '/api/start-regions'),
    async newPlayer({ name, regionId, speed }) {
      if (speed) { db.meta('speed', speed); build(); }
      const id = game.createUser({ name, regionId });
      meId = id;
      db.meta('local_user', id);
      bots.ensure();
      dirty = true;
      await save();
      startTicks();
      return id;
    },
    start() { bots.ensure(); startTicks(); tick(); },
    setSpeed(v) { db.meta('speed', v); build(); startTicks(); dirty = true; save(); },
    request,
    save,
    async reset() { clearInterval(timer); canSave = false; try { await idbSet(SAVE_KEY, undefined); } catch { /* yok */ } },
  };
}
