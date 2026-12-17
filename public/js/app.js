import { S, $, $$, GET, POST, act, esc, fmt, short, dur, toast, on, emit, now, openSheet, closeSheet, sheetOpen, setMe, tickTimers } from './lib.js';
import { WorldMap, loadGeo } from './map.js';
import { regionSheet, renderWork, renderWar, renderPolitics, renderProfile, chatSheet, mapHud } from './views.js';

let map = null;
let views = {};
let es = null;
let unreadChat = 0;

// ---------- Giriş / kayıt ----------
async function showAuth() {
  ['#topbar', '#main', '#nav', '#chatBtn'].forEach((s) => $(s).classList.add('hidden'));
  const el = $('#auth');
  el.classList.remove('hidden');
  let mode = S.local ? 'local' : 'register';
  let regions = [];
  let speed = 5;
  try { regions = (await GET('/start-regions')).regions; } catch { /* yoksay */ }
  const groups = new Map();
  for (const r of regions) { if (!groups.has(r.state_name)) groups.set(r.state_name, []); groups.get(r.state_name).push(r); }
  const draw = () => {
    el.innerHTML = `
      <div class="auth-box stack">
        <div><div class="logo">Savaşın<br><span>Bölgeleri</span></div>
          <div class="muted">Gerçek dünya haritasında çalış, güçlen, seçim kazan, savaş ilan et. Topraklar oyuncular arttıkça açılır.</div></div>
        <div class="feature-list"><div>🗺️ 800+ gerçek bölge</div><div>⚔️ Canlı savaşlar</div><div>🗳️ Seçim &amp; devrim</div><div>🏭 Fabrika &amp; ekonomi</div></div>
        ${S.local ? '<div class="card small">🧪 <b>Tek oyunculu deneme sürümü.</b> Dünya bu cihazda çalışır; diğer oyuncular bot. Çok oyunculu sürüm sunucuya kurulunca gelecek.</div>'
    : `<div class="seg"><button data-m="register" class="${mode === 'register' ? 'on' : ''}">Kayıt ol</button><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Giriş yap</button></div>`}
        <form id="authForm" class="stack">
          <input type="text" id="authName" name="name" placeholder="${S.local ? 'Oyuncu adın' : 'Kullanıcı adı'}" autocomplete="username" required minlength="3" maxlength="20">
          ${S.local ? '' : `<input type="password" name="pass" placeholder="Şifre" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required minlength="6">`}
          ${S.local ? `<div><label class="f">Oyun hızı</label><div class="seg" id="spSeg">${S.local.speeds.map((x) => `<button type="button" data-sp="${x.v}" class="${x.v === speed ? 'on' : ''}">${x.name}</button>`).join('')}</div>
            <div class="small muted" id="spNote" style="margin:6px 2px 0">${S.local.speeds.find((x) => x.v === speed).note}</div></div>` : ''}
          ${mode !== 'login' && regions.length ? `<div><label class="f">Başlangıç bölgen</label><select name="regionId">
            ${[...groups].map(([st, list]) => `<optgroup label="${esc(st)}">${list.map((r) => `<option value="${r.id}" ${r.name === 'İstanbul' ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</optgroup>`).join('')}
          </select></div>` : ''}
          <button class="btn primary block" style="padding:14px">${mode === 'login' ? 'Giriş yap' : 'Dünyaya katıl'}</button>
        </form>
      </div>`;
    el.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { mode = b.dataset.m; draw(); }; });
    el.querySelectorAll('[data-sp]').forEach((b) => {
      b.onclick = () => {
        speed = Number(b.dataset.sp);
        el.querySelectorAll('[data-sp]').forEach((x) => x.classList.toggle('on', x === b));
        $('#spNote').textContent = S.local.speeds.find((x) => x.v === speed).note;
      };
    });
    $('#authForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      if (S.local) {
        const btn = e.target.querySelector('button.primary');
        const ok = await act(btn, () => S.local.newPlayer({ name: f.get('name'), regionId: Number(f.get('regionId')) || undefined, speed }));
        if (ok) { el.classList.add('hidden'); start(); }
        return;
      }
      const body = { name: f.get('name'), pass: f.get('pass'), regionId: Number(f.get('regionId')) || undefined };
      const r = await act(e.target.querySelector('button'), () => POST(mode === 'register' ? '/register' : '/login', body));
      if (r?.token) {
        S.token = r.token;
        localStorage.setItem('token', r.token);
        el.classList.add('hidden');
        start();
      }
    };
  };
  draw();
}

on('logout', () => {
  S.token = null;
  localStorage.removeItem('token');
  es?.close();
  location.reload();
});

// ---------- Üst çubuk ----------
function drawTop() {
  const me = S.me;
  if (!me) return;
  $('#tbAvatar').textContent = me.name[0].toLocaleUpperCase('tr-TR');
  $('#tbAvatar').style.background = me.color;
  $('#tbName').textContent = me.name;
  $('#tbLevel').textContent = `Sv. ${me.level}${me.leaderOf ? ' · 👑' : ''}`;
  $('#tbMoney').textContent = short(me.money);
  $('#tbGold').textContent = short(me.gold);
  drawEnergy();
}
function drawEnergy() {
  const me = S.me;
  if (!me) return;
  // İstemci tarafında enerji yenilenmesini tahmin et
  if (me.nextEnergyAt && now() >= me.nextEnergyAt) refreshMe();
  $('#tbEnergyFill').style.width = `${Math.min(100, (me.energy / me.energyMax) * 100)}%`;
  $('#tbEnergyText').textContent = `⚡${me.energy}/${me.energyMax}${me.nextEnergyAt ? ` · ${dur(me.nextEnergyAt - now())}` : ''}`;
}
let refreshing = false;
async function refreshMe() {
  if (refreshing) return;
  refreshing = true;
  try { setMe(await GET('/me')); } catch { /* yoksay */ } finally { setTimeout(() => { refreshing = false; }, 1500); }
}
on('me', drawTop);
setInterval(drawEnergy, 1000);
on('timer-done', () => setTimeout(refreshMe, 600));

// ---------- Sekmeler ----------
function showTab(tab) {
  S.tab = tab;
  $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  for (const [k, v] of Object.entries(views)) v.classList.toggle('hidden', k !== tab);
  $('#chatBtn').classList.toggle('hidden', false);
  const el = views[tab];
  el._cleanup?.();
  el._cleanup = null;
  if (tab === 'map') { refreshWorld(); return; }
  el.scrollTop = 0;
  if (!el.innerHTML) el.innerHTML = '<div class="skeleton"></div><div class="skeleton" style="margin-top:12px"></div>';
  const fn = { work: renderWork, war: renderWar, politics: renderPolitics, profile: renderProfile }[tab];
  fn(el).then(tickTimers).catch((e) => toast(e.message, 'err'));
}
on('tab', showTab);

async function refreshWorld() {
  try {
    S.world = await GET('/world');
    map?.update(S.world, S.me);
    $('#hud').innerHTML = mapHud(S.world);
    const n = S.world.wars.length;
    $('#warBadge').textContent = n;
    $('#warBadge').classList.toggle('hidden', !n);
    tickTimers();
  } catch (e) { console.error(e); }
}
on('refresh-world', () => { refreshWorld(); refreshMe(); });
on('focus-region', (id) => { showTab('map'); setTimeout(() => { map.focus(id, 60, 30); map.select(id); }, 50); });

// ---------- Canlı bağlantı ----------
// Sunucudan (SSE) ya da tarayıcı içi motordan gelen canlı olaylar
let mapTimer = null;
function onServerEvent(type, data) {
  if (!S.me) return;
  if (type === 'event') {
    if (data.personal) { toast(`${data.icon} ${data.text}`, 'ok'); setTimeout(refreshMe, 50); }
    else if (/savaş açtı|devrim|fethetti|kuruldu|kazandı|keşfedildi/.test(data.text)) toast(`${data.icon} ${data.text}`);
  } else if (type === 'map') {
    clearTimeout(mapTimer);
    mapTimer = setTimeout(() => { refreshWorld(); if (S.tab === 'war') showTab('war'); }, 400);
  } else if (type === 'war') {
    emit('war', data);
  } else if (type === 'chat') {
    emit('chat', data);
    if (!sheetOpen() || !$('#chList')) {
      unreadChat++;
      $('#chatBadge').textContent = unreadChat > 99 ? '99+' : unreadChat;
      $('#chatBadge').classList.remove('hidden');
    }
  }
}

function connectStream() {
  if (S.local) return;
  es?.close();
  es = new EventSource(`api/stream?token=${encodeURIComponent(S.token)}`);
  for (const type of ['event', 'map', 'war', 'chat']) es.addEventListener(type, (e) => onServerEvent(type, JSON.parse(e.data)));
  es.onerror = () => { /* tarayıcı otomatik yeniden bağlanır */ };
}
on('chat-read', () => { unreadChat = 0; $('#chatBadge').classList.add('hidden'); });

// ---------- Başlat ----------
async function start() {
  S.local?.start();
  try { setMe(await GET('/me')); } catch { return showAuth(); }
  ['#topbar', '#main', '#nav', '#chatBtn'].forEach((s) => $(s).classList.remove('hidden'));
  const main = $('#main');
  main.innerHTML = `
    <div class="view map-view" data-v="map"><div id="mapHost" style="position:absolute;inset:0"></div>
      <div class="map-hud" id="hud"></div>
      <div class="map-tools"><button id="zIn">+</button><button id="zOut">−</button><button id="zMe" title="Konumum">📍</button><button id="zWorld" title="Dünya">🌍</button></div></div>
    <div class="view hidden" data-v="work"></div><div class="view hidden" data-v="war"></div>
    <div class="view hidden" data-v="politics"></div><div class="view hidden" data-v="profile"></div>`;
  views = Object.fromEntries($$('.view', main).map((v) => [v.dataset.v, v]));
  map = new WorldMap($('#mapHost'), { onSelect: (id) => regionSheet(id) });
  connectStream();
  await loadGeo();
  await map.mount();
  await refreshWorld();
  // Başlangıçta oyuncunun ülkesine odaklan
  const myA3 = S.geo.byId.get(S.me.region.id)?.a3;
  const countryIds = S.geo.regions.filter((r) => r.a3 === myA3).map((r) => r.id);
  map.focus(countryIds.length > 1 ? countryIds : [S.me.region.id], 24);

  $('#zIn').onclick = () => { const b = $('#mapHost').getBoundingClientRect(); map.zoomAt(1.6, b.width / 2, b.height / 2); };
  $('#zOut').onclick = () => { const b = $('#mapHost').getBoundingClientRect(); map.zoomAt(1 / 1.6, b.width / 2, b.height / 2); };
  $('#zMe').onclick = () => { map.focus([S.me.region.id], 80, 30); map.select(S.me.region.id); };
  $('#zWorld').onclick = () => map.fitWorld();
  $$('#nav button').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });
  $('#chatBtn').onclick = chatSheet;
  $('#tbEnergy').onclick = () => {
    const c = S.me.config;
    openSheet(`<div class="stack"><h2>⚡ Enerji</h2>
      <div class="muted">Enerji her ${'5 dakikada'} +10 yenilenir. Çalışmak ve savaşmak enerji harcar. Dayanıklılık maksimum enerjiyi artırır.</div>
      <button class="btn primary block" id="drink">🥤 Enerji içeceği · ${c.drinkGold}🪙 → +${c.drinkAmount}⚡</button></div>`, (body) => {
      $('#drink', body).onclick = async (e) => { if (await act(e.target, () => POST('/energy-drink'), 'Enerji yenilendi ⚡')) closeSheet(); };
    });
  };
  setInterval(refreshMe, 30000);
  setInterval(() => { if (S.tab === 'map') refreshWorld(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshMe(); refreshWorld(); } });
  on('me', () => { if (S.tab === 'map') $('#hud').innerHTML = mapHud(S.world); });
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installPrompt = e; });

// ---------- Açılış: sunucu varsa çok oyunculu, yoksa tarayıcı içi tek oyunculu ----------
async function hasServer() {
  if (location.hash === '#tek') return false;
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 4000);
    const r = await fetch('api/world', { signal: ctl.signal });
    return r.ok && (r.headers.get('content-type') || '').includes('json');
  } catch { return false; }
}

async function boot() {
  const loading = document.createElement('div');
  loading.className = 'loading';
  loading.innerHTML = '<div><div class="logo">Savaşın<br><span>Bölgeleri</span></div><div class="muted" id="loadMsg">Dünya yükleniyor…</div><div class="bar"><div id="loadBar" style="width:10%"></div></div></div>';
  document.body.appendChild(loading);
  const step = (msg, pct) => { $('#loadMsg').textContent = msg; $('#loadBar').style.width = `${pct}%`; };
  try {
    if (await hasServer()) {
      try { navigator.serviceWorker?.register('sw.js').catch(() => {}); } catch { /* izin yok */ }
      loading.remove();
      return S.token ? start() : showAuth();
    }
    step('Harita indiriliyor…', 25);
    const MAP = await loadGeo();
    step('Oyun motoru yükleniyor…', 55);
    const { bootLocal } = await import('./local.js');
    let pct = 60;
    S.local = await bootLocal({ MAP, onEvent: onServerEvent, onProgress: (m) => step(m, (pct = Math.min(95, pct + 12))) });
    loading.remove();
    if (S.local.hasPlayer()) start(); else showAuth();
  } catch (e) {
    console.error(e);
    step(`Yüklenemedi: ${e.message}`, 100);
  }
}
boot();
