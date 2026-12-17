// Ekranlar ve alt sayfalar
import {
  S, $, $$, GET, POST, act, ask, esc, fmt, short, dur, ago, avatar, toast, openSheet, closeSheet, on, emit, now, haptic, floatText,
} from './lib.js';

const RES = { gold: ['🪙', 'Altın'], oil: ['🛢️', 'Petrol'], ore: ['⛏️', 'Demir'] };
const FACT_ICON = { gold: '🪙', oil: '🛢️', ore: '⛏️' };
const STATS = { str: ['💪', 'Güç', 'Savaş hasarını artırır'], edu: ['🎓', 'Eğitim', 'İş gelirini artırır'], endu: ['🫀', 'Dayanıklılık', 'Maksimum enerjiyi artırır'] };
const PHASE_NAMES = { 1: 'Türkiye ve çevresi', 2: 'Avrupa, Rusya, Orta Doğu', 3: 'Asya, Afrika, Okyanusya', 4: 'Amerika' };

const stateTag = (name, color) => (name
  ? `<span class="tag"><span class="dot" style="background:${esc(color)}"></span>${esc(name)}</span>`
  : '<span class="tag"><span class="dot" style="background:#3a4256"></span>Bağımsız</span>');
const battleBar = (w) => {
  const total = Math.max(1, w.atk + w.def);
  return `<div class="battle" data-war="${w.id}">
    <div class="a" style="width:${((w.atk / total) * 100).toFixed(1)}%"></div><div class="d"></div>
    <span class="l">⚔️ ${short(w.atk)}</span><span class="r">${short(w.def)} 🛡️</span></div>`;
};
const updateBattle = (root, w) => {
  for (const el of $$(`.battle[data-war="${w.id}"]`, root)) {
    const total = Math.max(1, w.atk + w.def);
    el.querySelector('.a').style.width = `${((w.atk / total) * 100).toFixed(1)}%`;
    el.querySelector('.l').textContent = `⚔️ ${short(w.atk)}`;
    el.querySelector('.r').textContent = `${short(w.def)} 🛡️`;
  }
};
const sideNames = (w) => ({
  atk: w.kind === 'revolution' ? `Devrimciler${w.initiator_name ? ` (${esc(w.initiator_name)})` : ''}` : esc(w.attacker_name || '—'),
  def: esc(w.defender_name || 'Bağımsız halk'),
});

