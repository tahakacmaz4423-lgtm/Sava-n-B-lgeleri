'use strict';
process.removeAllListeners('warning'); // node:sqlite "experimental" uyarısını gizle
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const config = require('./config');
const { get, run } = require('./db');
const world = require('./world');
world.ensureWorld();
const game = require('./game');
const rt = require('./realtime');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

// ---------- Yardımcılar ----------
function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 32 * 1024) { reject(new game.GameError('İstek çok büyük', 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new game.GameError('Geçersiz JSON')); }
    });
    req.on('error', reject);
  });
}

function hashPass(pass, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pass, salt, 32).toString('hex')}`;
}
function checkPass(pass, stored) {
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(pass, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function newSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  run('INSERT INTO sessions(token, user_id, created_at) VALUES(?, ?, ?)', token, userId, Date.now());
  return token;
}
function authUser(req, url) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token');
  if (!token) return null;
  const s = get('SELECT user_id FROM sessions WHERE token = ?', token);
  return s ? s.user_id : null;
}

// Basit IP hız sınırı
const hits = new Map();
function limit(req, key, max, windowMs) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const k = `${key}:${ip}`;
  const now = Date.now();
  const h = hits.get(k) || { n: 0, at: now };
  if (now - h.at > windowMs) { h.n = 0; h.at = now; }
  h.n++;
  hits.set(k, h);
  if (h.n > max) throw new game.GameError('Çok fazla deneme, biraz bekle.', 429);
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.at > 600000) hits.delete(k); }, 600000).unref();

// ---------- Rotalar ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push({ method, re, keys, handler, auth: opts.auth !== false });
};
const COLORS = ['#f76b15', '#3e8ef7', '#30a46c', '#e5484d', '#8e4ec6', '#12a594', '#d6409f', '#ffc53d'];

route('POST', '/api/register', ({ req, body }) => {
  limit(req, 'register', 10, 3600000);
  const name = String(body.name || '').trim();
  const pass = String(body.pass || '');
  if (!/^[\p{L}\p{N}_.-]{3,20}$/u.test(name)) throw new game.GameError('Kullanıcı adı 3-20 karakter olmalı (harf, rakam, _ . -).');
  if (pass.length < 6 || pass.length > 100) throw new game.GameError('Şifre en az 6 karakter olmalı.');
  if (get('SELECT id FROM users WHERE name = ?', name)) throw new game.GameError('Bu kullanıcı adı alınmış.');
  let regionId = Number(body.regionId);
  if (!regionId || !world.isOpen(regionId) || !get('SELECT id FROM regions WHERE id = ?', regionId)) {
    regionId = get(`SELECT id FROM regions WHERE name = 'İstanbul' AND a3 = 'TUR'`)?.id ||
      get('SELECT id FROM regions WHERE phase <= ? ORDER BY RANDOM() LIMIT 1', world.phase()).id;
  }
  const now = Date.now();
  const r = run(`INSERT INTO users(name, pass, color, region_id, money, gold, energy, energy_at, created_at, last_seen)
                 VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  name, hashPass(pass), COLORS[Math.floor(Math.random() * COLORS.length)], regionId,
  config.START_MONEY, config.START_GOLD, config.ENERGY_MAX, now, now, now);
  const id = Number(r.lastInsertRowid);
  game.event(null, '👋', `${name} dünyaya katıldı.`);
  return { token: newSession(id) };
}, { auth: false });

route('POST', '/api/login', ({ req, body }) => {
  limit(req, 'login', 20, 600000);
  const u = get('SELECT id, pass FROM users WHERE name = ?', String(body.name || '').trim());
  if (!u || !checkPass(String(body.pass || ''), u.pass)) throw new game.GameError('Kullanıcı adı veya şifre hatalı.', 401);
  return { token: newSession(u.id) };
}, { auth: false });

route('POST', '/api/logout', ({ req }) => {
  const h = req.headers.authorization || '';
  run('DELETE FROM sessions WHERE token = ?', h.slice(7));
  return { ok: true };
});

route('GET', '/api/start-regions', () => ({
  regions: require('./db').all(`SELECT r.id, r.name, s.name AS state_name FROM regions r JOIN states s ON s.id = r.state_id
                                WHERE r.phase <= ? ORDER BY (r.a3 = 'TUR') DESC, s.name, r.name`, world.phase()),
}), { auth: false });

