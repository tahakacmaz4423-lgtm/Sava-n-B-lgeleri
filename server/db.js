'use strict';
// node:sqlite bağdaştırıcısı (ortak motorun beklediği get/all/run/exec arayüzü)
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { SCHEMA, withHelpers } = require('../public/engine/schema.js');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  // Eski veritabanları için: bot sütunu
  try { db.exec('ALTER TABLE users ADD COLUMN bot INTEGER NOT NULL DEFAULT 0'); } catch { /* zaten var */ }
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) { s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };
  return withHelpers({
    get: (sql, ...p) => stmt(sql).get(...p),
    all: (sql, ...p) => stmt(sql).all(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    exec: (sql) => db.exec(sql),
  });
}

module.exports = { openDb };
