/**
 * walkers/beasts.js
 * ----------------------------------------------------------------------------
 * The walkers' vehicles, drawn in the people's material as rigid pieces
 * (walkers/material.js): their vertices name a hinge instead of bones, so a
 * cart's wheels roll with the ground it covers, on the GPU, from one texel of
 * distance a figure. (The beasts that draw them are skinned to their own
 * skeleton: units/quadMesh.js.)
 *
 *   cart:handcart       a two-wheeled handcart, its shafts its handles (held
 *                       where the push clip puts the hands: clips.js HANDCART)
 *   cart:wagon          a farm's plaustrum: solid plank wheels, a wicker body,
 *                       the pole between its two oxen to their yoke
 *   cart:chariot        a racing chariot (biga): the light car with its
 *                       breastwork in the faction's colour, spoked wheels,
 *                       the pole, the yoke on the two horses, the reins
 *   rope                a lead rope from the hand (its own origin) one metre
 *                       ahead, sagging: stretched to reach the halter
 *
 * Metres, standing on y 0, facing +z, the body's middle over the origin (a
 * vehicle's: see each).
 * ----------------------------------------------------------------------------
 */

import { Mesher, SLOTS } from '../people/mesher.js';

const TAU = Math.PI * 2;

/** Hinge weights (walkers/material.js): none, a wheel's. */
const STILL = Object.freeze({ b: [0, 0, 0, 0], w: [1, 0, 0, 0] });
const wheelW = (y, z) => ({ b: [1, 0, 0, 0], w: [1, y, z, 0] });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nrm = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * A tube along points `pts`, radius r(i) at each (its section `fx` wide and
 * `fy` deep of that), `seg` round, closed at the ends by domes when `caps`.
 * `w(i)` its weights, `slot(i)`, `tone(i, phi)`.
 */
function tube(m, pts, r, { seg = 8, fx = 1, fy = 1, w = () => STILL, slot = () => SLOTS.SKIN, tone = () => 1, caps = true, up = null, dome = 0.9 } = {}) {
  const n = pts.length;
  const R = typeof r === 'function' ? r : (i) => r;
  const W = typeof w === 'function' ? w : () => w;
  const S = typeof slot === 'function' ? slot : () => slot;
  const frames = pts.map((p, i) => {
    const d = nrm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    const ref = up || (Math.abs(d[1]) > 0.8 ? [0, 0, 1] : [0, 1, 0]);
    const a = nrm(cross(ref, d));
    const b = cross(d, a);
    return { d, a, b };
  });
  // Rows: a dome before the first point, the points, a dome after the last.
  const rows = [];
  const DOME = caps ? 2 : 0;
  for (let k = DOME; k > 0; k--) rows.push({ i: 0, s: Math.cos((Math.PI / 2) * (k / (DOME + 0.5))), out: -Math.sin((Math.PI / 2) * (k / (DOME + 0.5))) });
  for (let i = 0; i < n; i++) rows.push({ i, s: 1, out: 0 });
  for (let k = 1; k <= DOME; k++) rows.push({ i: n - 1, s: Math.cos((Math.PI / 2) * (k / (DOME + 0.5))), out: Math.sin((Math.PI / 2) * (k / (DOME + 0.5))) });
  m.grid(rows.length - 1, seg, (ri, j) => {
    const { i, s, out } = rows[ri];
    const f = frames[i];
    const rr = R(i);
    const phi = (TAU * j) / seg;
    const ca = Math.cos(phi) * rr * fx * s;
    const sb = Math.sin(phi) * rr * fy * s;
    const c = pts[i];
    const o = out * rr * dome;
    const p = [c[0] + f.a[0] * ca + f.b[0] * sb + f.d[0] * o, c[1] + f.a[1] * ca + f.b[1] * sb + f.d[1] * o, c[2] + f.a[2] * ca + f.b[2] * sb + f.d[2] * o];
    return { p, c, uv: [phi * 0.05, i * 0.1], w: W(i), slot: S(i), tone: tone(i, phi) };
  });
}

