/**
 * models/livestock.js
 * ----------------------------------------------------------------------------
 * The farms' animals, on the beasts' skeleton (units/quadRig.js, quadMesh.js):
 *
 *   pig    the Roman pig was a long-legged, bristly, mostly dark beast, as
 *          the reliefs and Varro's and Columella's advice show (they ask
 *          for a sow long in the flank, broad, deep-bodied); here in three
 *          coats: black, russet and a sandy grey.
 *   horse  a small Roman horse, about 1.4 m at the withers, in six coats
 *          (bay, chestnut, grey, black, dun, dark bay).
 *
 * Two ways: herdActors gives a pen's or a paddock's herd as actors
 * (people/actors.js), alive: grazing or rooting where they stand, walking a
 * few steps to the next mouthful. buildPig and buildHorse stand one still,
 * its pose worked into plain geometry in the `hide` material with its coat
 * in the vertices' colours, for the kits that hold a beast among their own
 * parts (a stable's stalls, a tent's pen, a temple's victim): one draw a
 * coat and pose.
 *
 * Metres, standing on y = 0, facing +z, the body's middle over the origin.
 * ----------------------------------------------------------------------------
 */

import { Group, Mesh, Matrix3, Matrix4, Vector3, BufferGeometry, Float32BufferAttribute } from 'three';
import { triangles } from '../shapes.js';
import { artRng } from '../texgen.js';
import { ruralMaterials, lin } from './rural.js';
import { SLOTS } from '../people/mesher.js';
import { quadMesher } from '../units/quadMesh.js';
import { beastPoseAt, QFRAME_FLOATS } from '../units/quadRig.js';

/** The coats (sRGB): body, darker parts (legs, mane, tail, bristles, snout). */
export const PIG_COATS = Object.freeze([
  { body: 0x35302d, dark: 0x221e1c, snout: 0x6a4f48 },
  { body: 0x8a5634, dark: 0x5e3a24, snout: 0xb07a68 },
  { body: 0xb49a82, dark: 0x7c6555, snout: 0xc89a8c },
]);
export const HORSE_COATS = Object.freeze([
  { body: 0x7a4626, dark: 0x1f1714, mane: 0x1f1714 }, // bay
  { body: 0x95562c, dark: 0x6e3d20, mane: 0xb07a4a }, // chestnut
  { body: 0xb9b4aa, dark: 0x6d6a64, mane: 0xd8d4cc }, // grey
  { body: 0x2c2522, dark: 0x1b1716, mane: 0x1b1716 }, // black
  { body: 0xb08a58, dark: 0x3a2c22, mane: 0x3a2c22 }, // dun
  { body: 0x4c2e1c, dark: 0x1d1612, mane: 0x1d1612 }, // dark bay
]);


/** A pig's coat in the beast rig's colours (units/quadMesh.js), by its number. */
const pigColours = (coat) => {
  const C = PIG_COATS[coat % PIG_COATS.length];
  return { skin: C.body, mantle: C.body, hair: C.dark, trim: C.body, leather: C.snout };
};
/** A horse's: its points (the legs below the knee) in the dark, but a grey's and a chestnut's in its own. */
const horseColours = (coat) => {
  const C = HORSE_COATS[coat % HORSE_COATS.length];
  return { skin: C.body, mantle: C.body, hair: C.mane, trim: C.dark, leather: 0x4a3020 };
};

const frame = new Float32Array(QFRAME_FLOATS);
const _v = new Vector3();
const _m = new Matrix4();
const _n = new Matrix3();

/** A beast's piece `key` stood still at phase t of `clip`: plain geometry, its coat in its vertices' colours. */
function posed(key, clip, t, colours, lod) {
  // (Among a kit's own parts a beast is one of many small things: a level lighter than the same beast alone.)
  const g = quadMesher(key, Math.min(2, lod + 1)).build();
  beastPoseAt(clip, t).write(frame);
  const { position, normal, uv, aBones, aWeights, aMat } = g.attributes;
  const slots = new Map(Object.values(SLOTS).map((s) => [s.i, s]));
  const palette = [0, colours.mantle, colours.skin, colours.hair, colours.trim, colours.leather, 0x3a2414, 0].map((c) => lin(c));
  const pos = [];
  const nrm = [];
  const col = [];
  for (let i = 0; i < position.count; i++) {
    const e = new Array(16).fill(0);
    for (let k = 0; k < 4; k++) {
      const w = aWeights.array[i * 4 + k];
      const o = aBones.array[i * 4 + k] * 12;
      // (Rows of the 3 x 4 into a column-major 4 x 4.)
      if (w) for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) e[c * 4 + r] += w * frame[o + r * 4 + c];
    }
    e[15] = 1;
    _m.fromArray(e);
    _v.fromBufferAttribute(position, i).applyMatrix4(_m);
    pos.push(_v.x, _v.y, _v.z);
    _v.fromBufferAttribute(normal, i).applyMatrix3(_n.setFromMatrix4(_m)).normalize();
    nrm.push(_v.x, _v.y, _v.z);
    const s = slots.get(Math.round(aMat.array[i * 2]));
    const c = s.col < 0 ? lin(s.rgb) : palette[s.col];
    const tone = aMat.array[i * 2 + 1];
    col.push(c[0] * tone, c[1] * tone, c[2] * tone);
  }
  // (A hoof set down tipped dips under the ground: the beast stands on its lowest.)
  let low = 0;
  for (let i = 1; i < pos.length; i += 3) low = Math.min(low, pos[i]);
  for (let i = 1; i < pos.length; i += 3) pos[i] -= low;
  const out = new BufferGeometry();
  out.setAttribute('position', new Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  out.setAttribute('uv', uv.clone());
  out.setAttribute('color', new Float32BufferAttribute(col, 3));
  out.setIndex(g.index.clone());
  const mesh = new Mesh(out, ruralMaterials().hide);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const group = new Group();
  group.add(mesh);
  return { group, meshes: [mesh], triangles: triangles(out) };
}

