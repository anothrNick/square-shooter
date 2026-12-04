import { BUNKER, FAIRWAY, FRINGE, GREEN, holeDirAt, normalAt, outOfBounds, PATH, ROUGH, surfAt, TEE, vnoise, WATER, type Course, type Surface } from '../course';

/**
 * The course's ground, painted into image tiles once and then just copied to the screen:
 * surfaces (with mowing stripes on fairways and greens), sand lips and shorelines, and hill
 * shading from the height map. Two levels of detail: close-up tiles at 8 pixels a metre, and
 * coarse ones at 2 pixels a metre for when the camera pulls back to follow a shot.
 */

const HI = { ppm: 8, size: 32 }; // 32 m tiles, 256 px
const LO = { ppm: 2, size: 128 }; // 128 m tiles, 256 px

type RGB = [number, number, number];
// flat, bright colours in the shooter's meadow family
const BASE: Record<Surface, RGB> = {
  [ROUGH]: [84, 158, 62],
  [FAIRWAY]: [116, 194, 82],
  [GREEN]: [136, 212, 100],
  [TEE]: [120, 198, 86],
  [BUNKER]: [238, 222, 170],
  [WATER]: [74, 144, 200],
  [FRINGE]: [124, 202, 90],
  [PATH]: [198, 188, 162],
};
const ALT: Partial<Record<Surface, RGB>> = {
  [FAIRWAY]: [126, 204, 92],
  [GREEN]: [145, 220, 108],
  [TEE]: [130, 208, 96],
};
/** how strongly slopes are shaded */
const SHADE = 1.5;

/** light from the north-west, a little above the horizon's middle */
const LX = -0.5;
const LY = -0.55;
const LZ = 0.67;

export class Terrain {
  private hi = new Map<number, HTMLCanvasElement>();
  private lo = new Map<number, HTMLCanvasElement>();
  /** how many close-up tiles to keep (oldest dropped first) */
  private maxHi = 90;

  constructor(private c: Course) {}

  private key(ix: number, iy: number) {
    return iy * 1000 + ix;
  }

  /** Paints the visible ground. `budget`: milliseconds to spend painting new tiles this frame. */
  /** `zooming`: the camera's zoom is changing (the close-up tiles are smoothed so their pixels don't crawl) */
  draw(ctx: CanvasRenderingContext2D, cam: { x: number; y: number; zoom: number }, ppm: number, vw: number, vh: number, zooming = false, budget = 6) {
    const s = ppm * cam.zoom;
    const x0 = cam.x - vw / 2 / s;
    const y0 = cam.y - vh / 2 / s;
    const x1 = cam.x + vw / 2 / s;
    const y1 = cam.y + vh / 2 / s;
    const t0 = performance.now();
    const useHi = s >= 5;
    // the coarse tiles always go down first (they fill any close-up tile not painted yet)
    ctx.imageSmoothingEnabled = true;
    this.layer(ctx, LO, this.lo, x0, y0, x1, y1, cam, s, vw, vh, t0, useHi ? budget * 0.4 : budget, true);
    if (useHi) {
      // close up: crisp pixels, like the shooter's art (smoothed mid-zoom: crisp pixels changing size every frame shimmer)
      ctx.imageSmoothingEnabled = zooming;
      this.layer(ctx, HI, this.hi, x0, y0, x1, y1, cam, s, vw, vh, t0, budget, false);
      ctx.imageSmoothingEnabled = true;
      while (this.hi.size > this.maxHi) this.hi.delete(this.hi.keys().next().value!);
    }
    ctx.imageSmoothingEnabled = false;
  }