// =============== BÖLGE ===============
export async function regionSheet(id) {
  openSheet('<div class="skeleton"></div>');
  let r;
  try { r = await GET(`/region/${id}`); } catch (e) { toast(e.message, 'err'); closeSheet(); return; }
  const g = S.geo.byId.get(id);
  const resBars = Object.entries(RES).map(([k, [ic, n]]) => `
    <div class="res-bar"><span>${ic} ${n}</span><div class="bar"><div style="width:${r[k]}%"></div></div><b class="small">${r[k]}</b></div>`).join('');
  const fac = r.factories.length ? r.factories.map((f) => `
    <div class="item"><div style="font-size:22px">${FACT_ICON[f.type]}</div>
      <div class="grow"><div class="ellipsis" style="font-weight:650">${esc(f.name)}</div>
      <div class="small muted">Sv.${f.level} · maaş %${f.wage} · ${f.owner_name ? esc(f.owner_name) : 'Devlet'}</div></div></div>`).join('')
    : '<div class="empty small">Fabrika yok</div>';
  openSheet(`
    <div class="stack">
      <div class="row between" style="align-items:flex-start">
        <div class="grow"><h2 style="margin:0">${esc(r.name)}</h2>
          <div class="row wrap small" style="gap:6px;margin-top:6px">${stateTag(r.state_name, r.state_color)}
            <span class="tag">🏔️ ${esc(r.terrain_name)}</span><span class="tag">🛡️ Savunma ${r.defense}</span>
            ${r.isHere ? '<span class="tag" style="background:rgba(255,122,24,.25)">📍 Buradasın</span>' : ''}</div>
        </div>
      </div>
      ${r.locked ? `<div class="card">🔒 <b>Henüz keşfedilmedi.</b><div class="small muted">Bu bölge ${g?.phase}. fazda (${PHASE_NAMES[g?.phase] || ''}) açılacak. ${S.local ? 'Seviye atladıkça' : 'Oyuncu sayısı arttıkça'} yeni topraklar açılır.</div></div>` : ''}
      ${r.war ? `<div class="card glow"><div class="row between"><b><span class="live"></span> ${r.war.kind === 'revolution' ? 'Devrim' : 'Savaş'} sürüyor</b>
          <span class="small muted">⏱ <span data-until="${r.war.ends_at}"></span></span></div>
          <div style="margin:10px 0">${battleBar(r.war)}</div>
          <button class="btn primary block" data-act="war" data-id="${r.war.id}">Savaşa katıl</button></div>` : ''}
      <div class="kpis">
        <div class="kpi"><b>${fmt(r.pop)}</b><span>Nüfus</span></div>
        <div class="kpi"><b>${r.factories.length}</b><span>Fabrika</span></div>
        <div class="kpi"><b>${r.isHere ? '—' : `${fmt(r.distance)} km`}</b><span>Uzaklık</span></div>
      </div>
      <div class="card stack">${resBars}</div>
      <div class="row wrap">
        ${!r.isHere && !r.locked ? `<button class="btn blue grow" data-act="travel">🧭 Git · ${dur(r.travelMs)} · ${fmt(r.travelCost)}💵</button>` : ''}
        ${r.canDeclareWar ? '<button class="btn primary grow" data-act="declare">⚔️ Savaş ilan et</button>' : ''}
        ${r.state_id ? `<button class="btn ghost grow" data-act="state" data-id="${r.state_id}">🏛️ Devlet</button>` : ''}
        ${r.isHere ? '<button class="btn good grow" data-act="work">🏭 Çalış</button>' : ''}
      </div>
      <div class="card"><h3>Fabrikalar</h3><div class="list">${fac}</div></div>
    </div>`, (body) => {
    body.onclick = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const a = b.dataset.act;
      if (a === 'war') warSheet(Number(b.dataset.id));
      if (a === 'state') stateSheet(Number(b.dataset.id));
      if (a === 'work') { closeSheet(); emit('tab', 'work'); }
      if (a === 'travel') {
        const ok = await act(b, () => POST('/travel', { regionId: id }), `${r.name} yolundasın 🧭`);
        if (ok) { closeSheet(); emit('refresh-world'); }
      }
      if (a === 'declare') {
        if (!await ask(`${r.name} bölgesine savaş ilan edilsin mi? Bütçeden ${fmt(S.me.config.warMoney)}💵 ve ${S.me.config.warOil}🛢️ harcanır.`, 'Savaş ilan et', true)) return;
        const ok = await act(b, () => POST('/state/war', { regionId: id }), 'Savaş ilan edildi! ⚔️');
        if (ok) { emit('refresh-world'); warSheet(ok.warId); }
      }
    };
  });
}

