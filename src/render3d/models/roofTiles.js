/**
 * models/roofTiles.js
 * ----------------------------------------------------------------------------
 * The tiles of a Roman roof, laid one by one: every tiled slope in the game
 * is laid here (masonry.js tiledRoof, domus.js slope) or coloured from here
 * (rural.js tiledSlope).
 *
 * A roof is flat pans (tegulae) in courses, each course's lower edge resting
 * on the one below, and over the joints between them cover tiles (imbrices),
 * short tapered half pipes lapping down the slope. They came out of the kiln
 * in every shade from buff to liver brown, were replaced piecemeal for
 * decades, and weathered where the rain ran: so each has its own colour
 * (tileColour), each roof its own cast, and the courses show as lines of
 * shade under the tiles' edges.
 *
 * Far out (lod 2) a slope is a few large patches of those colours.
 * ----------------------------------------------------------------------------
 */

import { BufferGeometry, Float32BufferAttribute } from 'three';
import { artRng } from '../texgen.js';

/** The length of slope a course covers (metres). */
const COURSE = 0.5;

/** The kiln's colours, as multiples of the terracotta surface's: [how often, r, g, b]. */
const FIRED = [
  [0.5, 1.0, 1.0, 1.0],
  [0.2, 0.86, 0.8, 0.77], // fired hard: brown
  [0.14, 1.16, 1.2, 1.17], // fired pale: buff
  [0.09, 0.68, 0.62, 0.62], // liver, or black with lichen
  [0.07, 1.1, 0.94, 0.84], // a new one, still red
];

/** A roof's own cast [r, g, b]: a little lighter, darker, redder or browner than the next one's. */
export function roofCast(seed) {
  const rnd = artRng(seed * 7 + 3);
  const l = 0.9 + rnd() * 0.18;
  const warm = (rnd() - 0.5) * 0.09;
  return [l * (1 + warm * 0.4), l * (1 - warm * 0.3), l * (1 - warm)];
}

/** One tile's colour [r, g, b] on a roof of cast `cast`. */
export function tileColour(rnd, cast) {
  let pick = rnd();
  let kind = FIRED[0];
  for (const f of FIRED) {
    kind = f;
    pick -= f[0];
    if (pick < 0) break;
  }
  const l = 0.92 + rnd() * 0.16;
  return [kind[1] * l * cast[0], kind[2] * l * cast[1], kind[3] * l * cast[2]];
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/** Triangles gathered into one geometry (positions, normals, UVs in metres, colours; no index). */
class Sheet {
  constructor() { this.p = []; this.n = []; this.t = []; this.c = []; }

  /** A quad a b c d (round it, seen from outside), normals na (a, b) and nc (c, d), colours ca (a, b) and cc (c, d). */
  quad(a, b, c, d, n, uv, ca, cc = ca) {
    for (const [v, k] of [[a, 0], [b, 1], [c, 2], [a, 0], [c, 2], [d, 3]]) {
      this.p.push(...v);
      this.n.push(...(Array.isArray(n[0]) ? n[k] : n));
      this.t.push(uv[k][0], uv[k][1]);
      this.c.push(...(k < 2 ? ca : cc));
    }
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.t, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.c, 3));
    return g;
  }
}

/**
 * Lay a four-sided slope: `quad` its corners [x, y, z], the eave's two ends
 * first, then the top edge's (parallel to the eave; the two may be one
 * point: a hip's end), end over end. `pitch` the joints' spacing, `r` a
 * cover tile's half width, `thick` a pan's edge. Returns { geometry, eaves:
 * [{ p, down }] } (where each run of cover tiles ends at the eave, and which
 * way it points: an antefix goes there).
 */
