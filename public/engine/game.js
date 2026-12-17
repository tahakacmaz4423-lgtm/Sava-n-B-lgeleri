// Oyun kuralları. Platformdan bağımsız: veritabanı, canlı yayın ve harita dışarıdan verilir.
export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function createGame({ db, config, world: map, rt }) {
  const { get, all, run, tx, meta } = db;
  // Not: "world" adı aşağıdaki world() fonksiyonuyla çakışır, bu yüzden "map"
  const { neighborIds, km, phase, isOpen, PHASES, TERRAIN, TERRAIN_DEF, FACTORY } = map;

  function travelInfo(from, to) {
    const d = km(from, to);
    return {
      km: d,
      ms: Math.round(Math.max(config.TRAVEL_MIN_MS, d * config.TRAVEL_MS_PER_KM)),
      cost: Math.round(config.TRAVEL_MONEY_BASE + d * config.TRAVEL_MONEY_PER_KM),
    };
  }
  const lockedMsg = 'Bu topraklar henüz keşfedilmedi (kilitli).';

  const fail = (msg, status) => { throw new GameError(msg, status); };
  const int = (v, name, min, max) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) fail(`Geçersiz ${name}`);
    return n;
  };
  const rand = (a, b) => a + Math.random() * (b - a);
  const fmt = (n) => Math.round(n).toLocaleString('tr-TR');

  // ---------- Oyuncu ----------
  const levelOf = (xp) => Math.floor(Math.sqrt(xp / 20)) + 1;
  const xpFor = (lvl) => 20 * (lvl - 1) ** 2;
  const energyMax = (u) => config.ENERGY_MAX + Math.max(0, u.endu - 5) * 2;
  const STATS = { str: 'Güç', edu: 'Eğitim', endu: 'Dayanıklılık' };

  function event(userId, icon, text) {
    const now = Date.now();
    const r = run('INSERT INTO events(user_id, icon, text, created_at) VALUES(?, ?, ?, ?)', userId, icon, text, now);
    const ev = { id: Number(r.lastInsertRowid), icon, text, created_at: now, personal: !!userId };
    if (userId) rt.toUser(userId, 'event', ev);
    else rt.broadcast('event', ev);
  }

  function saveUser(u) {
    run(`UPDATE users SET money=?, gold=?, energy=?, energy_at=?, str=?, edu=?, endu=?, xp=?, total_dmg=?,
         train_stat=?, train_until=?, travel_to=?, travel_until=?, region_id=?, last_seen=? WHERE id=?`,
    u.money, u.gold, u.energy, u.energy_at, u.str, u.edu, u.endu, u.xp, u.total_dmg,
    u.train_stat, u.train_until, u.travel_to, u.travel_until, u.region_id, u.last_seen, u.id);
  }

  // Zamana bağlı her şeyi (enerji, antrenman, yolculuk) şimdiye getirir.
  function syncUser(u, now = Date.now()) {
    const max = energyMax(u);
    if (u.energy >= max) u.energy_at = now;
    else {
      const ticks = Math.floor((now - u.energy_at) / config.ENERGY_REGEN_MS);
      if (ticks > 0) {
        u.energy = Math.min(max, u.energy + ticks * config.ENERGY_REGEN);
        u.energy_at = u.energy >= max ? now : u.energy_at + ticks * config.ENERGY_REGEN_MS;
      }
    }
    if (u.train_until && now >= u.train_until) {
      const s = u.train_stat;
      u[s] = Math.min(config.STAT_MAX, u[s] + 1);
      u.xp += 5;
      event(u.id, '💪', `${STATS[s]} antrenmanı tamamlandı: ${STATS[s]} ${u[s]} oldu.`);
      u.train_stat = null;
      u.train_until = null;
    }
    if (u.travel_until && now >= u.travel_until) {
      u.region_id = u.travel_to;
      const reg = get('SELECT name FROM regions WHERE id = ?', u.region_id);
      event(u.id, '🧭', `${reg.name} bölgesine vardın.`);
      u.travel_to = null;
      u.travel_until = null;
    }
    u.last_seen = now;
    saveUser(u);
    return u;
  }

  const COLORS = ['#f76b15', '#3e8ef7', '#30a46c', '#e5484d', '#8e4ec6', '#12a594', '#d6409f', '#ffc53d'];
  const NAME_RE = /^[\p{L}\p{N}_.-]{3,20}$/u;

  // Yeni oyuncu (pass: sunucuda şifre özeti, tek oyunculu sürümde boş)
  function createUser({ name, pass = '', regionId, bot = false, quiet = false }) {
    name = String(name || '').trim();
    if (!NAME_RE.test(name)) fail('Kullanıcı adı 3-20 karakter olmalı (harf, rakam, _ . -).');
    if (get('SELECT id FROM users WHERE name = ?', name)) fail('Bu kullanıcı adı alınmış.');
    let rid = Number(regionId);
    if (!rid || !isOpen(rid) || !get('SELECT id FROM regions WHERE id = ?', rid)) {
      rid = get(`SELECT id FROM regions WHERE name = 'İstanbul' AND a3 = 'TUR'`)?.id ||
        get('SELECT id FROM regions WHERE phase <= ? ORDER BY RANDOM() LIMIT 1', phase()).id;
    }
    const now = Date.now();
    const r = run(`INSERT INTO users(name, pass, color, bot, region_id, money, gold, energy, energy_at, created_at, last_seen)
                   VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    name, pass, COLORS[Math.floor(Math.random() * COLORS.length)], bot ? 1 : 0, rid,
    config.START_MONEY, config.START_GOLD, config.ENERGY_MAX, now, now, now);
    if (!quiet) event(null, '👋', `${name} dünyaya katıldı.`);
    return Number(r.lastInsertRowid);
  }

  const humans = () => get('SELECT COUNT(*) AS n FROM users WHERE bot = 0').n;

  function loadUser(id) {
    const u = get('SELECT * FROM users WHERE id = ?', id);
    if (!u) fail('Oyuncu bulunamadı', 404);
    return syncUser(u);
  }

  const notTraveling = (u) => { if (u.travel_until) fail('Yolculuktayken bunu yapamazsın.'); };
  const leaderStateOf = (userId) => get('SELECT * FROM states WHERE leader_id = ? AND alive = 1', userId);
  const residenceState = (u) => {
    const r = get('SELECT state_id FROM regions WHERE id = ?', u.region_id);
    return r?.state_id ? get('SELECT * FROM states WHERE id = ?', r.state_id) : null;
  };

  function me(u) {
    const region = get(`SELECT r.id, r.name, r.state_id, s.name AS state_name, s.color AS state_color
                        FROM regions r LEFT JOIN states s ON s.id = r.state_id WHERE r.id = ?`, u.region_id);
    const leader = leaderStateOf(u.id);
    const lvl = levelOf(u.xp);
    const max = energyMax(u);
    return {
      id: u.id, name: u.name, color: u.color,
      money: u.money, gold: u.gold,
      energy: u.energy, energyMax: max,
      nextEnergyAt: u.energy < max ? u.energy_at + config.ENERGY_REGEN_MS : null,
      str: u.str, edu: u.edu, endu: u.endu,
      xp: u.xp, level: lvl, levelXp: xpFor(lvl), nextLevelXp: xpFor(lvl + 1),
      totalDmg: u.total_dmg,
      region,
      leaderOf: leader ? { id: leader.id, name: leader.name } : null,
      training: u.train_until ? { stat: u.train_stat, until: u.train_until } : null,
      travel: u.travel_until ? { to: u.travel_to, until: u.travel_until, name: get('SELECT name FROM regions WHERE id = ?', u.travel_to).name } : null,
      trainCosts: Object.fromEntries(Object.keys(STATS).map((s) => [s, trainCost(u, s)])),
      config: {
        drinkGold: config.ENERGY_DRINK_GOLD, drinkAmount: config.ENERGY_DRINK_AMOUNT,
        factoryMoney: config.FACTORY_BUILD_MONEY, factoryGold: config.FACTORY_BUILD_GOLD,
        foundMoney: config.FOUND_STATE_MONEY, foundGold: config.FOUND_STATE_GOLD,
        revoMoney: config.REVOLUTION_MONEY, revoGold: config.REVOLUTION_GOLD,
        warMoney: config.WAR_COST_MONEY, warOil: config.WAR_COST_OIL,
        fightMoney: config.FIGHT_MONEY_PER_ENERGY,
      },
      serverTime: Date.now(),
    };
  }

  // ---------- Dünya / bölgeler ----------
  function world() {
    // Sınırların çizimi istemcide (data/world.json); burada sadece değişen bilgiler var.
    const pops = new Map(all('SELECT region_id, COUNT(*) AS n FROM users GROUP BY region_id').map((x) => [x.region_id, x.n]));
    const regions = all('SELECT id, state_id, defense FROM regions').map((r) => [r.id, r.state_id, r.defense, pops.get(r.id) || 0]);
    const states = all(`SELECT s.id, s.name, s.color, s.capital_id, s.leader_id, u.name AS leader_name,
                          (SELECT COUNT(*) FROM regions r WHERE r.state_id = s.id) AS regions
                        FROM states s LEFT JOIN users u ON u.id = s.leader_id WHERE s.alive = 1`);
    const wars = all(`SELECT id, kind, region_id, attacker_id, defender_id, atk, def, ends_at FROM wars WHERE status = 'active'`);
    const players = humans();
    const p = phase();
    const byLevel = config.PHASE_MODE === 'level';
    return {
      regions, states, wars, online: rt.onlineCount(), players, serverTime: Date.now(),
      phase: p, phaseName: PHASES[p],
      nextPhase: PHASES[p + 1] ? { name: PHASES[p + 1], players: config.PHASE_PLAYERS[p], level: byLevel ? config.PHASE_LEVELS[p] : null } : null,
    };
  }

  function region(id, u) {
    const r = get(`SELECT r.*, s.name AS state_name, s.color AS state_color, s.tax, s.leader_id
                   FROM regions r LEFT JOIN states s ON s.id = r.state_id WHERE r.id = ?`, id);
    if (!r) fail('Bölge bulunamadı', 404);
    r.terrain_name = TERRAIN[r.terrain];
    r.locked = !isOpen(id);
    r.pop = get('SELECT COUNT(*) AS n FROM users WHERE region_id = ?', id).n;
    r.factories = all(`SELECT f.*, u.name AS owner_name FROM factories f LEFT JOIN users u ON u.id = f.owner_id
                       WHERE f.region_id = ? ORDER BY f.level DESC, f.id`, id);
    r.neighbors = neighborIds(id).map((n) => get(`SELECT r.id, r.name, r.state_id, s.color FROM regions r
                                                   LEFT JOIN states s ON s.id = r.state_id WHERE r.id = ?`, n));
    r.war = get(`SELECT id, kind, ends_at, atk, def FROM wars WHERE region_id = ? AND status = 'active'`, id) || null;
    const t = travelInfo(u.region_id, id);
    r.distance = t.km;
    r.travelCost = t.cost;
    r.travelMs = t.ms;
    const leader = leaderStateOf(u.id);
    r.canDeclareWar = !!(leader && !r.locked && r.state_id !== leader.id && !r.war &&
      r.neighbors.some((n) => n.state_id === leader.id));
    r.isHere = u.region_id === id;
    return r;
  }

  // ---------- Ekonomi ----------
  function work(u, { factoryId, energy }) {
    notTraveling(u);
    const f = get('SELECT * FROM factories WHERE id = ?', int(factoryId, 'fabrika', 1, 1e9));
    if (!f) fail('Fabrika bulunamadı', 404);
    if (f.region_id !== u.region_id) fail('Sadece bulunduğun bölgedeki fabrikalarda çalışabilirsin.');
    const E = int(energy, 'enerji', 1, 100000);
    if (E > u.energy) fail('Yeterli enerjin yok.');
    const reg = get('SELECT * FROM regions WHERE id = ?', f.region_id);
    const st = reg.state_id ? get('SELECT * FROM states WHERE id = ?', reg.state_id) : null;

    const base = E * config.WORK_MONEY_PER_ENERGY * (1 + (f.level - 1) * 0.25) * (1 + u.edu / 150);
    const wage = (base * f.wage) / 100;
    const tax = st ? (wage * st.tax) / 100 : 0;
    const earned = Math.floor(wage - tax);
    const richness = reg[FACTORY[f.type].res];
    const produced = Math.floor((E * richness * f.level) / 25);
    let goldEarned = 0;
    if (f.type === 'gold') {
      const g = (E * richness) / 1500;
      goldEarned = Math.floor(g) + (Math.random() < g % 1 ? 1 : 0);
    }
    const xp = Math.ceil(E / 10);

    return tx(() => {
      u.energy -= E;
      u.money += earned;
      u.gold += goldEarned;
      u.xp += xp;
      saveUser(u);
      if (f.owner_id) {
        const ownerCut = Math.floor(base - wage);
        run('UPDATE users SET money = money + ? WHERE id = ?', ownerCut, f.owner_id);
      }
      if (st) {
        run(`UPDATE states SET money = money + ?, ${FACTORY[f.type].res} = ${FACTORY[f.type].res} + ? WHERE id = ?`,
          Math.floor(tax), produced, st.id);
      }
      return { earned, gold: goldEarned, tax: Math.floor(tax), produced, resource: f.type, xp };
    });
  }

  function trainCost(u, stat) {
    const v = u[stat];
    return { money: 500 + v * 150, gold: Math.floor(v / 10) + 1, ms: config.sec(20 + v * 12) };
  }

  function train(u, { stat }) {
    if (!STATS[stat]) fail('Geçersiz özellik');
    if (u.train_until) fail('Zaten antrenmandasın.');
    if (u[stat] >= config.STAT_MAX) fail('Bu özellik zaten en üst seviyede.');
    const c = trainCost(u, stat);
    if (u.money < c.money || u.gold < c.gold) fail('Yeterli kaynağın yok.');
    u.money -= c.money;
    u.gold -= c.gold;
    u.train_stat = stat;
    u.train_until = Date.now() + c.ms;
    saveUser(u);
    return { until: u.train_until };
  }

  function energyDrink(u) {
    const max = energyMax(u);
    if (u.energy >= max) fail('Enerjin zaten dolu.');
    if (u.gold < config.ENERGY_DRINK_GOLD) fail('Yeterli altının yok.');
    u.gold -= config.ENERGY_DRINK_GOLD;
    u.energy = Math.min(max, u.energy + config.ENERGY_DRINK_AMOUNT);
    saveUser(u);
    return { energy: u.energy };
  }

  function travel(u, { regionId }) {
    notTraveling(u);
    const id = int(regionId, 'bölge', 1, 1e9);
    if (id === u.region_id) fail('Zaten buradasın.');
    if (!get('SELECT id FROM regions WHERE id = ?', id)) fail('Bölge bulunamadı', 404);
    if (!isOpen(id)) fail(lockedMsg);
    const t = travelInfo(u.region_id, id);
    if (u.money < t.cost) fail('Yol parası yetmiyor.');
    u.money -= t.cost;
    u.travel_to = id;
    u.travel_until = Date.now() + t.ms;
    saveUser(u);
    return { until: u.travel_until };
  }

  function buildFactory(u, { type, name }) {
    notTraveling(u);
    if (!FACTORY[type]) fail('Geçersiz fabrika türü');
    const reg = get('SELECT * FROM regions WHERE id = ?', u.region_id);
    if (reg[FACTORY[type].res] <= 0) fail('Bu bölgede bu kaynak yok.');
    const owned = get('SELECT COUNT(*) AS n FROM factories WHERE owner_id = ?', u.id).n;
    if (owned >= 5) fail('En fazla 5 fabrikan olabilir.');
    if (u.money < config.FACTORY_BUILD_MONEY || u.gold < config.FACTORY_BUILD_GOLD) fail('Yeterli kaynağın yok.');
    const clean = String(name || '').trim().slice(0, 32) || `${u.name} ${FACTORY[type].name}`;
    return tx(() => {
      u.money -= config.FACTORY_BUILD_MONEY;
      u.gold -= config.FACTORY_BUILD_GOLD;
      saveUser(u);
      run('INSERT INTO factories(region_id, owner_id, type, name, level, wage, created_at) VALUES(?, ?, ?, ?, 1, 70, ?)',
        reg.id, u.id, type, clean, Date.now());
      event(u.id, '🏭', `${reg.name} bölgesinde "${clean}" kuruldu.`);
      return { ok: true };
    });
  }

  function upgradeFactory(u, { id }) {
    const f = get('SELECT f.*, r.state_id FROM factories f JOIN regions r ON r.id = f.region_id WHERE f.id = ?', int(id, 'fabrika', 1, 1e9));
    if (!f) fail('Fabrika bulunamadı', 404);
    if (f.level >= config.FACTORY_MAX_LEVEL) fail('Fabrika en üst seviyede.');
    const money = 10000 * f.level;
    return tx(() => {
      if (f.owner_id) {
        if (f.owner_id !== u.id) fail('Bu fabrika senin değil.', 403);
        const gold = 10 * f.level;
        if (u.money < money || u.gold < gold) fail('Yeterli kaynağın yok.');
        u.money -= money;
        u.gold -= gold;
        saveUser(u);
      } else {
        const st = leaderStateOf(u.id);
        if (!st || st.id !== f.state_id) fail('Devlet fabrikalarını sadece lider geliştirebilir.', 403);
        const ore = 100 * f.level;
        if (st.money < money || st.ore < ore) fail('Devlet bütçesi yetersiz.');
        run('UPDATE states SET money = money - ?, ore = ore - ? WHERE id = ?', money, ore, st.id);
      }
      run('UPDATE factories SET level = level + 1 WHERE id = ?', f.id);
      return { level: f.level + 1 };
    });
  }

  function setWage(u, { id, wage }) {
    const f = get('SELECT * FROM factories WHERE id = ?', int(id, 'fabrika', 1, 1e9));
    if (!f || f.owner_id !== u.id) fail('Bu fabrika senin değil.', 403);
    run('UPDATE factories SET wage = ? WHERE id = ?', int(wage, 'maaş', 10, 100), f.id);
    return { ok: true };
  }

  // ---------- Savaş ----------
  function wars() {
    const q = `SELECT w.*, r.name AS region_name, a.name AS attacker_name, a.color AS attacker_color,
                 d.name AS defender_name, d.color AS defender_color, i.name AS initiator_name
               FROM wars w JOIN regions r ON r.id = w.region_id
               LEFT JOIN states a ON a.id = w.attacker_id LEFT JOIN states d ON d.id = w.defender_id
               LEFT JOIN users i ON i.id = w.initiator_id`;
    return {
      active: all(`${q} WHERE w.status = 'active' ORDER BY w.ends_at`),
      recent: all(`${q} WHERE w.status <> 'active' ORDER BY w.ends_at DESC LIMIT 15`),
    };
  }

  function war(id) {
    const w = wars().active.concat(wars().recent).find((x) => x.id === id) ||
      get(`SELECT w.*, r.name AS region_name FROM wars w JOIN regions r ON r.id = w.region_id WHERE w.id = ?`, id);
    if (!w) fail('Savaş bulunamadı', 404);
    w.top = {
      atk: all(`SELECT u.name, u.color, d.dmg FROM war_damage d JOIN users u ON u.id = d.user_id
                WHERE d.war_id = ? AND d.side = 'atk' ORDER BY d.dmg DESC LIMIT 10`, id),
      def: all(`SELECT u.name, u.color, d.dmg FROM war_damage d JOIN users u ON u.id = d.user_id
                WHERE d.war_id = ? AND d.side = 'def' ORDER BY d.dmg DESC LIMIT 10`, id),
    };
    return w;
  }

  function damagePerEnergy(u) {
    return (10 + u.str * 1.2 + u.edu * 0.3 + u.endu * 0.5) * (1 + (levelOf(u.xp) - 1) * 0.03);
  }

  function fight(u, { warId, side, energy }) {
    notTraveling(u);
    const w = get(`SELECT w.*, r.terrain FROM wars w JOIN regions r ON r.id = w.region_id WHERE w.id = ?`, int(warId, 'savaş', 1, 1e9));
    if (!w || w.status !== 'active' || Date.now() >= w.ends_at) fail('Bu savaş bitti.');
    if (side !== 'atk' && side !== 'def') fail('Taraf seçmelisin.');
    const E = int(energy, 'enerji', 1, 100000);
    if (E > u.energy) fail('Yeterli enerjin yok.');
    const cost = E * config.FIGHT_MONEY_PER_ENERGY;
    if (u.money < cost) fail(`Mühimmat için ${fmt(cost)} para gerekli.`);
    const front = u.region_id === w.region_id || neighborIds(w.region_id).includes(u.region_id) ? 1.2 : 1;
    const terrain = side === 'def' ? TERRAIN_DEF[w.terrain] : 1;
    const dmg = Math.round(E * damagePerEnergy(u) * front * terrain * rand(0.9, 1.1));
    return tx(() => {
      u.energy -= E;
      u.money -= cost;
      u.xp += Math.ceil(E / 5);
      u.total_dmg += dmg;
      saveUser(u);
      run(`UPDATE wars SET ${side} = ${side} + ? WHERE id = ?`, dmg, w.id);
      run(`INSERT INTO war_damage(war_id, user_id, side, dmg) VALUES(?, ?, ?, ?)
           ON CONFLICT(war_id, user_id, side) DO UPDATE SET dmg = dmg + excluded.dmg`, w.id, u.id, side, dmg);
      const nw = get('SELECT id, atk, def FROM wars WHERE id = ?', w.id);
      rt.broadcast('war', nw);
      return { dmg, front: front > 1, war: nw };
    });
  }

  function startWar({ kind, attackerId, region, initiatorId }) {
    const now = Date.now();
    const tdef = TERRAIN_DEF[region.terrain];
    const def = Math.round(kind === 'war' ? region.defense * 15000 * tdef : region.defense * 8000 + 5000);
    const r = run(`INSERT INTO wars(kind, attacker_id, defender_id, region_id, initiator_id, atk, def, started_at, ends_at)
                   VALUES(?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    kind, attackerId, region.state_id, region.id, initiatorId, def, now, now + config.WAR_MS);
    rt.broadcast('map', { reason: 'war' });
    return Number(r.lastInsertRowid);
  }

  function declareWar(u, { regionId }) {
    const st = leaderStateOf(u.id);
    if (!st) fail('Sadece devlet lideri savaş ilan edebilir.', 403);
    return tx(() => declareWarFor(st, int(regionId, 'bölge', 1, 1e9), u));
  }

  function declareWarFor(st, regionId, u) {
    const reg = get('SELECT * FROM regions WHERE id = ?', regionId);
    if (!reg) fail('Bölge bulunamadı', 404);
    if (reg.state_id === st.id) fail('Kendi bölgene saldıramazsın.');
    if (!isOpen(reg.id)) fail(lockedMsg);
    if (get(`SELECT id FROM wars WHERE region_id = ? AND status = 'active'`, reg.id)) fail('Bu bölgede zaten savaş var.');
    const mine = new Set(all('SELECT id FROM regions WHERE state_id = ?', st.id).map((r) => r.id));
    if (!neighborIds(reg.id).some((n) => mine.has(n))) fail('Sadece sınır komşusu bölgelere saldırabilirsin.');
    const active = get(`SELECT COUNT(*) AS n FROM wars WHERE attacker_id = ? AND status = 'active'`, st.id).n;
    if (active >= config.MAX_WARS_PER_STATE) fail(`Aynı anda en fazla ${config.MAX_WARS_PER_STATE} saldırı yapılabilir.`);
    if (st.money < config.WAR_COST_MONEY || st.oil < config.WAR_COST_OIL) fail('Devlet bütçesi savaş için yetersiz.');
    run('UPDATE states SET money = money - ?, oil = oil - ? WHERE id = ?', config.WAR_COST_MONEY, config.WAR_COST_OIL, st.id);
    const id = startWar({ kind: 'war', attackerId: st.id, region: reg, initiatorId: u?.id ?? null });
    const def = reg.state_id ? get('SELECT name FROM states WHERE id = ?', reg.state_id).name : 'bağımsız bölge';
    event(null, '⚔️', `${st.name}, ${reg.name} (${def}) bölgesine savaş açtı!`);
    return { warId: id };
  }

  function revolution(u) {
    notTraveling(u);
    const reg = get('SELECT * FROM regions WHERE id = ?', u.region_id);
    if (!reg.state_id) fail('Bağımsız bölgede devrim olmaz; devlet kurabilirsin.');
    const st = get('SELECT * FROM states WHERE id = ?', reg.state_id);
    if (st.leader_id === u.id) fail('Kendi devletine karşı devrim yapamazsın.');
    if (levelOf(u.xp) < 3) fail('Devrim başlatmak için en az 3. seviye olmalısın.');
    if (get(`SELECT id FROM wars WHERE region_id = ? AND status = 'active'`, reg.id)) fail('Bu bölgede zaten bir çatışma var.');
    if (u.money < config.REVOLUTION_MONEY || u.gold < config.REVOLUTION_GOLD) fail('Yeterli kaynağın yok.');
    return tx(() => {
      u.money -= config.REVOLUTION_MONEY;
      u.gold -= config.REVOLUTION_GOLD;
      saveUser(u);
      const id = startWar({ kind: 'revolution', attackerId: null, region: reg, initiatorId: u.id });
      event(null, '🔥', `${u.name}, ${reg.name} bölgesinde ${st.name} yönetimine karşı devrim başlattı!`);
      return { warId: id };
    });
  }

  function transferRegion(reg, newStateId) {
    const old = reg.state_id;
    run('UPDATE regions SET state_id = ? WHERE id = ?', newStateId, reg.id);
    const ns = get('SELECT * FROM states WHERE id = ?', newStateId);
    if (!ns.capital_id) run('UPDATE states SET capital_id = ? WHERE id = ?', reg.id, ns.id);
    if (old) {
      const os = get('SELECT * FROM states WHERE id = ?', old);
      const left = all('SELECT id FROM regions WHERE state_id = ?', old);
      if (!left.length) {
        run('UPDATE states SET alive = 0, leader_id = NULL, capital_id = NULL WHERE id = ?', old);
        run(`UPDATE wars SET status = 'cancelled', winner = 'def' WHERE attacker_id = ? AND status = 'active'`, old);
        run('DELETE FROM candidates WHERE state_id = ?', old);
        run('DELETE FROM votes WHERE state_id = ?', old);
        event(null, '🏳️', `${os.name} tarih sahnesinden silindi.`);
      } else if (os.capital_id === reg.id) {
        run('UPDATE states SET capital_id = ? WHERE id = ?', left[0].id, old);
      }
    }
  }

  const PALETTE = ['#e5484d', '#3e8ef7', '#30a46c', '#f76b15', '#8e4ec6', '#12a594', '#d6409f', '#ffc53d', '#0090ff', '#6e56cf', '#46a758', '#e54666', '#ad7f58', '#00a2c7'];

  function createState(name, leaderId, reg) {
    let n = name;
    for (let i = 2; get('SELECT id FROM states WHERE name = ?', n); i++) n = `${name} ${i}`;
    const used = new Set(all('SELECT color FROM states WHERE alive = 1').map((s) => s.color));
    const color = PALETTE.find((c) => !used.has(c)) || `hsl(${Math.floor(Math.random() * 360)} 70% 55%)`;
    const now = Date.now();
    const r = run(`INSERT INTO states(name, color, leader_id, capital_id, tax, money, gold, oil, ore, election_at, created_at)
                   VALUES(?, ?, ?, NULL, 10, 5000, 0, 200, 200, ?, ?)`, n, color, leaderId, now + config.ELECTION_MS, now);
    const id = Number(r.lastInsertRowid);
    transferRegion(reg, id);
    return { id, name: n };
  }

  function endWar(w) {
    const winner = w.atk > w.def ? 'atk' : 'def';
    run(`UPDATE wars SET status = 'done', winner = ? WHERE id = ?`, winner, w.id);
    const reg = get('SELECT * FROM regions WHERE id = ?', w.region_id);
    const atkName = w.kind === 'revolution' ? 'Devrimciler' : get('SELECT name FROM states WHERE id = ?', w.attacker_id)?.name;
    if (winner === 'atk') {
      if (w.kind === 'war') {
        transferRegion(reg, w.attacker_id);
        event(null, '🏴', `${atkName}, ${reg.name} bölgesini fethetti! (${fmt(w.atk)} / ${fmt(w.def)})`);
      } else {
        const st = get('SELECT * FROM states WHERE id = ?', reg.state_id);
        const leader = get('SELECT name FROM users WHERE id = ?', w.initiator_id);
        const count = get('SELECT COUNT(*) AS n FROM regions WHERE state_id = ?', reg.state_id).n;
        if (count === 1) {
          run('UPDATE states SET leader_id = ? WHERE id = ?', w.initiator_id, st.id);
          event(null, '🔥', `Devrim başarılı! ${leader.name}, ${st.name} yönetimini ele geçirdi.`);
        } else {
          run('UPDATE states SET leader_id = NULL WHERE leader_id = ?', w.initiator_id);
          const ns = createState(`${reg.name} Cumhuriyeti`, w.initiator_id, reg);
          event(null, '🔥', `Devrim başarılı! ${reg.name}, ${st.name} yönetiminden ayrıldı ve ${ns.name} kuruldu.`);
        }
      }
    } else {
      event(null, '🛡️', `${reg.name} savunması başarılı! ${atkName} geri püskürtüldü.`);
    }
    for (const d of all('SELECT DISTINCT user_id FROM war_damage WHERE war_id = ?', w.id)) {
      const side = get('SELECT side FROM war_damage WHERE war_id = ? AND user_id = ? ORDER BY dmg DESC', w.id, d.user_id).side;
      event(d.user_id, side === winner ? '🏆' : '💀', `${reg.name} savaşı bitti: ${side === winner ? 'kazandın' : 'kaybettin'}.`);
    }
    rt.broadcast('map', { reason: 'war-end' });
  }

  // ---------- Siyaset ----------
  function stateInfo(id, u) {
    const s = get(`SELECT s.*, u.name AS leader_name, c.name AS capital_name FROM states s
                   LEFT JOIN users u ON u.id = s.leader_id LEFT JOIN regions c ON c.id = s.capital_id WHERE s.id = ?`, id);
    if (!s) fail('Devlet bulunamadı', 404);
    s.regions = all('SELECT id, name, terrain, defense, gold, oil, ore FROM regions WHERE state_id = ? ORDER BY name', id);
    s.residents = get('SELECT COUNT(*) AS n FROM users u JOIN regions r ON r.id = u.region_id WHERE r.state_id = ?', id).n;
    s.candidates = all(`SELECT c.user_id, c.votes, u.name, u.color, u.xp FROM candidates c JOIN users u ON u.id = c.user_id
                        WHERE c.state_id = ? ORDER BY c.votes DESC, c.created_at`, id).map((c) => ({ ...c, level: levelOf(c.xp) }));
    s.myVote = get('SELECT candidate_id FROM votes WHERE state_id = ? AND voter_id = ?', id, u.id)?.candidate_id ?? null;
    const myReg = get('SELECT state_id FROM regions WHERE id = ?', u.region_id);
    s.isResident = myReg.state_id === id;
    s.isLeader = s.leader_id === u.id;
    s.wars = all(`SELECT w.id, w.kind, w.atk, w.def, w.ends_at, w.attacker_id, r.name AS region_name FROM wars w
                  JOIN regions r ON r.id = w.region_id WHERE w.status = 'active' AND (w.attacker_id = ? OR w.defender_id = ?)`, id, id);
    s.targets = s.isLeader
      ? [...new Set(s.regions.flatMap((r) => neighborIds(r.id)))]
        .map((rid) => get(`SELECT r.id, r.name, r.defense, r.state_id, s.name AS state_name, s.color FROM regions r
                           LEFT JOIN states s ON s.id = r.state_id WHERE r.id = ?`, rid))
        .filter((r) => r.state_id !== id && isOpen(r.id))
      : [];
    return s;
  }

  function listStates() {
    return all(`SELECT s.id, s.name, s.color, u.name AS leader_name, s.money,
                  (SELECT COUNT(*) FROM regions r WHERE r.state_id = s.id) AS regions,
                  (SELECT COUNT(*) FROM users x JOIN regions r ON r.id = x.region_id WHERE r.state_id = s.id) AS residents
                FROM states s LEFT JOIN users u ON u.id = s.leader_id WHERE s.alive = 1 ORDER BY regions DESC, s.name`);
  }

  function foundState(u, { name }) {
    notTraveling(u);
    const clean = String(name || '').trim().replace(/\s+/g, ' ');
    if (clean.length < 3 || clean.length > 28) fail('Devlet adı 3-28 karakter olmalı.');
    const reg = get('SELECT * FROM regions WHERE id = ?', u.region_id);
    if (reg.state_id) fail('Sadece bağımsız bir bölgede devlet kurabilirsin.');
    if (get(`SELECT id FROM wars WHERE region_id = ? AND status = 'active'`, reg.id)) fail('Bu bölge şu an savaşta.');
    if (leaderStateOf(u.id)) fail('Zaten bir devletin liderisin.');
    if (get('SELECT id FROM states WHERE name = ?', clean)) fail('Bu isimde bir devlet var.');
    if (u.money < config.FOUND_STATE_MONEY || u.gold < config.FOUND_STATE_GOLD) fail('Yeterli kaynağın yok.');
    return tx(() => {
      u.money -= config.FOUND_STATE_MONEY;
      u.gold -= config.FOUND_STATE_GOLD;
      saveUser(u);
      const s = createState(clean, u.id, reg);
      event(null, '👑', `${u.name}, ${reg.name} bölgesinde ${s.name} devletini kurdu!`);
      rt.broadcast('map', { reason: 'state' });
      return { stateId: s.id };
    });
  }

  function setTax(u, { tax }) {
    const st = leaderStateOf(u.id);
    if (!st) fail('Sadece lider vergi belirleyebilir.', 403);
    run('UPDATE states SET tax = ? WHERE id = ?', int(tax, 'vergi', 0, 50), st.id);
    return { ok: true };
  }

  function upgradeDefense(u, { regionId }) {
    const st = leaderStateOf(u.id);
    if (!st) fail('Sadece lider savunma kurabilir.', 403);
    const reg = get('SELECT * FROM regions WHERE id = ? AND state_id = ?', int(regionId, 'bölge', 1, 1e9), st.id);
    if (!reg) fail('Bu bölge senin devletine ait değil.');
    if (reg.defense >= config.DEFENSE_MAX) fail('Savunma en üst seviyede.');
    const money = 5000 * reg.defense, ore = 100 * reg.defense;
    if (st.money < money || st.ore < ore) fail(`Gerekli: ${fmt(money)} para, ${fmt(ore)} demir.`);
    run('UPDATE states SET money = money - ?, ore = ore - ? WHERE id = ?', money, ore, st.id);
    run('UPDATE regions SET defense = defense + 1 WHERE id = ?', reg.id);
    return { defense: reg.defense + 1 };
  }

  function runForElection(u) {
    const st = residenceState(u);
    if (!st) fail('Bağımsız bölgede seçim yok.');
    if (levelOf(u.xp) < 2) fail('Aday olmak için en az 2. seviye olmalısın.');
    const other = leaderStateOf(u.id);
    if (other && other.id !== st.id) fail('Başka bir devletin liderisin.');
    if (get('SELECT 1 FROM candidates WHERE state_id = ? AND user_id = ?', st.id, u.id)) fail('Zaten adaysın.');
    run('INSERT INTO candidates(state_id, user_id, votes, created_at) VALUES(?, ?, 0, ?)', st.id, u.id, Date.now());
    return { ok: true };
  }

  function vote(u, { candidateId }) {
    const st = residenceState(u);
    if (!st) fail('Bağımsız bölgede seçim yok.');
    const cid = int(candidateId, 'aday', 1, 1e9);
    if (!get('SELECT 1 FROM candidates WHERE state_id = ? AND user_id = ?', st.id, cid)) fail('Aday bulunamadı.');
    if (get('SELECT 1 FROM votes WHERE state_id = ? AND voter_id = ?', st.id, u.id)) fail('Bu seçimde zaten oy kullandın.');
    return tx(() => {
      run('INSERT INTO votes(state_id, voter_id, candidate_id) VALUES(?, ?, ?)', st.id, u.id, cid);
      run('UPDATE candidates SET votes = votes + 1 WHERE state_id = ? AND user_id = ?', st.id, cid);
      return { ok: true };
    });
  }

  function runElection(st) {
    const win = get(`SELECT c.user_id, c.votes, u.name FROM candidates c JOIN users u ON u.id = c.user_id
                     WHERE c.state_id = ? ORDER BY c.votes DESC, c.created_at LIMIT 1`, st.id);
    const other = win && leaderStateOf(win.user_id);
    if (win && (!other || other.id === st.id)) {
      run('UPDATE states SET leader_id = ? WHERE id = ?', win.user_id, st.id);
      event(null, '🗳️', `${st.name} seçimlerini ${win.name} kazandı (${win.votes} oy).`);
      event(win.user_id, '👑', `Artık ${st.name} lideri sensin!`);
    }
    run('DELETE FROM candidates WHERE state_id = ?', st.id);
    run('DELETE FROM votes WHERE state_id = ?', st.id);
    run('UPDATE states SET election_at = ? WHERE id = ?', Date.now() + config.ELECTION_MS, st.id);
  }

  // ---------- Sohbet ----------
  const lastMsg = new Map();
  function channelFor(u, channel) {
    if (channel === 'global') return 'global';
    if (channel === 'state') {
      const st = residenceState(u);
      if (!st) fail('Bağımsız bölgede devlet sohbeti yok.');
      return `state:${st.id}`;
    }
    fail('Geçersiz kanal');
  }
  function chatList(u, channel) {
    const ch = channelFor(u, channel);
    return all(`SELECT m.id, m.text, m.created_at, u.name, u.color, m.user_id FROM messages m JOIN users u ON u.id = m.user_id
                WHERE m.channel = ? ORDER BY m.id DESC LIMIT 60`, ch).reverse();
  }
  function chatPost(u, { channel, text }) {
    const ch = channelFor(u, channel);
    const t = String(text || '').trim().slice(0, 300);
    if (!t) fail('Mesaj boş.');
    const now = Date.now();
    if (now - (lastMsg.get(u.id) || 0) < 1500) fail('Biraz yavaş :)');
    lastMsg.set(u.id, now);
    const r = run('INSERT INTO messages(channel, user_id, text, created_at) VALUES(?, ?, ?, ?)', ch, u.id, t, now);
    const msg = { id: Number(r.lastInsertRowid), text: t, created_at: now, name: u.name, color: u.color, user_id: u.id, channel: ch };
    if (ch === 'global') rt.broadcast('chat', msg);
    else {
      const sid = Number(ch.split(':')[1]);
      rt.broadcast('chat', msg, (uid) => get('SELECT r.state_id FROM users u JOIN regions r ON r.id = u.region_id WHERE u.id = ?', uid)?.state_id === sid);
    }
    return msg;
  }

  // ---------- Sıralama & haberler ----------
  function ranking(by) {
    const order = { level: 'xp', dmg: 'total_dmg', money: 'money' }[by] || 'xp';
    return all(`SELECT u.id, u.name, u.color, u.xp, u.total_dmg, u.money, r.name AS region_name, s.color AS state_color
                FROM users u JOIN regions r ON r.id = u.region_id LEFT JOIN states s ON s.id = r.state_id
                ORDER BY u.${order} DESC LIMIT 50`).map((x) => ({ ...x, level: levelOf(x.xp) }));
  }

  function events(u) {
    return all(`SELECT id, icon, text, created_at, user_id IS NOT NULL AS personal FROM events
                WHERE user_id IS NULL OR user_id = ? ORDER BY id DESC LIMIT 50`, u.id);
  }

  function profile(id) {
    const u = get(`SELECT u.id, u.name, u.color, u.xp, u.str, u.edu, u.endu, u.total_dmg, u.created_at, u.last_seen,
                     r.name AS region_name, s.name AS state_name, s.color AS state_color
                   FROM users u JOIN regions r ON r.id = u.region_id LEFT JOIN states s ON s.id = r.state_id WHERE u.id = ?`, id);
    if (!u) fail('Oyuncu bulunamadı', 404);
    u.level = levelOf(u.xp);
    u.leaderOf = leaderStateOf(id)?.name || null;
    u.factories = all('SELECT f.name, f.type, f.level, r.name AS region_name FROM factories f JOIN regions r ON r.id = f.region_id WHERE owner_id = ?', id);
    return u;
  }

  function openPhase(p) {
    meta('phase', p);
    event(null, '🗺️', `Yeni topraklar keşfedildi: ${PHASES[p]} artık oynanabilir!`);
    rt.broadcast('map', { reason: 'phase' });
  }

  // ---------- Zamanlayıcı ----------
  let lastIncome = Date.now();
  let lastAiWar = Date.now();
  function tick() {
    const now = Date.now();
    tx(() => {
      // Savaş alanı: garnizon ve yapay zekâ orduları
      const active = all(`SELECT w.*, r.defense, a.leader_id AS atk_leader FROM wars w JOIN regions r ON r.id = w.region_id
                          LEFT JOIN states a ON a.id = w.attacker_id WHERE w.status = 'active'`);
      for (const w of active) {
        if (now >= w.ends_at) {
          endWar(get('SELECT * FROM wars WHERE id = ?', w.id));
          continue;
        }
        if (!config.AI_ENABLED) continue;
        const s = config.SPEED * (config.TICK_MS / 5000);
        const def = Math.round(rand(0, 120) * Math.sqrt(w.defense) * s);
        const atk = w.kind === 'war' && !w.atk_leader ? Math.round(rand(0, 250) * s) : 0;
        run('UPDATE wars SET atk = atk + ?, def = def + ? WHERE id = ?', atk, def, w.id);
        rt.broadcast('war', { id: w.id, atk: w.atk + atk, def: w.def + def });
      }

      // Yeni toprakların açılması
      const p = phase();
      if (PHASES[p + 1]) {
        const ready = config.PHASE_MODE === 'level'
          ? levelOf(get('SELECT COALESCE(MAX(xp), 0) AS x FROM users WHERE bot = 0').x) >= config.PHASE_LEVELS[p]
          : humans() >= config.PHASE_PLAYERS[p];
        if (ready) openPhase(p + 1);
      }

      // Seçimler
      for (const st of all('SELECT * FROM states WHERE alive = 1 AND election_at <= ?', now)) runElection(st);

      // Pasif devlet geliri
      if (now - lastIncome >= config.PASSIVE_INCOME_EVERY_MS) {
        lastIncome = now;
        run(`UPDATE states SET
               money = money + 150 * (SELECT COUNT(*) FROM regions r WHERE r.state_id = states.id),
               gold = gold + (SELECT COALESCE(SUM(r.gold), 0) / 40 FROM regions r WHERE r.state_id = states.id),
               oil = oil + (SELECT COALESCE(SUM(r.oil), 0) / 8 FROM regions r WHERE r.state_id = states.id),
               ore = ore + (SELECT COALESCE(SUM(r.ore), 0) / 8 FROM regions r WHERE r.state_id = states.id)
             WHERE alive = 1 AND EXISTS (SELECT 1 FROM regions r WHERE r.state_id = states.id AND r.phase <= ?)`, phase());
      }

      // Yapay zekâ devletleri savaş ilan eder
      if (config.AI_ENABLED && now - lastAiWar >= config.AI_WAR_EVERY_MS) {
        lastAiWar = now;
        const ai = all(`SELECT * FROM states WHERE alive = 1 AND leader_id IS NULL AND money >= ? AND oil >= ?
                        AND EXISTS (SELECT 1 FROM regions r WHERE r.state_id = states.id AND r.phase <= ?)
                        AND (SELECT COUNT(*) FROM wars w WHERE w.attacker_id = states.id AND w.status = 'active') = 0`,
        config.WAR_COST_MONEY, config.WAR_COST_OIL, phase());
        if (ai.length && Math.random() < 0.6) {
          const st = ai[Math.floor(Math.random() * ai.length)];
          const mine = all('SELECT id FROM regions WHERE state_id = ?', st.id).map((r) => r.id);
          const targets = [...new Set(mine.flatMap(neighborIds))].filter((id) =>
            !mine.includes(id) && isOpen(id) && !get(`SELECT id FROM wars WHERE region_id = ? AND status = 'active'`, id));
          if (targets.length) {
            try { declareWarFor(st, targets[Math.floor(Math.random() * targets.length)], null); } catch { /* yoksay */ }
          }
        }
      }
    });
  }

  return {
    GameError, createUser, loadUser, me, world, region, work, train, energyDrink, travel, buildFactory, upgradeFactory, setWage,
    wars, war, fight, declareWar, revolution, stateInfo, listStates, foundState, setTax, upgradeDefense, runForElection, vote,
    chatList, chatPost, ranking, events, profile, tick, event, levelOf, openPhase, saveUser, energyMax,
  };
}