/** A box about c, w x h x d, turned `ry` about y. */
function box(m, c, w, h, d, slot, wt = STILL, tone = 1, ry = 0) {
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const corner = (x, y, z) => {
    const lx = (x * w) / 2;
    const lz = (z * d) / 2;
    return [c[0] + cy * lx + sy * lz, c[1] + (y * h) / 2, c[2] - sy * lx + cy * lz];
  };
  const faces = [
    [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]],
    [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]],
    [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
  ];
  for (const f of faces) {
    const ids = f.map((q) => m.vertex(corner(...q), [q[0] * w + q[2] * d, q[1] * h], wt, slot, tone));
    m.tri(ids[0], ids[1], ids[2]);
    m.tri(ids[0], ids[2], ids[3]);
  }
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

/** A spoked wheel square to x at (x, axle y = radius r, z): hub, spokes, felloe, iron tyre; it rolls (hinge 1). */
function spokedWheel(m, x, r, z, spokes, lod, { tyre = SLOTS.IRON, felloe = SLOTS.WOOD } = {}) {
  const w = wheelW(r, z);
  const n = [24, 14, 8][lod];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (TAU * i) / n;
    pts.push([x, r + Math.sin(a) * r * 0.93, z + Math.cos(a) * r * 0.93]);
  }
  tube(m, pts, r * 0.07, { seg: lod === 2 ? 3 : 5, fx: 1.3, w, slot: felloe, caps: false, up: [1, 0, 0] });
  if (lod < 2) {
    const tp = pts.map(([px, py, pz]) => [px, r + (py - r) / 0.93, z + (pz - z) / 0.93]);
    tube(m, tp, r * 0.035, { seg: 3, fx: 2.2, w, slot: tyre, caps: false, up: [1, 0, 0] });
  }
  tube(m, [[x - 0.08, r, z], [x + 0.08, r, z]], r * 0.16, { seg: lod === 2 ? 4 : 8, w, slot: SLOTS.WOOD, tone: () => 0.8, dome: 0.3 });
  if (lod < 2) {
    for (let k = 0; k < spokes; k++) {
      const a = (TAU * k) / spokes;
      tube(m, [[x, r + Math.sin(a) * r * 0.14, z + Math.cos(a) * r * 0.14], [x, r + Math.sin(a) * r * 0.88, z + Math.cos(a) * r * 0.88]], r * 0.035, { seg: 4, w, slot: SLOTS.WOOD, caps: false });
    }
  } else {
    // Far out: the spokes as a disc of shade.
    tube(m, [[x - 0.01, r, z], [x + 0.01, r, z]], r * 0.86, { seg: 6, w, slot: SLOTS.WOOD, tone: () => 0.55, dome: 0.02 });
  }
}

/** A solid plank wheel (tympanum) square to x at (x, r, z), its hub and iron tyre. */
function solidWheel(m, x, r, z, lod) {
  const w = wheelW(r, z);
  const n = [20, 12, 8][lod];
  tube(m, [[x - 0.05, r, z], [x + 0.05, r, z]], r, { seg: n, w, slot: SLOTS.WOOD, tone: (i, phi) => 0.85 + 0.08 * Math.sin(phi * 3), caps: true, up: [0, 1, 0], dome: 0.04 });
  if (lod < 2) {
    // The planks' seams and the battens across them, the tyre, the hub.
    for (const dz of [-0.16, 0.16]) box(m, [x + 0.055 * Math.sign(x || 1), r, z + dz], 0.02, r * 1.6, 0.06, SLOTS.WOOD, w, 0.7);
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push([x, r + Math.sin((TAU * i) / n) * r, z + Math.cos((TAU * i) / n) * r]);
    tube(m, pts, 0.02, { seg: 3, fx: 3, w, slot: SLOTS.IRON, caps: false, up: [1, 0, 0] });
  }
  tube(m, [[x - 0.12, r, z], [x + 0.12, r, z]], 0.08, { seg: lod === 2 ? 4 : 8, w, slot: SLOTS.WOOD, tone: () => 0.7, dome: 0.3 });
}

/** The handcart: in the pusher's frame (he at the origin, facing +z); its bed's top and middle, where loads sit. */
export const HANDCART_BED = Object.freeze({ y: 0.66, z: 1.33, x: 0.3, len: 1.0 });
/** The wagon: in its own frame (the middle of its bed over the origin); the bed's top and size. */
export const WAGON_BED = Object.freeze({ y: 0.9, z: 0, x: 0.52, len: 1.9, pole: 3.3 });
/** The chariot: in its driver's frame; his floor's height, the horses' places (their middles). */
export const CHARIOT = Object.freeze({ floor: 0.3, horses: [[0.42, 2.05], [-0.42, 2.05]] });

