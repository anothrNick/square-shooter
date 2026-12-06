import type { Vec } from '../../shared/math';

/**
 * Pixel-art finishing for the characters.
 *
 * A figure is drawn into a small offscreen buffer at one art pixel per world pixel, then cleaned up
 * the way a pixel artist would leave it: every pixel either fully there or not (no soft edges), a
 * one-pixel outline round the silhouette in a darker shade of whatever it borders (a "selective
 * outline", not flat black), and a lighter pixel along top edges where the light catches. The
 * result is put back with hard pixels wherever the canvas scale allows it cleanly (see `crispAt`).
 *
 * Inside the figure, limbs and guns are drawn with the primitives below, which only ever fill whole
 * pixels (a rotated canvas rect would blend its edge into whatever is underneath and leave muddy
 * in-between colours).
 */

let buf: HTMLCanvasElement | null = null;
let bctx: CanvasRenderingContext2D | null = null;

/**
 * The area drawn into since the last layer, in buffer pixels: only that gets read back and
 * finished (a figure covers a small part of its box, and reading back the whole box was most of
 * the cost). Everything in a figure is drawn with fillRect, so the buffer's fillRect keeps it.
 */
let bx0 = 0;
let by0 = 0;
let bx1 = 0;
let by1 = 0;
/** drawing under a transform (a roll): the tracked rects can't be trusted, finish the whole box */
let loose = false;

function resetBounds() {
  bx0 = by0 = Infinity;
  bx1 = by1 = -Infinity;
}

function buffer(w: number, h: number): CanvasRenderingContext2D {
  if (!buf) {
    buf = document.createElement('canvas');
    const b = buf.getContext('2d', { willReadFrequently: true })!;
    const fill = b.fillRect.bind(b);
    b.fillRect = (x: number, y: number, rw: number, rh: number) => {
      if (x < bx0) bx0 = x;
      if (y < by0) by0 = y;
      if (x + rw > bx1) bx1 = x + rw;
      if (y + rh > by1) by1 = y + rh;
      fill(x, y, rw, rh);
    };
    bctx = b;
  }
  if (buf.width < w + 2 || buf.height < h + 2) {
    buf.width = Math.max(buf.width, w + 2);
    buf.height = Math.max(buf.height, h + 2);
  }
  const b = bctx!;
  b.setTransform(1, 0, 0, 1, 0, 0);
  b.globalAlpha = 1;
  b.globalCompositeOperation = 'source-over';
  b.imageSmoothingEnabled = false;
  // (a pixel past the box too: a smooth scale samples just outside what it draws, and an older,
  // bigger sprite may have left something there)
  b.clearRect(0, 0, w + 2, h + 2);
  return b;
}

/**
 * A stand-in for the canvas that draws straight into an array of pixels. A figure is nothing but
 * whole-pixel rects in flat colours, which this fills far faster than a canvas can and with no read
 * back afterwards. It covers what figures use: fillStyle, fillRect, and save / restore / translate.
 * A pixel is filled when its centre is inside the rect.
 */
class SoftCtx {
  w = 0;
  h = 0;
  data = new Uint32Array(0);
  private color = 0;
  private style = '';
  private tx = 0;
  private ty = 0;
  private stack: number[] = [];
  /** the area filled since the last reset */
  x0 = 0;
  y0 = 0;
  x1 = 0;
  y1 = 0;

