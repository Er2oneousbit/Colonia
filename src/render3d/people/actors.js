/**
 * people/actors.js
 * ----------------------------------------------------------------------------
 * The actors' API: how a model puts people in its building. A model (and
 * each of its states) declares its actors instead of merging people into
 * its kit (models.js: a variant's `actors`); the model pass hands the cast
 * of each building it draws to the people's batch (batch.js) with the
 * building's matrix, and the GPU moves them (material.js).
 *
 * An actor, in the model's metres (facing +z at ry 0, as the models are):
 *   at       [x, y, z]  where it stands (its feet; a seat's height is the
 *            clips' SEAT_H over them, so a sitter stands its feet that far
 *            under the seat's top)
 *   ry       its facing (0: +z, the street)
 *   body     'm' a man, 'f' a woman, 'c' a child; `scale` (a child 0.78)
 *   dress    garments by name ('tunic:knee', 'toga', 'toga:velato',
 *            'palla:veil', 'lorica', 'caligae', 'helmet', 'bulla', ...): the
 *            body's kind is added (pieces.js keys)
 *   hair     'crop' | 'curls' | 'bun' | 'bald' | null; beard 'full' | 'short'
 *   props    { R: 'patera', L: 'tablet' }: a hand's prop (props.js)
 *   clip     what it does (clips.js); a toga wearer plays the clip's toga
 *            variant where there is one
 *   phase, speed  its own offset (s) and rate; else from its seed
 *   route    { length, speed, pauseEnd, pauseStart, clipEnd, clipStart,
 *            faceEnd, faceStart }: walks `length` metres ahead (+z of its
 *            facing) and back, at `speed` m/s, pausing at each end doing
 *            that end's clip turned to face that end's way (a facing in the
 *            model's frame, as ry; by default the way it came)
 *   colours  { tunic, mantle, skin, hair, trim, leather, accent, metal }
 *            (sRGB hex; any not given from the palette by its seed)
 *   seed     a number: its colours and phase when not given
 *   sync     true: in step with the building's other sync actors (a crew
 *            rowing to its hortator's beat): the batch gives them the
 *            building's phase and speed alike, `phase` their own on top
 * and, for the buildings of the shows (appended):
 *   gear     the units' gear by name ('murmillo', 'manica', 'greaves:left':
 *            units/gear.js), worn as garments are
 *   props    a hand's prop may be given by its piece's full key's start:
 *            'uprop:net', 'wprop:staff', 'sprop:rudis' (pieces.js)
 *   beast    a beast on its own skeleton instead of a person: its piece's
 *            key ('quad:lion', 'quad:horse:yoke'); its clips the beasts'
 *            (units/quadRig.js BEAST_CLIPS), a route's too; its coat the
 *            colours' skin, mantle, hair, trim (units/quadMesh.js)
 *   rigid    a rigid piece instead ('cart:chariot': walkers/beasts.js), its
 *            wheels turned by the ground its orbit covers
 *   orbit    { r, speed, x, z, face }: round and round a circle of radius r
 *            about `at` at `speed` m/s (counter-clockwise seen from
 *            above), the figure set (x, z) from its place on the circle in
 *            its own frame and turned `face` from the circle's way (a car
 *            whose pole points along a chord to its horses ahead); in place
 *            of a route. A walking clip plays at the speed: a figure facing
 *            along its own circle (x, z and face 0) keeps its feet on the
 *            ground; give a team's horses each its own circle and a lead in
 *            its `phase` rather than an offset ahead (a rigid offset ahead
 *            would carry them crabwise)
 *
 * cast(list) packs a list once (frozen): what the batch copies into its
 * instance buffers. A model keeps its casts by state, as it keeps `more`.
 * ----------------------------------------------------------------------------
 */

import { Matrix4, Quaternion, Vector3 } from 'three';
import { CLIP_INDEX, CLIPS, WALK_SPEED, clipDef } from './clips.js';
import { BEAST_CLIPS, BEAST_CLIP_INDEX } from '../units/quadRig.js';