/** A vehicle by kind ('handcart', 'wagon', 'chariot') at `lod`. */
export function buildCart(kind, lod) {
  const m = new Mesher();
  if (kind === 'handcart') {
    const H = HANDCART_BED;
    // The shafts: from the handles down to the bed's back, along its sides to the front; the handles' grips.
    for (const s of [1, -1]) {
      tube(m, [[s * 0.23, 0.95, 0.26], [s * 0.25, 0.86, 0.48], [s * 0.29, H.y - 0.01, H.z - H.len / 2], [s * 0.3, H.y - 0.03, H.z + H.len / 2 + 0.08]], 0.026, { seg: lod === 2 ? 4 : 6, slot: SLOTS.WOOD, tone: () => 0.8 });
      if (lod < 2) tube(m, [[s * 0.228, 0.958, 0.22], [s * 0.232, 0.93, 0.42]], 0.031, { seg: 6, slot: SLOTS.LEATHER });
      // The low side boards.
      box(m, [s * (H.x + 0.02), H.y + 0.09, H.z], 0.03, 0.16, H.len, SLOTS.WOOD, STILL, 0.72);
    }
    // The bed's planks, the front and back boards.
    const planks = lod === 0 ? 5 : 1;
    for (let k = 0; k < planks; k++) {
      const pw = (H.x * 2) / planks;
      box(m, [-H.x + pw * (k + 0.5), H.y - 0.02, H.z], pw - (planks > 1 ? 0.008 : 0), 0.04, H.len + 0.04, SLOTS.WOOD, STILL, 0.85 + 0.07 * ((k * 7) % 3 - 1));
    }
    for (const dz of [-1, 1]) box(m, [0, H.y + 0.09, H.z + dz * (H.len / 2 + 0.01)], H.x * 2 + 0.06, 0.16, 0.03, SLOTS.WOOD, STILL, 0.68);
    // The axle under the bed, the wheels, a leg at the front to stand on.
    const r = 0.36;
    tube(m, [[-0.44, r, H.z], [0.44, r, H.z]], 0.03, { seg: 5, slot: SLOTS.WOOD, tone: () => 0.6 });
    for (const s of [1, -1]) spokedWheel(m, s * 0.42, r, H.z, 8, lod);
    tube(m, [[0, H.y - 0.04, H.z + H.len / 2 - 0.02], [0, 0.02, H.z + H.len / 2 + 0.06]], 0.025, { seg: 5, slot: SLOTS.WOOD, tone: () => 0.7 });
  } else if (kind === 'wagon') {
    const B = WAGON_BED;
    // The floor, the wicker body round it (corbis), its rim; the solid wheels under the middle; the pole.
    box(m, [0, B.y - 0.03, B.z], B.x * 2 + 0.06, 0.06, B.len, SLOTS.WOOD, STILL, 0.8);
    const sideH = 0.36;
    for (const s of [1, -1]) {
      box(m, [s * (B.x + 0.02), B.y + sideH / 2, B.z], 0.04, sideH, B.len, SLOTS.ROPE, STILL, 0.85);
      if (lod < 2) tube(m, [[s * (B.x + 0.02), B.y + sideH, -B.len / 2], [s * (B.x + 0.02), B.y + sideH, B.len / 2]], 0.025, { seg: 5, slot: SLOTS.WOOD });
    }
    for (const s of [1, -1]) box(m, [0, B.y + sideH / 2, s * (B.len / 2 + 0.02)], B.x * 2 + 0.08, sideH, 0.04, SLOTS.ROPE, STILL, 0.78);
    if (lod < 2) {
      // Stakes up the wicker.
      for (const s of [1, -1]) for (let k = 0; k < 5; k++) box(m, [s * (B.x + 0.045), B.y + sideH / 2, -B.len / 2 + 0.1 + k * ((B.len - 0.2) / 4)], 0.03, sideH + 0.06, 0.04, SLOTS.WOOD, STILL, 0.7);
    }
    const r = 0.48;
    tube(m, [[-0.78, r, 0], [0.78, r, 0]], 0.06, { seg: 6, slot: SLOTS.WOOD, tone: () => 0.6 });
    for (const s of [1, -1]) solidWheel(m, s * 0.72, r, 0, lod);
    tube(m, [[0, B.y - 0.05, B.len / 2 - 0.3], [0, B.y + 0.0, B.len / 2 + 0.6], [0, 1.24, B.pole - 0.5], [0, 1.4, B.pole]], 0.05, { seg: lod === 2 ? 4 : 7, slot: SLOTS.WOOD, tone: () => 0.75 });
  } else if (kind === 'chariot') {
    const C = CHARIOT;
    // The floor, a woven platform; the breastwork round the front and sides, its bronze rim.
    box(m, [0, C.floor - 0.02, 0.03], 0.62, 0.04, 0.6, SLOTS.ROPE, STILL, 0.8);
    const n = [12, 7, 4][lod];
    for (const face of [1, -1]) {
      m.grid(n, 1, (i, j) => {
        const a = -Math.PI * 0.62 + (Math.PI * 1.24 * i) / n;
        const R = 0.31 + (face > 0 ? 0.008 : 0);
        const h = 0.62 - 0.32 * Math.abs(Math.sin(a)) ** 3;
        const p = [Math.sin(a) * R, C.floor + j * h, 0.05 + Math.cos(a) * R * 0.9];
        return { p, c: [0, C.floor + 0.3, 0.05], uv: [a, j * h], w: STILL, slot: face > 0 ? SLOTS.ACCENT : SLOTS.WOOD, tone: face > 0 ? 1 : 0.6 };
      }, { flip: face < 0 });
    }
    if (lod < 2) {
      const rim = [];
      for (let i = 0; i <= n; i++) {
        const a = -Math.PI * 0.62 + (Math.PI * 1.24 * i) / n;
        rim.push([Math.sin(a) * 0.315, C.floor + 0.62 - 0.32 * Math.abs(Math.sin(a)) ** 3, 0.05 + Math.cos(a) * 0.315 * 0.9]);
      }
      tube(m, rim, 0.018, { seg: 4, slot: SLOTS.BRONZE, caps: true });
    }
    // The axle at the platform's back, light spoked wheels; the pole from under the floor up to the yoke.
    const r = 0.44;
    tube(m, [[-0.62, r, -0.18], [0.62, r, -0.18]], 0.03, { seg: 5, slot: SLOTS.WOOD, tone: () => 0.6 });
    for (const s of [1, -1]) spokedWheel(m, s * 0.58, r, -0.18, 6, lod);
    const yoke = C.horses[0][1] + 0.45;
    tube(m, [[0, C.floor - 0.04, 0.3], [0, 0.5, 0.9], [0, 0.95, 1.7], [0, 1.18, yoke]], 0.035, { seg: lod === 2 ? 4 : 6, slot: SLOTS.WOOD, tone: () => 0.7 });
    tube(m, [[-0.62, 1.22, yoke], [0, 1.25, yoke], [0.62, 1.22, yoke]], 0.035, { seg: lod === 2 ? 4 : 6, slot: SLOTS.WOOD });
    if (lod < 2) {
      // The reins: from the driver's hands (clips.js drive) to the horses' bits, slack.
      for (const [hx] of C.horses) {
        for (const s of [1, -1]) {
          const from = [s * 0.11, C.floor + 1.08, 0.46];
          const to = [hx + s * 0.08, 1.4, C.horses[0][1] + 1.27];
          const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 0.12, (from[2] + to[2]) / 2];
          tube(m, [from, mid, to], 0.007, { seg: 3, slot: SLOTS.LEATHER, caps: false });
        }
      }
    }
  } else {
    throw new Error(`No vehicle ${kind}`);
  }
  return m;
}

/** A lead rope, one metre along +z from its origin, sagging (walkers/material.js stretches it to its length). */
export function buildRope(lod) {
  const m = new Mesher();
  const n = [10, 6, 3][lod];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    pts.push([0, -0.22 * Math.sin(Math.PI * u), u]);
  }
  tube(m, pts, 0.011, { seg: lod === 2 ? 3 : 4, slot: SLOTS.ROPE, caps: false, up: [0, 1, 0] });
  return m;
}

/** A rigid piece by its key: `cart:<kind>`, `rope`. */
export function rigidMesher(key, lod) {
  const [what, kind] = key.split(':');
  if (what === 'cart') return buildCart(kind, lod);
  if (what === 'rope') return buildRope(lod);
  throw new Error(`No rigid piece ${key}`);
}

/** Is a piece's key a rigid one (a vehicle, a rope)? */
export function isRigidKey(key) {
  return key.startsWith('cart:') || key === 'rope';
}