  reset(w: number, h: number) {
    this.w = w;
    this.h = h;
    if (this.data.length < w * h) this.data = new Uint32Array(w * h);
    this.tx = this.ty = 0;
    this.stack.length = 0;
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
  }
  /** clear what's been drawn since the last reset (only that area is dirty) */
  clearDrawn() {
    if (this.x1 > this.x0) for (let y = this.y0; y < this.y1; y++) this.data.fill(0, y * this.w + this.x0, y * this.w + this.x1);
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
  }
  set fillStyle(s: string) {
    if (s !== this.style) {
      this.style = s;
      this.color = parseColor(s);
    }
  }
  get fillStyle() {
    return this.style;
  }
  fillRect(x: number, y: number, w: number, h: number) {
    if (w < 0) {
      x += w;
      w = -w;
    }
    if (h < 0) {
      y += h;
      h = -h;
    }
    const X0 = Math.max(0, Math.round(x + this.tx));
    const X1 = Math.min(this.w, Math.round(x + w + this.tx));
    const Y0 = Math.max(0, Math.round(y + this.ty));
    const Y1 = Math.min(this.h, Math.round(y + h + this.ty));
    if (X1 <= X0 || Y1 <= Y0) return;
    if (X0 < this.x0) this.x0 = X0;
    if (Y0 < this.y0) this.y0 = Y0;
    if (X1 > this.x1) this.x1 = X1;
    if (Y1 > this.y1) this.y1 = Y1;
    const d = this.data;
    const c = this.color;
    const W = this.w;
    for (let yy = Y0; yy < Y1; yy++) d.fill(c, yy * W + X0, yy * W + X1);
  }
  save() {
    this.stack.push(this.tx, this.ty);
  }
  restore() {
    if (this.stack.length) {
      this.ty = this.stack.pop()!;
      this.tx = this.stack.pop()!;
    }
  }
  translate(x: number, y: number) {
    this.tx += x;
    this.ty += y;
  }
}

const colorCache = new Map<string, number>();
/** '#rgb', '#rrggbb' or 'rgb(r,g,b)' → an opaque pixel word (little-endian: 0xAABBGGRR) */
function parseColor(s: string): number {
  let v = colorCache.get(s);
  if (v === undefined) {
    let r = 0;
    let g = 0;
    let b = 0;
    if (s[0] === '#') {
      const hx = s.slice(1);
      const n = parseInt(hx.length === 3 ? hx.split('').map((c) => c + c).join('') : hx.slice(0, 6), 16);
      r = (n >> 16) & 255;
      g = (n >> 8) & 255;
      b = n & 255;
    } else {
      const m = s.match(/[\d.]+/g);
      if (m) [r, g, b] = m.map(Number);
    }
    v = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    colorCache.set(s, v);
  }
  return v;
}

const soft = new SoftCtx();

/** How far down an outline darkens what it borders, and the cool tint it takes on. */
const OUTLINE_K = 0.3;
const OUTLINE_TINT = [14, 10, 24];
/** pixels along a top edge are lifted this much toward a warm white */
const RIM = 0.16;
/** slack round the tracked bounds: small translates inside a figure (a sprint lean), plus the outline */
const PAD = 5;

let accum = new Uint32Array(0);

/**
 * Draw `paint` into a w × h buffer (its own coordinates, 0,0 at the top-left), finish it as pixel
 * art, and put it on `ctx` with its top-left at (x, y) in ctx's current space.
 *
 * `paint` may call `layer()` to close off what it has drawn so far as one layer: each layer gets its
 * own outline, so a later one (an arm across the chest, a gun) is drawn over the earlier ones with a
 * dark line separating them, the way a pixel artist keeps overlapping parts readable.
 *
 * By default `paint` gets a fast stand-in for the canvas that only does fillRect, fillStyle and
 * translate (see SoftCtx), which is all a person needs. `canvas: true` gives it a real canvas
 * instead, for drawing that uses anything else: paths, strokes, rotation, see-through fills.
 */
export function pixelSprite(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, paint: Painter, o: PixelOpts = {}) {
  const r = renderSprite(w, h, paint, o);
  if (r) blit(ctx, r.src, r.sx, r.sy, r.sw, r.sh, x + r.ox, y + r.oy, o.alpha ?? 1);
}

type Painter = (b: CanvasRenderingContext2D, layer: () => void) => void;

export interface PixelOpts {
  /** drawn see-through (fading out) */
  alpha?: number;
  /** paint on a real canvas (paths, strokes, rotations…), not the fillRect-only stand-in */
  canvas?: boolean;
  /**
   * keep faint see-through pixels (a soft ground shadow drawn with the object) as they are,
   * rather than dropping them; only what's solid gets the hard edge and the outline
   */
  keepSoft?: boolean;
}

/**
 * Something drawn in world coordinates (the way the level draws its obstacles), finished as pixel
 * art: the box (x, y, w, h) is snapped to whole pixels and `paint` draws into it at its usual
 * coordinates. Faint pixels (shadows) stay soft.
 */
export function pixelWorld(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, paint: (b: CanvasRenderingContext2D) => void, alpha = 1) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  pixelSprite(ctx, bx, by, Math.ceil(w), Math.ceil(h), (b) => worldPaint(b, bx, by, paint), { canvas: true, keepSoft: true, alpha });
}