// =============== SAVAŞ DETAYI ===============
export async function warSheet(id) {
  openSheet('<div class="skeleton"></div>');
  let w;
  try { w = await GET(`/war/${id}`); } catch (e) { toast(e.message, 'err'); closeSheet(); return; }
  const n = sideNames(w);
  const active = w.status === 'active';
  let energy = Math.min(S.me.energy, 100) || 10;
  const per = estimatePerEnergy();
  const top = (list) => (list.length ? list.map((x, i) => `<div class="row small" style="padding:4px 0">
      <span class="muted" style="width:16px">${i + 1}</span>${avatar(x.name, x.color)}<span class="grow ellipsis">${esc(x.name)}</span><b>${short(x.dmg)}</b></div>`).join('')
    : '<div class="small muted">Henüz kimse yok</div>');
  const html = () => `
    <div class="stack">
      <div><div class="small muted">${w.kind === 'revolution' ? '🔥 Devrim' : '⚔️ Savaş'} · ${esc(w.region_name)}</div>
        <h2 style="margin:2px 0 0">${n.atk} <span class="muted" style="font-weight:400">vs</span> ${n.def}</h2></div>
      ${battleBar(w)}
      <div class="row between small"><span class="muted">${active ? 'Kalan süre' : 'Sonuç'}</span>
        <b>${active ? `<span data-until="${w.ends_at}" data-done="sonuçlanıyor…"></span>` : (w.winner === 'atk' ? 'Saldıranlar kazandı' : 'Savunma kazandı')}</b></div>
      ${active ? `<div class="card stack">
        <div class="row between"><b>Enerji</b><span><b id="eVal">${energy}</b> ⚡ · ~${fmt(energy * per)} hasar · ${fmt(energy * S.me.config.fightMoney)}💵</span></div>
        <input type="range" id="eRange" min="1" max="${Math.max(1, S.me.energy)}" value="${energy}">
        <div class="seg" id="eSeg"><button data-v="10">10</button><button data-v="50">50</button><button data-v="100">100</button><button data-v="max">Tümü</button></div>
        <div class="row"><button class="btn primary grow" data-side="atk">⚔️ Saldır</button><button class="btn blue grow" data-side="def">🛡️ Savun</button></div>
        <div class="small muted">Bölgede veya komşusunda bulunursan %20 cephe bonusu alırsın. Savunma arazi bonusundan yararlanır.</div>
      </div>` : ''}
      <div class="row" style="align-items:flex-start;gap:12px">
        <div class="card grow"><h3 style="color:#ff7a5c">Saldıranlar</h3><div id="topAtk">${top(w.top.atk)}</div></div>
        <div class="card grow"><h3 style="color:#4c9dff">Savunanlar</h3><div id="topDef">${top(w.top.def)}</div></div>
      </div>
    </div>`;
  openSheet(html(), (body) => {
    const setE = (v) => {
      energy = Math.max(1, Math.min(S.me.energy || 1, v));
      $('#eRange', body).value = energy;
      $('#eVal', body).textContent = energy;
      $('#eVal', body).parentElement.innerHTML = `<b id="eVal">${energy}</b> ⚡ · ~${fmt(energy * per)} hasar · ${fmt(energy * S.me.config.fightMoney)}💵`;
    };
    body.oninput = (e) => { if (e.target.id === 'eRange') setE(Number(e.target.value)); };
    body.onclick = async (e) => {
      const seg = e.target.closest('#eSeg button');
      if (seg) setE(seg.dataset.v === 'max' ? S.me.energy : Number(seg.dataset.v));
      const b = e.target.closest('[data-side]');
      if (!b) return;
      const r = await act(b, () => POST(`/war/${id}/fight`, { side: b.dataset.side, energy }));
      if (r) {
        haptic([20, 30, 60]);
        const rect = b.getBoundingClientRect();
        floatText(`-${short(r.dmg)}`, rect.left + rect.width / 2, rect.top);
        toast(`${fmt(r.dmg)} hasar verdin${r.front ? ' (cephe bonusu!)' : ''}`, 'ok');
        w.atk = r.war.atk; w.def = r.war.def;
        updateBattle(body, w);
        $('#eRange', body).max = Math.max(1, S.me.energy);
        setE(Math.min(energy, S.me.energy));
        GET(`/war/${id}`).then((x) => { $('#topAtk', body).innerHTML = top(x.top.atk); $('#topDef', body).innerHTML = top(x.top.def); }).catch(() => {});
      }
    };
    return on('war', (x) => { if (x.id === id) { w.atk = x.atk; w.def = x.def; updateBattle(body, w); } });
  });
}

function estimatePerEnergy() {
  const m = S.me;
  return (10 + m.str * 1.2 + m.edu * 0.3 + m.endu * 0.5) * (1 + (m.level - 1) * 0.03);
}

// =============== DEVLET (detay) ===============
function stateBlock(s) {
  return `
    <div class="row" style="gap:12px"><div class="avatar" style="background:${esc(s.color)};width:46px;height:46px;border-radius:14px;font-size:20px">🏛️</div>
      <div class="grow"><h2 style="margin:0">${esc(s.name)}</h2>
      <div class="small muted">Lider: <b style="color:var(--text)">${s.leader_name ? esc(s.leader_name) : 'Yok (yapay zekâ yönetimi)'}</b> · Başkent: ${esc(s.capital_name || '—')}</div></div></div>
    <div class="kpis">
      <div class="kpi"><b>${s.regions.length}</b><span>Bölge</span></div>
      <div class="kpi"><b>${fmt(s.residents)}</b><span>Vatandaş</span></div>
      <div class="kpi"><b>%${s.tax}</b><span>Vergi</span></div>
    </div>
    <div class="card"><h3>Hazine</h3><div class="kpis">
      <div class="kpi"><b>${short(s.money)}</b><span>💵 Para</span></div>
      <div class="kpi"><b>${short(s.gold)}</b><span>🪙 Altın</span></div>
      <div class="kpi"><b>${short(s.oil)}</b><span>🛢️ Petrol</span></div>
      <div class="kpi"><b>${short(s.ore)}</b><span>⛏️ Demir</span></div>
    </div></div>`;
}

export async function stateSheet(id) {
  openSheet('<div class="skeleton"></div>');
  let s;
  try { s = await GET(`/state/${id}`); } catch (e) { toast(e.message, 'err'); closeSheet(); return; }
  openSheet(`<div class="stack">${stateBlock(s)}
    <div class="card"><h3>Bölgeler</h3><div class="list">${s.regions.map((r) => `
      <div class="item" data-region="${r.id}" style="cursor:pointer"><span class="grow">${esc(r.name)}</span><span class="tag">🛡️ ${r.defense}</span></div>`).join('')}</div></div>
    </div>`, (body) => {
    body.onclick = (e) => {
      const r = e.target.closest('[data-region]');
      if (r) { closeSheet(); emit('focus-region', Number(r.dataset.region)); }
    };
  });
}

