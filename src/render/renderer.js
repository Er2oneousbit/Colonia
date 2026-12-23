/**
 * renderer.js
 * ----------------------------------------------------------------------------
 * Works out what is on the screen each frame and hands it to the WebGL back
 * end (render3d/webglBackend.js), which draws it: the 3D ground, the models of
 * buildings, trees, walls, people, soldiers and ships, and over them the few
 * things still painted (render/items.js).
 *
 * A frame:
 *   1. The visible tiles, row by row of the view: overlay tints, and what
 *      stands on them (buildings, walls, aqueducts, bridges, roadblocks, fires).
 *   2. The moving things: walkers, soldiers, raiders, ships, missiles, the
 *      forts' standards, the gateways at the map's ends. Each has a draw depth
 *      (the view's x + y of its front point); what is painted is sorted by it,
 *      and tested against the depth the models wrote.
 *   3. What lies over the scene and under the night (`post`): particles, gulls,
 *      cloud shade and birds, then the night's tint with its pools and glows
 *      of light (lighting.js), and the lightning's flash.
 *   4. On a transparent 2D canvas over the WebGL one (`mountLayers`): rain and
 *      snow, the no-road and sickness signs, the tool's previews, coverage
 *      areas, hover and selection. #view stays on top of both, see-through,
 *      and takes the input.
 *
 * Until the models' programs are compiled (a second or two on a cold GPU
 * cache) a building shows as its flat footprint and the people not at all.
 * Without a WebGL 2 back end nothing is drawn: the app says so
 * (App.startRenderer).
 *
 * Life in the picture (all visual only): new buildings rise out of a puff of
 * dust, fires glow and throw embers, cloud shadows drift over the city while
 * birds fly past (ambient.js), street dogs (strays.js). `ambientOn` / `motionOn` switch the optional
 * parts off (Settings, or the system's reduced-motion preference). Day and
 * night (`dayNightOn`), seasons (`seasonsOn`) and weather (`weatherOn`) are
 * Settings too.
 *
 * The view turn (view.js, `camera.turn`): the city can be seen from any of
 * its four sides. Everything here is worked out in view tiles: the tile pass
 * walks the view's rows and finds each map tile through `tileAxes`, depth is
 * the view's x + y, masks are worked out on the map and rotated (`rotMask`),
 * and a building's model is turned by `b.turn + view turn`.
 * ----------------------------------------------------------------------------
 */

import { CONFIG, HALF_W, HALF_H } from '../config.js';
import { Terrain, Road, WaterBits } from '../world/map.js';
import { BUILDINGS } from '../data/buildings.js';
import { UNIT_TYPES } from '../data/units.js';
import { TOWER_RANGE } from '../sim/military.js';
import { waterOf, shoreBerth } from '../sim/navy.js';
import { drawUnitMarks, drawRallyFlag, drawStandardNumber } from './marks.js';
import { wallModelPlace, wallCoverKey, wallCoverSpec, wallGhosts, gateTorchPoints, noteWalls } from '../render3d/walls/wallGame.js';
import { aqueductModelPlace, aqueductGhosts, noteAqueducts } from '../render3d/aqueducts/aqueductGame.js';
import { roman } from '../sim/fortNumbers.js';
import { rallyTarget } from '../sim/rallyPoints.js';
import { Camera, tileOfWorld } from './camera.js';
import { SpriteCache } from './sprites.js';
import { bridgeSpec, bridgeFootSpec, lowBridgeSpec, roadblockSpec, BRIDGE_DECK_Z } from './bridgeArt.js';
import { bridgeLook, footLook, bridgeFeet, deckLift } from './bridgeProfile.js';
import { drawMapGate, GATE_H, drawNoRoadSign, drawSickSign, NO_ROAD_SIGN_R } from './liveArt.js';
import { lacksRoad, accessEdgeTiles } from '../sim/roadAccess.js';
import { Effects, drawFlames } from './effects.js';
import { Ambient } from './ambient.js';
import { Strays } from './strays.js';
import { NightLights, NOON, skyAt, dayTime } from './lighting.js';
import { Weather, seasonPalette } from './weather.js';
import { hash01 } from './draw.js';
import { modelCoverSpec } from './coverArt.js';
import { turnUV } from './turn.js';
import { toView, viewTileOf, viewSize, tileAxes, viewFoot, viewDir, viewAxis, mapRectOfView } from './view.js';
import { overlayByKey, columnColor } from './overlays.js';
import { THERMAE_REACH } from '../data/monuments.js';
import { K_STRIP, K_WALKER, K_FIRE, K_COLUMN, K_FOOTPRINT, K_UNIT, K_PROJ, K_FLAG, K_GATE, spriteRect } from './items.js';

/** Where a workshop's smoke leaves it: footprint (u, v) and a height in px (the kiln's vent, the forge's flue). */
const SMOKE_AT = { pottery_ws: [1.5875, 1.3625, 12], weapons_ws: [1.5875, 0.25, 27] };

/** A fort's or naval station's color: its rally standard and the ghost one while deploying. */
function forceColor(b) {
  if (b.def.kind === 'station') return UNIT_TYPES.liburnian.color;
  return UNIT_TYPES[b.def.unit]?.color || '#a8322b';
}

/** The build ghost on a spot with no road it could use: the warning color. */
const NO_ROAD_FILL = 'rgba(245,140,30,0.55)';
/** Edge tiles where a road would serve the building being placed. */
const ROAD_EDGE_FILL = 'rgba(255,226,120,0.34)';
const ROAD_EDGE_LINE = 'rgba(255,214,80,0.95)';

/**
 * Where a map gate's pillars stand: the world offset (px) from the road tile's
 * center to one pillar, across the road (the other pillar mirrors it). The
 * gate faces the way the Imperial road was laid (`dir`, recorded by mapgen),
 * so a road the player builds beside the edge tile never turns it. Without
 * it (old saves, or that road removed): the road going into the map, then
 * any road beside the tile, then the middle of the map.
 */
export function mapGateOffset(map, end, dir = null, turn = 0) {
  let dx = 0;
  let dy = 0;
  const inward = end.x === 0 ? [1, 0] : end.x === map.w - 1 ? [-1, 0] : end.y === 0 ? [0, 1] : end.y === map.h - 1 ? [0, -1] : null;
  const tries = [dir, inward, [1, 0], [-1, 0], [0, 1], [0, -1]];
  const hit = tries.find((t) => t && map.hasRoad(end.x + t[0], end.y + t[1]));
  if (hit) [dx, dy] = hit;
  if (!dx && !dy) { // no road beside it (should not happen): face the middle of the map
    if (Math.abs(map.w / 2 - end.x) > Math.abs(map.h / 2 - end.y)) dx = Math.sign(map.w / 2 - end.x) || 1;
    else dy = Math.sign(map.h / 2 - end.y) || 1;
  }
  // Across the road, in tiles, turned with the view.
  const [a, b] = viewDir(-dy, dx, turn);
  const r = 0.46; // pillars stand inside the tile, just off the road
  return { ox: (a - b) * HALF_W * r, oy: (a + b) * HALF_H * r };
}

/** The turn a building's art is drawn at: its own turn plus the view's (view.js). */
export function artTurn(b, viewTurn = 0) {
  return ((b.turn || 0) + viewTurn) & 3;
}

/**
 * A plan's items in the order to draw their ghosts: back first (small x + y
 * of the footprint's view corner at view turn `t` on a W x H map), the
 * plan's own order kept otherwise.
 */
export function ghostOrder(items, t = 0, W = 0, H = 0) {
  const depth = (it) => {
    const [vx, vy] = viewFoot(it.x, it.y, it.size || 1, it.size || 1, t, W, H);
    return vx + vy;
  };
  return items.map((it, k) => [it, k, depth(it)]).sort((a, b) => a[2] - b[2] || a[1] - b[1]).map((e) => e[0]);
}

/** Pennant colors of the map gates: where people arrive, and where they leave. */
const ENTRY_COLOR = '#3f9a3a';
const EXIT_COLOR = '#b8322b';

/**
 * Water buildings that supply an area: every tile within `r` of the footprint
 * (a square, exactly what sim/water.js marks), and the water-layer bit that
 * shows where buildings of that kind supply water right now.
 */
/** Radius colors: the building being placed or selected (dark) vs. existing coverage (pale). */
const RADIUS_STRONG = Object.freeze({ fill: 'rgba(28,96,214,0.36)', edge: 'rgba(16,64,170,0.95)' });
const RADIUS_PALE = Object.freeze({ fill: 'rgba(150,208,255,0.28)', edge: 'rgba(84,160,240,0.95)' });
/**
 * The reservoirs' piped area in teal, not blue: placing a fountain shows the
 * piped area under the existing fountains' reach, and in the same pale blue
 * the two ran together, so a player could not see where fountains already
 * gave water (found in a playtest of mission 2).
 */
const PIPED_STRONG = Object.freeze({ fill: 'rgba(16,150,128,0.34)', edge: 'rgba(8,110,92,0.95)' });
const PIPED_PALE = Object.freeze({ fill: 'rgba(110,220,190,0.26)', edge: 'rgba(60,180,150,0.8)' });
/**
 * Water hints under a tool: the palest blue for well water, a clear blue
 * for fountain water, teal for pipes. The fountain hint is drawn over roofs
 * and paving, and at 0.24 fill with a thin, half-clear edge it vanished over
 * a housing block (mission 2 playtest): it now has a full-strength edge two
 * pixels wide, as a clicked fountain's own area has.
 */
const HINT_FAINT = Object.freeze({ fill: 'rgba(150,208,255,0.15)', edge: 'rgba(120,186,250,0.45)' });
const HINT_FOUNTAIN = Object.freeze({ fill: 'rgba(60,132,236,0.3)', edge: 'rgba(28,92,210,0.95)', width: 2 });
/**
 * A fountain that gives no water (no workers, or no piped water) shows the
 * area it would cover, in a muted grey-blue: before, it showed nothing, and
 * a fountain without hands read as one with no reach at all (playtest).
 */
const HINT_IDLE_FOUNTAIN = Object.freeze({ key: 'idleFountain', style: { fill: 'rgba(128,140,160,0.24)', edge: 'rgba(96,108,130,0.9)', width: 1.5 } });
const HINT_PIPED = Object.freeze({ fill: 'rgba(110,220,190,0.16)', edge: 'rgba(60,180,150,0.5)' });
const BLUE = Object.freeze({ strong: RADIUS_STRONG, pale: RADIUS_PALE });
const TEAL = Object.freeze({ strong: PIPED_STRONG, pale: PIPED_PALE });

const WATER_AREA = Object.freeze({
  well: { r: CONFIG.WELL_RADIUS, bit: WaterBits.WELL, colors: BLUE },
  fountain: { r: CONFIG.FOUNTAIN_RADIUS, bit: WaterBits.FOUNTAIN, colors: BLUE },
  reservoir: { r: CONFIG.RESERVOIR_RADIUS, bit: WaterBits.PIPED, colors: TEAL },
});

/**
 * Water already there, tinted faintly while a tool is in hand (the original
 * did this for housing): the layers to show, weakest first. Housing plots
 * show where homes would get water (well water pale, fountain water a
 * stronger blue); buildings that need piped water (fountains, baths) show
 * the reservoirs' piped area, where they would run, and a fountain also
 * the water the fountains already give, so a new one can be set where it is
 * needed (with the cursor off the map there was nothing else to show it).
 * Wells and reservoirs already show their own coverage while being placed.
 * @returns {Array<{key:string, bit:number, style:{fill:string, edge:string}}>}
 */
export function waterHintLayers(tool) {
  if (tool === 'house') {
    return [
      { key: 'well', bit: WaterBits.WELL, style: HINT_FAINT },
      { key: 'fountain', bit: WaterBits.FOUNTAIN, style: HINT_FOUNTAIN },
    ];
  }
  const def = BUILDINGS[tool];
  if (!def || !def.needsPiped) return [];
  const piped = { key: 'piped', bit: WaterBits.PIPED, style: HINT_PIPED };
  if (def.kind === 'fountain') return [piped, { key: 'fountain', bit: WaterBits.FOUNTAIN, style: HINT_FOUNTAIN }];
  return [piped];
}

/**
 * Meadow under a farm tool: farms grow only on meadow (a farm's output
 * scales with the share of meadow under it), and in winter snow covers the
 * meadow's colour and flowers, so the land a farm could use was impossible
 * to tell from grass (mission 2 playtest). A green-gold tint with a clear
 * edge, drawn over the snow like the water hints.
 */
const HINT_MEADOW = Object.freeze({ fill: 'rgba(196,206,64,0.3)', edge: 'rgba(150,152,20,0.95)', width: 2 });

/** The meadow hint layer for a tool, or null: tools whose buildings are placed on meadow. */
export function meadowHintLayer(tool) {
  const def = BUILDINGS[tool];
  return def && def.placement === 'meadow' ? { key: 'meadow', style: HINT_MEADOW } : null;
}