route('GET', '/api/me', ({ user }) => game.me(user));
route('GET', '/api/world', () => game.world(), { auth: false });
route('GET', '/api/region/:id', ({ user, params }) => game.region(Number(params.id), user));
route('POST', '/api/work', ({ user, body }) => game.work(user, body));
route('POST', '/api/train', ({ user, body }) => game.train(user, body));
route('POST', '/api/energy-drink', ({ user }) => game.energyDrink(user));
route('POST', '/api/travel', ({ user, body }) => game.travel(user, body));
route('POST', '/api/factory', ({ user, body }) => game.buildFactory(user, body));
route('POST', '/api/factory/:id/upgrade', ({ user, params }) => game.upgradeFactory(user, { id: params.id }));
route('POST', '/api/factory/:id/wage', ({ user, params, body }) => game.setWage(user, { id: params.id, wage: body.wage }));
route('GET', '/api/wars', () => game.wars());
route('GET', '/api/war/:id', ({ params }) => game.war(Number(params.id)));
route('POST', '/api/war/:id/fight', ({ user, params, body }) => game.fight(user, { ...body, warId: params.id }));
route('POST', '/api/revolution', ({ user }) => game.revolution(user));
route('GET', '/api/states', () => game.listStates());
route('GET', '/api/state/:id', ({ user, params }) => game.stateInfo(Number(params.id), user));
route('POST', '/api/state/found', ({ user, body }) => game.foundState(user, body));
route('POST', '/api/state/war', ({ user, body }) => game.declareWar(user, body));
route('POST', '/api/state/tax', ({ user, body }) => game.setTax(user, body));
route('POST', '/api/state/defense', ({ user, body }) => game.upgradeDefense(user, body));
route('POST', '/api/state/candidate', ({ user }) => game.runForElection(user));
route('POST', '/api/state/vote', ({ user, body }) => game.vote(user, body));
route('GET', '/api/chat/:channel', ({ user, params }) => game.chatList(user, params.channel));
route('POST', '/api/chat', ({ user, body }) => game.chatPost(user, body));
route('GET', '/api/rank/:by', ({ params }) => game.ranking(params.by), { auth: false });
route('GET', '/api/events', ({ user }) => game.events(user));
route('GET', '/api/player/:id', ({ params }) => game.profile(Number(params.id)));

// Yönetici: sıradaki haritayı elle aç (ADMIN_KEY ortam değişkeni gerekli)
route('POST', '/api/admin/phase', ({ req, body }) => {
  if (!config.ADMIN_KEY || req.headers['x-admin-key'] !== config.ADMIN_KEY) throw new game.GameError('Yetkisiz', 403);
  const p = Math.min(4, Math.max(1, Number(body.phase) || world.phase() + 1));
  game.openPhase(p);
  return { phase: p };
}, { auth: false });

// ---------- Statik dosyalar ----------
const gzCache = new Map();
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: 'Yasak' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'Bulunamadı' });
    const ext = path.extname(file);
    const etag = `"${st.size.toString(36)}-${st.mtimeMs.toString(36)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ETag: etag,
      'Cache-Control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const gzipOk = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && ['.html', '.js', '.css', '.json', '.svg', '.webmanifest'].includes(ext);
    fs.readFile(file, (e, buf) => {
      if (e) return send(res, 500, { error: 'Okunamadı' });
      if (gzipOk) {
        let gz = gzCache.get(file);
        if (!gz || gz.etag !== etag) { gz = { etag, data: zlib.gzipSync(buf, { level: 9 }) }; gzCache.set(file, gz); }
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
        return res.end(gz.data);
      }
      res.writeHead(200, headers);
      res.end(buf);
    });
  });
}

// ---------- Sunucu ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/stream') {
      const uid = authUser(req, url);
      if (!uid) return send(res, 401, { error: 'Giriş gerekli' });
      return rt.connect(req, res, { id: uid });
    }
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'İzin yok' });
      return serveStatic(req, res, url.pathname);
    }
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: 'Bulunamadı' });
    const m = url.pathname.match(r.re);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    const body = req.method === 'POST' ? await readBody(req) : {};
    let user = null;
    if (r.auth) {
      const uid = authUser(req, url);
      if (!uid) return send(res, 401, { error: 'Giriş gerekli' });
      user = game.loadUser(uid);
    }
    const out = r.handler({ req, res, url, params, body, user });
    const payload = user && req.method === 'POST' ? { ...out, me: game.me(game.loadUser(user.id)) } : out;
    send(res, 200, payload);
  } catch (e) {
    if (e instanceof game.GameError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Sunucu hatası' });
  }
});

setInterval(() => {
  try { game.tick(); } catch (e) { console.error('tick', e); }
}, config.TICK_MS);

server.listen(config.PORT, config.HOST, () => {
  console.log(`⚔️  Savaşın Bölgeleri çalışıyor: http://localhost:${config.PORT}  (hız x${config.SPEED}, faz ${world.phase()})`);
});
