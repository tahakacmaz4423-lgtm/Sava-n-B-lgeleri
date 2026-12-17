'use strict';
const path = require('node:path');

const num = (v, d) => (v === undefined || v === '' || isNaN(+v) ? d : +v);

// GAME_SPEED > 1 bütün süreleri kısaltır (test/demo için). Örn: GAME_SPEED=10
const SPEED = Math.max(0.1, num(process.env.GAME_SPEED, 1));
const sec = (s) => Math.max(1000, Math.round((s * 1000) / SPEED));

module.exports = {
  PORT: num(process.env.PORT, 3000),
  HOST: process.env.HOST || '0.0.0.0',
  DB_PATH: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'game.db'),
  WORLD_SEED: num(process.env.WORLD_SEED, 1923),
  SPEED,

  TICK_MS: 5000,

  // Oyuncu
  START_MONEY: 5000,
  START_GOLD: 40,
  ENERGY_MAX: 300,
  ENERGY_REGEN: 10, // her periyotta kazanılan enerji
  ENERGY_REGEN_MS: sec(5 * 60),
  ENERGY_DRINK_GOLD: 5,
  ENERGY_DRINK_AMOUNT: 50,
  STAT_MAX: 250,

  // Ekonomi
  WORK_MONEY_PER_ENERGY: 15,
  FACTORY_BUILD_MONEY: 20000,
  FACTORY_BUILD_GOLD: 20,
  FACTORY_MAX_LEVEL: 10,

  // Seyahat (km başına)
  TRAVEL_MIN_MS: sec(30),
  TRAVEL_MS_PER_KM: Math.max(1, 150 / SPEED),
  TRAVEL_MONEY_BASE: 20,
  TRAVEL_MONEY_PER_KM: 0.2,

  // Harita fazları: bu kadar oyuncuya ulaşınca sıradaki faz açılır (örn. "0,30,100,300")
  PHASE_PLAYERS: (process.env.PHASE_PLAYERS || '0,30,100,300').split(',').map(Number),
  ADMIN_KEY: process.env.ADMIN_KEY || '',

  // Savaş
  WAR_MS: sec(30 * 60),
  WAR_COST_MONEY: 3000,
  WAR_COST_OIL: 100,
  MAX_WARS_PER_STATE: 3,
  FIGHT_MONEY_PER_ENERGY: 2,
  REVOLUTION_GOLD: 30,
  REVOLUTION_MONEY: 5000,

  // Siyaset
  FOUND_STATE_MONEY: 10000,
  FOUND_STATE_GOLD: 50,
  ELECTION_MS: sec(12 * 3600),
  FIRST_ELECTION_MS: sec(60 * 60),
  DEFENSE_MAX: 10,

  // Yapay zekâ devletleri
  AI_ENABLED: process.env.AI_WARS !== '0',
  AI_WAR_EVERY_MS: sec(15 * 60),
  PASSIVE_INCOME_EVERY_MS: sec(60),

  sec,
};