// =============== HARİTA ekranı üst bilgi ===============
export function mapHud(world) {
  const me = S.me;
  const next = world.nextPhase;
  return `
    <div class="chip">🌍 <b>Faz ${world.phase}</b> · ${esc(PHASE_NAMES[world.phase])}${next ? ` · <span class="muted">${next.level ? `sonraki faz: Sv.${next.level}` : `sonraki: ${fmt(world.players)}/${fmt(next.players)} oyuncu`}</span>` : ''}</div>
    <div class="chip">🟢 ${fmt(world.online)} çevrimiçi</div>
    ${me?.travel ? `<div class="chip">🧭 ${esc(me.travel.name)} · <span data-until="${me.travel.until}" data-done="vardın"></span></div>` : ''}
    ${world.wars.length ? `<div class="chip" style="border-color:rgba(255,61,84,.5)"><span class="live"></span> ${world.wars.length} aktif savaş</div>` : ''}`;
}

// =============== EKONOMİ ===============
export async function renderWork(el) {
  const me = S.me;
  let r;
  try { r = await GET(`/region/${me.region.id}`); } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  let energy = me.energy;
  const myFacts = r.factories.filter((f) => f.owner_id === me.id);
  const buildable = Object.keys(RES).filter((k) => r[k] > 0);
  el.innerHTML = `
    <h2>Ekonomi</h2>
    <div class="stack">
      <div class="card glow">
        <div class="row between"><div><div class="small muted">Bulunduğun bölge</div><b style="font-size:18px">📍 ${esc(r.name)}</b></div>
          <div class="right">${stateTag(r.state_name, r.state_color)}<div class="small muted" style="margin-top:4px;text-align:right">vergi %${r.tax ?? 0}</div></div></div>
        ${me.travel ? `<div class="card" style="margin-top:10px">🧭 <b>${esc(me.travel.name)}</b> yolundasın · <span data-until="${me.travel.until}" data-done="vardın"></span><div class="small muted">Yolculukta çalışamazsın.</div></div>` : ''}
      </div>
      <div class="card stack">
        <div class="row between"><b>Harcanacak enerji</b><span><b id="wE">${energy}</b> / ${me.energy} ⚡</span></div>
        <input type="range" id="wRange" min="1" max="${Math.max(1, me.energy)}" value="${energy}" ${me.energy ? '' : 'disabled'}>
        <div class="row"><button class="btn sm ghost grow" data-act="drink">🥤 Enerji içeceği · ${me.config.drinkGold}🪙 → +${me.config.drinkAmount}⚡</button></div>
      </div>
      <div class="card"><h3>Fabrikalar</h3><div class="list">
        ${r.factories.map((f) => `
          <div class="item"><div style="font-size:24px">${FACT_ICON[f.type]}</div>
            <div class="grow"><div class="ellipsis" style="font-weight:650">${esc(f.name)}</div>
              <div class="small muted">Sv.${f.level} · maaş %${f.wage} · ${f.owner_name ? `👤 ${esc(f.owner_name)}` : '🏛️ Devlet'} · zenginlik ${r[f.type]}</div></div>
            <button class="btn good sm" data-work="${f.id}" ${me.travel ? 'disabled' : ''}>Çalış</button></div>`).join('') || '<div class="empty">Bu bölgede fabrika yok. İlkini sen kur!</div>'}
      </div></div>
      ${myFacts.length ? `<div class="card"><h3>Fabrikaların</h3><div class="list">${myFacts.map((f) => `
        <div class="item"><div class="grow"><b>${esc(f.name)}</b><div class="small muted">Seviye ${f.level} · İşçi maaşı %${f.wage}</div></div>
          <select data-wage="${f.id}" style="width:86px;padding:8px">${[30, 40, 50, 60, 70, 80, 90, 100].map((v) => `<option value="${v}" ${v === f.wage ? 'selected' : ''}>%${v}</option>`).join('')}</select>
          <button class="btn sm" data-up="${f.id}">⬆️ ${short(10000 * f.level)}💵</button></div>`).join('')}</div></div>` : ''}
      <div class="card stack"><h3>Fabrika kur</h3>
        ${buildable.length ? `
        <div class="row"><select id="fType" class="grow">${buildable.map((k) => `<option value="${k}">${RES[k][0]} ${k === 'gold' ? 'Altın Madeni' : k === 'oil' ? 'Petrol Kuyusu' : 'Demir Madeni'} (zenginlik ${r[k]})</option>`).join('')}</select></div>
        <input type="text" id="fName" maxlength="32" placeholder="Fabrika adı (isteğe bağlı)">
        <button class="btn primary block" data-act="build">🏗️ Kur · ${fmt(me.config.factoryMoney)}💵 + ${me.config.factoryGold}🪙</button>
        <div class="small muted">Senin fabrikanda başkaları çalıştıkça maaş dışında kalan kâr sana gelir.</div>`
        : '<div class="muted small">Bu bölgede işlenecek kaynak yok.</div>'}
      </div>
    </div>`;
  const setE = (v) => { energy = v; $('#wE', el).textContent = v; };
  el.oninput = (e) => { if (e.target.id === 'wRange') setE(Number(e.target.value)); };
  el.onchange = async (e) => {
    if (e.target.dataset.wage) await act(null, () => POST(`/factory/${e.target.dataset.wage}/wage`, { wage: Number(e.target.value) }), 'Maaş güncellendi');
  };
  el.onclick = async (e) => {
    const w = e.target.closest('[data-work]');
    if (w) {
      if (energy < 1 || S.me.energy < 1) return toast('Enerjin yok. Biraz dinlen ya da enerji içeceği iç.', 'err');
      const res = await act(w, () => POST('/work', { factoryId: Number(w.dataset.work), energy: Math.min(energy, S.me.energy) }));
      if (res) {
        haptic(20);
        const rect = w.getBoundingClientRect();
        floatText(`+${short(res.earned)}💵`, rect.left, rect.top);
        toast(`+${fmt(res.earned)}💵${res.gold ? ` +${res.gold}🪙` : ''} kazandın · devlete ${fmt(res.produced)} ${RES[res.resource][1].toLowerCase()} · +${res.xp} XP`, 'ok');
        renderWork(el);
      }
      return;
    }
    const up = e.target.closest('[data-up]');
    if (up && await act(up, () => POST(`/factory/${up.dataset.up}/upgrade`), 'Fabrika geliştirildi ⬆️')) renderWork(el);
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'drink' && await act(b, () => POST('/energy-drink'), 'Enerji yenilendi ⚡')) renderWork(el);
    if (b.dataset.act === 'build' && await act(b, () => POST('/factory', { type: $('#fType', el).value, name: $('#fName', el).value }), 'Fabrika kuruldu 🏗️')) renderWork(el);
  };
}

