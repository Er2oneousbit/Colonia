/**
 * turn.test.mjs - quarter turns of a footprint (render/turn.js), headless (node:test)
 * ----------------------------------------------------------------------------
 * Run:  npm test
 *
 * Four quarter turns come back round, and turn 1 takes a plan's +u edge to
 * +v (clockwise on the screen and the map).
 * ----------------------------------------------------------------------------
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { turnUV, turnDir } from '../src/render/turn.js';
import { HALF_W, HALF_H } from '../src/config.js';

test('turn: four quarter turns come back round; turn 1 takes +u to +v (clockwise)', () => {
  for (const [u, v] of [[0.2, 0.7], [1.5, 0.25], [0, 3]]) {
    let p = [u, v];
    for (let t = 0; t < 4; t++) p = turnUV(p[0], p[1], 3, 1);
    assert.deepEqual(p.map((x) => Math.round(x * 1e9) / 1e9), [u, v]);
    for (let t = 0; t < 4; t++) {
      const q = turnUV(u, v, 3, t);
      assert.ok(q[0] >= 0 && q[0] <= 3 && q[1] >= 0 && q[1] <= 3, 'stays in the footprint');
    }
  }
  const dir = (...a) => turnDir(...a).map((x) => x + 0); // (no -0)
  assert.deepEqual(dir(1, 0, 1), [0, 1], '+u to +v');
  assert.deepEqual(dir(0, 1, 1), [-1, 0], '+v to -u');
  assert.deepEqual(dir(1, 0, 2), [-1, 0]);
  assert.deepEqual(dir(1, 0, 3), [0, -1]);
  // On the screen +u points right and down, +v left and down: a quarter turn clockwise.
  const at = (u, v) => [(u - v) * HALF_W, (u + v) * HALF_H];
  const [x0, y0] = at(...turnUV(2, 1, 2, 0));
  const [x1, y1] = at(...turnUV(2, 1, 2, 1));
  const c = at(1, 1);
  const cross = (x0 - c[0]) * (y1 - c[1]) - (y0 - c[1]) * (x1 - c[0]);
  assert.ok(cross > 0, 'clockwise on the screen');
});