/** `pixelWorld`, kept to draw again: for things that don't change (draw it with `drawCached` at (bx, by)). */
export function cacheWorld(x: number, y: number, w: number, h: number, paint: (b: CanvasRenderingContext2D) => void): CachedSprite & { bx: number; by: number } {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  return { ...cacheSprite(Math.ceil(w), Math.ceil(h), (b) => worldPaint(b, bx, by, paint), { canvas: true, keepSoft: true }), bx, by };
}

function worldPaint(b: CanvasRenderingContext2D, bx: number, by: number, paint: (b: CanvasRenderingContext2D) => void) {
  b.save();
  b.translate(-bx, -by);
  paint(b);
  b.restore();
}

/** A finished sprite kept for reuse: its pixels, and where they sit in the sprite's box. */
export interface CachedSprite {
  canvas: HTMLCanvasElement | null;
  ox: number;
  oy: number;
}

/** Like `pixelSprite`, but keep the result to draw again with `drawCached`. */
export function cacheSprite(w: number, h: number, paint: Painter, o: PixelOpts = {}): CachedSprite {
  const r = renderSprite(w, h, paint, o);
  if (!r) return { canvas: null, ox: 0, oy: 0 };
  const c = document.createElement('canvas');
  c.width = r.sw;
  c.height = r.sh;
  c.getContext('2d')!.drawImage(r.src, r.sx, r.sy, r.sw, r.sh, 0, 0, r.sw, r.sh);
  return { canvas: c, ox: r.ox, oy: r.oy };
}

export function drawCached(ctx: CanvasRenderingContext2D, s: CachedSprite, x: number, y: number, alpha = 1) {
  if (s.canvas) blit(ctx, s.canvas, 0, 0, s.canvas.width, s.canvas.height, x + s.ox, y + s.oy, alpha);
}

function blit(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, alpha: number) {
  const smooth = ctx.imageSmoothingEnabled;
  const ga = ctx.globalAlpha;
  ctx.imageSmoothingEnabled = !crispAt(ctx);
  ctx.globalAlpha = ga * alpha;
  ctx.drawImage(src, sx, sy, sw, sh, dx, dy, sw, sh);
  ctx.globalAlpha = ga;
  ctx.imageSmoothingEnabled = smooth;
}

/**
 * Whether to scale a sprite with hard pixels on this canvas. Every art pixel should cover the same
 * whole number of screen pixels: at 1×, 2×, 3× that's exact. At an in-between scale, hard pixels
 * come out uneven (some one wide, some two) and shimmer as the camera moves, and shrunk below 1×
 * whole rows go missing, so there a smooth scale looks better. From 2.5× up the unevenness is too
 * small to notice.
 */
function crispAt(ctx: CanvasRenderingContext2D): boolean {
  const m = ctx.getTransform();
  const s = Math.hypot(m.a, m.b);
  return s >= 2.5 || (s >= 0.95 && Math.abs(s - Math.round(s)) < 0.06 && Math.abs(m.b) < 1e-6);
}