/** The hint layer a tile's water bits fall in: the strongest that applies, or -1. */
export function waterHintOf(bits, layers) {
  for (let k = layers.length - 1; k >= 0; k--) if (bits & layers[k].bit) return k;
  return -1;
}

/**
 * Where a walker stands this frame: map tile coordinates (fx, fy) and world
 * pixels (wx, wy) of its feet, part way to the next tile (alpha: 0..1 toward
 * the next sim tick), and its depth `d` (the view's x + y), on a W x H map
 * seen at view turn `t`.
 */
export function walkerWorld(w, alpha, t = 0, W = 0, H = 0) {
  const p = w.moving ? Math.min(1, w.progress + alpha * w.speed) : 0;
  const fx = w.x + (w.tx - w.x) * p + 0.5;
  const fy = w.y + (w.ty - w.y) * p + 0.5;
  const [vx, vy] = toView(fx, fy, t, W, H);
  return { fx, fy, wx: (vx - vy) * HALF_W, wy: (vx + vy) * HALF_H, d: vx + vy };
}

/**
 * A cheap yes-or-no ahead of walkerWorld and bridgeSpan: could walker `w`
 * land inside the box x0..x1, y0..y1 (world px)? False only when it surely
 * cannot, so the caller skips the exact placement for the thousands of
 * walkers far off screen. From its tile's middle the walker is at most
 * |dx| + |dy| tiles off (a map tile moves a world point by at most HALF_W
 * across and HALF_H down, whatever the view turn), and a bridge's deck
 * lifts it by at most BRIDGE_DECK_Z px (bridgeSpan only ever lifts).
 */
export function walkerMayShow(w, t, W, H, x0, x1, y0, y1) {
  const [vx, vy] = toView(w.x + 0.5, w.y + 0.5, t, W, H);
  const steps = Math.abs(w.tx - w.x) + Math.abs(w.ty - w.y);
  const mx = steps * HALF_W;
  const my = steps * HALF_H;
  const gx = (vx - vy) * HALF_W;
  const gy = (vx + vy) * HALF_H;
  return !(gx + mx < x0 || gx - mx > x1 || gy + my < y0 || gy - my - BRIDGE_DECK_Z > y1);
}

/** A sprite pixel this opaque or more hides what was drawn under it (its soft contact shadows do not). */
const OPAQUE_ALPHA = 128;

/**
 * The alpha (0..255) of one pixel of a sprite's canvas. Read only on a
 * click, never per frame: a read from the canvas is slow, a click is rare.
 * A canvas that cannot be read counts as opaque (the building keeps the
 * click, as before pixels were read).
 */
function spriteAlpha(spr, x, y) {
  try {
    return spr.canvas.getContext('2d').getImageData(x, y, 1, 1).data[3];
  } catch {
    return 255;
  }
}

/**
 * Was building strip `it` (a K_STRIP item collectBuilding queued: its
 * sprite, anchor `wx, wy` in world px and strip `j` of `n`, or `full`)
 * painted opaque at world point `p` this frame? The sprite pixel under the
 * point is the one blit() and blitStrip() put there: its anchor sits at
 * (wx, wy), and a sprite made at scale `s` holds `s` pixels per world px
 * (drawn stretched while a zoom eases, the same pixel lands there).
 */
function stripOpaqueAt(it, p) {
  // (A building's cover is made on the first click that lands on its own column of the screen.)
  if (!it.spr && it.cover) {
    const left = it.wx - it.S * HALF_W;
    const strip = (it.S * CONFIG.TILE_W) / it.n;
    if (p.x < left + it.j * strip - 1 || p.x > left + (it.j + 1) * strip + 1 || p.y > it.wy + it.S * CONFIG.TILE_H || p.y < it.wy - it.H - 1) return false;
    it.spr = it.cover();
  }
  const spr = it.spr;
  if (!spr || !spr.s || !spr.canvas) return false;
  const x = Math.floor((p.x - it.wx) * spr.s + spr.ax);
  const y = Math.floor((p.y - it.wy) * spr.s + spr.ay);
  if (x < 0 || y < 0 || x >= spr.w || y >= spr.h) return false;
  if (!it.full && (x < Math.round((it.j * spr.w) / it.n) || x >= Math.round(((it.j + 1) * spr.w) / it.n))) return false;
  return spriteAlpha(spr, x, y) >= OPAQUE_ALPHA;
}

/**
 * Where in this frame's draw order the last building strip painted opaque
 * at world point `p` lies (its depth `d`; -Infinity: no building there). A
 * figure drawn before it (a smaller depth) is hidden at that point; one
 * drawn after it shows. What a building hides is what its art covers, strip
 * by strip as the frame drew it: a box as tall as its highest point over the whole
 * footprint hid a recruit beside a low academy wall, under the empty air
 * by its flag pole (playtest).
 */
export function coverDepthAt(strips, p) {
  let best = -Infinity;
  for (const it of strips || []) {
    if (it.d > best && stripOpaqueAt(it, p)) best = it.d;
  }
  return best;
}

/**
 * Is a figure drawn this frame at spot `s` (its draw depth `d`) hidden at
 * world point `p` by a building strip drawn after it? The pixels are read
 * for the first figure that asks, and only on a click.
 * @returns {(s:{d:number}) => boolean}
 */
function coveredAt(strips, p) {
  let cover;
  return (s) => (cover ??= coverDepthAt(strips, p)) > s.d;
}

/** How far past its tile's depth a bridge deck is drawn: after a ship under it (+0.003, +0.004), before a walker on it. */
const BRIDGE_DEPTH = 0.006;
/**
 * A figure on a bridge tile: a ship (or boat) passes under the deck, drawn
 * just before it; anyone else walks on the deck, lifted to it and drawn
 * after it. On the road tile at a ship bridge's bank, where its ramp's
 * foot climbs from the middle of the tile (bridgeProfile.js), people are
 * lifted onto the ramp and drawn after it too. `d`: the draw depth to use
 * (undefined: the figure's own; the view's x + y at view turn `turn`),
 * `lift`: world px up, the deck's height under the figure (deckLift).
 * @returns {{d:number|undefined, lift:number}}
 */
export function bridgeSpan(map, fx, fy, onWater, turn = 0) {
  const tx = Math.floor(fx);
  const ty = Math.floor(fy);
  if (!map.inBounds(tx, ty)) return { d: undefined, lift: 0 };
  const onBridge = map.road[map.idx(tx, ty)] === Road.BRIDGE;
  const feet = onBridge || onWater ? null : bridgeFeet(map, tx, ty);
  if (!onBridge && !feet?.length) return { d: undefined, lift: 0 };
  const [vx, vy] = viewTileOf(tx, ty, turn, map.w, map.h);
  const deck = vx + vy + 1 + BRIDGE_DEPTH;
  // (No boat is ever under a low bridge: sim/bridges.js.)
  return onWater ? { d: deck - 0.004, lift: 0 } : { d: deck + 0.004, lift: deckLift(map, fx, fy, feet) };
}

