/**
 * lighting.js
 * ----------------------------------------------------------------------------
 * Day and night.
 *
 * The sun goes round once every DAY_TICKS simulation ticks, so the sky
 * follows GAME time: it stops while the game is paused, runs faster at higher
 * speeds and comes back the same after loading a save. skyAt(t) gives the
 * light for a moment of the day: a multiply TINT for the whole scene (white
 * by day, warm at sunset, blue at night), how bright the LAMPS are (0..1) and
 * how strong the SUN is (0..1, for shadows and cloud shade).
 *
 * At dusk the city lights up. Light is drawn in two layers (NightLights):
 *   1. a LIGHT MAP at half resolution: filled with the tint, then warm pools
 *      of light are added where there are lit homes, torches, lanterns and
 *      fires. The scene is multiplied by it, so lit areas keep their day
 *      colors while everything else sinks into the night.
 *   2. GLOWS added on top (additive): lit windows, torch flames, fires.
 * Window and door positions come from the building art itself (draw.js
 * records where windows() and door() put openings), torch positions from the
 * TORCHES table below. Everything here is visual only.
 * ----------------------------------------------------------------------------
 */

import { CONFIG } from '../config.js';
import { makeCanvas } from './sprites.js';

/** One day and night: 5 minutes of game time at 1x speed. */
export const DAY_TICKS = CONFIG.TICKS_PER_SECOND * 60 * 5;
/** Time of day a new game starts at (0..1, see SKY): mid-morning. */
const DAY_START = 0.08;

/**
 * The sky through one day, t = 0..1. [t, multiply tint rgb, lamps 0..1].
 * Day takes a bit over half the cycle; sunset and dawn get their own colors.
 */
const SKY = [
  [0.00, [255, 255, 255], 0],
  [0.56, [255, 255, 255], 0],
  [0.62, [255, 236, 206], 0.04], // golden hour
  [0.67, [240, 180, 150], 0.35], // sunset
  [0.71, [150, 146, 202], 0.8], // blue hour
  [0.75, [112, 124, 186], 1], // night
  [0.87, [112, 124, 186], 1],
  [0.92, [204, 170, 188], 0.5], // dawn
  [0.96, [255, 234, 214], 0.08], // sunrise
  [1.00, [255, 255, 255], 0],
];

/** The time of day the menu's city is shown at: mid-morning, in full sun. */
export const MENU_TIME = 0.2;

/**
 * Ticks to run from `totalTicks` until the time of day is `t` (0..1). The
 * menu's city ran a fixed 80 days, which since the 16-day month always
 * ended at nightfall: every visit to the menu opened on a city at night.
 */
export function ticksUntil(totalTicks, t) {
  const now = dayTime(totalTicks);
  const ahead = (((t - now) % 1) + 1) % 1;
  return Math.round(ahead * DAY_TICKS);
}

/** Time of day (0..1) for a tick count. */
export function dayTime(totalTicks) {
  const t = (totalTicks / DAY_TICKS + DAY_START) % 1;
  return t < 0 ? t + 1 : t;
}

const smooth = (x) => x * x * (3 - 2 * x);

/**
 * Light at time of day t.
 * @returns {{t:number, tint:number[], lamps:number, sun:number, night:boolean}}
 */
export function skyAt(t) {
  const tt = ((t % 1) + 1) % 1;
  let k = 1;
  while (k < SKY.length - 1 && SKY[k][0] < tt) k++;
  const [t0, c0, l0] = SKY[k - 1];
  const [t1, c1, l1] = SKY[k];
  const f = t1 > t0 ? smooth(Math.max(0, Math.min(1, (tt - t0) / (t1 - t0)))) : 0;
  const tint = c0.map((v, i) => Math.round(v + (c1[i] - v) * f));
  const lamps = l0 + (l1 - l0) * f;
  const luma = (0.299 * tint[0] + 0.587 * tint[1] + 0.114 * tint[2]) / 255;
  const sun = Math.round(Math.max(0, Math.min(1, (luma - 0.55) / 0.45)) * 1000) / 1000;
  return { t: tt, tint, lamps, sun, night: lamps > 0.5 };
}

/** Broad daylight: nothing to draw. */
export const NOON = Object.freeze(skyAt(0.3));

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** A radial glow sprite: `rgb` at the center fading to nothing. */
function makeGlow(size, rgb, core = 0.15) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, `rgba(${rgb},1)`);
  grad.addColorStop(core, `rgba(${rgb},0.85)`);
  grad.addColorStop(0.5, `rgba(${rgb},0.35)`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/**
 * Collects this frame's lights (screen device px), queued with pool() and
 * glow() after begin(); the back end lays them over the scene
 * (render3d/postPass.js).
 */
export class NightLights {
  constructor() {
    this.sprites = null; // glow sprites, made on first use (needs a DOM)
    this.pools = []; // [x, y, rx, ry, alpha, fire]
    this.glows = []; // [x, y, r, alpha, fire]
    this.nPools = 0;
    this.nGlows = 0;
  }

  begin() {
    this.nPools = 0;
    this.nGlows = 0;
  }

  /** A pool of light on the ground (an iso ellipse), center (x, y), radius rx. */
  pool(x, y, rx, alpha, fire = false) {
    const p = this.pools[this.nPools] || (this.pools[this.nPools] = new Array(6));
    p[0] = x; p[1] = y; p[2] = rx; p[3] = rx * 0.6; p[4] = alpha; p[5] = fire;
    this.nPools++;
  }

  /** A small bright glow (window, flame) added on top of the night scene. */
  glow(x, y, r, alpha, fire = false) {
    const p = this.glows[this.nGlows] || (this.glows[this.nGlows] = new Array(5));
    p[0] = x; p[1] = y; p[2] = r; p[3] = alpha; p[4] = fire;
    this.nGlows++;
  }

  ensureSprites() {
    if (this.sprites) return this.sprites;
    this.sprites = {
      pool: makeGlow(128, '255,222,170', 0.2),
      firePool: makeGlow(128, '255,170,90', 0.25),
      glow: makeGlow(32, '255,214,130', 0.12),
      fireGlow: makeGlow(32, '255,150,60', 0.12),
    };
    return this.sprites;
  }
}
