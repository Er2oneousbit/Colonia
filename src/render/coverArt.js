/**
 * coverArt.js
 * ----------------------------------------------------------------------------
 * What a building keeps for clicks: its model's own shape, as posts over the
 * footprint (a metre square, each as high as the model reaches there:
 * render3d/modelPass.js coverCells), never drawn. A figure behind one is
 * hidden there, so a click takes the building (renderer.js coverDepthAt).
 * Posts, not one box as high as the highest thing in it: that hid whoever
 * stood in plain view beside a yard with a tall hall across it.
 * ----------------------------------------------------------------------------
 */

import { CONFIG, HALF_W } from '../config.js';
import { box } from './draw.js';
import { turnUV } from './turn.js';

/** Lower than this (px) a cell hides nobody: paving, a kerb, a bed of flowers. */
const LOW = 4;

/**
 * The cover of an S x S footprint whose cells reach `cells` px (row by row,
 * unturned), its model turned T quarter turns.
 */
export function modelCoverSpec(S, cells, T = 0) {
  const n = Math.round(Math.sqrt(cells.length));
  const c = S / n; // a cell's side, tiles
  let H = LOW;
  for (const h of cells) H = Math.max(H, h);
  H = Math.ceil(H);
  return {
    w: S * CONFIG.TILE_W,
    h: H + S * CONFIG.TILE_H + 2,
    ax: S * HALF_W,
    ay: H,
    draw(ctx) {
      const posts = [];
      cells.forEach((h, i) => {
        if (h < LOW) return;
        const [u, v] = turnUV(((i % n) + 0.5) * c, (Math.floor(i / n) + 0.5) * c, S, T);
        posts.push([u - c / 2, v - c / 2, h]);
      });
      for (const [u, v, h] of posts) box(ctx, u, v, c, c, 0, h, '#808080');
    },
  };
}
