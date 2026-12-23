/**
 * ambient.js
 * ----------------------------------------------------------------------------
 * Purely decorative life over the city, drawn on top of everything:
 *
 *   - cloud shadows: soft dark blobs that drift with the wind across the
 *     whole map (they darken roofs and roads alike, like real cloud shade)
 *   - birds: now and then a small flock flaps across the sky
 *
 * Nothing here touches the simulation, so it uses Math.random() freely.
 * The renderer skips this layer when ambient effects are switched off
 * (Settings) or the player's system asks for reduced motion. It also sets
 * `shade` (cloud shadows need sunshine: none at night or under overcast)
 * and `birdsOk` (no new flocks at night or in rain and snow).
 * ----------------------------------------------------------------------------
 */

import { HALF_W, HALF_H } from '../config.js';

const WIND = { x: 7, y: 2.2 }; // world px per second (same direction for clouds and birds)

export class Ambient {
  constructor() {
    this.clouds = [];
    this.flocks = [];
    this.nextFlock = 6 + Math.random() * 10; // seconds until the first flock
    this.bounds = null;
    this.shade = 1; // 0..1 strength of cloud shadows
    this.birdsOk = true; // may new flocks start?
  }

  /** Scatter clouds over a map of w x h tiles (call when a game is attached). */
  reset(mapW, mapH) {
    // World-space extent of the map diamond, unturned: every map is square
    // (MAP_SIZES), so the view turn (render/view.js) leaves it the same.
    this.bounds = { x0: -mapH * HALF_W, x1: mapW * HALF_W, y0: 0, y1: (mapW + mapH) * HALF_H };
    const b = this.bounds;
    const area = (b.x1 - b.x0) * (b.y1 - b.y0);
    const count = Math.max(4, Math.min(14, Math.round(area / 450000)));
    this.clouds = [];
    for (let k = 0; k < count; k++) this.clouds.push(this.makeCloud(b.x0 + Math.random() * (b.x1 - b.x0), b.y0 + Math.random() * (b.y1 - b.y0)));
    this.flocks = [];
  }

  makeCloud(x, y) {
    const size = 90 + Math.random() * 140;
    const puffs = [];
    const n = 3 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) {
      puffs.push({ dx: (Math.random() - 0.5) * size * 1.4, dy: (Math.random() - 0.5) * size * 0.45, r: size * (0.45 + Math.random() * 0.35) });
    }
    return { x, y, puffs, alpha: 0.09 + Math.random() * 0.06, speed: 0.7 + Math.random() * 0.6 };
  }

  update(dt) {
    const b = this.bounds;
    if (!b) return;
    const w = b.x1 - b.x0;
    for (const c of this.clouds) {
      c.x += WIND.x * c.speed * dt;
      c.y += WIND.y * c.speed * dt;
      // Wrap around the map so the sky never empties.
      if (c.x > b.x1 + 300) c.x -= w + 600;
      if (c.y > b.y1 + 200) c.y -= b.y1 - b.y0 + 400;
    }
    this.nextFlock -= dt;
    if (this.nextFlock <= 0) {
      this.nextFlock = 25 + Math.random() * 35;
      if (this.birdsOk) this.spawnFlock();
    }
    for (const f of this.flocks) {
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.t += dt;
    }
    this.flocks = this.flocks.filter((f) => f.t < f.life);
  }

  /** A V of 4-9 birds entering from the left edge of the current view. */
  spawnFlock(view) {
    const v = view || this.lastView;
    if (!v) return;
    const n = 4 + Math.floor(Math.random() * 6);
    const birds = [];
    for (let k = 0; k < n; k++) {
      const side = k % 2 ? 1 : -1;
      const rank = Math.ceil(k / 2);
      birds.push({ dx: -rank * 16, dy: side * rank * 9 + (Math.random() - 0.5) * 4, phase: Math.random() * 6 });
    }
    const speed = 55 + Math.random() * 25;
    const y = v.y + v.h * (0.15 + Math.random() * 0.55);
    this.flocks.push({ x: v.x - 60, y, vx: speed, vy: speed * (Math.random() - 0.5) * 0.25, t: 0, life: (v.w + 200) / speed, birds });
  }

  /**
   * The cloud shadows' puffs in view this frame, in device px: { sx, sy, r,
   * alpha } (none without sunshine). Also notes the view for the next flock.
   * The back end draws them as quads of one soft disc (cloudPuffSpec()).
   */
  puffs(cam, view) {
    this.lastView = view;
    const out = [];
    if (!(this.shade > 0.03)) return out;
    const k = cam.scale;
    for (const c of this.clouds) {
      for (const p of c.puffs) {
        const wx = c.x + p.dx;
        const wy = c.y + p.dy;
        if (wx + p.r < view.x || wx - p.r > view.x + view.w || wy + p.r < view.y || wy - p.r > view.y + view.h) continue;
        out.push({ sx: (wx - cam.x) * k, sy: (wy - cam.y) * k, r: p.r * k, alpha: Number((c.alpha * this.shade).toFixed(3)) });
      }
    }
    return out;
  }

  /** One flock's birds and their shadows, in device px. */
  drawFlock(ctx, f, cam, time) {
    const k = cam.scale;
    for (const bd of f.birds) {
      const sx = (f.x + bd.dx - cam.x) * k;
      const sy = (f.y + bd.dy - cam.y) * k;
      const flap = Math.sin(time * 11 + bd.phase);
      const wing = 4.5 * k;
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = 1.2 * k;
      ctx.beginPath();
      ctx.moveTo(sx - wing + 30 * k, sy + 60 * k);
      ctx.lineTo(sx + 30 * k, sy + 60 * k + flap * 1.5 * k);
      ctx.lineTo(sx + wing + 30 * k, sy + 60 * k);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(40,34,30,0.85)';
      ctx.lineWidth = 1.3 * k;
      ctx.beginPath();
      ctx.moveTo(sx - wing, sy - flap * 2.5 * k);
      ctx.quadraticCurveTo(sx - wing * 0.4, sy - 1.5 * k, sx, sy);
      ctx.quadraticCurveTo(sx + wing * 0.4, sy - 1.5 * k, sx + wing, sy - flap * 2.5 * k);
      ctx.stroke();
    }
  }

  /** The device px box a flock paints into: its birds and their shadows 30 and 60 world px off. */
  flockBox(f, cam) {
    const k = cam.scale;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const bd of f.birds) {
      const sx = (f.x + bd.dx - cam.x) * k;
      const sy = (f.y + bd.dy - cam.y) * k;
      x0 = Math.min(x0, sx - 6 * k);
      y0 = Math.min(y0, sy - 5 * k);
      x1 = Math.max(x1, sx + 36 * k);
      y1 = Math.max(y1, sy + 63 * k);
    }
    return [x0, y0, x1, y1];
  }
}