/** Paint and finish a sprite; the result is the area of the shared buffer holding it (until the next one). */
function renderSprite(w: number, h: number, paint: Painter, o: PixelOpts) {
  if (!o.canvas) return renderSoft(w, h, paint);
  const keepSoft = !!o.keepSoft;
  const b = buffer(w, h);
  const n = w * h;
  if (accum.length < n) accum = new Uint32Array(n);
  // the union of every layer's area, which is all that needs clearing, uploading and drawing
  let ux0 = w;
  let uy0 = h;
  let ux1 = 0;
  let uy1 = 0;
  // (paths and transforms aren't tracked: finish the whole box)
  loose = true;
  resetBounds();
  const layer = () => {
    let rx0: number, ry0: number, rx1: number, ry1: number;
    if (loose) {
      [rx0, ry0, rx1, ry1] = [0, 0, w, h];
    } else {
      if (bx1 <= bx0) return;
      rx0 = Math.max(0, Math.floor(bx0) - PAD);
      ry0 = Math.max(0, Math.floor(by0) - PAD);
      rx1 = Math.min(w, Math.ceil(bx1) + PAD);
      ry1 = Math.min(h, Math.ceil(by1) + PAD);
      if (rx1 <= rx0 || ry1 <= ry0) return;
    }
    const rw = rx1 - rx0;
    const rh = ry1 - ry0;
    // (the painter may be mid-transform, a roll say: keep it for the layers still to come)
    const m = b.getTransform();
    b.setTransform(1, 0, 0, 1, 0, 0);
    const img = b.getImageData(rx0, ry0, rw, rh);
    const d = new Uint32Array(img.data.buffer);
    if (finish(img.data, d, rw, rh, keepSoft)) {
      // every pixel is now fully there or not, so laying it over the others is a copy
      for (let yy = 0; yy < rh; yy++) {
        // first time this row of the union is touched it may hold an older figure's pixels
        const row = (ry0 + yy) * w + rx0;
        for (let xx = 0; xx < rw; xx++) {
          const v = d[yy * rw + xx];
          const inUnion = ry0 + yy >= uy0 && ry0 + yy < uy1 && rx0 + xx >= ux0 && rx0 + xx < ux1;
          if (v >>> 24) accum[row + xx] = v;
          else if (!inUnion) accum[row + xx] = 0;
        }
      }
      // (a new layer can widen the union: clear the strip it adds that this layer didn't cover)
      const nx0 = Math.min(ux0, rx0);
      const ny0 = Math.min(uy0, ry0);
      const nx1 = Math.max(ux1, rx1);
      const ny1 = Math.max(uy1, ry1);
      for (let yy = ny0; yy < ny1; yy++) {
        for (let xx = nx0; xx < nx1; xx++) {
          const inOld = yy >= uy0 && yy < uy1 && xx >= ux0 && xx < ux1;
          const inNew = yy >= ry0 && yy < ry1 && xx >= rx0 && xx < rx1;
          if (!inOld && !inNew) accum[yy * w + xx] = 0;
        }
      }
      [ux0, uy0, ux1, uy1] = [nx0, ny0, nx1, ny1];
    }
    b.clearRect(rx0, ry0, rw, rh);
    b.setTransform(m);
    resetBounds();
  };
  paint(b, layer);
  layer();
  loose = false;
  if (ux1 <= ux0) return null;
  const uw = ux1 - ux0;
  const uh = uy1 - uy0;
  b.setTransform(1, 0, 0, 1, 0, 0);
  const out = b.createImageData(uw, uh);
  const o32 = new Uint32Array(out.data.buffer);
  for (let yy = 0; yy < uh; yy++) o32.set(accum.subarray((uy0 + yy) * w + ux0, (uy0 + yy) * w + ux1), yy * uw);
  b.putImageData(out, ux0, uy0);
  return { src: buf!, sx: ux0, sy: uy0, sw: uw, sh: uh, ox: ux0, oy: uy0 };
}