// ---------------------------------------------------------------------------
// The palette: Roman dyes and the people's own colours
// ---------------------------------------------------------------------------

/**
 * Roman cloth (sRGB): wool undyed in its sheep's shades, bleached white,
 * and the dyes of the record: madder's reds, weld's yellow and saffron,
 * woad's blues, a green of woad over weld, walnut's brown, ochre, and the
 * purple of the murex for a senator's stripe and a magistrate's border.
 * A vegetable dye on wool is soft: these are a worn cloth's colours in the
 * sun, none as loud as paint.
 */
export const DYES = Object.freeze({
  undyed: 0xd8ccb4, oatmeal: 0xc4b498, fawn: 0xa8957a, brownWool: 0x86725c,
  white: 0xe6dfd0, candida: 0xeee9dd,
  madder: 0xa8503f, rose: 0xc08a76, oxblood: 0x84433a,
  weld: 0xcbb06a, saffron: 0xcf9f56,
  woad: 0x5c7393, sky: 0x91a2b4, green: 0x74815a, olive: 0x8d8a62,
  walnut: 0x7e6048, ochre: 0xb08c5c, grey: 0x8e8980, black: 0x4a4540,
  purple: 0x5e3050, murex: 0x763c58,
});

/** Everyday tunics: mostly undyed or cheaply dyed, a few bright. */
export const TUNICS = Object.freeze([DYES.undyed, DYES.oatmeal, DYES.fawn, DYES.white, DYES.undyed, DYES.madder, DYES.rose, DYES.ochre, DYES.oatmeal, DYES.woad, DYES.sky, DYES.green, DYES.walnut, DYES.weld, DYES.fawn, DYES.olive, DYES.brownWool]);
export const PALLAE = Object.freeze([DYES.woad, DYES.madder, DYES.olive, DYES.oxblood, DYES.sky, DYES.walnut, DYES.saffron, DYES.green]);
/** Skin: the Mediterranean's range, a few fair (a Gaul) and dark (an Egyptian, a Numidian). */
export const SKINS = Object.freeze([0xc8956c, 0xb88560, 0xa87452, 0x9a6a4a, 0xd2a17a, 0x8c5e40, 0xdcb08c, 0x75492f, 0xbf8b62]);
/** Hair: black and dark brown most, some chestnut, auburn or fair. */
export const HAIRS = Object.freeze([0x1d1612, 0x2a1e16, 0x3a2a1c, 0x4a3424, 0x1d1612, 0x2a1e16, 0x6a4428, 0x7a3a20, 0x9a7a4a]);
export const GREY_HAIRS = Object.freeze([0x8a8478, 0xa8a296, 0xc8c2b6, 0x6e6860]);

