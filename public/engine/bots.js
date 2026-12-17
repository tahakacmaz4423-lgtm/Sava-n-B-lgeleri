// Bot oyuncular: dünya boş görünmesin diye çalışır, savaşır, seçime girer, oy verir, sohbet eder.
// Tek oyunculu sürümde açık; sunucuda BOTS ortam değişkeniyle açılabilir.
const NAMES_TR = ['Bozkurt58', 'KaraMehmet', 'Atabey', 'Kaptan34', 'Yıldırım', 'TopragınOğlu', 'Deniz_K', 'Akıncı',
  'SultanAlp', 'Mavi_Gök', 'Efe_Zeybek', 'Kartal06', 'Anadolu', 'Tunç', 'Çelik_Bilek', 'Asena'];
const NAMES_X = ['Nikos_GR', 'Ivan_RO', 'Dimitar', 'Ahmad_SY', 'Darius', 'Arman_AM', 'Levan_GE', 'Aziz_AZ', 'Marko_RS',
  'Petar', 'Yusuf_IQ', 'Karim', 'Andrei', 'Elena_K', 'Rami', 'Dritan'];
const LINES = ['Selam millet!', 'Kim aday oluyor bu seçimde?', 'Sınırda savaş var, herkes katılsın!', 'Vergi çok yüksek bence.',
  'Yeni fabrika kurdum, işçi arıyorum 🏭', 'Bu gece büyük saldırı var ⚔️', 'İyi oyunlar herkese', 'Petrol bizde, altın sizde 😄',
  'Savunmaya yatırım şart.', 'Devrim kapıda… 🔥', 'Antrenmandan yeni çıktım 💪', 'Barış istiyoruz 🕊️', 'Haritanın yarısı bizim olacak!',
  'Liderimiz uyuyor mu?', 'Enerji bitti, yarın görüşürüz'];

export function createBots({ db, config, world, game }) {
  const { get, all, meta } = db;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const safe = (fn) => { try { return fn(); } catch { return null; } };

  function ensure(count = config.BOTS) {
    if (!count || meta('bots_created')) return;
    const open = all('SELECT id, a3 FROM regions WHERE phase <= ?', world.phase());
    const tr = open.filter((r) => r.a3 === 'TUR');
    const other = open.filter((r) => r.a3 !== 'TUR');
    const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);
    const tr_ = shuffle(NAMES_TR), x_ = shuffle(NAMES_X);
    for (let i = 0; i < count; i++) {
      const turkish = i % 2 === 0;
      const list = turkish ? tr_ : x_;
      const name = list[Math.floor(i / 2) % list.length];
      const n = get('SELECT id FROM users WHERE name = ?', name) ? `${name}${i}` : name;
      const id = safe(() => game.createUser({ name: n, regionId: pick(turkish ? tr : other).id, bot: true, quiet: true }));
      if (!id) continue;
      // Biraz deneyimli başlasınlar
      const xp = Math.floor(Math.random() * 900);
      db.run('UPDATE users SET xp = ?, str = ?, edu = ?, endu = ?, money = money + ?, gold = gold + ? WHERE id = ?',
        xp, 5 + Math.floor(Math.random() * 25), 5 + Math.floor(Math.random() * 25), 5 + Math.floor(Math.random() * 20),
        Math.floor(Math.random() * 30000), Math.floor(Math.random() * 60), id);
    }
    meta('bots_created', 1);
  }

  function actOne(id) {
    const u = safe(() => game.loadUser(id));
    if (!u) return;
    const myState = get('SELECT state_id FROM regions WHERE id = ?', u.region_id)?.state_id;
    const wars = all(`SELECT id, attacker_id, defender_id FROM wars WHERE status = 'active'`);
    const r = Math.random();

    if (wars.length && u.energy >= 30 && r < 0.45) {
      const mine = wars.filter((w) => w.attacker_id === myState || w.defender_id === myState);
      const w = mine.length && Math.random() < 0.8 ? pick(mine) : pick(wars);
      const side = w.attacker_id === myState ? 'atk' : w.defender_id === myState ? 'def' : (Math.random() < 0.5 ? 'atk' : 'def');
      safe(() => game.fight(u, { warId: w.id, side, energy: Math.min(u.energy, 20 + Math.floor(Math.random() * 120)) }));
      return;
    }
    if (u.energy >= 40 && r < 0.8) {
      const f = get('SELECT id FROM factories WHERE region_id = ? ORDER BY RANDOM() LIMIT 1', u.region_id);
      if (f) safe(() => game.work(u, { factoryId: f.id, energy: Math.min(u.energy, 40 + Math.floor(Math.random() * 160)) }));
    }
    if (!u.train_until && Math.random() < 0.25) safe(() => game.train(u, { stat: pick(['str', 'edu', 'endu']) }));

    if (myState) {
      const cands = all('SELECT user_id FROM candidates WHERE state_id = ?', myState);
      if (cands.length < 2 && Math.random() < 0.04) safe(() => game.runForElection(u));
      if (cands.length && Math.random() < 0.15) safe(() => game.vote(u, { candidateId: pick(cands).user_id }));
    }

    // Bot lider: arada savunma yatırımı, nadiren savaş
    const lead = get('SELECT id FROM states WHERE leader_id = ? AND alive = 1', u.id);
    if (lead) {
      if (Math.random() < 0.05) {
        const reg = get('SELECT id FROM regions WHERE state_id = ? ORDER BY defense LIMIT 1', lead.id);
        if (reg) safe(() => game.upgradeDefense(u, { regionId: reg.id }));
      }
      if (Math.random() < 0.01) {
        const st = game.stateInfo(lead.id, u);
        if (st.targets.length) safe(() => game.declareWar(u, { regionId: pick(st.targets).id }));
      }
    }
  }

  const CHAT_MS = 45000 / Math.sqrt(config.SPEED);
  let lastChat = Date.now() - CHAT_MS * 0.7;
  function tick() {
    const bots = all('SELECT id FROM users WHERE bot = 1');
    if (!bots.length) return;
    const chance = Math.min(1, 0.12 * Math.sqrt(config.SPEED));
    for (const b of bots) if (Math.random() < chance) actOne(b.id);
    if (Date.now() - lastChat > CHAT_MS && Math.random() < 0.5) {
      lastChat = Date.now();
      const u = safe(() => game.loadUser(pick(bots).id));
      if (u) {
        const ch = Math.random() < 0.7 ? 'global' : 'state';
        safe(() => game.chatPost(u, { channel: ch, text: pick(LINES) }));
      }
    }
  }

  return { ensure, tick };
}