export function layTiles(quad, { lod = 0, seed = 1, pitch = 0.42, thick = 0.06, r = 0.07 } = {}) {
  const [e0, e1, t1, t0] = quad;
  const rnd = artRng(seed);
  const cast = roofCast(seed);
  const out = new Sheet();
  const eaves = [];
  // The slope's frame: L along the eave, U from the eave up to the top edge square to it, N up off it.
  const em = mid(e0, e1);
  const L = unit(sub(e1, e0));
  const D = sub(mid(t0, t1), em);
  const lean = dot(D, L);
  const U = [D[0] - L[0] * lean, D[1] - L[1] * lean, D[2] - L[2] * lean];
  const run = len(U);
  let N = unit(cross(L, U));
  const flip = N[1] < 0;
  if (flip) N = [-N[0], -N[1], -N[2]];
  const up = [U[0] / run, U[1] / run, U[2] / run];
  /** The point x metres along the eave from its middle, share s up the slope, h above it (straight up: an eave stays over its own plot). */
  const at = (x, s, h = 0) => [em[0] + L[0] * x + U[0] * s, em[1] + L[1] * x + U[1] * s + h, em[2] + L[2] * x + U[2] * s];
  const face = (a, b, c, d, n, uv, ca, cc) => (flip ? out.quad(b, a, d, c, Array.isArray(n[0]) ? [n[1], n[0], n[3], n[2]] : n, [uv[1], uv[0], uv[3], uv[2]], ca, cc) : out.quad(a, b, c, d, n, uv, ca, cc));
  // The sides' places as the slope rises (they close in on a hip).
  const lat = (p) => dot(sub(p, em), L);
  const [a0, b0, a1, b1] = [lat(e0), lat(t0), lat(e1), lat(t1)];
  const left = (s) => a0 + (b0 - a0) * s;
  const right = (s) => a1 + (b1 - a1) * s;
  const lo = Math.min(a0, b0);
  const hi = Math.max(a1, b1);
  const far = lod === 2;
  // A great roof's tiles a little longer and its cover tiles plainer: hundreds of them, seen from no nearer.
  const great = run * (hi - lo) > 16;
  const course = COURSE * (great ? 1.6 : 1);
  const cols = far ? Math.max(1, Math.min(3, Math.round((hi - lo) / 1.6))) : Math.max(1, Math.round((hi - lo) / pitch));
  const rows = far ? (run > 1.6 ? 2 : 1) : Math.max(2, Math.round(run / course));
  const wide = (hi - lo) / cols;
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const uvAt = (x, s, o) => [x + o[0], s * run + o[1]];

  // The pans. (Under them one plain sheet: no light shows where a hip's edge cuts the tiles.)
  if (!far) face(at(a0, 0), at(a1, 0), at(b1, 1), at(b0, 1), N, [[a0, 0], [a1, 0], [b1, run], [b0, run]], shade(cast, 0.45));
  for (let c = 0; c < rows; c++) {
    const s0 = c / rows;
    const s1 = (c + 1) / rows;
    for (let k = 0; k < cols; k++) {
      const xa = lo + k * wide;
      const xb = xa + wide;
      const col = tileColour(rnd, cast);
      const o = [rnd() * 0.6, rnd() * 0.6];
      const clip = (x, s) => Math.min(Math.max(x, left(s)), right(s));
      const [p0, p1, p2, p3] = [clip(xa, s0), clip(xb, s0), clip(xb, s1), clip(xa, s1)];
      if (p1 - p0 < 0.01 && p2 - p3 < 0.01) continue;
      // Its lower edge lies on the course below, its upper under the one above, in that one's shade;
      // and the rain has darkened the slope toward the eave.
      const wet = 1 - 0.16 * (1 - s0) ** 2;
      const h0 = far ? 0.02 : thick * 0.75;
      const h1 = far ? 0.02 : thick * 0.15;
      face(at(p0, s0, h0), at(p1, s0, h0), at(p2, s1, h1), at(p3, s1, h1), N,
        [uvAt(p0, s0, o), uvAt(p1, s0, o), uvAt(p2, s1, o), uvAt(p3, s1, o)], shade(col, far ? 0.9 * wet : 1.06 * wet), shade(col, far ? 0.96 : 0.66 * wet));
      // The edge itself, a line of shade along the course (from a middle distance the upper end's shade is line enough).
      if (lod) continue;
      const dn = [-up[0], -up[1], -up[2]];
      face(at(p0, s0, -0.01), at(p1, s0, -0.01), at(p1, s0, h0), at(p0, s0, h0), dn,
        [uvAt(p0, s0, o), uvAt(p1, s0, o), uvAt(p1, s0 + 0.02, o), uvAt(p0, s0 + 0.02, o)], shade(col, 0.42), shade(col, 0.6));
    }
  }
  if (far) return { geometry: out.geometry(), eaves };

  // The cover tiles over the joints, each lapping the one below it, clipped to the slope's sides.
  const seg = lod ? 2 : great ? 3 : 5;
  for (let k = 1; k < cols; k++) {
    const x = lo + k * wide;
    let s0 = 0;
    let s1 = 1;
    for (const [a, b, sign] of [[a0, b0, 1], [a1, b1, -1]]) {
      const d = (b - a) * sign;
      const c = (x - a) * sign; // inside where d * s <= c
      if (Math.abs(d) < 1e-9) {
        if (c < 0) s1 = -1;
      } else if (d > 0) s1 = Math.min(s1, c / d);
      else s0 = Math.max(s0, c / d);
    }
    if (s1 - s0 < 0.05) continue;
    const n = Math.max(1, Math.round((s1 - s0) * rows));
    for (let c = 0; c < n; c++) {
      const sa = s0 + ((s1 - s0) * c) / n;
      const sb = s0 + ((s1 - s0) * (c + 1)) / n;
      const col = tileColour(rnd, cast);
      const wet = 1 - 0.14 * (1 - sa) ** 2;
      const o = [rnd() * 0.6, rnd() * 0.6];
      const [ra, rb] = [r * 1.04, r * 0.86];
      const [ha, hb] = [thick * 0.55, thick * 0.25];
      for (let q = 0; q < seg; q++) {
        const [f0, f1] = [(q / seg) * Math.PI, ((q + 1) / seg) * Math.PI];
        const rim = (f, rad, s, h) => at(x - Math.cos(f) * rad, s, h + Math.sin(f) * rad);
        const nrm = (f) => unit([-L[0] * Math.cos(f) + N[0] * Math.sin(f), -L[1] * Math.cos(f) + N[1] * Math.sin(f), -L[2] * Math.cos(f) + N[2] * Math.sin(f)]);
        const [n0, n1] = [nrm(f0), nrm(f1)];
        face(rim(f0, ra, sa, ha), rim(f1, ra, sa, ha), rim(f1, rb, sb, hb), rim(f0, rb, sb, hb), [n0, n1, n1, n0],
          [[f0 * r + o[0], sa * run + o[1]], [f1 * r + o[0], sa * run + o[1]], [f1 * r + o[0], sb * run + o[1]], [f0 * r + o[0], sb * run + o[1]]],
          shade(col, 1.08 * wet), shade(col, 0.74 * wet));
      }
    }
    if (s0 < 1e-6) eaves.push({ p: at(x, 0), down: [-up[0], -up[1], -up[2]] });
  }
  return { geometry: out.geometry(), eaves };
}
