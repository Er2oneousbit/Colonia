/**
 * strays.test.mjs - the town's street dogs (src/render/strays.js): a few by
 * the population and never more than MAX_DOGS, always on a road, by the
 * game's clock (still while it is paused), drawn as beasts whose clips exist
 * and whose feet keep the ground, and nothing the simulation knows of.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { Strays, dogsFor, MAX_DOGS, DOG_EACH } from '../src/render/strays.js';
import { Game } from '../src/core/game.js';
import { walkerLook } from '../src/render3d/walkers/look.js';
import { leaderClip } from '../src/render3d/walkers/motion.js';
import { buildWalkerPiece } from '../src/render3d/walkers/pass.js';
import { BEAST_CLIP_INDEX, beastStride } from '../src/render3d/units/quadRig.js';
import { CONFIG } from '../src/config.js';
import { sandboxScenario } from '../src/data/scenarios.js';

/** A stable stream of numbers in [0, 1). */
function dice(seed = 7) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** A small town: a ring of road round one lived-in home, a spur off it. */
function town(population = 2000) {
  const roads = new Set();
  for (let k = 4; k <= 12; k++) for (const [x, y] of [[k, 4], [k, 12], [4, k], [12, k], [8, k]]) roads.add(`${x},${y}`);
  const hasRoad = (x, y) => roads.has(`${x},${y}`);
  return { roads, city: { population }, map: { hasRoad }, buildings: new Map([[1, { house: { pop: 9 }, x: 6, y: 6, size: 1 }]]) };
}

test('strays: a few dogs by the population, none where nobody lives', () => {
  assert.equal(dogsFor(0), 0);
  assert.equal(dogsFor(1), 1);
  assert.equal(dogsFor(DOG_EACH * 2), 3);
  assert.equal(dogsFor(1e6), MAX_DOGS);
  assert.ok(MAX_DOGS <= 8, 'a handful, for the frame\'s sake');
  const s = new Strays(dice());
  const g = town();
  for (let t = 0; t < 400; t++) s.update(g, t);
  assert.equal(s.dogs.length, MAX_DOGS);
  g.city.population = 0;
  s.update(g, 401);
  assert.equal(s.dogs.length, 0);
});

test('strays: they keep to the road, stop and go, and stand still while the game is paused', () => {
  const s = new Strays(dice(3));
  const g = town();
  const seen = new Set();
  const spots = new Set();
  for (let t = 0; t < CONFIG.TICKS_PER_SECOND * 600; t++) {
    s.update(g, t);
    for (const d of s.dogs) {
      assert.ok(g.map.hasRoad(d.x, d.y) && g.map.hasRoad(d.tx, d.ty), `off the road at ${d.x}, ${d.y}`);
      assert.ok(Math.abs(d.x - d.tx) + Math.abs(d.y - d.ty) === (d.moving ? 1 : Math.abs(d.x - d.tx) + Math.abs(d.y - d.ty)), 'a tile at a time');
      assert.ok(Math.abs(d.ox) < 0.35 && Math.abs(d.oy) < 0.35, 'inside its tile');
      assert.ok(d.progress >= 0 && d.progress < 1.0001);
      seen.add(d.state);
      spots.add(`${d.x},${d.y}`);
    }
  }
  assert.deepEqual([...seen].sort(), ['lie', 'sit', 'sniff', 'stand', 'trot', 'walk']);
  assert.ok(spots.size > 25, `they get about (${spots.size} tiles)`);
  const was = JSON.stringify(s.dogs);
  for (let k = 0; k < 50; k++) s.update(g, s.clock);
  assert.equal(JSON.stringify(s.dogs), was, 'paused');
  // The road taken up under them: gone from it, at once.
  g.roads.clear();
  s.update(g, s.clock + 1);
  assert.equal(s.dogs.length, 0);
});

test('strays: each is drawn as a beast with a clip for all it does; the simulation knows nothing of them', () => {
  const s = new Strays(dice(5));
  const g = town();
  for (let t = 0; t < 400; t++) s.update(g, t);
  for (const d of s.dogs) {
    const [f] = walkerLook(d).figures;
    assert.match(f.quad, /^quad:dog/);
    for (let lod = 0; lod < 3; lod++) assert.ok(buildWalkerPiece(f.quad, lod).index.count > 0);
    for (const [state, moving] of [['trot', true], ['walk', true], ['sit', false], ['lie', false], ['sniff', false], ['stand', false]]) {
      const clip = leaderClip({ ...d, state }, f, moving);
      assert.ok(clip in BEAST_CLIP_INDEX, clip);
      assert.equal(beastStride(clip) > 0, moving, `${clip}: a stride if it moves`);
    }
  }
  // A real game with dogs in its streets runs as it does without.
  const run = (dogs) => {
    const game = new Game({ scenario: sandboxScenario({ size: 64 }), seed: 'strays', flags: {} });
    const st = new Strays();
    for (let t = 0; t < 200; t++) {
      game.runTicks(1);
      if (dogs) st.update(game, game.time.totalTicks);
    }
    return JSON.stringify([game.rng.next(), game.city.treasury, game.walkers.size]);
  };
  assert.equal(run(true), run(false));
});