/** The same as the canvas path, drawn into `soft`: each layer finished in place and copied over the ones before. */
function renderSoft(w: number, h: number, paint: (b: CanvasRenderingContext2D, layer: () => void) => void) {
  soft.reset(w, h);
  const n = w * h;
  if (accum.length < n) accum = new Uint32Array(n);
  if (scratch.length < n) scratch = new Uint32Array(n);
  let ux0 = w;
  let uy0 = h;
  let ux1 = 0;
  let uy1 = 0;
  const layer = () => {
    if (soft.x1 <= soft.x0) return;
    // the drawn area plus a pixel all round for the outline
    const rx0 = Math.max(0, soft.x0 - 1);
    const ry0 = Math.max(0, soft.y0 - 1);
    const rx1 = Math.min(w, soft.x1 + 1);
    const ry1 = Math.min(h, soft.y1 + 1);
    const rw = rx1 - rx0;
    const rh = ry1 - ry0;
    const d = scratch.subarray(0, rw * rh);
    for (let yy = 0; yy < rh; yy++) d.set(soft.data.subarray((ry0 + yy) * w + rx0, (ry0 + yy) * w + rx1), yy * rw);
    finish(new Uint8ClampedArray(d.buffer, d.byteOffset, rw * rh * 4), d, rw, rh);
    // initialise any part of the union this layer adds, then lay the layer over it
    const nx0 = Math.min(ux0, rx0);
    const ny0 = Math.min(uy0, ry0);
    const nx1 = Math.max(ux1, rx1);
    const ny1 = Math.max(uy1, ry1);
    for (let yy = ny0; yy < ny1; yy++) {
      const inOldRow = yy >= uy0 && yy < uy1;
      if (!inOldRow) accum.fill(0, yy * w + nx0, yy * w + nx1);
      else {
        if (nx0 < ux0) accum.fill(0, yy * w + nx0, yy * w + ux0);
        if (nx1 > ux1) accum.fill(0, yy * w + ux1, yy * w + nx1);
      }
    }
    [ux0, uy0, ux1, uy1] = [nx0, ny0, nx1, ny1];
    for (let yy = 0; yy < rh; yy++) {
      const row = (ry0 + yy) * w + rx0;
      const src = yy * rw;
      for (let xx = 0; xx < rw; xx++) {
        const v = d[src + xx];
        if (v) accum[row + xx] = v;
      }
    }
    soft.clearDrawn();
  };
  paint(soft as unknown as CanvasRenderingContext2D, layer);
  layer();
  if (ux1 <= ux0) return null;
  const uw = ux1 - ux0;
  const uh = uy1 - uy0;
  // (no reading back on this path, so the output canvas can live on the GPU: putting the pixels
  // there uploads just this patch, and drawing from it is cheap)
  if (!out) {
    out = document.createElement('canvas');
    outCtx = out.getContext('2d')!;
  }
  if (out.width < uw + 2 || out.height < uh + 2) {
    out.width = Math.max(out.width, uw + 2, 128);
    out.height = Math.max(out.height, uh + 2, 128);
  }
  if (!outImg || outImg.width !== uw || outImg.height !== uh) outImg = outCtx!.createImageData(uw, uh);
  const o32 = new Uint32Array(outImg.data.buffer);
  for (let yy = 0; yy < uh; yy++) o32.set(accum.subarray((uy0 + yy) * w + ux0, (uy0 + yy) * w + ux1), yy * uw);
  outCtx!.putImageData(outImg, 0, 0);
  outCtx!.clearRect(uw, 0, 2, uh + 2); // (see buffer(): nothing stale just outside)
  outCtx!.clearRect(0, uh, uw + 2, 2);
  return { src: out, sx: 0, sy: 0, sw: uw, sh: uh, ox: ux0, oy: uy0 };
}

let out: HTMLCanvasElement | null = null;
let outCtx: CanvasRenderingContext2D | null = null;
let outImg: ImageData | null = null;
let scratch = new Uint32Array(0);
let solid = new Uint8Array(0);

/**
 * Finish one layer in place (bytes `d8`, the same pixels as words `d`, 0xAABBGGRR); false if it's
 * empty. Integer maths on whole words throughout: this runs on every layer of every figure.
 */
function finish(_d8: Uint8ClampedArray, d: Uint32Array, w: number, h: number, keepSoft = false): boolean {
  const n = w * h;
  if (solid.length < n) solid = new Uint8Array(n);
  let any = false;
  // 1. hard edges: a pixel is either there or not
  for (let i = 0; i < n; i++) {
    const v = d[i];
    if (v >>> 24 >= 100) {
      d[i] = (v | 0xff000000) >>> 0;
      solid[i] = 1;
      any = true;
    } else {
      if (!keepSoft || v >>> 24 < 8) d[i] = 0;
      solid[i] = 0;
    }
  }
  if (!any) return keepSoft;
  // 2. rim light along top edges, 3. selective outline round the outside
  const rimK = Math.round(RIM * 256);
  const outK = Math.round(OUTLINE_K * 256);
  const [tr, tg, tb] = OUTLINE_TINT;
  for (let y = 0; y < h; y++) {
    const up = y > 0;
    const down = y + 1 < h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (solid[i]) {
        if (up && down && !solid[i - w] && solid[i + w]) {
          const v = d[i];
          const r = v & 255;
          const g = (v >>> 8) & 255;
          const b = (v >>> 16) & 255;
          d[i] = (0xff000000 | ((b + (((225 - b) * rimK * 0.8) >> 8)) << 16) | ((g + (((250 - g) * rimK) >> 8)) << 8) | (r + (((255 - r) * rimK) >> 8))) >>> 0;
        }
        continue;
      }
      // the neighbour it outlines: the one below first (feet, chin), then the sides, then above
      let j = -1;
      if (down && solid[i + w]) j = i + w;
      else if (x > 0 && solid[i - 1]) j = i - 1;
      else if (x + 1 < w && solid[i + 1]) j = i + 1;
      else if (up && solid[i - w]) j = i - w;
      if (j < 0) continue;
      const v = d[j];
      const r = ((v & 255) * outK >> 8) + tr;
      const g = (((v >>> 8) & 255) * outK >> 8) + tg;
      const b = (((v >>> 16) & 255) * outK >> 8) + tb;
      d[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    }
  }
  return true;
}

