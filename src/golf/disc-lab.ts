import { DISC_DT, DISCS, release, stepDisc, type Disc, type Release, type Style } from './disc';

/**
 * The disc flight lab (disc-lab.html, built beside the game): throws discs with the prototype flight model
 * and draws them from above and from the side, to tune how each disc type flies.
 */

const M2FT = 3.28084;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Pt {
  t: number;
  x: number;
  y: number;
  z: number;
  air: boolean;
  bank: number;
}
interface Flight {
  label: string;
  color: string;
  disc: Disc;
  pts: Pt[];
  landX: number;
  landY: number;
  stopX: number;
  stopY: number;
  maxR: number;
  apex: number;
  air: number;
  v: number;
}

const state = {
  view: 'compare' as 'compare' | 'fan' | 'power',
  style: 'rhbh' as Style,
  on: new Set(['PB', 'DW', 'AR', 'TH']),
  /** the disc the fans use: the last one clicked */
  focus: 'TH',
  /** animation clock (s), or null for the finished paths */
  anim: null as number | null,
};

function fly(d: Disc, r: Release, wind: { x: number; y: number }, label: string, color: string): Flight {
  const s = release(d, r);
  const pts: Pt[] = [];
  let i = 0;
  let maxR = 0;
  let air = 0;
  while (s.mode !== 'rest' && s.t < 25) {
    if (i++ % 4 === 0) pts.push({ t: s.t, x: s.x, y: s.y, z: s.z, air: s.mode === 'flight', bank: s.bank });
    stepDisc(d, s, { wind });
    maxR = Math.max(maxR, s.y);
    if (s.mode === 'flight') air = s.t;
  }
  pts.push({ t: s.t, x: s.x, y: s.y, z: s.z, air: false, bank: s.bank });
  return { label, color, disc: d, pts, landX: s.landX ?? s.x, landY: s.landY ?? s.y, stopX: s.x, stopY: s.y, maxR, apex: s.apex, air, v: d.v * r.power };
}

const num = (id: string) => Number($<HTMLInputElement>(id).value);

function baseRelease(): Release {
  return { power: num('power'), hyzer: num('hyzer'), nose: num('nose'), launch: num('launch'), aim: 0, style: state.style, spin: num('spin') };
}

function wind() {
  // "from" 0 is a headwind (blowing back at the thrower), 90 from the right
  const a = (num('windDir') * Math.PI) / 180;
  const w = num('wind');
  return { x: -Math.cos(a) * w, y: -Math.sin(a) * w };
}

function flights(): Flight[] {
  const r = baseRelease();
  const w = wind();
  if (state.view === 'compare') {
    return DISCS.filter((d) => state.on.has(d.id)).map((d) => fly(d, r, w, d.name, d.color));
  }
  const d = DISCS.find((x) => x.id === state.focus) ?? DISCS[0];
  if (state.view === 'fan') {
    const angles = [30, 15, 0, -15, -30];
    const cols = ['#5aa9ff', '#8fd0ff', '#f4f4f4', '#ffb37a', '#ff6b5a'];
    return angles.map((h, i) => fly(d, { ...r, hyzer: h }, w, `${d.name} · ${h > 0 ? `hyzer ${h}°` : h < 0 ? `anhyzer ${-h}°` : 'flat'}`, cols[i]));
  }
  const powers = [0.6, 0.75, 0.9, 1, 1.15];
  const cols = ['#6a7f5c', '#93ad7f', '#c6dcae', '#f0d24a', '#ff8a4a'];
  return powers.map((p, i) => fly(d, { ...r, power: p }, w, `${d.name} · ${Math.round(p * 100)}%`, cols[i]));
}

// ---- drawing ----

function fit(cv: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}

/** the points flown by time `t` (all of them when not animating) */
function upTo(f: Flight, t: number | null) {
  if (t === null) return f.pts;
  const out: Pt[] = [];
  for (const p of f.pts) {
    if (p.t > t) break;
    out.push(p);
  }
  return out;
}