// =============== SAVAŞLAR ===============
export async function renderWar(el) {
  let data;
  try { data = await GET('/wars'); } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const card = (w) => {
    const n = sideNames(w);
    return `<div class="card" data-war-open="${w.id}" style="cursor:pointer">
      <div class="row between"><b>${w.kind === 'revolution' ? '🔥' : '⚔️'} ${esc(w.region_name)}</b>
        <span class="small muted">⏱ <span data-until="${w.ends_at}" data-done="sonuçlanıyor…"></span></span></div>
      <div class="row between small" style="margin:6px 0 8px"><span><span class="dot" style="background:${esc(w.attacker_color || '#ff7a18')}"></span> ${n.atk}</span>
        <span>${n.def} <span class="dot" style="background:${esc(w.defender_color || '#3a4256')}"></span></span></div>
      ${battleBar(w)}</div>`;
  };
  el.innerHTML = `
    <h2>Savaşlar</h2>
    <div class="stack">
      ${data.active.length ? data.active.map(card).join('') : '<div class="card empty">Şu an aktif savaş yok. Barış uzun sürmez… 🕊️</div>'}
      <div class="card"><h3>Son savaşlar</h3><div class="list">${data.recent.map((w) => {
    const n = sideNames(w);
    return `<div class="item" data-war-open="${w.id}" style="cursor:pointer"><span>${w.winner === 'atk' ? '🏴' : '🛡️'}</span>
      <div class="grow"><b>${esc(w.region_name)}</b><div class="small muted">${n.atk} vs ${n.def}</div></div>
      <span class="small muted">${ago(w.ends_at)}</span></div>`;
  }).join('') || '<div class="empty small">Henüz yok</div>'}</div></div>
    </div>`;
  el.onclick = (e) => { const c = e.target.closest('[data-war-open]'); if (c) warSheet(Number(c.dataset.warOpen)); };
  const off = on('war', (w) => updateBattle(el, w));
  el._cleanup = off;
}

