/**
 * peakOnLoad.test.mjs - loading a save in the middle of a day does not move
 * the population peak (sim/population.js computeCityStats, core/game.js
 * recomputeDerived). The peak is what the overrun rule reads (sim/legion.js);
 * a reloaded game must keep what the running one had recorded, not take up a
 * head count of people who arrived since the day's count.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, build, findFree } from './helpers.mjs';
import { serializeGame, deserializeGame } from '../src/core/save.js';

test('a mid-day load leaves the recorded peak alone', () => {
  const game = newGame();
  const p = findFree(game, 4, 4);
  build(game, 'house', p.x, p.y, p.x + 3, p.y + 3);
  game.runDays(3);
  const house = [...game.buildings.values()].find((b) => b.house);
  house.house.pop = 6;
  game.runDays(2); // (the day's count has seen 6)
  const peak = game.city.stats.peakPopulation;
  assert.ok(peak >= 6, 'a peak was recorded');
  house.house.pop += 9; // settlers arrive after the day's count, before the save
  const loaded = deserializeGame(JSON.parse(JSON.stringify(serializeGame(game))), {});
  assert.equal(loaded.city.stats.peakPopulation, peak);
});

test('the daily count still raises the peak', () => {
  const game = newGame();
  const p = findFree(game, 4, 4);
  build(game, 'house', p.x, p.y, p.x + 3, p.y + 3);
  const house = [...game.buildings.values()].find((b) => b.house);
  house.house.pop = 5;
  game.runDays(1);
  assert.ok(game.city.stats.peakPopulation >= 5);
});
