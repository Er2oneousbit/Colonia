/**
 * coverArt.js
 * ----------------------------------------------------------------------------
 * What a building keeps for clicks: a box over its footprint as high as its
 * model stands (measured from the built kit, render3d/modelPass.js coverPx),
 * never drawn. A figure behind it is hidden there, so a click takes the
 * building (renderer.js coverDepthAt).
 * ----------------------------------------------------------------------------
 */

import { CONFIG, HALF_W, HALF_H } from '../config.js';
import { box } from './draw.js';

const TH = CONFIG.TILE_H;
/** Cover heights are rounded up to this many px, so one cover serves a whole range of models. */
const STEP = 4;

/** A cover's height: rounded up to STEP, and at least a step (a flat model still takes a click). */
export function modelCoverH(px) {
  return Math.max(STEP, Math.ceil(px / STEP) * STEP);
}

/** The cache key of a model's cover: its footprint (tiles) and its height (px, as modelCoverPx gives). */
export function modelCoverKey(S, px) {
  return `mcov:${S}:${modelCoverH(px)}`;
}

/**
 * A box over an S x S footprint, `px` high. A box looks the same from every
 * side, so the view's turn is not part of the key.
 */
export function modelCoverSpec(S, px) {
  const H = modelCoverH(px);
  return {
    w: S * CONFIG.TILE_W,
    h: H + S * TH + 2,
    ax: S * HALF_W,
    ay: H,
    draw(ctx) {
      box(ctx, 0, 0, S, S, 0, H, '#808080');
    },
  };
}