// =============== SİYASET ===============
export async function renderPolitics(el) {
  const me = S.me;
  const sid = me.region.state_id;
  let s = null, states = [];
  try {
    [s, states] = await Promise.all([sid ? GET(`/state/${sid}`) : null, GET('/states')]);
  } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const c = me.config;
  const voted = s?.myVote;
  el.innerHTML = `
    <h2>Siyaset</h2>
    <div class="stack">
      ${!s ? `<div class="card glow stack"><h3>🏳️ ${esc(me.region.name)} bağımsız bir bölge</h3>
          <div class="small muted">Burada kendi devletini kurabilir, lideri olabilirsin.</div>
          <input type="text" id="sName" maxlength="28" placeholder="Devletinin adı">
          <button class="btn primary block" data-act="found">👑 Devlet kur · ${fmt(c.foundMoney)}💵 + ${c.foundGold}🪙</button></div>`
    : `<div class="card stack">${stateBlock(s)}</div>
      <div class="card stack"><div class="row between"><h3 style="margin:0">🗳️ Seçim</h3><span class="small muted">⏱ <span data-until="${s.election_at}" data-done="sayılıyor…"></span></span></div>
        ${s.candidates.length ? `<div class="list">${s.candidates.map((x) => `
          <div class="item">${avatar(x.name, x.color)}<div class="grow"><b>${esc(x.name)}</b><div class="small muted">Sv.${x.level} · ${x.votes} oy</div></div>
          ${voted === x.user_id ? '<span class="tag">✅ Oyun</span>' : (!voted && s.isResident ? `<button class="btn sm blue" data-vote="${x.user_id}">Oy ver</button>` : '')}</div>`).join('')}</div>`
    : '<div class="small muted">Henüz aday yok. Seçim zamanı aday yoksa mevcut lider devam eder.</div>'}
        ${s.isResident && !s.candidates.some((x) => x.user_id === me.id) ? '<button class="btn block" data-act="candidate">🎤 Aday ol (Sv.2+)</button>' : ''}
      </div>
      ${s.isLeader ? leaderPanel(s) : `<div class="card stack"><h3>🔥 Devrim</h3>
        <div class="small muted">Yönetimden memnun değil misin? ${esc(me.region.name)} bölgesinde devrim başlat. Kazanırsan bölge yeni bir devlet olur (tek bölgeli devlette yönetim el değiştirir). Sv.3+ gerekir.</div>
        <button class="btn ghost block" data-act="revolution">🔥 Devrim başlat · ${fmt(c.revoMoney)}💵 + ${c.revoGold}🪙</button></div>`}`}
      <div class="card"><h3>Dünya devletleri</h3><div class="list">${states.slice(0, 40).map((x) => `
        <div class="item" data-state="${x.id}" style="cursor:pointer"><span class="dot" style="background:${esc(x.color)};width:14px;height:14px"></span>
          <div class="grow"><b class="ellipsis">${esc(x.name)}</b><div class="small muted">${x.leader_name ? `👑 ${esc(x.leader_name)}` : '🤖 Yapay zekâ'} · ${fmt(x.residents)} vatandaş</div></div>
          <span class="tag">${x.regions} bölge</span></div>`).join('')}</div></div>
    </div>`;
  el.oninput = (e) => { if (e.target.id === 'taxR') $('#taxV', el).textContent = e.target.value; };
  el.onclick = async (e) => {
    const st = e.target.closest('[data-state]');
    if (st) return stateSheet(Number(st.dataset.state));
    const v = e.target.closest('[data-vote]');
    if (v && await act(v, () => POST('/state/vote', { candidateId: Number(v.dataset.vote) }), 'Oyun kaydedildi 🗳️')) return renderPolitics(el);
    const d = e.target.closest('[data-def]');
    if (d && await act(d, () => POST('/state/defense', { regionId: Number(d.dataset.def) }), 'Savunma güçlendirildi 🛡️')) return renderPolitics(el);
    const t = e.target.closest('[data-target]');
    if (t) return regionSheet(Number(t.dataset.target));
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'found' && await act(b, () => POST('/state/found', { name: $('#sName', el).value }), 'Devletin kuruldu! 👑')) { emit('refresh-world'); renderPolitics(el); }
    if (a === 'candidate' && await act(b, () => POST('/state/candidate'), 'Artık adaysın 🎤')) renderPolitics(el);
    if (a === 'tax' && await act(b, () => POST('/state/tax', { tax: Number($('#taxR', el).value) }), 'Vergi oranı güncellendi')) renderPolitics(el);
    if (a === 'revolution') {
      if (!await ask('Devrim başlatılsın mı? Herkes bir tarafı seçip savaşacak.', 'Devrimi başlat', true)) return;
      const r = await act(b, () => POST('/revolution'), 'Devrim başladı! 🔥');
      if (r) { emit('refresh-world'); warSheet(r.warId); }
    }
  };
}

