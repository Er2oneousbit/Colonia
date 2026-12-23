/**
 * undoWalls.test.mjs - Undo after raiders broke what was just built
 * (sim/construction.js canUndo): a wall that no longer stands is not
 * refunded, so building a wall and letting it fall is never free.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, build, findFree } from './helpers.mjs';
import { canUndo, undoLast } from '../src/sim/construction.js';
import { damageWall } from '../src/sim/damage.js';

test('undo refunds a wall that still stands', () => {
  const game = newGame();
  const p = findFree(game, 6, 1);
  const before = game.city.treasury;
  build(game, 'wall', p.x, p.y, p.x + 5, p.y);
  assert.ok(game.city.treasury < before);
  assert.ok(canUndo(game));
  assert.ok(undoLast(game).ok);
  assert.equal(game.city.treasury, before);
});

test('undo is refused once raiders have broken the walls', () => {
  const game = newGame();
  const p = findFree(game, 6, 1);
  const before = game.city.treasury;
  build(game, 'wall', p.x, p.y, p.x + 5, p.y);
  const spent = before - game.city.treasury;
  assert.ok(spent > 0);
  for (let k = 0; k < 6; k++) damageWall(game, game.map.idx(p.x + k, p.y), 1e6);
  assert.equal(canUndo(game), false);
  const res = undoLast(game);
  assert.equal(res.ok, false);
  assert.equal(game.city.treasury, before - spent, 'no money came back');
});