/** The cloud shade's colour, and its puffs' height to width (an ellipse cut from a round gradient). */
export const CLOUD_RGB = '18,28,48';
export const CLOUD_SQUASH = 0.55;

/**
 * One cloud puff's shape in white, as Ambient.draw paints it with r =
 * `size` / 2 (alpha 1 at the middle): the WebGL back end stretches it over
 * each puff and tints it the shade's colour and strength.
 */
export function cloudPuffSpec(size = 512) {
  const r = size / 2;
  const h = Math.ceil(size * CLOUD_SQUASH);
  return {
    w: size,
    h,
    draw(ctx) {
      const g = ctx.createRadialGradient(r, h / 2, r * 0.15, r, h / 2, r);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(r, h / 2, r, r * CLOUD_SQUASH, 0, 0, Math.PI * 2);
      ctx.fill();
    },
  };
}

/**
 * A few gulls wheeling over the fishing ground at screen point (x, y) (the
 * water's surface, device px), and now and then a fish rising. `t` is the
 * time in seconds (0 for a still picture), `seed` keeps grounds out of step.
 */
export function drawGulls(ctx, x, y, k, t, seed) {
  // rings where fish rise
  for (let n = 0; n < 2; n++) {
    const p = (t * 0.35 + n * 0.5 + seed * 0.13) % 1;
    ctx.strokeStyle = `rgba(235,245,250,${0.45 * (1 - p)})`;
    ctx.lineWidth = 0.8 * k;
    ctx.beginPath();
    ctx.ellipse(x + (n ? 9 : -7) * k, y + (n ? -2 : 3) * k, (2 + p * 9) * k, (1 + p * 4.5) * k, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let g = 0; g < 4; g++) {
    const a = t * (0.55 + g * 0.08) + g * 1.7 + seed;
    const r = (12 + g * 4) * k;
    const gx = x + Math.cos(a) * r;
    const gy = y - (26 + g * 5 + Math.sin(a * 1.3) * 3) * k + Math.sin(a) * r * 0.45;
    const flap = Math.sin(t * 9 + g * 2.1) * 1.8 * k;
    const s = (4.8 + (g % 2) * 0.8) * k;
    // shadow on the water
    ctx.fillStyle = 'rgba(0,30,50,0.18)';
    ctx.beginPath(); ctx.ellipse(gx, y + Math.sin(a) * r * 0.45 + 2 * k, s * 0.7, s * 0.25, 0, 0, Math.PI * 2); ctx.fill();
    // the bird: a white body and two wings in a shallow V
    ctx.strokeStyle = '#f4f6f6';
    ctx.lineWidth = 1.5 * k;
    ctx.beginPath();
    ctx.moveTo(gx - s, gy - flap);
    ctx.quadraticCurveTo(gx - s * 0.4, gy - flap * 0.2 - 0.8 * k, gx, gy);
    ctx.quadraticCurveTo(gx + s * 0.4, gy - flap * 0.2 - 0.8 * k, gx + s, gy - flap);
    ctx.stroke();
    ctx.strokeStyle = '#5a6066'; // dark wing tips
    ctx.lineWidth = 1.2 * k;
    ctx.beginPath();
    ctx.moveTo(gx - s, gy - flap); ctx.lineTo(gx - s * 0.75, gy - flap * 0.8);
    ctx.moveTo(gx + s, gy - flap); ctx.lineTo(gx + s * 0.75, gy - flap * 0.8);
    ctx.stroke();
  }
}