/** A pig stood still, coat 0..2, pose 'stand' or 'root'. Returns { group, meshes, triangles }. */
export function buildPig({ coat = 0, pose = 'stand', lod = 0 } = {}) {
  return posed('quad:pig', pose === 'root' ? 'pig:graze' : 'pig:stand', 0.2, pigColours(coat), lod);
}

/** A horse stood still, coat 0..5, pose 'stand' or 'graze'. Returns { group, meshes, triangles }. */
export function buildHorse({ coat = 0, pose = 'stand', lod = 0 } = {}) {
  return posed('quad:horse', pose === 'graze' ? 'horse:graze' : 'horse:stand', 0.2, horseColours(coat), lod);
}

/** Half a beast's length and the ground it covers a second at a grazing walk (metres). */
const BUILD = { pig: { half: 0.75, speed: 0.3 }, horse: { half: 1.15, speed: 0.6 } };

/**
 * A herd of `n` ('pig' or 'horse') as actors (people/actors.js specs), each
 * in its own cell of the pen ([x0, z0, x1, z1]: penCells): most walk a few
 * steps up and down it, grazing at each end, the rest graze where they
 * stand. The same herd for the same `seed`; the last `young` are piglets.
 */
export function herdActors(kind, n, cells, seed, { young = 0 } = {}) {
  const rnd = artRng(seed);
  const { half, speed } = BUILD[kind];
  const out = [];
  for (let i = 0; i < Math.min(n, cells.length); i++) {
    const [x0, z0, x1, z1] = cells[i];
    const scale = i >= n - young ? 0.62 : 0.94 + 0.12 * rnd();
    const coat = i * 5 + (seed % 3) + Math.floor(rnd() * 2);
    const turn = rnd() < 0.5 ? 0 : Math.PI;
    const lean = (rnd() - 0.5) * 0.5;
    const seedOf = seed * 31 + i;
    const spec = { beast: `quad:${kind}`, clip: `${kind}:graze`, scale, seed: seedOf, colours: kind === 'pig' ? pigColours(coat) : horseColours(coat) };
    // The way it goes: along the cell's longer side, nearly; as far as keeps its nose and rump in the cell.
    const along = z1 - z0 >= x1 - x0;
    const room = Math.max(0, (along ? z1 - z0 : x1 - x0) - 2 * half * scale);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const ry = (along ? 0 : Math.PI / 2) + turn + lean;
    if (room > 0.35 && rnd() < 0.7) {
      const length = room * 0.95;
      spec.clip = `${kind}:walk`;
      spec.at = [cx - (Math.sin(ry) * length) / 2, 0.02, cz - (Math.cos(ry) * length) / 2];
      spec.ry = ry;
      // (A route's metres are the beast's own: its scale stretches them.)
      spec.route = { length: length / scale, speed, pauseEnd: 8 + rnd() * 12, pauseStart: 8 + rnd() * 12, clipEnd: `${kind}:graze`, clipStart: rnd() < 0.7 ? `${kind}:graze` : `${kind}:stand` };
    } else {
      spec.at = [cx, 0.02, cz];
      spec.ry = ry;
      if (rnd() < 0.25) spec.clip = `${kind}:stand`;
    }
    out.push(spec);
  }
  return out;
}

/** Split a pen [x0, z0, x1, z1] into at least n cells of a grid, longer side first. */
export function penCells(pen, n) {
  const [x0, z0, x1, z1] = pen;
  const w = x1 - x0;
  const d = z1 - z0;
  let cols = Math.max(1, Math.round(Math.sqrt((n * w) / d)));
  let rows = Math.ceil(n / cols);
  while (cols * rows < n) rows++;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) cells.push([x0 + (c * w) / cols, z0 + (r * d) / rows, x0 + ((c + 1) * w) / cols, z0 + ((r + 1) * d) / rows]);
  }
  // Interleaved, so a small herd spreads over the pen rather than filling one corner.
  const order = [];
  for (let s = 0; s < 2; s++) for (let i = s; i < cells.length; i += 2) order.push(cells[i]);
  return order;
}