function drawTop(fs: Flight[]) {
  const { g, w, h } = fit($('top'));
  const pad = 28;
  let far = 60;
  let wide = 25;
  for (const f of fs)
    for (const p of f.pts) {
      far = Math.max(far, p.x + 8);
      wide = Math.max(wide, Math.abs(p.y) + 6);
    }
  const sc = Math.min((h - pad * 2) / far, (w - pad * 2) / (wide * 2));
  const cx = w / 2;
  const by = h - pad;
  const X = (y: number) => cx + y * sc;
  const Y = (x: number) => by - x * sc;

  g.fillStyle = '#1f3318';
  g.fillRect(0, 0, w, h);
  // mowing stripes every 10 m
  for (let m = 0; m < far + 10; m += 10) {
    if ((m / 10) % 2) continue;
    g.fillStyle = '#233a1b';
    g.fillRect(0, Y(m + 10), w, 10 * sc);
  }
  // distance lines
  g.font = '11px system-ui';
  for (let m = 25; m < far + 25; m += 25) {
    g.strokeStyle = m % 50 ? '#ffffff14' : '#ffffff26';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, Y(m));
    g.lineTo(w, Y(m));
    g.stroke();
    g.fillStyle = '#ffffff70';
    g.fillText(`${m} m · ${Math.round(m * M2FT)} ft`, 8, Y(m) - 4);
  }
  // the centre line, and side lines every 10 m
  for (let s = -Math.floor(wide / 10) * 10; s <= wide; s += 10) {
    g.strokeStyle = s === 0 ? '#ffffff30' : '#ffffff0c';
    g.setLineDash(s === 0 ? [6, 6] : []);
    g.beginPath();
    g.moveTo(X(s), 0);
    g.lineTo(X(s), by);
    g.stroke();
    if (s !== 0) {
      g.fillStyle = '#ffffff50';
      g.fillText(`${Math.abs(s)} ${s < 0 ? 'L' : 'R'}`, X(s) + 3, by + 14);
    }
  }
  g.setLineDash([]);
  // tee pad
  g.fillStyle = '#8b8172';
  g.fillRect(cx - 1.2 * sc, by - 1 * sc, 2.4 * sc, 4 * sc);

  // wind arrow
  const wv = wind();
  const ws = Math.hypot(wv.x, wv.y);
  if (ws > 0) {
    const ax = w - 60;
    const ay = 50;
    const dx = wv.y / ws;
    const dy = -wv.x / ws;
    g.strokeStyle = '#cfe7ff';
    g.fillStyle = '#cfe7ff';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(ax - dx * 22, ay - dy * 22);
    g.lineTo(ax + dx * 22, ay + dy * 22);
    g.stroke();
    g.beginPath();
    g.moveTo(ax + dx * 28, ay + dy * 28);
    g.lineTo(ax + dx * 14 - dy * 8, ay + dy * 14 + dx * 8);
    g.lineTo(ax + dx * 14 + dy * 8, ay + dy * 14 - dx * 8);
    g.fill();
    g.font = '12px system-ui';
    g.textAlign = 'center';
    g.fillText(`${ws.toFixed(1)} m/s`, ax, ay + 44);
    g.textAlign = 'left';
  }

  for (const f of fs) {
    const pts = upTo(f, state.anim);
    if (pts.length < 2) continue;
    // shadow on the ground
    g.strokeStyle = '#00000040';
    g.lineWidth = 3;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(X(p.y), Y(p.x)) : g.moveTo(X(p.y), Y(p.x))));
    g.stroke();
    // the flight: thicker the higher it is; the slide along the ground is dotted
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      g.strokeStyle = f.color;
      g.lineWidth = b.air ? 1.5 + b.z * 0.18 : 1.5;
      g.setLineDash(b.air ? [] : [2, 3]);
      g.beginPath();
      g.moveTo(X(a.y), Y(a.x));
      g.lineTo(X(b.y), Y(b.x));
      g.stroke();
    }
    g.setLineDash([]);
    const last = pts[pts.length - 1];
    const done = state.anim === null || state.anim >= f.pts[f.pts.length - 1].t;
    if (done) {
      // landing ×, resting disc
      const lx = X(f.landY);
      const ly = Y(f.landX);
      g.strokeStyle = f.color;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(lx - 4, ly - 4);
      g.lineTo(lx + 4, ly + 4);
      g.moveTo(lx + 4, ly - 4);
      g.lineTo(lx - 4, ly + 4);
      g.stroke();
      g.fillStyle = f.color;
      g.beginPath();
      g.arc(X(f.stopY), Y(f.stopX), 5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#0008';
      g.lineWidth = 1;
      g.stroke();
    } else {
      // the disc in flight, squashed by its bank
      g.save();
      g.translate(X(last.y), Y(last.x));
      g.fillStyle = f.color;
      g.strokeStyle = '#000a';
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(0, 0, Math.max(1.5, 7 * Math.cos(last.bank)), 7, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.restore();
    }
  }
}

function drawSide(fs: Flight[]) {
  const { g, w, h } = fit($('sideCv'));
  const padL = 40;
  const padB = 20;
  let far = 60;
  let top = 8;
  for (const f of fs)
    for (const p of f.pts) {
      far = Math.max(far, p.x + 8);
      top = Math.max(top, p.z + 2);
    }
  const sx = (w - padL - 16) / far;
  const sy = (h - padB - 12) / top;
  const X = (x: number) => padL + x * sx;
  const Y = (z: number) => h - padB - z * sy;
  g.fillStyle = '#18270f';
  g.fillRect(0, 0, w, h);
  g.font = '11px system-ui';
  for (let z = 5; z < top; z += 5) {
    g.strokeStyle = '#ffffff10';
    g.beginPath();
    g.moveTo(padL, Y(z));
    g.lineTo(w, Y(z));
    g.stroke();
    g.fillStyle = '#ffffff60';
    g.fillText(`${z} m`, 6, Y(z) + 4);
  }
  for (let m = 25; m < far; m += 25) {
    g.strokeStyle = '#ffffff10';
    g.beginPath();
    g.moveTo(X(m), 0);
    g.lineTo(X(m), h - padB);
    g.stroke();
    g.fillStyle = '#ffffff60';
    g.fillText(`${m}`, X(m) - 8, h - 5);
  }
  g.fillStyle = '#2c4a22';
  g.fillRect(0, Y(0), w, padB);
  for (const f of fs) {
    const pts = upTo(f, state.anim).filter((p) => p.air);
    if (pts.length < 2) continue;
    g.strokeStyle = f.color;
    g.lineWidth = 2;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.z)) : g.moveTo(X(p.x), Y(p.z))));
    g.stroke();
  }
}