// --- whole-pixel primitives ---------------------------------------------------------------------

/**
 * A limb from a to b, `width` px thick, stamped pixel by pixel along the line. `lit` adds a
 * lighter stripe down the side facing up (toward the light), so it reads round, not flat.
 */
export function pixelLimb(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, width: number, color: string, lit?: string) {
  stamp(ctx, a, b, width, color, 0, 0);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (lit && width >= 3 && (Math.abs(dy) >= Math.abs(dx) * 1.6 || Math.abs(dx) >= Math.abs(dy) * 1.6)) {
    // (only along a limb near upright or level: on a diagonal the stripe breaks into dashes)
    // the perpendicular pointing up-screen
    const len = Math.hypot(dx, dy) || 1;
    let px = -dy / len;
    let py = dx / len;
    if (py > 0 || (py === 0 && px > 0)) {
      px = -px;
      py = -py;
    }
    const off = (width - 1) / 2;
    stamp(ctx, a, b, 1, lit, px * off, py * off);
  }
}

function stamp(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, size: number, color: string, ox: number, oy: number) {
  ctx.fillStyle = color;
  const ax = a.x + ox;
  const ay = a.y + oy;
  const dx = b.x + ox - ax;
  const dy = b.y + oy - ay;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  const half = size / 2;
  let lx = NaN;
  let ly = NaN;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = Math.round(ax + dx * t - half);
    const y = Math.round(ay + dy * t - half);
    if (x === lx && y === ly) continue;
    ctx.fillRect(x, y, size, size);
    lx = x;
    ly = y;
  }
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

/**
 * Rects authored in a local frame, turned by `angle` about `at` (local y mirrored when `flip`,
 * scaled by `scale`), drawn with nearest-neighbour sampling: each screen pixel takes the colour of
 * the last rect its centre falls in. Runs of one colour along a row go down as a single fill.
 */
export function pixelRotated(ctx: CanvasRenderingContext2D, rects: PixelRect[], at: Vec, angle: number, flip: boolean, scale = 1) {
  if (!rects.length) return;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const fy = flip ? -1 : 1;
  // bounds of every corner on screen
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    for (const [lx, ly] of [
      [r.x, r.y],
      [r.x + r.w, r.y],
      [r.x, r.y + r.h],
      [r.x + r.w, r.y + r.h],
    ]) {
      const sx = lx * scale;
      const sy = ly * scale * fy;
      const X = at.x + sx * cos - sy * sin;
      const Y = at.y + sx * sin + sy * cos;
      if (X < x0) x0 = X;
      if (X > x1) x1 = X;
      if (Y < y0) y0 = Y;
      if (Y > y1) y1 = Y;
    }
  }
  const px0 = Math.floor(x0);
  const px1 = Math.ceil(x1);
  const py0 = Math.floor(y0);
  const py1 = Math.ceil(y1);
  for (let py = py0; py < py1; py++) {
    let run: string | null = null;
    let runX = 0;
    for (let px = px0; px <= px1; px++) {
      let col: string | null = null;
      if (px < px1) {
        // screen pixel centre → local
        const dx = px + 0.5 - at.x;
        const dy = py + 0.5 - at.y;
        const lx = (dx * cos + dy * sin) / scale;
        const ly = ((-dx * sin + dy * cos) * fy) / scale;
        for (let k = rects.length - 1; k >= 0; k--) {
          const r = rects[k];
          if (lx >= r.x && lx < r.x + r.w && ly >= r.y && ly < r.y + r.h) {
            col = r.color;
            break;
          }
        }
      }
      if (col !== run) {
        if (run) {
          ctx.fillStyle = run;
          ctx.fillRect(runX, py, px - runX, 1);
        }
        run = col;
        runX = px;
      }
    }
  }
}
