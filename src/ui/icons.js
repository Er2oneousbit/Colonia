/**
 * icons.js
 * ----------------------------------------------------------------------------
 * Small preview icons for the build menu. A building's is a picture of its
 * own 3D model (render3d/iconPass.js), so an icon always shows what will
 * stand on the map; it is taken once the models are ready, so an icon made
 * before that starts empty and fills in by itself. Roads, plazas, bridges and
 * roadblocks, which have no model, are painted here.
 *
 * The app joins the two each frame: nextIcon() says which picture is wanted,
 * giveIcon() brings it (App.frame), so nothing here knows about WebGL.
 * ----------------------------------------------------------------------------
 */

import { P, quad, box } from '../render/draw.js';
import { bridgeSpec, lowBridgeSpec, roadblockSpec, BRIDGE_DECK_Z } from '../render/bridgeArt.js';

/** Pictures by tool: a canvas cropped to what it shows, or null (asked for, none to have). */
const pictures = new Map();
/** Icons on the page waiting for a picture: tool -> their canvases. */
const waiting = new Map();
const PAINT_SCALE = 2; // paint at 2x for crisp downscaling

/** A tile of grass under a road's or a roadblock's icon. */
const grass = (ctx) => quad(ctx, 0, 0, 1, 1, 0, '#8a9c55');
/** A stretch of cart road across it, its ruts pressed. */
function road(ctx) {
  grass(ctx);
  quad(ctx, 0, 0.14, 1, 0.86, 0, '#cbb995');
  for (const v of [0.31, 0.61]) quad(ctx, 0, v, 1, v + 0.08, 0, '#a8926c');
}
const water = (ctx) => quad(ctx, 0, 0, 1, 1, 0, '#3f7a96');

/** The painted icons: draw(ctx) in tile coordinates from the tile's top corner (render/draw.js P). */
const PAINTED = {
  road,
  plaza(ctx) {
    quad(ctx, 0, 0, 1, 1, 0, '#b8a986');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) quad(ctx, i / 4 + 0.015, j / 4 + 0.015, (i + 1) / 4 - 0.015, (j + 1) / 4 - 0.015, 0, (i * 3 + j) % 3 ? '#d2c5a4' : '#c5b691');
  },
  bridge(ctx) { water(ctx); bridgeSpec('u', BRIDGE_DECK_Z, BRIDGE_DECK_Z, BRIDGE_DECK_Z, true).draw(ctx); }, // (both its supports, standing alone)
  low_bridge(ctx) { water(ctx); lowBridgeSpec('u').draw(ctx); },
  roadblock(ctx) { road(ctx); roadblockSpec('u').draw(ctx); },
  clear(ctx) {
    // Broken ground and a few stones: what clearing leaves.
    quad(ctx, 0.05, 0.05, 0.95, 0.95, 0, '#a08a66');
    for (const [u, v, s, h] of [[0.2, 0.3, 0.16, 5], [0.55, 0.18, 0.12, 4], [0.45, 0.55, 0.2, 7], [0.75, 0.6, 0.12, 4]]) box(ctx, u, v, s, s, 0, h, '#a59c88');
  },
};

/** Crop a canvas to its visible pixels. */
function cropped(c) {
  const { width: W, height: H } = c;
  const data = c.getContext('2d').getImageData(0, 0, W, H).data;
  let [x0, y0, x1, y1] = [W, H, -1, -1];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] <= 16) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, -x0, -y0);
  return out;
}

/** A painted icon's picture. */
function painted(draw) {
  const c = document.createElement('canvas');
  c.width = 100 * PAINT_SCALE;
  c.height = 110 * PAINT_SCALE;
  const ctx = c.getContext('2d');
  ctx.setTransform(PAINT_SCALE, 0, 0, PAINT_SCALE, 50 * PAINT_SCALE, 60 * PAINT_SCALE);
  ctx.translate(...P(0, 0));
  draw(ctx);
  return cropped(c);
}

/** Fit picture `src` into icon canvas `c`. */
function fill(c, src) {
  if (!src) return;
  const ctx = c.getContext('2d');
  const s = Math.min((c.width - 2) / src.width, (c.height - 2) / src.height);
  const w = src.width * s;
  const h = src.height * s;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h);
}

/** A canvas icon for a building or tool (a fresh one each call: a DOM node cannot be shared). */
export function iconCanvas(key, cssW = 44, cssH = 34) {
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const c = document.createElement('canvas');
  c.width = Math.round(cssW * dpr);
  c.height = Math.round(cssH * dpr);
  c.style.width = `${cssW}px`;
  c.style.height = `${cssH}px`;
  if (PAINTED[key] && !pictures.has(key)) pictures.set(key, painted(PAINTED[key]));
  if (pictures.has(key)) fill(c, pictures.get(key));
  else {
    // (Only the icons still on the page: a menu shut before its pictures came is let go.)
    const list = (waiting.get(key) || []).filter((x) => x.isConnected);
    waiting.set(key, [...list, c]);
  }
  return c;
}

/** The next tool whose picture an icon waits for, or null. */
export function nextIcon() {
  for (const key of waiting.keys()) return key;
  return null;
}

/** Tool `key`'s picture has come (a canvas, or null: there is none): crop it, keep it, fill the icons waiting. */
export function giveIcon(key, canvas) {
  const pic = canvas ? cropped(canvas) : null;
  pictures.set(key, pic);
  for (const c of waiting.get(key) || []) fill(c, pic);
  waiting.delete(key);
}