function leaderPanel(s) {
  return `<div class="card glow stack"><h3>👑 Lider paneli</h3>
    <div><label class="f">Vergi oranı: %<span id="taxV">${s.tax}</span></label>
      <div class="row"><input type="range" id="taxR" min="0" max="50" value="${s.tax}" class="grow"><button class="btn sm" data-act="tax">Kaydet</button></div></div>
    <div><h3>⚔️ Saldırılabilir sınır bölgeleri</h3><div class="list">${s.targets.map((r) => `
      <div class="item" data-target="${r.id}" style="cursor:pointer"><span class="dot" style="background:${esc(r.color || '#3a4256')}"></span>
        <div class="grow"><b>${esc(r.name)}</b><div class="small muted">${esc(r.state_name || 'Bağımsız')} · savunma ${r.defense}</div></div><span class="tag">İncele ›</span></div>`).join('') || '<div class="small muted">Sınır komşusu yok</div>'}</div></div>
    <div><h3>🛡️ Savunma yatırımları</h3><div class="list">${s.regions.map((r) => `
      <div class="item"><div class="grow"><b>${esc(r.name)}</b><div class="small muted">Savunma ${r.defense}/10</div></div>
        <button class="btn sm" data-def="${r.id}" ${r.defense >= 10 ? 'disabled' : ''}>+1 · ${short(5000 * r.defense)}💵 ${100 * r.defense}⛏️</button></div>`).join('')}</div></div>
  </div>`;
}

// =============== PROFİL ===============
export async function renderProfile(el) {
  const me = S.me;
  let rankBy = el._rankBy || 'level';
  const [events, rank] = await Promise.all([GET('/events').catch(() => []), GET(`/rank/${rankBy}`).catch(() => [])]);
  const pct = ((me.xp - me.levelXp) / Math.max(1, me.nextLevelXp - me.levelXp)) * 100;
  el.innerHTML = `
    <div class="stack">
      <div class="card glow"><div class="row" style="gap:14px">
        <div class="avatar" style="background:${esc(me.color)};width:58px;height:58px;border-radius:18px;font-size:24px">${esc(me.name[0].toLocaleUpperCase('tr-TR'))}</div>
        <div class="grow"><h2 style="margin:0">${esc(me.name)}</h2>
          <div class="small muted">Seviye ${me.level} · ${fmt(me.xp)} XP${me.leaderOf ? ` · 👑 ${esc(me.leaderOf.name)} lideri` : ''}</div>
          <div class="bar" style="margin-top:8px"><div style="width:${pct.toFixed(1)}%"></div></div></div></div>
        <div class="kpis" style="margin-top:12px">
          <div class="kpi"><b>${short(me.totalDmg)}</b><span>Toplam hasar</span></div>
          <div class="kpi"><b>${fmt(estimatePerEnergy())}</b><span>Hasar / enerji</span></div>
          <div class="kpi"><b>${me.energyMax}</b><span>Maks enerji</span></div>
        </div></div>
      <div class="card"><h3>Antrenman</h3>
        ${me.training ? `<div class="card" style="margin-bottom:10px">⏳ <b>${STATS[me.training.stat][1]}</b> antrenmanı · <span data-until="${me.training.until}" data-done="tamamlandı!"></span></div>` : ''}
        <div class="list">${Object.entries(STATS).map(([k, [ic, n, d]]) => {
    const cost = me.trainCosts[k];
    return `<div class="item"><div style="font-size:24px">${ic}</div><div class="grow"><b>${n}: ${me[k]}</b><div class="small muted">${d}</div></div>
      <button class="btn sm ${me.training ? '' : 'primary'}" data-train="${k}" ${me.training ? 'disabled' : ''}>${short(cost.money)}💵 ${cost.gold}🪙 · ${dur(cost.ms)}</button></div>`;
  }).join('')}</div></div>
      <div class="card"><h3>Haberler</h3>${events.slice(0, 25).map((x) => `
        <div class="feed-item ${x.personal ? 'personal' : ''}"><div class="ic">${esc(x.icon)}</div><div class="grow">${esc(x.text)}<div class="small muted">${ago(x.created_at)}</div></div></div>`).join('') || '<div class="empty">Sessiz bir gün.</div>'}</div>
      <div class="card stack"><h3 style="margin:0">Sıralama</h3>
        <div class="seg" id="rankSeg">${[['level', 'Seviye'], ['dmg', 'Hasar'], ['money', 'Servet']].map(([k, n]) => `<button data-rank="${k}" class="${k === rankBy ? 'on' : ''}">${n}</button>`).join('')}</div>
        <div class="list">${rank.map((x, i) => `<div class="item"><b class="muted" style="width:22px">${i + 1}</b>${avatar(x.name, x.color)}
          <div class="grow"><b class="ellipsis">${esc(x.name)}</b><div class="small muted"><span class="dot" style="background:${esc(x.state_color || '#3a4256')};width:8px;height:8px"></span> ${esc(x.region_name)}</div></div>
          <b>${rankBy === 'level' ? `Sv.${x.level}` : rankBy === 'dmg' ? short(x.total_dmg) : `${short(x.money)}💵`}</b></div>`).join('')}</div></div>
      ${S.local ? `<div class="card stack"><h3 style="margin:0">Tek oyunculu deneme</h3>
        <div class="small muted">Dünya bu cihazda çalışıyor; diğer oyuncular bot. ${S.local.canSave ? 'İlerlemen bu tarayıcıda kayıtlı.' : 'Bu tarayıcı kayıt tutmaya izin vermiyor; sayfa kapanınca ilerleme kaybolur.'}</div>
        <label class="f">Oyun hızı</label>
        <div class="seg" id="speedSeg">${S.local.speeds.map((x) => `<button data-speed="${x.v}" class="${x.v === S.local.speed() ? 'on' : ''}">${x.name}</button>`).join('')}</div>
        <button class="btn ghost block" data-act="reset">🗑️ Yeni oyun başlat</button></div>`
    : `<div class="row"><button class="btn ghost grow" id="installBtn" ${S.installPrompt ? '' : 'hidden'}>📲 Ana ekrana ekle</button>
        <button class="btn ghost grow" data-act="logout">Çıkış yap</button></div>`}
      <div class="small muted center">Savaşın Bölgeleri · harita verisi: Natural Earth</div>
    </div>`;
  el.onclick = async (e) => {
    const t = e.target.closest('[data-train]');
    if (t && await act(t, () => POST('/train', { stat: t.dataset.train }), 'Antrenman başladı 💪')) renderProfile(el);
    const r = e.target.closest('[data-rank]');
    if (r) { el._rankBy = r.dataset.rank; renderProfile(el); }
    if (e.target.id === 'installBtn' && S.installPrompt) { S.installPrompt.prompt(); S.installPrompt = null; }
    if (e.target.closest('[data-act="logout"]')) { await POST('/logout').catch(() => {}); emit('logout'); }
    const sp = e.target.closest('[data-speed]');
    if (sp) { S.local.setSpeed(Number(sp.dataset.speed)); toast('Oyun hızı değişti', 'ok'); renderProfile(el); }
    if (e.target.closest('[data-act="reset"]') && await ask('Bu cihazdaki dünya silinip baştan başlanacak. Emin misin?', 'Sıfırla', true)) {
      await S.local.reset();
      location.reload();
    }
  };
}

