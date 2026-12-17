// Oyun denge ayarları. Hem sunucuda hem tarayıcıda (tek oyunculu sürüm) kullanılır.
const num = (v, d) => (v === undefined || v === null || v === '' || isNaN(+v) ? d : +v);

// env: ortam değişkenleri (sunucu) ya da ayarlar (tarayıcı)
export function makeConfig(env = {}) {
// GAME_SPEED > 1 bütün süreleri kısaltır. Örn: GAME_SPEED=10
const SPEED = Math.max(0.1, num(env.GAME_SPEED, 1));
const sec = (s) => Math.max(1000, Math.round((s * 1000) / SPEED));

return {
  WORLD_SEED: num(env.WORLD_SEED, 1923),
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
  PHASE_PLAYERS: String(env.PHASE_PLAYERS || '0,30,100,300').split(',').map(Number),
  // 'players': gerçek oyuncu sayısına göre; 'level': en yüksek insan oyuncunun seviyesine göre (tek oyunculu test)
  PHASE_MODE: env.PHASE_MODE || 'players',
  PHASE_LEVELS: String(env.PHASE_LEVELS || '0,6,12,18').split(',').map(Number),
  BOTS: num(env.BOTS, 0),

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
  AI_ENABLED: String(env.AI_WARS ?? '1') !== '0',
  AI_WAR_EVERY_MS: sec(15 * 60),
  PASSIVE_INCOME_EVERY_MS: sec(60),

  sec,
};
}