/** A stable hash in [0, 1) of numbers (no Math.random: a person looks the same every frame and after a reload). */
export function hash01(...v) {
  let h = 0x9e3779b9;
  for (const x of v) {
    h ^= Math.floor(x * 1000) + 0x7f4a7c15;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return (h >>> 0) / 4294967296;
}

/** Pick from a list by a seed and a salt. */
export function pick(list, seed, salt = 0) {
  return list[Math.floor(hash01(seed, salt) * list.length) % list.length];
}

// ---------------------------------------------------------------------------
// Packing
// ---------------------------------------------------------------------------

const GARMENT = /^(tunic|toga|pallium|palla|paenula|lorica|limus|caligae|helmet|bulla|wreath)/;

/** The helmets and caps, by a garment's or a unit's gear's name: under one a head of hair is left off (it would show through the bowl). */
const HATS = /^(ugear:)?(helmet|montefortino|celtic|conical|attic|murmillo|thraex|pelt|cap)\b/;
export const hatted = (names) => (names || []).some((n) => !!n && HATS.test(n));

/** The clip an actor plays, its toga variant if it wears a toga and the clip has one. */
function clipFor(name, toga) {
  if (toga && CLIPS[name] && CLIPS[name].toga) return `${name}@toga`;
  if (!(name in CLIP_INDEX)) throw new Error(`No clip ${name}`);
  return name;
}

let NEXT_ID = 1;

/** A number for every piece key named so far (the batch's index of its meshes). */
const PIECE_IDS = new Map();
export function pieceId(key) {
  let id = PIECE_IDS.get(key);
  if (id === undefined) {
    id = PIECE_IDS.size;
    PIECE_IDS.set(key, id);
  }
  return id;
}

/**
 * Pack an actor spec (see the header): { pieces, local, clip, route, col0,
 * col1, misc, index, at, ry, reach } (Float32Arrays where the batch copies).
 */
export function pack(spec, index = 0) {
  if (spec.beast || spec.rigid) return packFigure(spec, index);
  const seed = spec.seed ?? index * 7.3 + 1;
  const body = spec.body || 'm';
  const scale = spec.scale ?? (body === 'c' ? 0.78 : 1);
  const toga = (spec.dress || []).some((d) => d.startsWith('toga'));
  const wrapped = toga || (spec.dress || []).some((d) => d.startsWith('pallium'));
  const pieces = [`body:${body}`];
  for (const d of spec.dress || []) {
    const m = GARMENT.exec(d);
    if (!m) throw new Error(`No garment ${d}`);
    const [what, ...rest] = d.split(':');
    pieces.push([what, body, ...rest].join(':'));
  }
  if (spec.hair && !hatted(spec.dress) && !hatted(spec.gear)) pieces.push(`hair:${spec.hair}:${body}`);
  if (spec.beard) pieces.push(`beard:${spec.beard}:${body}`);
  for (const g of spec.gear || []) pieces.push(`ugear:${g}`);
  // (A prop given by its key's start, 'uprop:net', is the units', the walkers' or the shows'.)
  for (const side of ['L', 'R']) if (spec.props && spec.props[side]) pieces.push(spec.props[side].includes(':') ? `${spec.props[side]}:${side}` : `prop:${spec.props[side]}:${side}`);
  const clipName = clipFor(spec.clip || 'idle', toga);
  const c = CLIP_INDEX[clipName];
  const def = clipDef(clipName).def;
  const local = new Matrix4().compose(new Vector3(...(spec.at || [0, 0, 0])), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), spec.ry || 0), new Vector3(scale, scale, scale));
  const col = spec.colours || {};
  const colour = (k, list, salt) => col[k] ?? pick(list, seed, salt);
  const tunicC = colour('tunic', TUNICS, 1);
  const mantleC = colour('mantle', body === 'f' ? PALLAE : [DYES.white, DYES.oatmeal, DYES.walnut, DYES.woad, DYES.fawn], 2);
  const cols = [
    tunicC,
    mantleC,
    colour('skin', SKINS, 3),
    colour('hair', spec.old ? GREY_HAIRS : HAIRS, 4),
    // (No stripe to be seen unless given one: the trim takes the tunic's own colour.)
    col.trim ?? tunicC,
    colour('leather', [0x5a3a24, 0x6e4a2e, 0x4a3020, 0x7a5434], 5),
    // (A toga's border is the accent: the toga's own colour unless given, a magistrate's purple.)
    col.accent ?? (wrapped ? mantleC : pick([DYES.madder, DYES.weld, DYES.woad, DYES.white, DYES.green], seed, 6)),
    colour('metal', [0x8a8c90, 0xb08848], 7),
  ];
  const route = spec.route;
  const r = new Float32Array(4);
  let pauses = 0;
  if (spec.orbit) orbitInto(spec.orbit, r);
  else if (route && route.length > 0) {
    if (route.speed !== undefined && !(route.speed > 0)) throw new Error(`A route's speed must be over 0 (${route.speed})`);
    r[0] = route.length;
    r[1] = route.speed ?? WALK_SPEED * 0.85;
    r[2] = route.pauseEnd ?? 4;
    r[3] = route.pauseStart ?? 3;
    // (Two clips in one float, b + 128 a, as the shader reads them: an index past 127 would read as another clip.)
    const end = CLIP_INDEX[clipFor(route.clipEnd || 'idle', toga)];
    const start = CLIP_INDEX[clipFor(route.clipStart || 'idle', toga)];
    if (end > 127 || start > 127) throw new Error('A route\'s pause clip past index 127: widen the packing (aActClip.w)');
    pauses = end + 128 * start;
  }
  // The facings at the route's ends in the actor's own frame: the end's within a half turn of 0 (the
  // way it arrived), the start's within a half turn of pi (the way it came back).
  const wrap = (a, mid) => mid + (((((a - mid + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI);
  const faceEnd = route && route.faceEnd !== undefined ? wrap(route.faceEnd - (spec.ry || 0), 0) : 0;
  const faceStart = route && route.faceStart !== undefined ? wrap(route.faceStart - (spec.ry || 0), Math.PI) : Math.PI;
  const phase = spec.phase ?? (spec.sync ? 0 : hash01(seed, 9) * def.dur * 3);
  const speed = spec.speed ?? 1;
  // (Head scale: a child's head is bigger for its body than a man's.)
  const head = body === 'c' ? 1.14 : 1;
  return Object.freeze({
    index,
    pieces: Object.freeze(pieces),
    // (Each piece's number: the batch finds its meshes by it, with no string made a frame.)
    pieceIds: new Int32Array(pieces.map(pieceId)),
    local: new Float32Array(local.elements),
    clip: new Float32Array([c, phase, speed, pauses]),
    route: r,
    col0: new Float32Array(cols.slice(0, 4)),
    col1: new Float32Array(cols.slice(4, 8)),
    // (An orbit's facing from its circle's way in the end facing's place: a route and an orbit never go together.)
    misc: new Float32Array([head, spec.orbit ? spec.orbit.face || 0 : faceEnd, faceStart, 0]),
    at: Object.freeze((spec.at || [0, 0, 0]).slice()),
    ry: spec.ry || 0,
    scale,
    routeLength: route ? route.length : 0,
    orbit: spec.orbit ? orbitOf(spec.orbit) : null,
    clipName,
    // (In step with the building's other `sync` actors: the batch gives them its phase and speed alike.)
    sync: !!spec.sync,
  });
}

/** An orbit's numbers into a route's four floats (the shader reads a negative length as an orbit's radius). */
function orbitInto(o, r) {
  if (!(o.r > 0) || !(o.speed > 0)) throw new Error(`An orbit's radius and speed must be over 0 (${o.r}, ${o.speed})`);
  r[0] = -o.r;
  r[1] = o.speed;
  r[2] = o.x || 0;
  r[3] = o.z || 0;
}

/** An orbit kept for the bounds and the CPU's twin: its radius, speed and the figure's offset. */
function orbitOf(o) {
  return Object.freeze({ r: o.r, speed: o.speed, x: o.x || 0, z: o.z || 0, face: o.face || 0 });
}

/**
 * Pack a beast or a rigid piece (a spec's `beast` or `rigid`: see the
 * header) as pack() packs a person: one piece, its clip one of the beasts'
 * (none for a rigid piece), aActMisc.w saying which (1 a beast, 2 rigid),
 * its colours as given (a coat: skin, mantle, hair, trim; a car: accent).
 */
function packFigure(spec, index) {
  const seed = spec.seed ?? index * 7.3 + 1;
  const scale = spec.scale ?? 1;
  const beast = !!spec.beast;
  const key = beast ? spec.beast : spec.rigid;
  const clipOf = (name) => {
    if (!(name in BEAST_CLIP_INDEX)) throw new Error(`No beast clip ${name}`);
    return BEAST_CLIP_INDEX[name];
  };
  const clipName = beast ? spec.clip || `${key.split(':')[1]}:stand` : null;
  const c = beast ? clipOf(clipName) : 0;
  const dur = beast ? BEAST_CLIPS[clipName].dur : 1;
  const local = new Matrix4().compose(new Vector3(...(spec.at || [0, 0, 0])), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), spec.ry || 0), new Vector3(scale, scale, scale));
  const col = spec.colours || {};
  const cols = [col.tunic ?? 0x9a7a5a, col.mantle ?? 0x9a7a5a, col.skin ?? 0x9a7a5a, col.hair ?? 0x4a3020, col.trim ?? 0xd8c8a8, col.leather ?? 0x5a3a24, col.accent ?? 0xb08848, col.metal ?? 0x8a8c90];
  const route = spec.route;
  const r = new Float32Array(4);
  let pauses = 0;
  if (spec.orbit) orbitInto(spec.orbit, r);
  else if (beast && route && route.length > 0) {
    if (!(route.speed > 0)) throw new Error(`A beast's route needs its speed (${route.speed})`);
    r[0] = route.length;
    r[1] = route.speed;
    r[2] = route.pauseEnd ?? 4;
    r[3] = route.pauseStart ?? 3;
    pauses = clipOf(route.clipEnd || clipName) + 128 * clipOf(route.clipStart || clipName);
  }
  const wrap = (a, mid) => mid + (((((a - mid + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI);
  const faceEnd = route && route.faceEnd !== undefined ? wrap(route.faceEnd - (spec.ry || 0), 0) : 0;
  const faceStart = route && route.faceStart !== undefined ? wrap(route.faceStart - (spec.ry || 0), Math.PI) : Math.PI;
  const phase = spec.phase ?? (spec.sync ? 0 : hash01(seed, 9) * dur * 3);
  return Object.freeze({
    index,
    pieces: Object.freeze([key]),
    pieceIds: new Int32Array([pieceId(key)]),
    local: new Float32Array(local.elements),
    clip: new Float32Array([c, phase, spec.speed ?? 1, pauses]),
    route: r,
    col0: new Float32Array(cols.slice(0, 4)),
    col1: new Float32Array(cols.slice(4, 8)),
    // (The head's scale 1: nothing of a beast or a car is a person's head.)
    misc: new Float32Array([1, spec.orbit ? spec.orbit.face || 0 : faceEnd, faceStart, beast ? 1 : 2]),
    at: Object.freeze((spec.at || [0, 0, 0]).slice()),
    ry: spec.ry || 0,
    scale,
    routeLength: !spec.orbit && route ? route.length : 0,
    orbit: spec.orbit ? orbitOf(spec.orbit) : null,
    clipName,
    beast: beast ? key : null,
    sync: !!spec.sync,
  });
}

/** A building's cast: its actors packed once, an id for the batch's signature. */
export function cast(list) {
  return Object.freeze({ id: NEXT_ID++, actors: Object.freeze(list.map((s, i) => pack(s, i))) });
}

/** An empty cast (a building with nobody at it). */
export const NOBODY = cast([]);

/**
 * The route's state at time t (s, the instance's own clock), as the vertex
 * shader works it out (material.js VERT_MAIN, kept in step with it: the
 * tests read this twin): how far along (adv), the turn (yaw), the clip
 * playing and its time, the clip faded from, and how long since the fade
 * began (`since`: under FADE the two are blended). `walkRate` the walk's
 * playback rate for this speed (the shader's `rate`).
 */
export function routePose(a, t, walkRate) {
  const TURN = 0.9;
  const [L, v, pb, pa] = a.route;
  const tw = L / v;
  const C = 2 * tw + pa + pb + 2 * TURN;
  const s = ((t % C) + C) % C;
  const fy = a.misc[1];
  const fs = a.misc[2];
  const ease = (k) => k * k * (3 - 2 * k);
  const mix = (x, y, k) => x + (y - x) * k;
  if (s < tw) return { seg: 1, adv: v * s, yaw: 0, clip: 'walk', clipT: s * walkRate, prevT: (s + C) * walkRate, since: s };
  if (s < tw + pb) return { seg: 2, adv: L, yaw: fy * ease(Math.min(1, (s - tw) / 0.35)), clip: 'end', since: s - tw };
  if (s < tw + pb + TURN) return { seg: 3, adv: L, yaw: mix(fy, fy >= 0 ? Math.PI : -Math.PI, ease((s - tw - pb) / TURN)), clip: 'walk', clipT: s * walkRate, since: s - tw - pb };
  if (s < 2 * tw + pb + TURN) return { seg: 4, adv: L - v * (s - tw - pb - TURN), yaw: Math.PI, clip: 'walk', clipT: s * walkRate, since: 1e3 };
  if (s < 2 * tw + pb + TURN + pa) return { seg: 5, adv: 0, yaw: mix(Math.PI, fs, ease(Math.min(1, (s - 2 * tw - pb - TURN) / 0.35))), clip: 'start', since: s - 2 * tw - pb - TURN };
  return { seg: 6, adv: 0, yaw: mix(fs, fs < Math.PI ? 0 : 2 * Math.PI, ease((s - 2 * tw - pb - TURN - pa) / TURN)), clip: 'walk', clipT: s * walkRate, since: s - 2 * tw - pb - TURN - pa };
}

/**
 * Where an actor may reach (the tests check every building keeps its people
 * on its footprint): its feet's place, its route's far end, each with a
 * radius for the shoulders and a reaching hand.
 */
export function actorBounds(a, reach = 0.5) {
  // (A beast reaches from its middle to its nose and its rump: half its length, a horse's 1.15 m.)
  const r = (a.beast ? Math.max(reach, BEAST_REACH[a.beast.split(':')[1]] || 1) : reach) * a.scale;
  if (a.orbit) {
    // Round the whole circle: the figure's corners (its reach ahead and behind along its facing, half its
    // reach either side) as it goes round, each a point of its own.
    const out = [];
    for (let k = 0; k < 24; k++) {
      const t = ((k / 24) * 2 * Math.PI * a.orbit.r) / a.orbit.speed;
      const q = orbitPose(a.orbit, t);
      const f = [Math.sin(q.yaw), Math.cos(q.yaw)];
      for (const [ahead, side] of [[r, r / 2], [r, -r / 2], [-r, r / 2], [-r, -r / 2]]) {
        out.push({ x: a.at[0] + (q.x + f[0] * ahead + f[1] * side) * a.scale, z: a.at[2] + (q.z + f[1] * ahead - f[0] * side) * a.scale, r: 0.05 });
      }
    }
    return out;
  }
  const pts = [[a.at[0], a.at[2]]];
  if (a.routeLength) pts.push([a.at[0] + Math.sin(a.ry) * a.routeLength * a.scale, a.at[2] + Math.cos(a.ry) * a.routeLength * a.scale]);
  return pts.map(([x, z]) => ({ x, z, r }));
}

/** Half a beast's length (metres, its own scale 1): how far it reaches from where it stands. */
const BEAST_REACH = Object.freeze({ wolf: 0.65, horse: 1.15, elephant: 1.9, lion: 1.0, leopard: 0.65, bear: 0.9, goat: 0.55, sheep: 0.55, ox: 1.25, pig: 0.75, dog: 0.55 });

/**
 * An orbit's place and facing at time t (s, the instance's own clock), as
 * the vertex shader works it out (material.js, its twin for the tests):
 * the figure's middle in its actor's frame and its facing (rad).
 */
export function orbitPose(o, t) {
  const a = (o.speed * t) / o.r;
  const x = o.x - o.r;
  const z = o.z;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: c * x + s * z, z: -s * x + c * z, yaw: a + (o.face || 0), way: a, rolled: o.speed * t };
}