function side(y: number) {
  if (Math.abs(y) < 0.5) return 'centre';
  return `${Math.abs(y).toFixed(1)} m ${y < 0 ? 'L' : 'R'}`;
}

function table(fs: Flight[]) {
  $('rows').innerHTML = fs
    .map((f) => {
      const land = Math.hypot(f.landX, f.landY);
      const stop = Math.hypot(f.stopX, f.stopY);
      return `<tr>
        <td><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${f.color};margin-right:6px"></span>${f.label}</td>
        <td>${land.toFixed(1)} m · ${Math.round(land * M2FT)} ft</td>
        <td>${stop.toFixed(1)} m</td>
        <td>${f.maxR > 0.5 ? `${f.maxR.toFixed(1)} m` : '—'}</td>
        <td>${side(f.stopY)}</td>
        <td>${f.apex.toFixed(1)} m</td>
        <td>${f.air.toFixed(1)} s</td>
        <td>${f.v.toFixed(1)} m/s</td>
      </tr>`;
    })
    .join('');
}

let current: Flight[] = [];
function render() {
  drawTop(current);
  drawSide(current);
}
function recompute() {
  current = flights();
  table(current);
  render();
}

// ---- controls ----

function discList() {
  $('discs').innerHTML = DISCS.map(
    (d) => `<label class="disc" data-id="${d.id}" title="Click the name to use it in the fans">
      <input type="checkbox" ${state.on.has(d.id) ? 'checked' : ''} />
      <span class="chip" style="background:${d.color}${state.focus === d.id ? ';box-shadow:0 0 0 2px #fff' : ''}"></span>
      <span>${d.name} <span class="kind">${d.kind}</span></span>
      <span class="nums">${d.speed} / ${d.glide} / ${d.turn} / ${d.fade}</span>
    </label>`,
  ).join('');
  for (const el of Array.from($('discs').querySelectorAll<HTMLElement>('.disc'))) {
    const id = el.dataset.id!;
    const box = el.querySelector('input')!;
    box.addEventListener('change', () => {
      if (box.checked) state.on.add(id);
      else state.on.delete(id);
      state.focus = id;
      discList();
      recompute();
    });
  }
}

const HINTS = {
  compare: 'Every ticked disc with the same throw.',
  fan: 'The ringed disc (the last one you clicked) at five release angles.',
  power: 'The ringed disc at five powers: a soft throw fades early, a hard one turns.',
};

function outputs() {
  const fmt: Record<string, (v: number) => string> = {
    hyzer: (v) => (v > 0 ? `${v}° hz` : v < 0 ? `${-v}° an` : 'flat'),
    power: (v) => `${Math.round(v * 100)}%`,
    launch: (v) => `${v}°`,
    nose: (v) => `${v > 0 ? '+' : ''}${v}°`,
    spin: (v) => `${Math.round(v * 100)}%`,
    wind: (v) => `${v} m/s`,
    windDir: (v) => (v === 0 ? 'head' : v === 180 ? 'tail' : v === 90 ? 'right' : v === 270 ? 'left' : `${v}°`),
  };
  for (const [id, f] of Object.entries(fmt)) {
    const el = $<HTMLInputElement>(id);
    (el.nextElementSibling as HTMLOutputElement).textContent = f(Number(el.value));
  }
}

function seg(id: string, attr: string, set: (v: string) => void) {
  for (const b of Array.from($(id).querySelectorAll<HTMLButtonElement>('button'))) {
    b.addEventListener('click', () => {
      for (const o of Array.from($(id).querySelectorAll('button'))) o.classList.toggle('on', o === b);
      set(b.dataset[attr]!);
      recompute();
    });
  }
}

seg('view', 'v', (v) => {
  state.view = v as typeof state.view;
  $('viewHint').textContent = HINTS[state.view];
});
seg('style', 's', (v) => (state.style = v as Style));
for (const id of ['hyzer', 'power', 'launch', 'nose', 'spin', 'wind', 'windDir']) {
  $(id).addEventListener('input', () => {
    outputs();
    recompute();
  });
}

let raf = 0;
$('throw').addEventListener('click', () => {
  cancelAnimationFrame(raf);
  const end = Math.max(...current.map((f) => f.pts[f.pts.length - 1].t));
  const t0 = performance.now();
  const tick = (now: number) => {
    state.anim = (now - t0) / 1000;
    render();
    if (state.anim < end) raf = requestAnimationFrame(tick);
    else {
      state.anim = null;
      render();
    }
  };
  raf = requestAnimationFrame(tick);
});

window.addEventListener('resize', render);
$('viewHint').textContent = HINTS.compare;
discList();
outputs();
recompute();
// for poking at it from the console
Object.assign(window, { DISCS, DISC_DT });
