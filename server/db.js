'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

if (config.DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(config.DB_PATH), { recursive: true });
const db = new DatabaseSync(config.DB_PATH);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS states (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT NOT NULL,
  a3 TEXT,
  leader_id INTEGER,
  capital_id INTEGER,
  tax INTEGER NOT NULL DEFAULT 10,
  money INTEGER NOT NULL DEFAULT 0,
  gold INTEGER NOT NULL DEFAULT 0,
  oil INTEGER NOT NULL DEFAULT 0,
  ore INTEGER NOT NULL DEFAULT 0,
  election_at INTEGER NOT NULL,
  alive INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS regions (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  a3 TEXT NOT NULL,
  phase INTEGER NOT NULL,
  lon REAL NOT NULL,
  lat REAL NOT NULL,
  terrain TEXT NOT NULL,
  state_id INTEGER REFERENCES states(id),
  gold INTEGER NOT NULL,
  oil INTEGER NOT NULL,
  ore INTEGER NOT NULL,
  defense INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL,
  color TEXT NOT NULL,
  region_id INTEGER NOT NULL REFERENCES regions(id),
  money INTEGER NOT NULL,
  gold INTEGER NOT NULL,
  energy INTEGER NOT NULL,
  energy_at INTEGER NOT NULL,
  str INTEGER NOT NULL DEFAULT 5,
  edu INTEGER NOT NULL DEFAULT 5,
  endu INTEGER NOT NULL DEFAULT 5,
  xp INTEGER NOT NULL DEFAULT 0,
  total_dmg INTEGER NOT NULL DEFAULT 0,
  train_stat TEXT,
  train_until INTEGER,
  travel_to INTEGER,
  travel_until INTEGER,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS factories (
  id INTEGER PRIMARY KEY,
  region_id INTEGER NOT NULL REFERENCES regions(id),
  owner_id INTEGER REFERENCES users(id),
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  wage INTEGER NOT NULL DEFAULT 70,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wars (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,              -- 'war' | 'revolution'
  attacker_id INTEGER,             -- saldıran devlet (devrimde NULL)
  defender_id INTEGER,             -- savunan devlet (bağımsız bölgede NULL)
  region_id INTEGER NOT NULL,
  initiator_id INTEGER,            -- savaşı başlatan oyuncu
  atk INTEGER NOT NULL DEFAULT 0,
  def INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  winner TEXT
);
CREATE INDEX IF NOT EXISTS wars_status ON wars(status);
CREATE INDEX IF NOT EXISTS regions_state ON regions(state_id);
CREATE INDEX IF NOT EXISTS users_region ON users(region_id);

CREATE TABLE IF NOT EXISTS war_damage (
  war_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  side TEXT NOT NULL,
  dmg INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (war_id, user_id, side)
);

CREATE TABLE IF NOT EXISTS candidates (
  state_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  votes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (state_id, user_id)
);

CREATE TABLE IF NOT EXISTS votes (
  state_id INTEGER NOT NULL,
  voter_id INTEGER NOT NULL,
  candidate_id INTEGER NOT NULL,
  PRIMARY KEY (state_id, voter_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel, id);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,                 -- NULL = herkese açık haber
  icon TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_user ON events(user_id, id);
`);

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

const get = (sql, ...p) => stmt(sql).get(...p);
const all = (sql, ...p) => stmt(sql).all(...p);
const run = (sql, ...p) => stmt(sql).run(...p);

let depth = 0;
function tx(fn) {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

function meta(key, value) {
  if (value === undefined) return get('SELECT value FROM meta WHERE key = ?', key)?.value;
  run('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
}

module.exports = { db, get, all, run, tx, meta };
