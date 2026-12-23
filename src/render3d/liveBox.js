/**
 * liveBox.js
 * ----------------------------------------------------------------------------
 * How far what is painted live each frame (fires, standards, gateways, an
 * overlay's columns and footprints, the ring and health bar of a figure) can
 * reach from its anchor, so the back end knows how big a cell of its live-art
 * texture each item needs (webglBackend.js). Too small and the art is cut off
 * at the cell's edge; too big only costs texture space.
 *
 * Reaches are world px at zoom 1 from the item's anchor (its feet, a fire's
 * tile, a building's footprint corner): [left, top, right, bottom], measured
 * by painting each and taking the box, then given room to spare: a fire
 * [-29, -38, 29, 15], a bar over an elephant [-16, -28, 16, 4].
 * ----------------------------------------------------------------------------
 */

import { HALF_W, CONFIG } from '../config.js';
import { K_FIRE, K_COLUMN, K_FOOTPRINT, K_FLAG, K_GATE } from '../render/items.js';

/** A figure's ring and health bar. */
const MARKS = [-24, -38, 24, 9];
const FIRE = [-33, -44, 33, 19];
/** Device px of room around every box (strokes that do not scale with zoom, rounding to whole px). */
const PAD = 3;

/**
 * The device px box [x0, y0, x1, y1] that item `it` (render/items.js, as
 * Renderer.render() queued it) paints into, at the camera `cam`.
 */
export function liveBox(it, cam) {
  const k = cam.scale;
  const sx = (it.wx - cam.x) * k;
  const sy = (it.wy - cam.y) * k;
  let e = MARKS;
  switch (it.kind) {
    case K_FIRE:
      e = FIRE;
      break;
    case K_FLAG: {
      // The standard, and its number over it at a size that stays readable zoomed out (drawStandardNumber).
      const px = Math.max(7 * k, 9 * cam.dpr);
      const half = it.num ? (0.8 * px * it.num.length) / 2 + 0.3 * px : 0;
      const tx = sx + 4 * k;
      return [Math.min(sx - 20 * k, tx - half) - PAD, Math.min(sy - 44 * k, sy - 29 * k - 1.3 * px) - PAD, Math.max(sx + 28 * k, tx + half) + PAD, sy + 6 * k + PAD];
    }
    case K_GATE: {
      const ax = Math.abs(it.ox) + 18;
      const ay = Math.abs(it.oy);
      e = [-ax, -ay - 66, ax, ay + 14];
      break;
    }
    case K_COLUMN: {
      const r = 3 + it.S;
      e = [-1.4 * r - 4, -52 - r, 1.4 * r + 6, r + 3];
      break;
    }
    case K_FOOTPRINT:
      e = [-it.S * HALF_W, 0, it.S * HALF_W, it.S * CONFIG.TILE_H];
      break;
    default:
      break;
  }
  return [sx + e[0] * k - PAD, sy + e[1] * k - PAD, sx + e[2] * k + PAD, sy + e[3] * k + PAD];
}
