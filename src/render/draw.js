/**
 * draw.js
 * ----------------------------------------------------------------------------
 * A small isometric drawing kit for what is still painted (bridges,
 * roadblocks, signs, the boxes that stand for the models in clicks).
 *
 * It draws in LOCAL world pixels with the origin at the TOP corner of the
 * footprint diamond (sprites.js sets up the transform). Local footprint
 * coordinates (u, v) go from 0..S tiles; z is height in px.
 *
 *     P(u, v, z) -> [(u - v) * 32, (u + v) * 16 - z]
 *
 * Visible faces of a box: the "left" face runs along +v (lower-left on
 * screen), the "right" face along +u (lower-right). Light comes from the
 * upper left, so tops are brightest, left faces medium, right faces darkest.
 * ----------------------------------------------------------------------------
 */

import { HALF_W, HALF_H } from '../config.js';

/** Lit snow and the blue-grey of snow in shade. */
export const SNOW = '#eef2f5';
export const SNOW_SHADE = '#c6d1db';

/** A local iso point. */
export function P(u, v, z = 0) {
  return [(u - v) * HALF_W, (u + v) * HALF_H - z];
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Lighten (amt > 0) or darken (amt < 0) a hex color. amt in -1..1 */
export function shade(hex, amt) {
  const [r, g, b] = hexToRgb(hex);
  const f = (c) => {
    const v = amt >= 0 ? c + (255 - c) * amt : c * (1 + amt);
    return Math.max(0, Math.min(255, Math.round(v)));
  };
  return `#${((1 << 24) | (f(r) << 16) | (f(g) << 8) | f(b)).toString(16).slice(1)}`;
}

/** Blend two hex colors, t = 0 -> a, 1 -> b */
export function mix(a, b, t) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = A.map((v, i) => Math.round(v + (B[i] - v) * t));
  return `#${((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1)}`;
}

/** Fill (and optionally stroke) a polygon given as [x, y] pairs. */
export function poly(ctx, pts, fill, stroke = null, lw = 1) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/** Diamond covering footprint area (u0,v0)-(u1,v1) at height z. */
export function quad(ctx, u0, v0, u1, v1, z, fill, stroke = null) {
  poly(ctx, [P(u0, v0, z), P(u1, v0, z), P(u1, v1, z), P(u0, v1, z)], fill, stroke);
}

/** An axis-aligned box: footprint corner (u0, v0), size du x dv (tiles), from height z0 up h (px), its faces shaded from `color`. */
export function box(ctx, u0, v0, du, dv, z0, h, color) {
  const u1 = u0 + du;
  const v1 = v0 + dv;
  const st = shade(color, -0.45);
  poly(ctx, [P(u0, v1, z0), P(u1, v1, z0), P(u1, v1, z0 + h), P(u0, v1, z0 + h)], color, st, 0.6);
  poly(ctx, [P(u1, v0, z0), P(u1, v1, z0), P(u1, v1, z0 + h), P(u1, v0, z0 + h)], shade(color, -0.2), st, 0.6);
  poly(ctx, [P(u0, v0, z0 + h), P(u1, v0, z0 + h), P(u1, v1, z0 + h), P(u0, v1, z0 + h)], shade(color, 0.18), st, 0.6);
}

/** Deterministic pseudo-random in [0,1) from integers (for stable art details). */
export function hash01(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