// =============== SOHBET ===============
export function chatSheet() {
  let channel = S.chatChannel || 'global';
  const row = (m) => `<div class="msg ${m.user_id === S.me.id ? 'mine' : ''}">${avatar(m.name, m.color)}
      <div class="bubble"><b style="color:${esc(m.color)}">${esc(m.name)}</b> <span class="small muted">${ago(m.created_at)}</span><div>${esc(m.text)}</div></div></div>`;
  openSheet(`<div class="stack">
      <div class="seg" id="chSeg"><button data-ch="global">🌍 Dünya</button><button data-ch="state" ${S.me.region.state_id ? '' : 'disabled'}>🏛️ Devlet</button></div>
      <div class="chat-list" id="chList"><div class="skeleton"></div></div>
      <form class="row" id="chForm"><input type="text" id="chIn" maxlength="300" placeholder="Mesaj yaz…" autocomplete="off"><button class="btn blue">Gönder</button></form>
    </div>`, (body) => {
    const list = $('#chList', body);
    const load = async () => {
      S.chatChannel = channel;
      $$('#chSeg button', body).forEach((b) => b.classList.toggle('on', b.dataset.ch === channel));
      try {
        const msgs = await GET(`/chat/${channel}`);
        list.innerHTML = msgs.map(row).join('') || '<div class="empty">İlk mesajı sen yaz 👋</div>';
        list.scrollTop = list.scrollHeight;
      } catch (e) { list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    };
    load();
    emit('chat-read');
    body.onclick = (e) => { const b = e.target.closest('[data-ch]'); if (b && b.dataset.ch !== channel) { channel = b.dataset.ch; load(); } };
    $('#chForm', body).onsubmit = async (e) => {
      e.preventDefault();
      const input = $('#chIn', body);
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      const r = await act(null, () => POST('/chat', { channel, text }));
      if (!r) input.value = text;
    };
    return on('chat', (m) => {
      const isGlobal = m.channel === 'global';
      if ((channel === 'global') !== isGlobal) return;
      list.querySelector('.empty')?.remove();
      list.insertAdjacentHTML('beforeend', row(m));
      list.scrollTop = list.scrollHeight;
      emit('chat-read');
    });
  });
}

export { PHASE_NAMES, now };
