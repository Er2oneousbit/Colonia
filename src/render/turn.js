/**
 * turn.js
 * ----------------------------------------------------------------------------
 * Quarter turns of a footprint: where a point or a direction of a building's
 * own plan (turn 0, as it was designed) lands when the building is turned
 * (`b.turn`), or the view (view.js). Turn 1 is a quarter turn clockwise on
 * the map, x right and y down: the +u edge ends up on +v.
 * ----------------------------------------------------------------------------
 */

/** (u, v) in an S x S footprint turned t quarter turns clockwise. */
export function turnUV(u, v, S, t) {
  switch (t & 3) {
    case 1: return [S - v, u];
    case 2: return [S - u, S - v];
    case 3: return [v, S - u];
    default: return [u, v];
  }
}

/** Where a direction (du, dv) points after t quarter turns. */
export function turnDir(du, dv, t) {
  switch (t & 3) {
    case 1: return [-dv, du];
    case 2: return [-du, -dv];
    case 3: return [dv, -du];
    default: return [du, dv];
  }
}