  private layer(
    ctx: CanvasRenderingContext2D,
    L: { ppm: number; size: number },
    cache: Map<number, HTMLCanvasElement>,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    cam: { x: number; y: number },
    s: number,
    vw: number,
    vh: number,
    t0: number,
    budget: number,
    always: boolean,
  ) {
    const ix0 = Math.max(0, Math.floor(x0 / L.size));
    const iy0 = Math.max(0, Math.floor(y0 / L.size));
    const ix1 = Math.min(Math.ceil(this.c.w / L.size) - 1, Math.floor(x1 / L.size));
    const iy1 = Math.min(Math.ceil(this.c.h / L.size) - 1, Math.floor(y1 / L.size));
    // nearest the middle first
    const todo: [number, number, number][] = [];
    for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) todo.push([ix, iy, Math.hypot((ix + 0.5) * L.size - cam.x, (iy + 0.5) * L.size - cam.y)]);
    todo.sort((a, b) => a[2] - b[2]);
    for (const [ix, iy] of todo) {
      const k = this.key(ix, iy);
      let tile = cache.get(k);
      if (!tile) {
        // out of time: the coarse layer still paints its first tile so there's never a hole
        if (performance.now() - t0 > budget && !(always && cache.size === 0)) continue;
        tile = this.paint(L, ix, iy);
        cache.set(k, tile);
      } else if (!always) {
        // keep recently used tiles
        cache.delete(k);
        cache.set(k, tile);
      }
      const sx = (ix * L.size - cam.x) * s + vw / 2;
      const sy = (iy * L.size - cam.y) * s + vh / 2;
      const sz = L.size * s;
      // exactly where it belongs (no rounding: rounded tiles jump a pixel against everything else
      // as the zoom changes), with a hair of overlap to hide seams between tiles
      ctx.drawImage(tile, sx, sy, sz + 0.75, sz + 0.75);
    }
  }

  /** Paints one tile. */
  private paint(L: { ppm: number; size: number }, ix: number, iy: number): HTMLCanvasElement {
    const c = this.c;
    const px = L.size * L.ppm;
    const cv = document.createElement('canvas');
    cv.width = cv.height = px;
    const g = cv.getContext('2d')!;
    const img = g.createImageData(px, px);
    const d = img.data;
    // surfaces on a grid (every other pixel close up), with a ring around for edge checks
    const step = L.ppm >= 8 ? 2 : 1;
    const n = px / step;
    const ox = ix * L.size;
    const oy = iy * L.size;
    const m = 1 / L.ppm;
    const grid = new Uint8Array((n + 2) * (n + 2));
    const dirs = new Float32Array((n + 2) * (n + 2) * 2);
    for (let gy = -1; gy <= n; gy++)
      for (let gx = -1; gx <= n; gx++) {
        const wx = ox + (gx + 0.5) * step * m;
        const wy = oy + (gy + 0.5) * step * m;
        const sIdx = (gy + 1) * (n + 2) + gx + 1;
        const sf = surfAt(c, wx, wy);
        grid[sIdx] = sf;
        if (sf === FAIRWAY || sf === GREEN || sf === TEE || sf === FRINGE) {
          const hd = holeDirAt(c, wx, wy);
          dirs[sIdx * 2] = hd.dx;
          dirs[sIdx * 2 + 1] = hd.dy;
        }
      }
    // light and texture change slowly (the height map is on a 2 m grid): work them out per 2×2
    // pixel block (hill shading, broad patches, out of bounds), then per pixel only the colour
    const B = 2;
    const nb = px / B;
    const shade = new Float32Array(nb * nb);
    const patch = new Float32Array(nb * nb);
    const nrm = { x: 0, y: 0, z: 1 };
    for (let by = 0; by < nb; by++)
      for (let bx = 0; bx < nb; bx++) {
        const wx = ox + (bx + 0.5) * B * m;
        const wy = oy + (by + 0.5) * B * m;
        normalAt(c, wx, wy, nrm);
        const lit = nrm.x * LX + nrm.y * LY + nrm.z * LZ;
        shade[by * nb + bx] = (1 + (lit - LZ) * SHADE) * (outOfBounds(c, wx, wy) ? 0.82 : 1);
        patch[by * nb + bx] = vnoise(wx * 0.3, wy * 0.3) * 0.035 + vnoise(wx * 0.07 + 9, wy * 0.07) * 0.03;
      }
    for (let py = 0; py < px; py++) {
      const wy = oy + (py + 0.5) * m;
      for (let pxi = 0; pxi < px; pxi++) {
        const wx = ox + (pxi + 0.5) * m;
        const gx = Math.floor(pxi / step);
        const gy = Math.floor(py / step);
        const sIdx = (gy + 1) * (n + 2) + gx + 1;
        let sf = grid[sIdx] as Surface;
        // edges: a darker lip round the sand, lighter shallows at the shore, a fringe line on greens
        const edge = grid[sIdx - 1] !== sf || grid[sIdx + 1] !== sf || grid[sIdx - (n + 2)] !== sf || grid[sIdx + (n + 2)] !== sf;
        // (along an edge, every pixel gets its own surface, so outlines are smooth, not stair-stepped)
        if (edge && step > 1) sf = surfAt(c, wx, wy);
        let [r, gg, b] = BASE[sf];
        if (sf === FAIRWAY || sf === GREEN || sf === TEE) {
          const dx = dirs[sIdx * 2];
          const dy = dirs[sIdx * 2 + 1];
          const lane = sf === GREEN ? 2.2 : 5;
          const across = -wx * dy + wy * dx;
          if (Math.floor(across / lane) % 2 === 0) [r, gg, b] = ALT[sf]!;
        }
        const bi = Math.floor(py / B) * nb + Math.floor(pxi / B);
        // gentle variation: broad patches, a little fine grain (a cheap hash, not noise)
        const grain = ((((pxi * 73856093) ^ (py * 19349663) ^ (ox * 83492791)) >>> 0) % 1000) / 1000 - 0.5;
        let k = 1 + patch[bi] + grain * (sf === ROUGH ? 0.05 : 0.018);
        if (edge) {
          if (sf === BUNKER) k *= 0.84;
          else if (sf === WATER) {
            r = 92;
            gg = 160;
            b = 200;
          } else if (sf === GREEN) k *= 0.96;
        }
        // (water stays flat: no hill shading)
        if (sf === WATER) k = 1 + patch[bi] * 1.6;
        else k *= shade[bi];
        const i = (py * px + pxi) * 4;
        d[i] = r * k;
        d[i + 1] = gg * k;
        d[i + 2] = b * k;
        d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return cv;
  }

  /** A whole-course picture for the minimap (1 pixel = `mpp` metres). */
  static overview(c: Course, mpp = 4): HTMLCanvasElement {
    const w = Math.ceil(c.w / mpp);
    const h = Math.ceil(c.h / mpp);
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d')!;
    const img = g.createImageData(w, h);
    const nrm = { x: 0, y: 0, z: 1 };
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const wx = (x + 0.5) * mpp;
        const wy = (y + 0.5) * mpp;
        const sf = surfAt(c, wx, wy);
        const [r, gg, b] = BASE[sf];
        normalAt(c, wx, wy, nrm);
        let k = sf === WATER ? 1 : 1 + (nrm.x * LX + nrm.y * LY + nrm.z * LZ - LZ) * SHADE;
        if (outOfBounds(c, wx, wy)) k *= 0.75;
        const i = (y * w + x) * 4;
        img.data[i] = r * k;
        img.data[i + 1] = gg * k;
        img.data[i + 2] = b * k;
        img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    // trees as dark dots, so the woods read on the map
    g.fillStyle = 'rgba(30, 80, 30, 0.75)';
    for (const t of c.trees) {
      g.beginPath();
      g.arc(t.x / mpp, t.y / mpp, Math.max(0.8, t.r / mpp), 0, Math.PI * 2);
      g.fill();
    }
    return cv;
  }
}
