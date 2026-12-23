/**
 * models/civicParts.js
 * ----------------------------------------------------------------------------
 * Pieces the two civic monuments (the Great Baths, models/thermae.js, and
 * the Caravanserai, models/mansio.js) share: walls that rise course by
 * course while a site is built, rubble and scorch for a sacked
 * monument. (The construction site's dressing is models/worksite.js's.)
 *
 * Why rising walls here and not a sunk model: a site sinks nothing, it
 * builds upward; a wall cut at the course reached keeps its openings where
 * they belong (a window's jambs stand open to the sky until the courses
 * close over its arch), which is how a half-built Roman wall looked.
 *
 * Metres, y up, as the other models (models/well.js); every geometry has
 * position, normal, uv (metres) and an RGB colour, so merge() takes them.
 * ----------------------------------------------------------------------------
 */

import { Shape, ExtrudeGeometry, BoxGeometry } from 'three';
import { boxUV, tintGeometry } from '../shapes.js';
import { artRng } from '../texgen.js';
import { wallWithOpenings } from './masonry.js';

const TAU = Math.PI * 2;

/** A box w x h x d, its foot at (x, y, z), UVs in metres, a vertex colour of k (a number or f(x, y, z)). */
export function box(w, h, d, x, y, z, k = 1) {
  const g = new BoxGeometry(w, h, d);
  g.translate(x, y + h / 2, z);
  return tintGeometry(boxUV(g), typeof k === 'function' ? k : () => k);
}

/** Lists by key, empty: what a model's parts gather into before TaggedParts takes them. */
export function bag(keys) {
  return Object.fromEntries(keys.map((k) => [k, []]));
}

/** Turn a geometry built facing +z by ry about y, then move it to (x, y, z). */
export function placed(g, x, y, z, ry = 0) {
  if (ry) g.rotateY(ry);
  return g.translate(x, y, z);
}

/**
 * A wall `len` long and `h` high, `t` thick, built along x about 0 with its
 * face at z = 0 (back to -t), its foot at y 0, cut at the course reached `c`
 * (h or more: the whole wall). Openings { x, w, h, y = 0, arch } as
 * masonry.js wallWithOpenings. Below the whole height an opening whose sill
 * the courses have passed stands open to the top (its jambs only); one not
 * yet reached is not there at all. Returns geometries.
 */
export function risingWall(len, h, t, openings = [], c = h, lod = 0) {
  if (c >= h - 1e-6) return [wallWithOpenings(len, h, t, openings, { lod })];
  if (c <= 0.01) return [];
  // The gaps the courses have reached, as x spans with their sills; the solid runs between them.
  const gaps = openings
    .filter((o) => (o.y || 0) < c - 0.02)
    .map((o) => ({ a: o.x - o.w / 2, b: o.x + o.w / 2, sill: o.y || 0, top: (o.y || 0) + o.h + (o.arch ? o.w / 2 : 0) }))
    .sort((p, q) => p.a - q.a);
  const out = [];
  let x = -len / 2;
  const run = (a, b, y0, y1) => {
    if (b - a > 0.005 && y1 - y0 > 0.005) out.push(box(b - a, y1 - y0, t, (a + b) / 2, y0, -t / 2, 1));
  };
  for (const g of gaps) {
    run(x, g.a, 0, c);
    // Under its sill, and over its head once the courses have closed over it.
    run(g.a, g.b, 0, g.sill);
    if (g.top < c) run(g.a, g.b, g.top, c);
    x = g.b;
  }
  run(x, len / 2, 0, c);
  return out;
}

/**
 * A heap of rubble (broken blocks and brick) about (x, z), r across, n
 * pieces, seeded: what raiders leave of a wall they pulled down, and a
 * builders' spoil. Returns geometries.
 */
export function rubbleHeap(x, z, r, n, seed, lod = 0) {
  const rnd = artRng(seed);
  const out = [];
  const count = lod === 2 ? Math.min(n, 4) : lod ? Math.ceil(n * 0.6) : n;
  for (let k = 0; k < count; k++) {
    const a = rnd() * TAU;
    const d = Math.sqrt(rnd()) * r;
    const w = 0.18 + rnd() * 0.32;
    const h = 0.1 + rnd() * 0.2;
    const g = new BoxGeometry(w, h, w * (0.5 + rnd() * 0.6));
    g.rotateX((rnd() - 0.5) * 0.8);
    g.rotateZ((rnd() - 0.5) * 0.8);
    g.rotateY(rnd() * 3);
    // (Piled higher toward the middle.)
    g.translate(x + Math.cos(a) * d, h * 0.3 + (1 - d / r) * r * 0.35, z + Math.sin(a) * d);
    // (Tipped, a block's corner may dip under the ground, which the look clips: lift it to stand on it.)
    g.computeBoundingBox();
    if (g.boundingBox.min.y < 0) g.translate(0, -g.boundingBox.min.y, 0);
    const t = 0.7 + rnd() * 0.3;
    out.push(tintGeometry(boxUV(g), () => t));
  }
  return out;
}

/**
 * A fallen column: its drums lying where they rolled, about (x, z) along
 * `ry`, r the shaft's radius, `n` drums each `len` long. Returns geometries.
 */
export function fallenColumn(x, z, ry, r, n, len, seed, lod = 0) {
  const rnd = artRng(seed);
  const out = [];
  const seg = lod === 2 ? 6 : lod ? 9 : 14;
  for (let k = 0; k < n; k++) {
    const c = cylinderLying(r * (1 - k * 0.04), len * (0.9 + rnd() * 0.15), seg);
    const along = k * len * 1.08 + (rnd() - 0.5) * 0.08;
    const side = (rnd() - 0.5) * 0.25;
    c.rotateY(ry + (rnd() - 0.5) * 0.35);
    c.translate(x + Math.sin(ry) * along + Math.cos(ry) * side, r, z + Math.cos(ry) * along - Math.sin(ry) * side);
    out.push(c);
  }
  return out;
}

/** A cylinder lying along z, radius r, `len` long, centred on its axis at the origin. */
function cylinderLying(r, len, seg) {
  const s = new Shape();
  for (let k = 0; k < seg; k++) {
    const a = (k / seg) * TAU;
    if (k === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
  g.translate(0, 0, -len / 2);
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return tintGeometry(boxUV(g), () => 0.9);
}

/**
 * Soot over a wall's face after a fire: a patch of dark, thin, standing on
 * the wall's face at (x, y, z) facing ry, w wide and h high, its alpha in the
 * vertex colour's darkness (a scorch material). Returns a geometry.
 */
export function scorch(x, y, z, ry, w, h) {
  const g = new BoxGeometry(w, h, 0.004);
  g.translate(0, h / 2, 0.003);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return tintGeometry(boxUV(g), (px, py) => 0.6 + 0.4 * Math.min(1, (py - y) / h));
}
