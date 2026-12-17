// Dokunmatik dünya haritası: kaydırma, iki parmakla yakınlaştırma, bölgeye dokunma
import { S, esc } from './lib.js';

const NS = 'http://www.w3.org/2000/svg';

export async function loadGeo() {
  if (S.geo) return S.geo;
  const res = await fetch('data/world.json');
  const g = await res.json();
  g.byId = new Map(g.regions.map((r) => [r.id, r]));
  S.geo = g;
  return g;
}

export class WorldMap {
  constructor(host, { onSelect }) {
    this.host = host;
    this.onSelect = onSelect;
    this.t = { x: 0, y: 0, k: 1 };
    this.k0 = 1;
    this.pointers = new Map();
    this.selected = null;
  }

  async mount() {
    const geo = await loadGeo();
    this.geo = geo;
    const svg = document.createElementNS(NS, 'svg');
    svg.id = 'map';
    svg.innerHTML = `
      <defs>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="#161c2b"/><line x1="0" y1="0" x2="0" y2="6" stroke="#222a3d" stroke-width="2"/>
        </pattern>
      </defs>
      <g id="vp"><g id="regions"></g><g id="labels"></g><g id="marks"></g></g>`;
    this.svg = svg;
    this.vp = svg.querySelector('#vp');
    const frag = document.createDocumentFragment();
    this.paths = new Map();
    for (const r of geo.regions) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', r.d);
      p.setAttribute('class', 'rg locked');
      p.dataset.id = r.id;
      frag.appendChild(p);
      this.paths.set(r.id, p);
    }
    svg.querySelector('#regions').appendChild(frag);
    this.host.appendChild(svg);
    this.bind();
    this.fitWorld();
  }

  size() {
    const r = this.svg.getBoundingClientRect();
    return { w: r.width || window.innerWidth, h: r.height || window.innerHeight - 120 };
  }

  fitWorld() {
    const { w, h } = this.size();
    const [x0, y0, vw, vh] = this.geo.viewBox;
    this.k0 = Math.min(w / vw, h / vh);
    this.t = { k: this.k0, x: (w - vw * this.k0) / 2 - x0 * this.k0, y: (h - vh * this.k0) / 2 - y0 * this.k0 };
    this.apply();
  }

  // Bölgelere/bölgeye odaklan
  focus(ids, pad = 40, maxZoom = 40) {
    const boxes = [].concat(ids).map((id) => this.paths.get(id)?.getBBox()).filter(Boolean);
    if (!boxes.length) return;
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.width)), y1 = Math.max(...boxes.map((b) => b.y + b.height));
    const { w, h } = this.size();
    let k = Math.min((Math.max(60, w - pad * 2)) / Math.max(1, x1 - x0), (Math.max(60, h - pad * 2)) / Math.max(1, y1 - y0), this.k0 * maxZoom);
    k = Math.max(k, this.k0 * 0.8);
    this.animateTo({ k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k });
  }

  animateTo(target, ms = 450) {
    const from = { ...this.t };
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.max(0, Math.min(1, (t - t0) / ms));
      const e = 1 - (1 - p) ** 3;
      this.t = { k: from.k + (target.k - from.k) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e };
      this.apply();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  apply() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      const { x, y, k } = this.t;
      this.vp.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
      this.svg.style.setProperty('--fs', (1 / k).toFixed(4));
      const z = k / this.k0;
      this.svg.classList.toggle('zoomed-out', z < 9);
      this.svg.classList.toggle('zoomed-in', z >= 9);
      this.svg.querySelectorAll('.me').forEach((m) => m.setAttribute('r', (7 / k).toFixed(3)));
      // Bölge adlarını yalnızca bölge ekranda yeterince büyükse göster
      if (this.labelK !== k) {
        this.labelK = k;
        for (const t of this.regionLabels || []) t.el.style.display = t.w * k > t.len * 6.3 ? '' : 'none';
      }
    });
  }

  zoomAt(factor, cx, cy) {
    const { k } = this.t;
    const nk = Math.max(this.k0 * 0.8, Math.min(this.k0 * 120, k * factor));
    const f = nk / k;
    this.t = { k: nk, x: cx - (cx - this.t.x) * f, y: cy - (cy - this.t.y) * f };
    this.apply();
  }

  bind() {
    const svg = this.svg;
    const local = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    let last = null, down = null, pinch = null;

    svg.addEventListener('pointerdown', (e) => {
      svg.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, local(e));
      if (this.pointers.size === 1) { down = { ...local(e), t: performance.now(), moved: false }; last = local(e); }
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
        if (down) down.moved = true;
      }
    });
    svg.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const p = local(e);
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1 && last) {
        this.t.x += p.x - last.x;
        this.t.y += p.y - last.y;
        last = p;
        if (down && Math.hypot(p.x - down.x, p.y - down.y) > 8) down.moved = true;
        this.apply();
      } else if (this.pointers.size === 2 && pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        this.t.x += cx - pinch.cx;
        this.t.y += cy - pinch.cy;
        this.zoomAt(d / pinch.d, cx, cy);
        pinch = { d, cx, cy };
      }
    });
    const up = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) pinch = null;
      if (this.pointers.size === 1) last = [...this.pointers.values()][0];
      if (this.pointers.size === 0) {
        if (down && !down.moved && performance.now() - down.t < 500) {
          const el = document.elementFromPoint(e.clientX, e.clientY);
          const id = Number(el?.dataset?.id);
          if (id) this.select(id, true);
        }
        down = null;
        last = null;
      }
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      this.zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y);
    }, { passive: false });
    svg.addEventListener('dblclick', (e) => { const p = local(e); this.zoomAt(2, p.x, p.y); });
    window.addEventListener('resize', () => this.apply());
  }

  select(id, fromTap) {
    if (this.selected) this.paths.get(this.selected)?.classList.remove('sel');
    this.selected = id;
    const p = this.paths.get(id);
    if (p) { p.classList.add('sel'); p.parentNode.appendChild(p); }
    if (fromTap) this.onSelect?.(id);
  }

  // Sunucudan gelen dünya durumunu boya
  update(world, me) {
    const states = new Map(world.states.map((s) => [s.id, s]));
    const wars = new Set(world.wars.map((w) => w.region_id));
    const open = (r) => r.phase <= world.phase;
    const stateCenters = new Map();
    for (const [id, stateId, , pop] of world.regions) {
      const p = this.paths.get(id);
      const g = this.geo.byId.get(id);
      if (!p || !g) continue;
      const isOpen = open(g);
      const st = states.get(stateId);
      p.classList.toggle('locked', !isOpen);
      p.classList.toggle('free', isOpen && !st);
      p.classList.toggle('war', isOpen && wars.has(id));
      p.style.fill = isOpen && st ? st.color : '';
      p.dataset.pop = pop;
      if (isOpen && st) {
        const c = stateCenters.get(st.id) || { x: 0, y: 0, n: 0, s: st };
        c.x += g.cx; c.y += g.cy; c.n++;
        stateCenters.set(st.id, c);
      }
    }
    // Etiketler
    const lbl = this.svg.querySelector('#labels');
    let html = '';
    this.openIds = [];
    for (const g of this.geo.regions) {
      if (!open(g)) continue;
      this.openIds.push(g.id);
      html += `<text class="lbl rg-l" x="${g.cx}" y="${g.cy}">${esc(g.name)}</text>`;
    }
    for (const c of stateCenters.values()) {
      if (c.n >= 2) html += `<text class="lbl st" x="${(c.x / c.n).toFixed(1)}" y="${(c.y / c.n).toFixed(1)}">${esc(c.s.name)}</text>`;
    }
    lbl.innerHTML = html;
    this.regionLabels = [...lbl.querySelectorAll('.rg-l')].map((el, i) => {
      const id = this.openIds[i];
      const b = this.paths.get(id).getBBox();
      return { el, w: Math.min(b.width, b.height * 2.2), len: el.textContent.length };
    });
    this.labelK = null;
    // Benim konumum
    const marks = this.svg.querySelector('#marks');
    const g = me && this.geo.byId.get(me.region.id);
    marks.innerHTML = g ? `<circle class="me" cx="${g.cx}" cy="${g.cy}" r="1"/>` : '';
    if (this.selected) this.select(this.selected);
    this.apply();
  }
}
