/**
 * roofTiles.test.mjs - the tiles of a roof (render3d/models/roofTiles.js), headless (node:test)
 * ----------------------------------------------------------------------------
 * Run:  npm test
 *
 * A slope is covered and faces the sky whichever way its corners were given,
 * stays over its own plot, a hip's tiles stop at its edges; the tiles are of
 * many colours, no two roofs alike, the same roof the same every time; each
 * level of detail is lighter.
 * ----------------------------------------------------------------------------
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { layTiles, roofCast } from '../src/render3d/models/roofTiles.js';

const GABLE = [[-2, 2, 2], [2, 2, 2], [2, 3, 0], [-2, 3, 0]];
const HIP = [[-2, 2, 2], [2, 2, 2], [0, 3, 0], [0, 3, 0]];
const tris = (g) => g.attributes.position.count / 3;

test('roof tiles: a slope faces the sky and stays over its plot, whichever way round its corners come', () => {
  for (const quad of [GABLE, HIP, [GABLE[1], GABLE[0], GABLE[3], GABLE[2]]]) {
    for (const lod of [0, 1, 2]) {
      const { geometry: g } = layTiles(quad, { lod, seed: 4 });
      const [p, n] = [g.attributes.position, g.attributes.normal];
      for (let i = 0; i < p.count; i++) {
        assert.ok(Math.abs(p.getX(i)) <= 2 + 1e-6 && p.getZ(i) <= 2 + 0.03 && p.getZ(i) >= -0.03, `over its plot: ${p.getX(i)}, ${p.getZ(i)}`);
        assert.ok(p.getY(i) > 1.95 && p.getY(i) < 3.16);
        // (A hip's tiles stop at its edges, give or take a cover tile's width.)
        if (quad === HIP) assert.ok(Math.abs(p.getX(i)) <= p.getZ(i) + 0.12, `inside the hip: ${p.getX(i)}, ${p.getZ(i)}`);
      }
      // Its faces are wound to be seen from above, their normals with them.
      let up = 0;
      for (let i = 0; i < p.count; i += 3) {
        const [ax, az] = [p.getX(i + 1) - p.getX(i), p.getZ(i + 1) - p.getZ(i)];
        const [bx, bz] = [p.getX(i + 2) - p.getX(i), p.getZ(i + 2) - p.getZ(i)];
        if (az * bx - ax * bz >= -1e-9) up++;
      }
      assert.ok(up / tris(g) > 0.9, `lod ${lod}: ${up} of ${tris(g)} face up`);
      assert.ok(n.getY(0) > 0);
    }
  }
});

test('roof tiles: many colours on a roof, a cast of its own for each, the same every time; far out a few faces', () => {
  const colours = (g) => { const s = new Set(); const c = g.attributes.color; for (let i = 0; i < c.count; i += 6) s.add(c.getX(i).toFixed(2)); return s.size; };
  const a = layTiles(GABLE, { lod: 1, seed: 4 });
  assert.ok(colours(a.geometry) > 12);
  assert.deepEqual([...layTiles(GABLE, { lod: 1, seed: 4 }).geometry.attributes.color.array], [...a.geometry.attributes.color.array]);
  assert.notDeepEqual(roofCast(4), roofCast(5));
  const n = [0, 1, 2].map((lod) => tris(layTiles(GABLE, { lod, seed: 4 }).geometry));
  assert.ok(n[0] > n[1] && n[1] > n[2] * 10 && n[2] <= 12, n.join());
  assert.ok(a.eaves.length > 5 && a.eaves.every((e) => Math.abs(e.p[1] - 2) < 1e-6 && e.down[1] < 0), 'an antefix goes where each run ends');
});
