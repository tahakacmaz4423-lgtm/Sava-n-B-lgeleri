// Ortak yardımcılar: API, biçimlendirme, bildirimler, alt sayfa
export const S = { token: localStorage.getItem('token'), me: null, world: null, geo: null, offset: 0, tab: 'map' };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const now = () => Date.now() + S.offset;

const listeners = new Map();
export const on = (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type).delete(fn); };
export const emit = (type, data) => listeners.get(type)?.forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

export async function api(method, path, body) {
  if (S.local) {
    const data = await S.local.request(method, `/api${path}`, body);
    if (data.me) setMe(data.me);
    return data;
  }
  const res = await fetch(`api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* boş */ }
  if (res.status === 401 && S.token && !path.startsWith('/login')) { emit('logout'); }
  if (!res.ok) throw new Error(data.error || `Hata (${res.status})`);
  if (data.me) setMe(data.me);
  return data;
}
export const GET = (p) => api('GET', p);
export const POST = (p, b = {}) => api('POST', p, b);

export function setMe(me) {
  S.me = me;
  S.offset = me.serverTime - Date.now();
  emit('me', me);
}

// Bir butonla yapılan işlemlerde ortak akış: kilitle, çağır, hata/başarı göster
export async function act(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
    return r;
  } catch (e) {
    toast(e.message, 'err');
    haptic([30, 40, 30]);
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('tr-TR');
export const short = (n) => {
  n = Number(n) || 0;
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(1).replace('.0', '')} Mr`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(1).replace('.0', '')} Mn`;
  if (Math.abs(n) >= 1e4) return `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace('.0', '')} B`;
  return fmt(n);
};
export function dur(ms) {
  ms = Math.max(0, ms);
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return `${h}sa ${String(m).padStart(2, '0')}dk`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
export function ago(t) {
  const s = Math.max(0, Math.floor((now() - t) / 1000));
  if (s < 60) return 'şimdi';
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} sa önce`;
  return `${Math.floor(s / 86400)} gün önce`;
}
export const initial = (name) => esc((name || '?').slice(0, 1).toLocaleUpperCase('tr-TR'));
export const avatar = (name, color, size = '') => `<div class="avatar ${size}" style="background:${esc(color)}">${initial(name)}</div>`;
export const haptic = (p = 15) => { try { navigator.vibrate?.(p); } catch { /* yok */ } };

// ---------- Onay kutusu (sandbox'ta confirm() çalışmaz) ----------
export function ask(text, okLabel = 'Evet', danger = false) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'dialog';
    wrap.innerHTML = `<div class="dialog-box stack"><div>${esc(text)}</div>
      <div class="row"><button class="btn ghost grow" data-a="0">Vazgeç</button>
      <button class="btn ${danger ? 'primary' : 'blue'} grow" data-a="1">${esc(okLabel)}</button></div></div>`;
    wrap.onclick = (e) => {
      const b = e.target.closest('[data-a]');
      if (!b && e.target !== wrap) return;
      wrap.remove();
      resolve(b?.dataset.a === '1');
    };
    document.body.appendChild(wrap);
    wrap.querySelector('[data-a="1"]').focus();
  });
}

// ---------- Bildirim ----------
export function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; }, 2800);
  setTimeout(() => el.remove(), 3200);
}

export function floatText(text, x, y) {
  const el = document.createElement('div');
  el.className = 'float-dmg';
  el.textContent = text;
  el.style.left = `${x - 40}px`;
  el.style.top = `${y - 20}px`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1300);
}

// ---------- Alt sayfa ----------
let sheetClose = null;
export function openSheet(html, bind) {
  const body = $('#sheetBody');
  body.innerHTML = html;
  body.scrollTop = 0;
  $('#sheet').classList.add('on');
  $('#sheetBg').classList.add('on');
  sheetClose?.();
  sheetClose = bind?.(body) || null;
  tickTimers();
}
export function closeSheet() {
  $('#sheet').classList.remove('on');
  $('#sheetBg').classList.remove('on');
  sheetClose?.();
  sheetClose = null;
}
export const sheetOpen = () => $('#sheet').classList.contains('on');

// Basit sürükle-kapat
(function sheetGestures() {
  let y0 = null, dy = 0;
  const sh = () => $('#sheet');
  document.addEventListener('DOMContentLoaded', () => {
    $('#sheetBg').addEventListener('click', closeSheet);
    const grip = $('#sheet .grip');
    const start = (e) => { y0 = e.touches ? e.touches[0].clientY : e.clientY; dy = 0; sh().style.transition = 'none'; };
    const move = (e) => {
      if (y0 === null) return;
      dy = Math.max(0, (e.touches ? e.touches[0].clientY : e.clientY) - y0);
      sh().style.transform = `translateY(${dy}px)`;
    };
    const end = () => {
      if (y0 === null) return;
      y0 = null;
      sh().style.transition = '';
      sh().style.transform = '';
      if (dy > 90) closeSheet();
    };
    grip.addEventListener('touchstart', start, { passive: true });
    grip.addEventListener('mousedown', start);
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('mousemove', move);
    window.addEventListener('touchend', end);
    window.addEventListener('mouseup', end);
  });
})();

// ---------- Geri sayımlar ----------
// <span data-until="1700000000000" data-done="metin"></span>
export function tickTimers() {
  const t = now();
  for (const el of $$('[data-until]')) {
    const left = Number(el.dataset.until) - t;
    if (left <= 0) {
      if (!el.dataset.fired) { el.dataset.fired = '1'; el.textContent = el.dataset.done || 'bitti'; emit('timer-done', el); }
    } else el.textContent = dur(left);
  }
}
setInterval(tickTimers, 1000);
