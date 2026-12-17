'use strict';
process.removeAllListeners('warning'); // node:sqlite "experimental" uyarısını gizle
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { openDb } = require('./db');
const rt = require('./realtime');
const { makeConfig } = require('../public/engine/config.js');
const { createWorld } = require('../public/engine/world.js');
const { createGame, GameError } = require('../public/engine/game.js');
const { createBots } = require('../public/engine/bots.js');
const { createRouter, gameRoutes } = require('../public/engine/routes.js');

const PUBLIC = path.join(__dirname, '..', 'public');
const env = process.env;
const config = {
  ...makeConfig(env),
  PORT: Number(env.PORT) || 3000,
  HOST: env.HOST || '0.0.0.0',
  DB_PATH: env.DB_PATH || path.join(__dirname, '..', 'data', 'game.db'),
  ADMIN_KEY: env.ADMIN_KEY || '',
};
const db = openDb(config.DB_PATH);
const { get, run } = db;
const MAP = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'world.json'), 'utf8'));
const world = createWorld({ db, config, MAP });
world.ensureWorld();
const game = createGame({ db, config, world, rt });
const bots = createBots({ db, config, world, game });
bots.ensure();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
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
      if (size > 32 * 1024) { reject(new GameError('İstek çok büyük', 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new GameError('Geçersiz JSON')); }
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
  if (h.n > max) throw new GameError('Çok fazla deneme, biraz bekle.', 429);
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.at > 600000) hits.delete(k); }, 600000).unref();

// ---------- Rotalar ----------
const defs = [
  ['POST', '/api/register', ({ req, body }) => {
    limit(req, 'register', 10, 3600000);
    const pass = String(body.pass || '');
    if (pass.length < 6 || pass.length > 100) throw new GameError('Şifre en az 6 karakter olmalı.');
    const id = game.createUser({ name: body.name, pass: hashPass(pass), regionId: body.regionId });
    return { token: newSession(id) };
  }, { auth: false }],
  ['POST', '/api/login', ({ req, body }) => {
    limit(req, 'login', 20, 600000);
    const u = get('SELECT id, pass FROM users WHERE name = ? AND bot = 0', String(body.name || '').trim());
    if (!u || !checkPass(String(body.pass || ''), u.pass)) throw new GameError('Kullanıcı adı veya şifre hatalı.', 401);
    return { token: newSession(u.id) };
  }, { auth: false }],
  ['POST', '/api/logout', ({ req }) => {
    run('DELETE FROM sessions WHERE token = ?', (req.headers.authorization || '').slice(7));
    return { ok: true };
  }],
  // Yönetici: sıradaki haritayı elle aç (ADMIN_KEY ortam değişkeni gerekli)
  ['POST', '/api/admin/phase', ({ req, body }) => {
    if (!config.ADMIN_KEY || req.headers['x-admin-key'] !== config.ADMIN_KEY) throw new GameError('Yetkisiz', 403);
    const p = Math.min(4, Math.max(1, Number(body.phase) || world.phase() + 1));
    game.openPhase(p);
    return { phase: p };
  }, { auth: false }],
  ...gameRoutes({ game, world, db }),
];
const router = createRouter(defs);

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
    const found = router.find(req.method, url.pathname);
    if (!found) return send(res, 404, { error: 'Bulunamadı' });
    const { route: r, params } = found;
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
    if (e instanceof GameError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Sunucu hatası' });
  }
});

setInterval(() => {
  try { game.tick(); bots.tick(); } catch (e) { console.error('tick', e); }
}, config.TICK_MS);

server.listen(config.PORT, config.HOST, () => {
  console.log(`⚔️  Savaşın Bölgeleri çalışıyor: http://localhost:${config.PORT}  (hız x${config.SPEED}, faz ${world.phase()}, bot ${config.BOTS})`);
});