/** A facing (N E S W, as the view sees it) as a step in the view's tiles. */
const FACING = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export class Renderer {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.mainCtx = canvas.getContext('2d', { alpha: false });
    // What is drawn on this frame: the overlay's context over the WebGL scene, or #view's own
    // while there is no scene to lay it over (useLayers).
    this.ctx = this.mainCtx;
    this.over = null;
    this.overCtx = null;
    this.overDirty = false;
    this.layered = false;
    this.lastAlpha = 0;
    this.camera = new Camera();
    this.sprites = new SpriteCache();
    // What hides a figure from a click (coverStrips): each building's model as posts (coverArt.js), never
    // drawn, at one world px a pixel whatever the zoom.
    this.coverSprites = new SpriteCache();
    this.effects = new Effects();
    this.game = null;
    this.overlay = overlayByKey('none');
    this.hoverTile = null; // {x, y}
    this.plan = null; // construction preview from the input tool
    this.tool = null;
    this.selectedId = 0;
    this.selectedWalker = 0; // walker shown in the info panel (ringed)
    this.selectedUnit = 0; // ship shown in the info panel (ringed)
    this.shipSpots = []; // where each warship and raider ship was drawn this frame, for clicks (pickShip)
    this.unitSpots = []; // where each soldier, raider and imperial legionary was drawn this frame (pickUnit)
    this.follow = null; // { id } of a walker the view follows (until the map is moved)
    this.walkerSpots = []; // where each walker was drawn this frame, for clicks (pickWalker)
    this.walkers3d = []; // this frame's walkers drawn as 3D people (their items: lanterns, the ring)
    this.units3d = []; // this frame's land units drawn as 3D figures (their items: torches; the ring and health bar when shown)
    this.walkerAt = { fx: 0, fy: 0, lift: 0, stride: 0, vt: 0, W: 0, H: 0, aim: null }; // (handed to the back end, copied)
    this.walkerCtx = { origin: null, venue: null };
    this.coverStrips = []; // the building strips drawn this frame, for clicks (coverDepthAt: what hides a figure)
    this.noRoadMarks = []; // buildings in view with no road to use, and their height (the red sign)
    this.noRoadSpots = []; // where those signs were drawn this frame (device px)
    this.deployFort = 0; // fort or naval station id while the player picks a deployment tile
    this.flagSpots = []; // where each rally flag was drawn this frame, for clicks and drags (pickFlag)
    this.flagDrag = null; // { id, x, y }: a rally flag the player is dragging, and the map tile under the pointer (input.js)
    this.time = 0;
    this.frame = 0;
    this.stats = { tiles: 0, objects: 0, ms: 0, coverage: null, waterHint: null, noRoad: 0, ghostNoRoad: false, roadEdges: 0 };
    this.viewTiles = null; // visible tile range of the last frame {tx0, tx1, ty0, ty1}
    this.stripCache = new WeakMap();
    this.unsub = [];
    this.ambient = new Ambient();
    this.strays = new Strays();
    this.ambientOn = true; // clouds, birds and street dogs (Settings: ambient effects)
    this.motionOn = true; // swaying trees, glints, construction animation (off with reduced motion)
    this.appear = new Map(); // building id -> time it was placed (rise-in animation)
    this.puffBudget = 0; // dust puffs allowed this frame (a demo city appears all at once)
    this.spriteBudgetMs = 8; // ms per frame for painting new sprites (bridges, roadblocks) before borrowing another zoom level's
    // The world around the city (Settings).
    this.dayNightOn = true;
    this.seasonsOn = true;
    this.weatherOn = true;
    this.lights = new NightLights();
    this.weather = new Weather();
    this.sky = NOON; // light of the last frame (see lighting.js skyAt)
    this.pal = seasonPalette(null); // season palette of the last frame
    this.snowKey = ''; // snow suffix of a bridge's sprite key ('' = no snow)
    this.fixedTime = null; // set 0..1 to freeze the time of day (screenshots, console)
    this.lastTicks = 0; // sim ticks seen last frame (weather runs on game time)
    this.gates = []; // wall gate tiles in view this frame (they get torches at night)
    this.mapGates = []; // map entrance/exit gateways in view this frame (torches too)
    // Who draws the scene (render3d/webglBackend.js), once the app has made it; null without WebGL.
    this.backend = null;
    this.frameInfo = { tick: 0, selFort: 0, motion: true, pal: this.pal };
  }

  /** Draw with back end `be` (render3d/webglBackend.js; null: none). The one replaced is disposed. */
  setBackend(be) {
    if (be === this.backend) return;
    if (this.backend) {
      if (this.backend.canvas && this.backend.canvas.parentNode) this.backend.canvas.remove();
      this.backend.dispose();
    }
    this.backend = be;
    if (be) this.mountLayers(be);
    this.useLayers(false);
  }

  /**
   * The page's canvases: the back end's own
   * canvas under #view, and a transparent 2D canvas between them for what
   * is drawn after the scene (weather, signs, previews, outlines). #view
   * stays on top and takes the input as it always did; while the WebGL
   * picture shows, it is see-through (opacity 0, which still takes clicks
   * and shows the cursor) and nothing is drawn on it. Neither canvas under
   * it takes pointer events, so input and picking are as before.
   */
  mountLayers(be) {
    const parent = this.canvas.parentNode;
    if (!parent || typeof document === 'undefined') return;
    if (!this.over) {
      this.over = document.createElement('canvas');
      this.over.className = 'view-layer';
      this.over.setAttribute('aria-hidden', 'true');
      this.overCtx = this.over.getContext('2d');
    }
    be.canvas.classList.add('view-layer');
    be.canvas.setAttribute('aria-hidden', 'true');
    parent.insertBefore(be.canvas, this.canvas);
    parent.insertBefore(this.over, this.canvas);
    this.layered = null; // (useLayers sets them up at the next frame)
    this.sizeLayers();
  }

  /**
   * Draw this frame on the layers (true: the WebGL canvas and the overlay
   * show, #view is see-through and `ctx` is the overlay's) or on #view alone
   * (no game yet, no WebGL, or its context lost). Changes the page only when
   * it changes.
   */
  useLayers(composed) {
    const on = composed && !!this.over;
    this.ctx = on ? this.overCtx : this.mainCtx;
    if (on === this.layered) return;
    this.layered = on;
    this.canvas.style.opacity = on ? '0' : '';
    const gl = this.backend?.canvas;
    if (gl && gl.style) gl.style.visibility = on ? '' : 'hidden';
    if (this.over) {
      this.over.style.visibility = on ? '' : 'hidden';
      this.overDirty = true;
    }
  }

  /**
   * The overlay canvas before this frame's 2D layers: cleared if anything
   * was drawn on it last frame, and hidden (left out of the page's
   * compositing) while nothing will be drawn on it this frame. What can draw
   * there: the weather, the no-road signs, the tool's previews and hints,
   * the hovered tile, a selection, a fort being deployed, a dragged flag.
   */
  clearOverlay(weather) {
    const busy = weather || this.noRoadMarks.length > 0 || !!this.plan || !!this.tool || !!this.hoverTile
      || !!this.selectedId || !!this.deployFort || !!this.flagDrag;
    const c = this.over;
    if (this.overDirty) {
      this.overCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.overCtx.clearRect(0, 0, c.width, c.height);
      this.overDirty = false;
    }
    if (busy) this.overDirty = true;
    const vis = busy ? '' : 'hidden';
    if (c.style.visibility !== vis) c.style.visibility = vis;
  }

  /** Size the composed layers to the view: the overlay in device px, the WebGL canvas's page box (its pixels are the back end's). */
  sizeLayers() {
    const cam = this.camera;
    const css = [`${cam.viewW / cam.dpr}px`, `${cam.viewH / cam.dpr}px`];
    if (this.over) {
      if (this.over.width !== cam.viewW || this.over.height !== cam.viewH) {
        this.over.width = cam.viewW;
        this.over.height = cam.viewH;
        this.overDirty = false;
      }
      this.over.style.width = css[0];
      this.over.style.height = css[1];
    }
    const gl = this.backend?.canvas;
    if (gl && gl.style) {
      gl.style.width = css[0];
      gl.style.height = css[1];
    }
  }

  /**
   * The picture as the player sees it, device px (x, y, w, h) of the view:
   * a frame drawn now, the WebGL
   * canvas and the overlay over it composed into a scratch canvas. For the
   * smoke test's reads of the screen (the WebGL canvas keeps no picture
   * between frames, and #view is blank under it).
   */
  composedImage(x = 0, y = 0, w = this.camera.viewW, h = this.camera.viewH) {
    if (!this.layered) return this.mainCtx.getImageData(x, y, w, h);
    this.render(this.lastAlpha || 0, 0);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = true;
    const gl = this.backend.canvas;
    // (The WebGL canvas may be drawn smaller, render scale: stretched to the view as the page does.)
    g.drawImage(gl, 0, 0, gl.width, gl.height, -x, -y, this.camera.viewW, this.camera.viewH);
    if (this.over.style.visibility !== 'hidden') g.drawImage(this.over, -x, -y);
    return g.getImageData(0, 0, w, h);
  }

  /** The view turn being drawn (0..3, view.js). */
  get viewTurn() { return this.camera.turn & 3; }

  /**
   * See the city from another side (0..3 quarter turns clockwise), keeping
   * the tile in the middle of the screen where it is. Particles drawn for
   * the old view are dropped (they live in world px of that view).
   */
  setViewTurn(turn) {
    const cam = this.camera;
    if ((turn & 3) === cam.turn) return;
    cam.setTurn(turn);
    this.effects = new Effects();
    // A followed walker stays followed: the camera moved, but not by the player.
    if (this.follow) this.follow.x = undefined;
  }

  /** World px of a continuous map point (x, y), as the view sees it. */
  worldAt(x, y) {
    return this.camera.mapToWorld(x, y);
  }

  /**
   * A footprint's top corner in world px and in view tiles: the corner of
   * the w x h footprint at map tile (x, y) nearest the top of the screen,
   * where its sprite is anchored.
   */
  footAt(x, y, w = 1, h = w) {
    const map = this.game.map;
    const [vx, vy] = viewFoot(x, y, w, h, this.viewTurn, map.w, map.h);
    return { wx: (vx - vy) * HALF_W, wy: (vx + vy) * HALF_H, vx, vy };
  }

  /** Point the renderer at a (new) game. */
  attach(game) {
    for (const u of this.unsub) u();
    this.unsub = [];
    this.game = game;
    this.walkerSpots = [];
    this.shipSpots = [];
    this.unitSpots = [];
    this.coverStrips = [];
    this.flagSpots = [];
    this.flagDrag = null;
    this.selectedUnit = 0;
    // (The 3D units' pass forgets the last game's figures and its fallen.)
    if (this.backend && this.backend.unitsReset) this.backend.unitsReset();
    // A new or loaded game opens unturned (a save's camera state turns it back, Camera.restore).
    this.camera.turn = 0;
    this.camera.setMapBounds(game.map.w, game.map.h);
    this.stripCache = new WeakMap();
    this.effects = new Effects();
    this.ambient.reset(game.map.w, game.map.h);
    this.strays.reset();
    this.appear.clear();
    this.lastTicks = game.time.totalTicks;
    this.weather.reset(); // a new or loaded game opens with clear skies (and no snow cover)
    this.unsub.push(game.events.on('buildingAdded', (b) => {
      if (!this.motionOn) return;
      this.appear.set(b.id, this.time);
      if (this.puffBudget > 0) {
        this.puffBudget--;
        const w = this.worldAt(b.x + b.size / 2, b.y + b.size / 2);
        this.effects.dust(w.x, w.y, Math.min(1, b.size * 0.35));
      }
    }));
    this.unsub.push(game.events.on('collapse', ({ x, y, size }) => {
      const w = this.worldAt(x + size / 2, y + size / 2);
      this.effects.dust(w.x, w.y, size);
    }));
    this.unsub.push(game.events.on('unitDied', (e) => {
      const w = this.worldAt(e.x, e.y);
      this.effects.dust(w.x, w.y, 0.3);
      // (A unit drawn in 3D falls and lies there a while: the back end keeps it, the sim having let it go.)
      // (The sim's units handed along: one still alive there is never taken for the fallen.)
      if (this.backend && this.backend.unitDied) this.backend.unitDied(e, game.units);
    }));
  }

  resize(cssW, cssH, dpr) {
    const oldDpr = this.camera.dpr;
    this.camera.resize(cssW, cssH, dpr);
    this.canvas.width = this.camera.viewW;
    this.canvas.height = this.camera.viewH;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.sizeLayers();
    if (oldDpr !== this.camera.dpr) this.sprites.clear();
    // (The cover sprites are at one world px a pixel whatever the screen: kept.)
  }

  setOverlay(key) { this.overlay = overlayByKey(key); }

  /**
   * Screen-space depth strips for a building (cached until it moves, grows
   * or the view turns), from its footprint in view tiles.
   */
  stripsFor(b) {
    const t = this.viewTurn;
    const sig = `${b.x},${b.y},${b.size},${t}`;
    const hit = this.stripCache.get(b);
    if (hit && hit.sig === sig) return hit.depths;
    const S = b.size;
    const { vx: X, vy: Y } = this.footAt(b.x, b.y, S);
    const depths = new Array(2 * S);
    for (let j = 0; j < 2 * S; j++) {
      const m = X - Y - S + j;
      let best = -Infinity;
      for (let dy = 0; dy < S; dy++) {
        for (let dx = 0; dx < S; dx++) {
          const x = X + dx;
          const y = Y + dy;
          const k = x - y;
          if (k === m || k === m + 1) best = Math.max(best, x + y + 1);
        }
      }
      depths[j] = best;
    }
    this.stripCache.set(b, { sig, depths });
    return depths;
  }

  /**
   * The draw depth of a soldier in his fort's yard (at map point fx, fy, as
   * drawn this frame): just after the fort's last strip, before its flag
   * cloth. Strips are whole screen columns of its cover, walls, tents and
   * yard in one, so a man drawn at his own depth was painted over by the
   * fort; drawn after it he shows, and stays clickable (his yard spot keeps
   * him clear of the walls in front of him, FORT_YARD). null: he is not in
   * his fort's yard.
   */
  yardDepth(u, fx, fy) {
    const f = u.fort ? this.game.buildings.get(u.fort) : null;
    if (!f || fx < f.x || fy < f.y || fx >= f.x + f.size || fy >= f.y + f.size) return null;
    return Math.max(...this.stripsFor(f)) + 0.0002;
  }

  /**
   * Render one frame.
   * @param {number} alpha  0..1 progress toward the next sim tick (smooth walkers)
   * @param {number} dt     seconds since the last frame
   */
  render(alpha, dt) {
    const t0 = performance.now();
    this.time += dt;
    this.frame++;
    this.lastAlpha = alpha;
    const { camera: cam, game } = this;
    cam.smooth = this.motionOn;
    cam.update(dt);
    const be = this.backend;
    const live = !!(game && be && be.ready);
    this.useLayers(live);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!live) {
      ctx.fillStyle = '#2a241c';
      ctx.fillRect(0, 0, cam.viewW, cam.viewH);
      // (The GPU was reset: the browser gives the context back by itself, as a rule within a second.)
      if (game && be) {
        ctx.fillStyle = '#e8dcc0';
        ctx.font = `${Math.round(16 * cam.dpr)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('The graphics were reset. The city comes back in a moment.', cam.viewW / 2, cam.viewH / 2);
        this.stats.backend = 'lost';
      }
      return;
    }
    if (this.follow) this.followWalker(alpha);
    const k = cam.scale;
    const env = this.updateEnvironment(dt);
    this.env = env; // (the back end's ground reads the weather and the light from it)
    const pal = env.pal;
    // Sprites are drawn for the zoom LEVEL; while the zoom eases they are scaled a little.
    this.sprites.beginFrame(cam.spriteScale, this.spriteBudgetMs);
    this.coverSprites.beginFrame(1, this.spriteBudgetMs);
    this.stats.backend = be.kind;
    be.begin();
    const { map } = game;
    const ov = this.overlay;
    const overlayOn = ov.key !== 'none';

    // --- visible tile range (view tiles; view.js) ---------------------------
    const vt = cam.turn & 3;
    const [VW, VH] = viewSize(map.w, map.h, vt);
    const vr = cam.viewRect();
    const x0w = vr.x - HALF_W * 2;
    const x1w = vr.x + vr.w + HALF_W * 2;
    const y0w = vr.y - CONFIG.TILE_H * 2;
    const y1w = vr.y + vr.h + 140; // tall sprites below the view reach up into it
    const corners = [tileOfWorld(x0w, y0w), tileOfWorld(x1w, y0w), tileOfWorld(x0w, y1w), tileOfWorld(x1w, y1w)];
    const vx0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x))));
    const vx1 = Math.min(VW - 1, Math.ceil(Math.max(...corners.map((c) => c.x))));
    const vy0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y))));
    const vy1 = Math.min(VH - 1, Math.ceil(Math.max(...corners.map((c) => c.y))));
    const groundBottom = vr.y + vr.h + 4;
    // The same range as map tiles, for the passes that loop over map tiles (hints, coverage).
    const ax = tileAxes(vt, map.w, map.h);
    this.viewTiles = mapRectOfView(vx0, vx1, vy0, vy1, vt, map.w, map.h);
    this.stats.coverage = null;
    this.stats.waterHint = null;
    this.puffBudget = 4;
    this.gates.length = 0;
    // (Which walls are new, for the 3D ones rising: render3d/walls/wallGame.js. Bookkeeping only.)
    noteWalls(map, this.time);
    noteAqueducts(map, this.time);
    const motion = this.motionOn;
    const visibleBuildings = [];
    this.coverStrips = [];
    this.noRoadMarks = [];

    const items = [];
    const seenBuildings = new Set();
    let tiles = 0;

    // --- pass 1: tiles ------------------------------------------------------
    // Row by row of the view; (x, y) is the map tile seen at view tile (vx, vy).
    for (let vy = vy0; vy <= vy1; vy++) {
      for (let vx = vx0; vx <= vx1; vx++) {
        const wx = (vx - vy) * HALF_W;
        const wy = (vx + vy) * HALF_H;
        if (wx < x0w || wx > x1w || wy < y0w || wy > y1w) continue;
        const x = ax.ox + ax.xx * vx + ax.xy * vy;
        const y = ax.oy + ax.yx * vx + ax.yy * vy;
        const i = y * map.w + x;
        const bid = map.building[i];
        if (wy <= groundBottom) {
          tiles++;
          if (overlayOn && ov.tile) {
            const c = ov.tile(game, i);
            if (c) be.groundFill(wx, wy, c);
          }
        }
        // --- collect objects on this tile ---
        const depth = vx + vy + 1;
        if (bid) {
          if (!seenBuildings.has(bid)) {
            seenBuildings.add(bid);
            const b = game.buildings.get(bid);
            if (b) {
              this.collectBuilding(b, items, overlayOn);
              visibleBuildings.push(b);
            }
          }
        }
        if (map.wall[i]) {
          // Walls, gates and their towers (render3d/walls/wallGame.js); a box as tall as the model is
          // kept, not drawn, for clicks (coverDepthAt).
          if (map.wall[i] === 2) this.gates.push(i);
          if (be.hasModel('wall')) {
            const w3 = wallModelPlace(this, x, y, i, vx, vy);
            be.model(w3.b, w3.place);
            this.coverStrips.push({ d: depth, kind: K_STRIP, spr: this.coverSprites.get(wallCoverKey(w3.piece), () => wallCoverSpec(w3.piece)), wx, wy, full: true });
          }
        }
        if (map.roadblock[i]) {
          const axis = viewAxis(map.hasRoad(x + 1, y) || map.hasRoad(x - 1, y) ? 'u' : 'v', vt);
          items.push({ d: depth, kind: K_STRIP, spr: this.sprites.get(`rbk${axis}`, () => roadblockSpec(axis)), wx, wy, full: true });
        }
        if (map.road[i] === Road.BRIDGE) {
          // The deck is an object, not ground: drawn over a ship passing under
          // it and under the people crossing it (bridgeDepth). On the ground
          // it was drawn first, and ships sailed over the bridge (playtest).
          // A low bridge (timber on piles) or a ship bridge (stone arches),
          // drawn with the deck's heights at the tile's ends and middle
          // (ramps down to the banks), in the view's order along it.
          const { axis, low, h: [h0, hm, h1], abut, open } = bridgeLook(map, x, y, vt);
          let spr;
          if (low) spr = this.sprites.get(`brl${axis}${h0}.${hm}.${h1}`, () => lowBridgeSpec(axis, h0, hm, h1));
          else {
            const key = `br${axis}${h0}.${hm}.${h1}${abut ? 'a' : ''}${open ? `o${open}` : ''}`;
            spr = this.sprites.get(`${key}${this.snowKey}`, () => bridgeSpec(axis, h0, hm, h1, abut, pal.snow, open));
          }
          items.push({ d: depth + BRIDGE_DEPTH, kind: K_STRIP, spr, wx, wy, full: true });
        } else if (map.road[i]) {
          // A ship bridge's ramp starts on the road tile at its bank (its
          // foot), drawn like the deck: after a ship, before the people on it.
          for (const f of bridgeFeet(map, x, y)) {
            const { axis, sign } = footLook(f, vt);
            const key = `brf${axis}${sign > 0 ? '+' : '-'}${f.h}`;
            const spr = this.sprites.get(`${key}${this.snowKey}`, () => bridgeFootSpec(axis, sign, f.h, pal.snow));
            items.push({ d: depth + BRIDGE_DEPTH, kind: K_STRIP, spr, wx, wy, full: true });
          }
        }
        if (map.aqueduct[i] && be.hasModel('aqueduct')) {
          // (render3d/aqueducts/aqueductGame.js).
          const a3 = aqueductModelPlace(this, x, y, i, vx, vy);
          be.model(a3.b, a3.place);
        }
        if (game.fires.size && game.fires.has(i)) {
          items.push({ d: depth + 0.002, kind: K_FIRE, wx, wy: wy + HALF_H, seed: i });
          if (Math.random() < dt * 2) this.effects.smoke(wx, wy - 4, true);
        }
      }
    }

    // --- building shadows (on the ground, under every object) --------------
    // (Painted only where the sun casts no real ones: the ground at Low or Plain, be.modelShadows.)
    // Sun shadows fade at night and under a cloudy sky.
    const shadowA = env.sun * (1 - env.overcast * 0.75);
    if (!overlayOn && shadowA > 0.03 && !be.modelShadows) {
      for (const b of visibleBuildings) this.drawBuildingShadow(b, shadowA);
    }

    // --- walkers ------------------------------------------------------------
    this.walkerSpots = [];
    // (Drawn by the back end as 3D people, render3d/walkers/. Their items are kept here for the
    // night's lanterns and the selected one's ring.)
    this.walkers3d.length = 0;
    for (const w of game.walkers.values()) {
      if (overlayOn && ov.walkers && !ov.walkers.includes(w.type)) continue;
      if (!walkerMayShow(w, vt, map.w, map.h, x0w, x1w, y0w, vr.y + vr.h + 30)) continue;
      const { fx, fy, wx, wy: groundY, d: fd } = walkerWorld(w, alpha, vt, map.w, map.h);
      const span = bridgeSpan(map, fx, fy, w.kind === 'ship', vt);
      const wy = groundY - span.lift;
      if (wx < x0w || wx > x1w || wy < y0w || wy > vr.y + vr.h + 30) continue;
      // Its step on the screen: the map step turned with the view.
      const [sdx, sdy] = viewDir(w.tx - w.x, w.ty - w.y, vt);
      // Standing still it faces the way it last stepped (directions N E S W, turned with the view).
      const last = w.lastDir >= 0 ? (w.lastDir + vt) & 3 : -1;
      const stride = w.walked + (w.moving ? alpha * w.speed : 0); // tiles walked, for the leg animation
      // A cart's look depends on who sent it (a farm's wagon, a warehouse's single lot).
      const origin = w.type === 'cart' ? game.buildings.get(w.origin)?.def || null : null;
      // A prefect putting out a fire faces it and throws his water at it: `aimTiles` from his feet.
      let aimTiles = null;
      if (w.state === 'extinguish' && w.fireTile !== undefined && game.fires.has(w.fireTile)) {
        const [fdx, fdy] = viewDir(map.xOf(w.fireTile) - w.x, map.yOf(w.fireTile) - w.y, vt);
        aimTiles = [fdx, fdy];
      }
      // (Its depth goes with the spot: a click asks what was drawn over it, coverDepthAt.)
      const d = span.d ?? fd + 0.003;
      const it = { d, kind: K_WALKER, w, wx, wy, stride };
      if (w.kind === 'ship') {
        // A boat or merchant ship: the back end's ships take it from the items (render3d/ships/pass.js).
        this.walkerSpots.push({ id: w.id, wx, wy, d, ship: true });
        items.push(it);
        continue;
      }
      if (!this.walker3d(w, be, Object.assign(this.walkerAt, { fx, fy, lift: span.lift, stride, vt, W: map.w, H: map.h, aim: aimTiles }), origin, sdx, sdy, last, wx, wy, d)) continue;
      this.walkers3d.push(it);
      // (Its figure is the GPU's; the ring at the feet of the selected one is painted.)
      if (w.id === this.selectedWalker) items.push({ ...it, ringOnly: true });
    }
    // The street dogs (strays.js): drawn with the walkers, and nothing more: no click, no lantern, no ring.
    if (this.ambientOn && !overlayOn) {
      if (this.motionOn) this.strays.update(game, game.time.totalTicks + alpha);
      for (const w of this.strays.dogs) {
        if (!walkerMayShow(w, vt, map.w, map.h, x0w, x1w, y0w, vr.y + vr.h + 30)) continue;
        this.walkerCtx.origin = null;
        this.walkerCtx.venue = null;
        if (!be.canDrawWalker(w, this.walkerCtx)) continue;
        const { fx, fy } = walkerWorld(w, 0, vt, map.w, map.h);
        const span = bridgeSpan(map, fx, fy, false, vt);
        // (Each keeps to its own line along the road, never the middle of it with the carts.)
        be.walker(w, Object.assign(this.walkerAt, { fx: fx + w.ox, fy: fy + w.oy, lift: span.lift, stride: w.walked, vt, W: map.w, H: map.h, aim: null }), this.walkerCtx);
      }
    }

    // --- soldiers, raiders, missiles, rally flags ---------------------------
    const tick = game.time.totalTicks;
    const inView = (wx, wy) => wx >= x0w && wx <= x1w && wy >= y0w && wy <= vr.y + vr.h + 40;
    this.shipSpots = [];
    this.unitSpots = [];
    // (Drawn by the back end as 3D figures, render3d/units/: their item keeps the ring, the health bar and the torch.)
    this.units3d.length = 0;
    const selFortNow = this.selectedId && game.buildings.get(this.selectedId)?.def.kind === 'fort' ? this.selectedId : 0;
    be.unitsFrame(tick + alpha, game.units.values(), { vt, W: map.w, H: map.h, x0: x0w, x1: x1w, y0: y0w, y1: vr.y + vr.h + 40 });
    for (const u of game.units.values()) {
      const fx = u.px + (u.x - u.px) * alpha;
      const fy = u.py + (u.y - u.py) * alpha;
      // (Ships are big: in view a little farther out, so their masts do not pop in.)
      const naval = UNIT_TYPES[u.type].naval;
      const span = bridgeSpan(map, fx, fy, naval, vt);
      const [ux, uy] = toView(fx, fy, vt, map.w, map.h);
      const wx = (ux - uy) * HALF_W;
      const wy = (ux + uy) * HALF_H - span.lift;
      // u.walked already includes this tick's step; the drawing is (1 - alpha) of it behind.
      const stride = u.walked - (1 - alpha) * Math.hypot(u.x - u.px, u.y - u.py);
      if (!inView(wx, wy) && !(naval && inView(wx, wy - 60))) continue;
      const d = this.yardDepth(u, fx, fy) ?? span.d ?? ux + uy + 0.004;
      if (naval) {
        // (The back end's ships take it: render3d/ships/pass.js.)
        items.push({ d, kind: K_UNIT, u, wx, wy, stride });
        this.shipSpots.push({ id: u.id, wx, wy });
        continue;
      }
      if (!this.unit3d(u, be, fx, fy, span.lift, stride, vt)) continue;
      const it = { d, kind: K_UNIT, u, wx, wy, stride, marks: be.unitTop(u) };
      // (Its item paints only a ring or a health bar: queued only then, so a battle takes no cell of
      // the live art each; the night's torches read the kept list.)
      this.units3d.push(it);
      it.queued = u.hp < u.maxHp || u.id === this.selectedUnit || (selFortNow !== 0 && u.fort === selFortNow);
      if (it.queued) items.push(it);
      this.unitSpots.push({ id: u.id, wx, wy, d });
    }
    for (const p of game.projectiles) {
      const [px, py] = toView(p.x, p.y, vt, map.w, map.h);
      const wx = (px - py) * HALF_W;
      const wy = (px + py) * HALF_H - p.z;
      if (inView(wx, wy)) items.push({ d: px + py + 0.5, kind: K_PROJ, p, wx, wy, vel: viewDir(p.vx || 0, p.vy || 0, vt) });
    }
    this.flagSpots = [];
    for (const b of game.buildings.values()) {
      if (!b.rally) continue;
      const [rx, ry] = toView(b.rally.x, b.rally.y, vt, map.w, map.h);
      // On a bridge a fort's standard stands on the deck with its men (a
      // station's flag stays on the water under it, with its ships).
      const span = bridgeSpan(map, b.rally.x, b.rally.y, b.def.kind === 'station', vt);
      const wx = (rx - ry) * HALF_W;
      const wy = (rx + ry) * HALF_H - span.lift;
      if (!inView(wx, wy)) continue;
      // A fort's standard carries its number (Shift+N finds it); a station's flag none.
      items.push({ d: span.d ?? rx + ry + 0.002, kind: K_FLAG, wx, wy, color: forceColor(b), id: b.id, num: b.number > 0 ? roman(b.number) : '' });
      this.flagSpots.push({ id: b.id, wx, wy });
    }
    // Map entrance and exit: a gateway over the Imperial road at the map edge.
    // Two items, so walkers on the tile pass between the pillars.
    this.mapGates = [];
    for (const [end, dir, color, seed] of [[map.entry, map.entryDir, ENTRY_COLOR, 1.3], [map.exit, map.exitDir, EXIT_COLOR, 4.1]]) {
      const [ex, ey] = viewTileOf(end.x, end.y, vt, map.w, map.h);
      const wx = (ex - ey) * HALF_W;
      const wy = (ex + ey + 1) * HALF_H; // tile center
      if (!inView(wx, wy) && !inView(wx, wy - GATE_H * 2)) continue; // base or top on screen
      const { ox, oy } = mapGateOffset(map, end, dir, vt);
      this.mapGates.push({ wx, wy, ox, oy });
      const d = ex + ey + 1;
      items.push({ d: d - 0.05, kind: K_GATE, wx, wy, ox, oy, color, seed, part: 'back' });
      items.push({ d: d + 0.05, kind: K_GATE, wx, wy, ox, oy, color, seed, part: 'front' });
    }
    // The selected fort's soldiers or naval station's ships are ringed.
    const selKind = this.selectedId ? game.buildings.get(this.selectedId)?.def.kind : null;
    const selFort = selKind === 'fort' || selKind === 'station' ? this.selectedId : 0;
    this.frameInfo = { tick, selFort, motion, pal };

    // --- pass 2: sorted objects --------------------------------------------
    items.sort((a, b) => a.d - b.d || a.kind - b.kind);
    be.items(items);
    // A building being placed that the back end draws as a 3D model: its ghost is that model.
    this.placeGhostModels(be);

    // What lies over the scene and under the night: particles, gulls, cloud shade and birds, then
    // the night's tint with its pools and glows of light, drawn by the back end in that order (be.post).
    this.effects.update(dt);
    if (this.ambientOn) {
      // Cloud shade needs sunshine; birds stay home at night and in the rain.
      this.ambient.shade = shadowA;
      this.ambient.birdsOk = env.sun > 0.4 && env.rain < 0.2 && env.snow < 0.2;
      this.ambient.update(dt);
    }
    const tint = env.tint;
    const night = !overlayOn && (tint[0] < 254 || tint[1] < 254 || tint[2] < 254);
    if (night) {
      this.lights.begin();
      if (env.lamps > 0.01) this.collectLights(visibleBuildings, items, env);
    }
    this.stats.lights = !overlayOn && env.lamps > 0.01 ? this.lights.nPools + this.lights.nGlows : 0;
    // (Not with reduced motion: no falling particles and no lightning flashes.)
    const weather = this.weatherOn && motion && (env.rain > 0.01 || env.snow > 0.01 || this.weather.flash > 0.01 || this.weather.drops.length || this.weather.flakes.length);
    be.post({
      particles: this.effects.particles,
      gulls: this.fishingSpots(motion),
      puffs: this.ambientOn ? this.ambient.puffs(cam, vr) : [],
      flocks: this.ambientOn ? this.ambient.flocks : [],
      night: night ? { tint, lights: this.lights } : null,
      flash: weather ? this.weather.flashAlpha() : 0,
    });

    // The scene is whole: drawn now, on the back end's own canvas.
    const tPresent = performance.now();
    this.stats.copyMs = null;
    this.stats.gpuMs = null;
    be.present();
    const tScene = performance.now();
    // Stage times for the performance readout (render/perf.js).
    this.stats.collectMs = tPresent - t0;
    this.stats.drawMs = Math.max(0, tScene - tPresent - (this.stats.copyMs || 0));
    // The 2D layers over the scene: drawn only when there is something to draw.
    this.clearOverlay(weather);

    // --- rain, snow, lightning ---------------------------------------------
    // (The flash is the scene's: be.post.)
    if (weather) this.weather.draw(ctx, cam.viewW, cam.viewH, cam.dpr, dt, this.time, false);

    // --- no-road signs: over the night and the weather, so always readable --
    this.drawNoRoadMarks();

    // --- pass 3: previews, hover, selection --------------------------------
    this.drawToolPreview();
    if (this.selectedId) {
      const b = game.buildings.get(this.selectedId);
      if (b) {
        // A clicked well/fountain/reservoir shows the area it supplies.
        const water = WATER_AREA[b.def.kind];
        if (water) this.drawCoverage(this.squareTiles(b.x, b.y, b.size, water.r), null, water.colors);
        this.outlineFootprint(b.x, b.y, b.size, 'rgba(255,230,120,0.95)', 2);
        if (b.def.kind === 'station') this.drawSeaGuard(b);
        if (b.rally) this.drawRallyLine(b);
        if (b.def.kind === 'tower') this.drawRange(b.x, b.y, b.size, TOWER_RANGE, 'rgba(255,120,60,0.12)');
      } else this.selectedId = 0;
    }
    if (this.deployFort && this.hoverTile) {
      // Picking a deployment point: ghost standard under the cursor.
      this.drawGhostStandard(game.buildings.get(this.deployFort), this.hoverTile.x, this.hoverTile.y);
    }
    if (this.flagDrag) {
      // A rally flag being dragged: its line and the ghost where it would land.
      const f = game.buildings.get(this.flagDrag.id);
      if (f) {
        if (f.rally && f.id !== this.selectedId) this.drawRallyLine(f);
        this.drawGhostStandard(f, this.flagDrag.x, this.flagDrag.y);
      }
    }

    this.stats.tiles = tiles;
    this.stats.objects = items.length;
    this.stats.borrowed = this.sprites.borrowed;
    const tEnd = performance.now();
    this.stats.overlayMs = tEnd - tScene;
    this.stats.ms = tEnd - t0;
  }

  /**
   * Time of day, season and weather for this frame.
   * @returns {{t:number, tint:number[], lamps:number, sun:number, overcast:number, rain:number, snow:number, pal:object}}
   */
  updateEnvironment(dt) {
    const game = this.game;
    const ticks = game.time.totalTicks;
    // Weather runs on game time: frozen while paused, faster at high speed.
    const ran = Math.max(0, Math.min(40, ticks - this.lastTicks)) / CONFIG.TICKS_PER_SECOND;
    this.lastTicks = ticks;
    const month = this.seasonsOn ? game.time.month : null;
    let sky = NOON;
    if (this.fixedTime !== null) sky = skyAt(this.fixedTime);
    else if (this.dayNightOn) sky = skyAt(dayTime(ticks));
    this.sky = sky;
    const w = this.weather;
    if (this.weatherOn) {
      w.update(ran, seasonPalette(month).season);
    } else if (w.kind !== 'clear' || w.overcast > 0 || w.drops.length || w.flakes.length || w.cover > 0) {
      w.force('clear', true);
      w.drops.length = 0;
      w.flakes.length = 0;
      w.flash = 0;
      w.clearCover();
    }
    // Season and snow cover: the models and the ground take them from the weather; a bridge's sprite is
    // painted again for a new snow level.
    const snowLevel = this.weatherOn && this.seasonsOn ? w.coverLevel : 0;
    const pal = seasonPalette(month, snowLevel);
    this.pal = pal;
    const snowKey = snowLevel ? `~n${snowLevel}` : '';
    if (snowKey !== this.snowKey) {
      const old = this.snowKey;
      if (old) this.sprites.invalidateWhere((key) => key.endsWith(old));
      this.snowKey = snowKey;
    }
    const on = this.weatherOn;
    const wt = on ? w.tint() : [255, 255, 255];
    const tint = [0, 1, 2].map((c) => Math.round((sky.tint[c] * wt[c]) / 255));
    // A dark thunderstorm makes some homes light their lamps even by day.
    const stormLamps = on ? Math.max(0, w.overcast - 0.85) * 2 : 0;
    return {
      t: sky.t,
      tint,
      lamps: Math.max(sky.lamps, stormLamps),
      sun: sky.sun,
      overcast: on ? w.overcast : 0,
      rain: on ? w.rain : 0,
      snow: on ? w.snow : 0,
      pal,
    };
  }

  /** Pools and glows of a model's lamps (modelLamps), fading in with the night as a building's do. */
  modelLampLights(b, lamps, tile, flick) {
    const pts = this.backend.modelLamps(b, artTurn(b, this.viewTurn));
    if (!pts.length) return;
    const k = this.camera.scale;
    const cam = this.camera;
    const L = this.lights;
    const foot = this.footAt(b.x, b.y, b.size);
    const a = Math.min(1, (lamps - 0.05 - hash01(b.id, 7) * 0.2) / 0.15);
    if (a <= 0) return;
    pts.forEach(([u, v, z], n) => {
      const x = (foot.wx + (u - v) * HALF_W - cam.x) * k;
      const y = (foot.wy + (u + v) * HALF_H - z - cam.y) * k;
      const f = flick(b.id * 3 + n);
      L.pool(x, y + 10 * k, tile * 1.6, a * 0.45 * f, true);
      L.glow(x, y, 6 * k * f, a * 0.9 * f, true);
    });
  }

  /**
   * Queue this frame's night lights: the buildings' own lamps, wall gates, fires, and lanterns carried by walkers,
   * soldiers, raiders and ships.
   */
  collectLights(visibleBuildings, items, env) {
    const { camera: cam, game, lights: L } = this;
    const k = cam.scale;
    const lamps = env.lamps;
    const tile = HALF_W * k; // half a tile's width in device px
    const t = this.time;
    const flick = (seed) => 0.84 + 0.09 * Math.sin(t * 9.1 + seed) + 0.07 * Math.sin(t * 23.7 + seed * 1.7);
    if (lamps > 0.01) {
      // The lamps of the buildings in view (render3d/models.js modelLamps).
      for (const b of visibleBuildings) if (this.backend.hasModel(b.type)) this.modelLampLights(b, lamps, tile, flick);
      // Torches on both sides of each wall gate.
      const map = game.map;
      for (const i of this.gates) {
        const c = this.worldAt(map.xOf(i) + 0.5, map.yOf(i) + 0.5); // the tile's center
        const sx = (c.x - cam.x) * k;
        const sy = (c.y - cam.y) * k;
        const f = flick(i);
        L.pool(sx, sy, tile * 2.2, 0.6 * lamps * f, true);
        // The gatehouse's torches, on the face the view sees (render3d/walls/wallGame.js).
        for (const [u, v, z] of gateTorchPoints(this, map.xOf(i), map.yOf(i))) {
          L.glow(((u - v) * HALF_W - cam.x) * k, ((u + v) * HALF_H - z - cam.y) * k, 6 * k * f, 0.9 * lamps * f, true);
        }
      }
      // A torch on each pillar of the map entrance and exit gateways.
      for (const mg of this.mapGates) {
        const sx = (mg.wx - cam.x) * k;
        const sy = (mg.wy - cam.y) * k;
        const f = flick(mg.wx * 0.1);
        L.pool(sx, sy, tile * 2.2, 0.55 * lamps * f, true);
        for (const side of [1, -1]) L.glow(sx + side * mg.ox * k, sy + (side * mg.oy - GATE_H - 2) * k, 5.5 * k * f, 0.9 * lamps * f, true);
      }
      // Lanterns and torches on the move.
      for (const it of items.concat(this.walkers3d, this.units3d.filter((q) => !q.queued))) {
        if (it.kind === K_WALKER && !it.ringOnly) {
          const w = it.w;
          const ship = w.type === 'ship';
          if (!ship && w.id % 3) continue;
          const sx = (it.wx - cam.x) * k;
          const sy = (it.wy - cam.y) * k;
          L.pool(sx, sy, tile * (ship ? 2.4 : 1.2), (ship ? 0.6 : 0.4) * lamps);
          // (A ship drawn in 3D left its stern lantern's place on its item: render3d/ships/pass.js.)
          if (it.lamp) L.glow((it.lamp.wx - cam.x) * k, (it.lamp.wy - cam.y) * k, 3.5 * k, 0.8 * lamps);
          else L.glow(sx + 3 * k, sy - (ship ? 22 : 11) * k, 3.5 * k, 0.8 * lamps);
        } else if (it.kind === K_UNIT) {
          const u = it.u;
          if (!it.lamp && (u.side === 'wild' || (u.side === 'enemy' ? u.id % 2 : u.id % 4))) continue; // (wolves carry no torch; every ship in 3D its stern lantern)
          const sx = (it.wx - cam.x) * k;
          const sy = (it.wy - cam.y) * k;
          const f = flick(u.id);
          L.pool(sx, sy, tile * 1.9, 0.5 * lamps * f, true);
          if (it.lamp) L.glow((it.lamp.wx - cam.x) * k, (it.lamp.wy - cam.y) * k, 4 * k * f, 0.9 * lamps * f, true);
          else L.glow(sx + 4 * k, sy - 16 * k, 5 * k * f, 0.9 * lamps * f, true);
        }
      }
    }
    // Fires light up the night whatever the lamps are doing.
    if (game.fires.size) {
      const map = game.map;
      const vts = this.viewTiles;
      for (const i of game.fires.keys()) {
        const x = map.xOf(i);
        const y = map.yOf(i);
        if (vts && (x < vts.tx0 || x > vts.tx1 || y < vts.ty0 || y > vts.ty1)) continue;
        const c = this.worldAt(x + 0.5, y + 0.5); // the tile's center
        const sx = (c.x - cam.x) * k;
        const sy = (c.y - cam.y) * k;
        const f = flick(i * 7);
        L.pool(sx, sy, tile * 4.5, 0.95 * f, true);
        L.glow(sx, sy - 12 * k, 20 * k * f, 0.45 * f, true);
      }
    }
  }

  /** Draw a cached sprite on the overlay with its anchor at world (wx, wy) (a roadblock's ghost). */
  blit(spr, wx, wy) {
    const r = spriteRect(spr, wx, wy, this.camera);
    if (r.exact) this.ctx.drawImage(spr.canvas, r.dx, r.dy);
    else this.ctx.drawImage(spr.canvas, r.dx, r.dy, r.dw, r.dh);
  }

  /**
   * Paint one sorted item that is painted anew each frame (fires, standards,
   * gateways, an overlay's columns and flat footprints, the ring and health
   * bar of a 3D figure) onto `ctx` in screen device px: the back end gives a
   * cell of its texture of live art.
   */
  drawLive(ctx, it) {
    const cam = this.camera;
    const k = cam.scale;
    const { tick, selFort, motion, pal } = this.frameInfo;
    const sx = (it.wx - cam.x) * k;
    const sy = (it.wy - cam.y) * k;
    switch (it.kind) {
      case K_WALKER:
        this.drawWalkerRing(it, ctx);
        break;
      case K_FIRE:
        drawFlames(ctx, sx, sy, k, this.time, it.seed);
        break;
      case K_COLUMN:
        this.drawColumn(it, ctx);
        break;
      case K_FOOTPRINT:
        this.fillDiamond(it.wx, it.wy, it.color, it.S, ctx);
        break;
      case K_UNIT:
        drawUnitMarks(ctx, it.u, Math.round(sx), Math.round(sy), k, tick, (selFort !== 0 && it.u.fort === selFort) || it.u.id === this.selectedUnit, it.marks);
        break;
      case K_FLAG: {
        // The flag being dragged stays where it is, faded, until it is dropped.
        const dragged = this.flagDrag && this.flagDrag.id === it.id;
        if (dragged) ctx.globalAlpha = 0.35;
        drawRallyFlag(ctx, Math.round(sx), Math.round(sy), k, it.color, this.time);
        if (it.num) drawStandardNumber(ctx, Math.round(sx), Math.round(sy), k, it.num, cam.dpr);
        if (dragged) ctx.globalAlpha = 1;
        break;
      }
      case K_GATE:
        drawMapGate(ctx, Math.round(sx), Math.round(sy), k, it.ox * k, it.oy * k, it.color, motion ? this.time : 0, it.seed, it.part, pal.snow);
        break;
      default:
        break;
    }
  }

  /** Queue a building: its model, or in an overlay that hides it (and until the models are ready) its flat footprint. */
  collectBuilding(b, items, overlayOn) {
    const ov = this.overlay;
    const be = this.backend;
    // Anchored at its footprint's top corner as the view sees it, its model turned with the view.
    const foot = this.footAt(b.x, b.y, b.size);
    const { wx, wy } = foot;
    const depths = this.stripsFor(b);
    const front = Math.max(...depths);
    const hidden = overlayOn && ov.show && !ov.show(b);
    const model = !hidden && be.hasModel(b.type);
    const T = artTurn(b, this.viewTurn);
    const place = { T, state: 0, snow: this.pal.snow, vx: foot.vx, vy: foot.vy, rise: 0 };
    // How high it stands (world px; 0 flat, or its kit not built yet): where a sign floats, what it hides from a click.
    const H = (model && be.modelCoverPx(b, place)) || 0;
    if (lacksRoad(b)) this.noRoadMarks.push({ b, H });
    if (b.house && b.house.pop > 0 && b.house.sick > 0) this.noRoadMarks.push({ b, H, sick: true }); // (the green sign: drawNoRoadMarks)
    if (!model) items.push({ d: front - 0.5, kind: K_FOOTPRINT, S: b.size, color: b.house ? 'rgba(214,190,140,0.9)' : 'rgba(150,145,135,0.85)', wx, wy });
    if (hidden) {
      // The overlay's info column.
      let v = null;
      let tint = null; // the overlay's own column color
      if (ov.column) {
        const col = ov.column(b, this.game);
        if (col) ({ v, color: tint } = col);
      } else if (b.house && ov.house) v = b.house.pop > 0 ? ov.house(b) : null;
      else if (ov.value) v = ov.value(b);
      if (v !== null && v !== undefined) {
        const c = this.worldAt(b.x + b.size / 2, b.y + b.size / 2);
        items.push({ d: front + 0.001, kind: K_COLUMN, wx: c.x, wy: c.y, v: Math.max(0, Math.min(1, v)), bad: !!ov.bad, color: tint, S: b.size });
      }
      return;
    }
    if (!model) return;
    // Just built: rise out of the ground (half a second).
    const t0 = this.appear.get(b.id);
    if (t0 !== undefined) {
      const p = (this.time - t0) / 0.5;
      if (p >= 1) this.appear.delete(b.id);
      else place.rise = (1 - p) ** 3 * 14; // ease out
    }
    be.model(b, place);
    if (H) {
      // What it hides, strip by strip, for clicks: coverDepthAt asks for the shape and reads it.
      const cover = () => {
        const c = be.modelCover(b, place);
        return c && this.coverSprites.get(`mcov:${c.key}:${T}`, () => modelCoverSpec(b.size, c.cells, T));
      };
      const n = depths.length;
      depths.forEach((d, j) => this.coverStrips.push({ d, kind: K_STRIP, cover, S: b.size, H, wx, wy: wy + place.rise, j, n }));
    }
    const at = SMOKE_AT[b.type];
    if (at && b.efficiency > 0 && b.progress > 0 && Math.random() < 0.03) {
      // Where the smoke leaves (the kiln's vent, the forge's flue), turned with the building.
      const [u, v] = turnUV(at[0], at[1], b.size, T);
      this.effects.smoke(wx + (u - v) * HALF_W, wy + (u + v) * HALF_H - at[2]);
    }
    // Hearth smoke from lived-in homes (only when zoomed in enough to see it).
    if (b.house && b.house.pop > 0 && b.house.tier >= 4 && b.house.tier <= 12 && this.camera.zoom >= 1 && Math.random() < 0.0015) {
      this.effects.smoke(wx + (Math.random() - 0.5) * 8, wy + b.size * HALF_H - 14 - b.size * 10);
    }
    if (b.type === 'weapons_ws' && b.efficiency > 0 && b.progress > 0 && this.motionOn && this.camera.zoom >= 0.75 && Math.random() < 0.035) {
      // The smith hammers: sparks fly from the hearth's front edge, under its hood.
      const [u, v] = turnUV(1.5875, 0.4125, b.size, T);
      this.effects.sparks(wx + (u - v) * HALF_W, wy + (u + v) * HALF_H - 7, 4 + Math.floor(Math.random() * 4));
    }
  }

  /**
   * The water a selected naval station's squadron guards: within
   * STATION_GUARD of its berths, or STATION_GUARD_DEPLOYED of where it was
   * sent, on its own water (sim/navy.js).
   */
  drawSeaGuard(b) {
    const map = this.game.map;
    const body = waterOf(this.game, b);
    if (!body) return;
    let a = b.rally;
    if (!a) {
      const i = shoreBerth(this.game, b);
      a = { x: map.xOf(i) + 0.5, y: map.yOf(i) + 0.5 };
    }
    const r = b.rally ? CONFIG.STATION_GUARD_DEPLOYED : CONFIG.STATION_GUARD;
    for (let y = Math.floor(a.y - r); y <= a.y + r; y++) {
      for (let x = Math.floor(a.x - r); x <= a.x + r; x++) {
        if (!map.inBounds(x, y) || map.navBody[map.idx(x, y)] !== body) continue;
        if (Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y) > r) continue;
        const f = this.footAt(x, y);
        this.fillDiamond(f.wx, f.wy, 'rgba(255,236,160,0.2)'); // (pale gold: blue would vanish on the water)
      }
    }
  }

  /**
   * The ship (warship or raider ship) drawn under a screen point, or 0.
   * `hull`: only its hull, by the waterline (app.clickTile lets a click
   * there win over a building on that tile: a raider ship off the shore
   * sits over the buildings it attacks, and could not be clicked).
   */
  pickShip(sx, sy, hull = false) {
    const cam = this.camera;
    const p = cam.screenToWorld(sx, sy);
    const css = cam.dpr / cam.scale; // world px per CSS px
    const hw = hull ? Math.max(16, 9 * css) : Math.max(24, 12 * css);
    const top = hull ? Math.max(14, 8 * css) : Math.max(44, 20 * css);
    let best = 0;
    let bestD = Infinity;
    for (const s of this.shipSpots) {
      // (A ship drawn in 3D, render3d/ships/pass.js: its spot runs from its stern to its bow, reachX and
      // reachY; the box is round the nearest point of that line, as pickWalker's round a cart.)
      const rx = s.reachX || 0;
      const ry = s.reachY || 0;
      const L2 = rx * rx + ry * ry;
      const k = L2 ? Math.max(0, Math.min(1, ((p.x - s.wx) * rx + (p.y - s.wy) * ry) / L2)) : 0;
      const dx = p.x - s.wx - k * rx;
      const dy = p.y - s.wy - k * ry;
      if (Math.abs(dx) > hw || dy < -top || dy > Math.max(6, 4 * css)) continue;
      const d = Math.hypot(dx, dy + 18);
      if (d < bestD) { bestD = d; best = s.id; }
    }
    return best;
  }

  /**
   * The ghost standard of fort or station `f` for map tile (x, y): where its
   * rally point would go (a station's flag moves to the nearest tile of its
   * water, as the click does: sim/rallyPoints.js), or red on the tile itself
   * where it cannot go. Nothing off the map.
   */
  drawGhostStandard(f, x, y) {
    const { ctx, camera: cam, game } = this;
    if (!f || !game.map.inBounds(x, y)) return;
    const k = cam.scale;
    const at = rallyTarget(game, f, x, y);
    const tx = at ? Math.floor(at.x) : x;
    const ty = at ? Math.floor(at.y) : y;
    this.outlineFootprint(tx, ty, 1, at ? 'rgba(255,230,120,0.95)' : 'rgba(255,90,70,0.95)', 2);
    ctx.globalAlpha = 0.7;
    const w = this.worldAt(tx + 0.5, ty + 0.5); // the tile's center
    drawRallyFlag(ctx, Math.round((w.x - cam.x) * k), Math.round((w.y - cam.y) * k), k, at ? forceColor(f) : '#e0402a', this.time);
    ctx.globalAlpha = 1;
  }

  /**
   * The fort or station whose rally flag is drawn under CSS pixel (sx, sy),
   * or 0. The box is the standard itself (pole, cloth and finial) and a
   * little more, never under about 12 x 30 CSS px so it can be grabbed
   * zoomed out; the nearest wins. Flags win over the walkers, soldiers and
   * buildings under them (input.js asks for them first): a deployed army
   * stands around its flag and would otherwise hide it from the click.
   */
  pickFlag(sx, sy) {
    const cam = this.camera;
    const p = cam.screenToWorld(sx, sy);
    const css = cam.dpr / cam.scale; // world px per CSS px
    const left = Math.max(4, 4 * css);
    const right = Math.max(12, 8 * css);
    const top = Math.max(39, 29 + 10 * css); // (up to the fort's number over the finial, drawStandardNumber)
    const bottom = Math.max(4, 4 * css);
    let best = 0;
    let bestD = Infinity;
    for (const s of this.flagSpots) {
      const dx = p.x - s.wx;
      const dy = p.y - s.wy;
      if (dx < -left || dx > right || dy < -top || dy > bottom) continue;
      const d = Math.hypot(dx - 3, dy + 14); // from the middle of the standard
      if (d < bestD) { bestD = d; best = s.id; }
    }
    return best;
  }

  /** Dashed line from a deployed fort to its standard. */
  drawRallyLine(b) {
    const { ctx, camera: cam } = this;
    const k = cam.scale;
    const from = this.worldAt(b.x + b.size / 2, b.y + b.size / 2);
    const to = this.worldAt(b.rally.x, b.rally.y);
    to.y -= bridgeSpan(this.game.map, b.rally.x, b.rally.y, b.def.kind === 'station', cam.turn).lift; // (up on a bridge's deck, as the standard)
    const a = [(from.x - cam.x) * k, (from.y - cam.y) * k];
    const z = [(to.x - cam.x) * k, (to.y - cam.y) * k];
    ctx.save();
    ctx.setLineDash([6 * cam.dpr, 5 * cam.dpr]);
    ctx.strokeStyle = 'rgba(255,230,120,0.8)';
    ctx.lineWidth = 1.5 * cam.dpr;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(z[0], z[1]);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Soft shadow on the ground to the lower right of a building (sun in the
   * upper left, like the art's shading). Drawn after the ground and before
   * every object, so walkers and neighbours stand on top of it. The polygon
   * wraps the footprint's two front edges, so the building's own tiles are
   * never darkened (flat farms and plazas stay bright).
   */
  drawBuildingShadow(b, strength = 1) {
    const H = this.backend.hasModel(b.type) ? this.backend.modelCoverPx(b, { T: artTurn(b, this.viewTurn), state: 0, snow: 0 }) || 0 : 0;
    const L = Math.min(1.4, H / 60); // (tiles, by how high its model stands)
    if (L <= 0.03) return;
    const cam = this.camera;
    const k = cam.scale;
    const S = b.size;
    // (u, v) from the footprint's view corner: the sun stays where it is on the screen.
    const { vx: X, vy: Y } = this.footAt(b.x, b.y, S);
    const pt = (u, v) => [((X + u - (Y + v)) * HALF_W - cam.x) * k, ((X + u + Y + v) * HALF_H - cam.y) * k];
    for (const [len, alpha] of [[L, 0.14], [L * 0.55, 0.12]]) {
      const dv = len * 0.4;
      // (Star-shaped from its last point, the footprint's front corner, as back ends' fill() asks.)
      const pts = [pt(S, 0), pt(S + len, dv), pt(S + len, S + dv), pt(len, S + dv), pt(0, S), pt(S, S)];
      this.backend.fill(pts, `rgba(16,22,10,${(alpha * strength).toFixed(3)})`);
    }
  }

  /** Tile indices within `r` of a footprint (the square sim/water.js covers). */
  squareTiles(x0, y0, S, r, out = new Set()) {
    const map = this.game.map;
    for (let y = Math.max(0, y0 - r); y <= Math.min(map.h - 1, y0 + S - 1 + r); y++) {
      for (let x = Math.max(0, x0 - r); x <= Math.min(map.w - 1, x0 + S - 1 + r); x++) out.add(map.idx(x, y));
    }
    return out;
  }

  /**
   * Paint water coverage: visible tiles where `isPale(i)` is true in pale
   * blue (what existing buildings already supply) and the `strong` tiles in
   * dark blue on top (the building being placed or the one selected). Each
   * tile is filled once, so overlapping radii do not stack into darker
   * blotches, and each area gets a crisp outline.
   * @param {Set<number>} strong  tile indices
   * @param {(i:number)=>boolean} [isPale]
   */
  /**
   * Sides of tile (x, y) on screen: [neighbor index or -1, from corner, to
   * corner] for N, E, S and W, for outlining areas of tiles.
   */
  tileSides(x, y) {
    const { camera: cam, game } = this;
    const map = game.map;
    const k = cam.scale;
    // Map corners through the view: each side stays between the same two neighbours.
    const pt = (px, py) => {
      const w = cam.mapToWorld(px, py);
      return [(w.x - cam.x) * k, (w.y - cam.y) * k];
    };
    return [
      [map.inBounds(x, y - 1) ? map.idx(x, y - 1) : -1, pt(x, y), pt(x + 1, y)],
      [map.inBounds(x + 1, y) ? map.idx(x + 1, y) : -1, pt(x + 1, y), pt(x + 1, y + 1)],
      [map.inBounds(x, y + 1) ? map.idx(x, y + 1) : -1, pt(x, y + 1), pt(x + 1, y + 1)],
      [map.inBounds(x - 1, y) ? map.idx(x - 1, y) : -1, pt(x, y), pt(x, y + 1)],
    ];
  }

  /** Stroke a list of screen-space segments (pairs of points). */
  strokeEdges(edges, color, width) {
    if (!edges.length) return;
    const { ctx, camera: cam } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * cam.dpr;
    ctx.beginPath();
    for (let e = 0; e < edges.length; e += 2) {
      ctx.moveTo(edges[e][0], edges[e][1]);
      ctx.lineTo(edges[e + 1][0], edges[e + 1][1]);
    }
    ctx.stroke();
  }

  /**
   * Faint water hints (see waterHintLayers): every visible tile in a layer is
   * filled once, with its strongest layer's tint, and each layer's area gets
   * a thin outline where it meets weaker ground. `skip(i)`: tiles another
   * preview paints (they count as covered, so no outline runs along them).
   * Each layer is one path and one fill: zoomed out over a big city the hint
   * covers thousands of tiles, and a fill per tile would flush the canvas
   * mid-frame (see ARCHITECTURE.md, Draw calls).
   */
  drawWaterHints(layers, skip = null) {
    const map = this.game.map;
    const counts = this.drawTileHints(layers, (j) => waterHintOf(map.water[j], layers), skip);
    // Exposed for the browser smoke test: tiles hinted this frame, by layer.
    if (counts) this.stats.waterHint = counts;
  }

  /**
   * Tint tiles by hint layer: `layerOf(i)` gives a tile's layer (an index
   * into `layers`, the strongest wins) or -1. Each layer is filled once and
   * outlined where it meets weaker ground (see drawWaterHints).
   * @returns {Object<string, number>|null} tiles hinted, by layer key
   */
  drawTileHints(layers, layerOf, skip = null) {
    const v = this.viewTiles;
    if (!v || !layers.length) return null;
    const { ctx, camera: cam } = this;
    const k = cam.scale;
    const map = this.game.map;
    const cls = (j) => {
      if (j < 0) return -1;
      if (skip && skip(j)) return Infinity;
      return layerOf(j);
    };
    const edges = layers.map(() => []);
    const tiles = layers.map(() => []);
    const counts = {};
    for (const l of layers) counts[l.key] = 0;
    for (let y = v.ty0; y <= v.ty1; y++) {
      for (let x = v.tx0; x <= v.tx1; x++) {
        const i = map.idx(x, y);
        const c = cls(i);
        if (c < 0 || c === Infinity) continue;
        counts[layers[c].key]++;
        tiles[c].push(x, y);
        for (const [j, a, b] of this.tileSides(x, y)) if (cls(j) < c) edges[c].push(a, b);
      }
    }
    layers.forEach((l, n) => {
      const t = tiles[n];
      if (!t.length) return;
      ctx.fillStyle = l.style.fill;
      ctx.beginPath();
      for (let q = 0; q < t.length; q += 2) {
        // Top corner of the tile (as the view sees it), then around the diamond.
        const f = this.footAt(t[q], t[q + 1]);
        const sx = (f.wx - cam.x) * k;
        const sy = (f.wy - cam.y) * k;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + HALF_W * k, sy + HALF_H * k);
        ctx.lineTo(sx, sy + CONFIG.TILE_H * k);
        ctx.lineTo(sx - HALF_W * k, sy + HALF_H * k);
        ctx.closePath();
      }
      ctx.fill();
    });
    layers.forEach((l, n) => this.strokeEdges(edges[n], l.style.edge, l.style.width || 1));
    return counts;
  }

  drawCoverage(strong, isPale = null, colors = BLUE) {
    const { game } = this;
    const map = game.map;
    const sides = (x, y) => this.tileSides(x, y);
    const paleEdges = [];
    const strongEdges = [];
    let paleCount = 0;
    const v = this.viewTiles;
    if (isPale && v) {
      const inside = (j) => j >= 0 && (strong.has(j) || isPale(j));
      for (let y = v.ty0; y <= v.ty1; y++) {
        for (let x = v.tx0; x <= v.tx1; x++) {
          const i = map.idx(x, y);
          if (strong.has(i) || !isPale(i)) continue;
          paleCount++;
          const f = this.footAt(x, y);
          this.fillDiamond(f.wx, f.wy, colors.pale.fill);
          for (const [j, a, b] of sides(x, y)) if (!inside(j)) paleEdges.push(a, b);
        }
      }
    }
    for (const i of strong) {
      const x = map.xOf(i);
      const y = map.yOf(i);
      const f = this.footAt(x, y);
      this.fillDiamond(f.wx, f.wy, colors.strong.fill);
      for (const [j, a, b] of sides(x, y)) if (!strong.has(j)) strongEdges.push(a, b);
    }
    this.strokeEdges(paleEdges, colors.pale.edge, 1.4);
    this.strokeEdges(strongEdges, colors.strong.edge, 1.6);
    // Exposed for the browser smoke test (and the curious): tiles painted this frame.
    this.stats.coverage = { strong: strong.size, pale: paleCount };
  }

  /** Tint every tile within `r` (Chebyshev) of a footprint. */
  drawRange(x0, y0, S, r, color) {
    const map = this.game.map;
    for (let y = y0 - r; y < y0 + S + r; y++) {
      for (let x = x0 - r; x < x0 + S + r; x++) {
        if (!map.inBounds(x, y)) continue;
        const f = this.footAt(x, y);
        this.fillDiamond(f.wx, f.wy, color);
      }
    }
  }

  /** Fill a tile diamond (world coords of its top corner) with a color. */
  fillDiamond(wx, wy, color, S = 1, ctx = this.ctx) {
    const cam = this.camera;
    const k = cam.scale;
    const x = (wx - cam.x) * k;
    const y = (wy - cam.y) * k;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + HALF_W * S * k, y + HALF_H * S * k);
    ctx.lineTo(x, y + CONFIG.TILE_H * S * k);
    ctx.lineTo(x - HALF_W * S * k, y + HALF_H * S * k);
    ctx.closePath();
    ctx.fill();
  }

  outlineFootprint(tx, ty, S, color, width = 1.5) {
    const { ctx, camera: cam } = this;
    const k = cam.scale;
    const { wx, wy } = this.footAt(tx, ty, S);
    const x = (wx - cam.x) * k;
    const y = (wy - cam.y) * k;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * cam.dpr;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + HALF_W * S * k, y + HALF_H * S * k);
    ctx.lineTo(x, y + CONFIG.TILE_H * S * k);
    ctx.lineTo(x - HALF_W * S * k, y + HALF_H * S * k);
    ctx.closePath();
    ctx.stroke();
  }

  drawColumn(it, ctx = this.ctx) {
    const cam = this.camera;
    const k = cam.scale;
    const x = (it.wx - cam.x) * k;
    const y = (it.wy - cam.y) * k;
    const h = (6 + it.v * 44) * k;
    const r = (3 + it.S) * k;
    const color = it.color || columnColor(it.v, it.bad);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(x + 2 * k, y, r * 1.3, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(x - r, y - h, r * 2, h);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(x - r, y - h, r * 0.7, h);
    ctx.beginPath();
    ctx.ellipse(x, y - h, r, r * 0.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  /**
   * The fishing grounds in view and their gulls' place, device px: { sx, sy,
   * k, t, seed, box } (box: where drawGulls paints, for the WebGL back end's
   * cell of live art).
   */
  fishingSpots(motion) {
    const { camera: cam, game } = this;
    const grounds = game.map.fishingGrounds;
    const out = [];
    if (!grounds || !grounds.length) return out;
    const k = cam.scale;
    const t = motion ? this.time : 0;
    grounds.forEach((g, n) => {
      const c = this.worldAt(g.x + 0.5, g.y + 0.5); // the tile's center
      const sx = (c.x - cam.x) * k;
      const sy = (c.y - cam.y) * k;
      if (sx < -80 * k || sy < -80 * k || sx > cam.viewW + 80 * k || sy > cam.viewH + 80 * k) return;
      out.push({ sx, sy, k, t, seed: n * 2.3 + g.x * 0.1, box: [sx - 36 * k, sy - 62 * k, sx + 36 * k, sy + 20 * k] });
    });
    return out;
  }

  /**
   * Hand walker `w` to the back end's 3D people (render3d/walkers/), if it
   * can draw this one now (its pieces built; else not shown this frame): `at` where walkerWorld puts it, `origin` a
   * cart's sender, (sdx, sdy) its step and `last` its facing in the view.
   * Its click spot reaches over what goes with it (the cart before him, the
   * wagon, the team or the family behind), so a click there picks him.
   * True: drawn in 3D.
   */
  walker3d(w, be, at, origin, sdx, sdy, last, wx, wy, d) {
    const ctx = this.walkerCtx;
    ctx.origin = origin;
    ctx.venue = w.type === 'entertainer' ? this.game.buildings.get(w.origin)?.def.venue || null : null;
    if (!be.canDrawWalker(w, ctx)) return false;
    be.walker(w, at, ctx);
    let du = sdx;
    let dv = sdy;
    if (!w.moving || (!du && !dv)) [du, dv] = last >= 0 ? FACING[last] : [0, 0];
    const reach = be.walkerReach(w); // (tiles along his facing: + ahead, - behind)
    this.walkerSpots.push({ id: w.id, wx, wy, d, ship: false, reachX: (du - dv) * HALF_W * reach, reachY: (du + dv) * HALF_H * reach });
    return true;
  }

  /**
   * Hand land unit `u` to the back end's 3D figures (render3d/units/), if it
   * can draw this one now (its pieces built; else not shown this frame): (fx, fy) where it is between ticks, `lift` a bridge's
   * deck, `stride` the tiles it has walked. Its foe (whom it fights: a unit,
   * a wolf's prey) turns it to face him; its people (the raid it came with)
   * dress it. True: drawn in 3D.
   */
  unit3d(u, be, fx, fy, lift, stride, vt) {
    const game = this.game;
    const m = game.military;
    const inv = m && m.active;
    const ctx = this.unitCtx || (this.unitCtx = { people: '' });
    ctx.people = (inv && u.invasion && inv.id === u.invasion && inv.people) || (m && m.people) || '';
    const foe = u.target ? game.units.get(u.target) : u.prey ? game.walkers.get(u.prey) : null;
    const fv = foe ? [foe.x - u.x, foe.y - u.y] : null;
    if (!be.canDrawUnit(u, ctx, fv)) return false;
    be.unit(u, Object.assign(this.unitAt || (this.unitAt = {}), { fx, fy, lift, stride, vt, W: game.map.w, H: game.map.h, dx: u.x - u.px, dy: u.y - u.py, foe: fv }));
    return true;
  }

  /**
   * The walker drawn at CSS pixel (sx, sy) of the screen, or 0: the figure
   * nearest the point among those whose box holds it. The box is the figure
   * itself (a little bigger, never under about 12 x 22 CSS px) or, with
   * `generous`, never under about 22 x 36 CSS px (people were
   * hard to click; zoomed out a figure is a few pixels wide). The generous
   * box only wins on open ground (app.js clickTile): on a building or a
   * roadblock it would steal clicks meant for them. Where a building drawn
   * after a walker is opaque at the point (coverDepthAt), the building gets
   * the click.
   */
  pickWalker(sx, sy, generous = true) {
    const cam = this.camera;
    const p = cam.screenToWorld(sx, sy);
    const css = cam.dpr / cam.scale; // world px per CSS px
    const covered = coveredAt(this.coverStrips, p);
    let best = 0;
    let bestD = Infinity;
    for (const s of this.walkerSpots) {
      const hw = s.ship ? Math.max(26, 12 * css) : Math.max(7, (generous ? 11 : 6) * css);
      const top = s.ship ? Math.max(40, 20 * css) : generous ? Math.max(24, 30 * css) : Math.max(22, 16 * css);
      const bottom = generous ? Math.max(5, 6 * css) : Math.max(4, 3 * css);
      const dx = p.x - s.wx;
      const dy = p.y - s.wy;
      // The box runs from the figure to the far end of what goes with it (a cart, a wagon, a team
      // or a family: reachX, reachY).
      const rx = s.reachX || 0;
      const ry = s.reachY || 0;
      const L2 = rx * rx + ry * ry;
      const k = L2 ? Math.max(0, Math.min(1, (dx * rx + dy * ry) / L2)) : 0;
      const ex = dx - k * rx;
      const ey = dy - k * ry;
      if (ex < -hw || ex > hw || ey < -top || ey > bottom) continue;
      const d = Math.hypot(ex, ey + top / 2);
      if (d < bestD && !covered(s)) { bestD = d; best = s.id; }
    }
    return best;
  }

  /**
   * The soldier, raider or imperial legionary drawn under a screen point, or
   * 0: a box around the figure (a rider is taller), nearest the middle wins,
   * and one hidden behind a building is not picked. Land units were never
   * clickable, only walkers and ships (playtest).
   */
  pickUnit(sx, sy) {
    const cam = this.camera;
    const p = cam.screenToWorld(sx, sy);
    const css = cam.dpr / cam.scale; // world px per CSS px
    const covered = coveredAt(this.coverStrips, p);
    const hw = Math.max(8, 9 * css);
    const top = Math.max(28, 22 * css);
    const bottom = Math.max(5, 5 * css);
    let best = 0;
    let bestD = Infinity;
    for (const s of this.unitSpots) {
      const dx = p.x - s.wx;
      const dy = p.y - s.wy;
      if (Math.abs(dx) > hw || dy < -top || dy > bottom) continue;
      const d = Math.hypot(dx, dy + top / 2);
      if (d < bestD && !covered(s)) { bestD = d; best = s.id; }
    }
    return best;
  }

  /** Keep the followed walker in the middle of the view; stop once the map is moved. */
  followWalker(alpha) {
    const f = this.follow;
    const cam = this.camera;
    const w = this.game.walkers.get(f.id);
    const moved = f.x !== undefined && (Math.abs(cam.x - f.x) > 0.5 || Math.abs(cam.y - f.y) > 0.5);
    if (!w || w.dead || moved) { this.follow = null; return; }
    const map = this.game.map;
    const { fx, fy, wx, wy } = walkerWorld(w, alpha, this.viewTurn, map.w, map.h);
    // On a bridge he is drawn lifted to its deck or ramp (bridgeSpan): follow him there.
    const lift = bridgeSpan(map, fx, fy, w.kind === 'ship', this.viewTurn).lift;
    cam.setCenter(wx, wy - lift - 10);
    f.x = cam.x;
    f.y = cam.y;
  }

  /** A ring at the feet of the selected walker. */
  drawWalkerRing(it, ctx = this.ctx) {
    const cam = this.camera;
    const k = cam.scale;
    const x = Math.round((it.wx - cam.x) * k);
    const y = Math.round((it.wy - cam.y) * k);
    const r = it.w.kind === 'ship' ? 20 : 7;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,230,120,0.95)';
    ctx.lineWidth = Math.max(1.5, 1.6 * k);
    ctx.beginPath();
    ctx.ellipse(x, y, r * k, r * 0.5 * k, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * The red "no road" sign over every building in view that needs a road
   * and has none it can use (sim/roadAccess.js lacksRoad). It floats just
   * above the art (`H`, the model's height over the footprint's top
   * corner; 0 for an overlay's flat footprint) and never shrinks below
   * its zoom-1 size (about 20 CSS px across), so it shows at every zoom.
   */
  drawNoRoadMarks() {
    const marks = this.noRoadMarks;
    this.stats.noRoad = marks.filter((m) => !m.sick).length;
    this.stats.sickSigns = 0;
    this.noRoadSpots = []; // where each sign's disc was drawn (device px), for the browser smoke test
    if (!marks.length) return;
    const { ctx, camera: cam } = this;
    const k = cam.scale;
    const s = Math.max(k, cam.dpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const { b, H, sick } of marks) {
      const S = b.size;
      const c = this.worldAt(b.x + S / 2, b.y + S / 2);
      // The tail's tip just over the roof (H is the art's headroom over the
      // footprint's top corner, flag poles included).
      const top = H > 0 ? this.footAt(b.x, b.y, S).wy - H * 0.55 : c.y;
      const bob = this.motionOn ? Math.sin(this.time * 3 + b.id) * 1.2 * s : 0;
      // A sick home that also has no road: its green sign beside the red one.
      const both = sick && lacksRoad(b);
      const sx = Math.round((c.x - cam.x) * k + (both ? (NO_ROAD_SIGN_R * 2 + 3) * s : 0));
      const sy = Math.round((top - cam.y) * k + bob);
      if (sick) { drawSickSign(ctx, sx, sy, s); this.stats.sickSigns = (this.stats.sickSigns || 0) + 1; continue; }
      drawNoRoadSign(ctx, sx, sy, s);
      this.noRoadSpots.push({ id: b.id, x: sx, y: sy - (NO_ROAD_SIGN_R + 4) * s, r: NO_ROAD_SIGN_R * s });
    }
  }

  /**
   * The build ghost as its model: each spot of the plan that can be built
   * hands the back end its footprint, turn and whether it is fine (green) or
   * not (red: no road in reach); drawToolPreview tints the ground under it.
   */
  placeGhostModels(be) {
    const plan = this.plan;
    // A dragged wall: its pieces as they would stand (render3d/walls/wallGame.js), over the tiles' tint.
    if (plan && plan.tool === 'wall' && be.hasModel('wall')) {
      for (const g of wallGhosts(this, plan)) be.ghostModel(g);
      return;
    }
    // A dragged aqueduct likewise (render3d/aqueducts/aqueductGame.js).
    if (plan && plan.tool === 'aqueduct' && be.hasModel('aqueduct')) {
      for (const g of aqueductGhosts(this, plan)) be.ghostModel(g);
      return;
    }
    if (!plan || plan.kind !== 'building') return;
    const type = plan.items[0]?.type || plan.tool;
    if (!be.hasModel(type)) return;
    const vt = this.viewTurn;
    for (const it of plan.items) {
      if (!it.ok) continue;
      const S = it.size || 1;
      const foot = this.footAt(it.x, it.y, S);
      // (A hippodrome's other sections carry their place in the row as their state: sim/construction.js.)
      be.ghostModel({ type: it.type || plan.tool, x: it.x, y: it.y, size: S, T: ((it.turn || 0) + vt) & 3, vx: foot.vx, vy: foot.vy, ok: !it.noRoad, snow: this.pal.snow, section: it.part ? it.state : 0 });
    }
  }

  /** Construction previews: water hints, ghost building, tile markers, coverage radius. */
  drawToolPreview() {
    const { game, plan } = this;
    this.stats.ghostNoRoad = false; // exposed for the browser smoke test
    this.stats.ghostTurn = null; // (the building ghost's turn, for the smoke test)
    this.stats.roadEdges = 0;
    const map = game.map;
    const def = plan ? BUILDINGS[plan.tool] : null;
    const water = def ? WATER_AREA[def.kind] : null;
    // Water buildings: the new one(s) in dark blue over the pale area the
    // existing ones of this kind already supply. While hovering a single
    // spot the radius shows even where it cannot be built; in a drag only
    // the valid spots count.
    let strong = null;
    if (water) {
      strong = new Set();
      const single = plan.items.length === 1;
      for (const it of plan.items) if (single || it.ok) this.squareTiles(it.x, it.y, it.size, water.r, strong);
    }
    // Faint hints of the water already there, whenever the tool is in hand
    // (under the rest; tiles the coverage preview paints are left to it).
    const hints = waterHintLayers(this.tool);
    if (hints.length) this.drawWaterHints(hints, water ? (i) => strong.has(i) || (map.water[i] & water.bit) !== 0 : null);
    if (hints.some((l) => l.key === 'fountain')) {
      // Fountains giving no water: the ground they would cover, where no working fountain does.
      const idle = new Set();
      for (const b of game.buildings.values()) {
        if (b.def.kind === 'fountain' && !(b.hasWater && b.efficiency > 0)) this.squareTiles(b.x, b.y, b.size, CONFIG.FOUNTAIN_RADIUS, idle);
      }
      if (idle.size) {
        const counts = this.drawTileHints([HINT_IDLE_FOUNTAIN], (i) => (idle.has(i) && !(map.water[i] & WaterBits.FOUNTAIN) ? 0 : -1), water ? (i) => strong.has(i) : null);
        this.stats.idleFountainHint = counts ? counts.idleFountain : 0;
      }
    }
    const meadow = meadowHintLayer(this.tool);
    this.stats.meadowHint = meadow ? this.drawTileHints([meadow], (i) => (map.terrain[i] === Terrain.MEADOW ? 0 : -1))?.meadow ?? 0 : null;
    if (!plan) {
      if (this.hoverTile) this.outlineFootprint(this.hoverTile.x, this.hoverTile.y, 1, 'rgba(255,255,255,0.55)', 1);
      return;
    }
    // Other area-of-effect buildings keep a simple single-color hint.
    // (The Thermae's baths reach every home within THERMAE_REACH: sim/monuments.js.)
    const radius = { hospital: CONFIG.HOSPITAL_RADIUS, tower: TOWER_RANGE, thermae: THERMAE_REACH }[plan.tool];
    if (water) {
      this.drawCoverage(strong, (i) => (map.water[i] & water.bit) !== 0, water.colors);
    } else if (radius && plan.items.length === 1) {
      const it = plan.items[0];
      const S = it.size;
      for (let y = it.y - radius; y < it.y + S + radius; y++) {
        for (let x = it.x - radius; x < it.x + S + radius; x++) {
          if (!map.inBounds(x, y)) continue;
          const f = this.footAt(x, y);
          this.fillDiamond(f.wx, f.wy, 'rgba(80,160,255,0.16)');
        }
      }
    }
    // No road would touch a single building placed here: pick out the edge
    // tiles where one would (a corner does not count; homes, which take a
    // road within 2 tiles, are placed by area and only get the color).
    this.stats.ghostNoRoad = plan.items.some((it) => it.ok && it.noRoad);
    if (plan.kind === 'building' && plan.items[0] && !plan.items.some((x) => !x.part && x !== plan.items[0]) && plan.items[0].ok && plan.items[0].noRoad) {
      const it = plan.items[0];
      const o = it.origin || { x: it.x, y: it.y, w: it.size, h: it.size }; // a hippodrome: its row of sections, along x or y
      for (const e of accessEdgeTiles(game, o.x, o.y, o.w, o.h)) {
        if (!e.open) continue;
        const f = this.footAt(e.x, e.y);
        this.fillDiamond(f.wx, f.wy, ROAD_EDGE_FILL);
        this.outlineFootprint(e.x, e.y, 1, ROAD_EDGE_LINE, 1.4);
        this.stats.roadEdges++;
      }
    }
    // Back to front as the view sees them (a hippodrome turned 2 or 3 lists its front section first: its main).
    const vt = this.viewTurn;
    for (const it of ghostOrder(plan.items, vt, map.w, map.h)) {
      const color = !it.ok ? 'rgba(230,40,40,0.5)' : plan.tool === 'clear' ? 'rgba(230,80,40,0.45)' : it.noRoad ? NO_ROAD_FILL : 'rgba(80,220,90,0.38)';
      const { wx, wy } = this.footAt(it.x, it.y, it.size || 1);
      if (plan.tool === 'roadblock' && it.ok) {
        const axis = viewAxis(map.hasRoad(it.x + 1, it.y) || map.hasRoad(it.x - 1, it.y) ? 'u' : 'v', vt);
        this.fillDiamond(wx, wy, color);
        this.ctx.globalAlpha = 0.8;
        this.blit(this.sprites.get(`rbk${axis}`, () => roadblockSpec(axis)), wx, wy);
        this.ctx.globalAlpha = 1;
      } else {
        // (The building itself is its model's ghost: placeGhostModels.)
        if (def && plan.kind === 'building' && it.ok) this.stats.ghostTurn = it.turn || 0;
        this.fillDiamond(wx, wy, color, it.size);
      }
    }
  }
}
