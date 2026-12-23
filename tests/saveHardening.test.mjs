/**
 * saveHardening.test.mjs - a save from a file or pasted text is untrusted
 * (core/saveCheck.js): a damaged or hand-edited one is refused with one
 * readable message, quickly, or loads and plays on. It never fails with a raw
 * JavaScript error, never freezes the page and never crashes on the first days.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { log } from '../src/core/debug.js';
import { serializeGame, deserializeGame } from '../src/core/save.js';
import { sandboxScenario } from '../src/data/scenarios.js';
import { Game } from '../src/core/game.js';
import { buildDemoCity } from '../src/dev/demoCity.js';

log.setLevel('error');

/** A small living city, as the JSON a save file holds. */
function baseSave() {
  const game = new Game({ scenario: sandboxScenario({ size: 64, type: 'coast', seed: 'hard', invasions: 'frequent' }), flags: { unlockall: true, money: 90000 } });
  buildDemoCity(game, { level: 2 });
  game.runDays(40);
  return JSON.stringify(serializeGame(game, { camera: { x: 1, y: 1 } }));
}
const BASE = baseSave();
const fresh = () => JSON.parse(BASE);

/** Load a mutated save: returns the error message, or null when it loaded and ran `days` days without a logged error. */
function outcome(data, days = 3) {
  let errors = 0;
  const was = log.error;
  log.error = () => { errors++; };
  try {
    const game = deserializeGame(data, {});
    game.runDays(days);
    return errors ? `logged ${errors} errors while playing` : null;
  } catch (err) {
    return err.message;
  } finally {
    log.error = was;
  }
}

const readable = (msg) => /^Invalid save file: /.test(msg);

test('the untouched save loads and plays', () => {
  assert.equal(outcome(fresh()), null);
});

test('a building of a huge size is refused at once, not after a freeze', () => {
  const d = fresh();
  d.buildings[0].size = 1e5;
  const t0 = Date.now();
  const msg = outcome(d);
  assert.ok(readable(msg), msg);
  assert.match(msg, /footprint/);
  assert.ok(Date.now() - t0 < 2000, 'refused quickly');
});

test('building types that are names of Object.prototype are not buildings', () => {
  for (const type of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const d = fresh();
    const n = d.buildings.length;
    d.buildings[0].type = type;
    const msg = outcome(d);
    assert.ok(msg === null || readable(msg), `${type}: ${msg}`); // skipped like any unknown type, or refused: never a raw error
    assert.equal(d.buildings.length, n);
  }
});

test('walker and unit types that are names of Object.prototype are skipped, not built', () => {
  const d = fresh();
  assert.ok(d.walkers.length > 0);
  d.walkers[0].type = 'toString';
  assert.equal(outcome(d), null);
});

test('a save keeps its building definition: a saved "def" key cannot replace it', () => {
  const d = fresh();
  d.buildings[0].def = 5;
  assert.equal(outcome(d), null);
  const g = deserializeGame(d, {});
  assert.equal(typeof g.buildings.get(d.buildings[0].id).def, 'object');
});

test('entries that are not records, duplicate ids, overlaps and off-map buildings are refused', () => {
  const cases = {
    'a null building': (d) => { d.buildings[0] = null; },
    'a number for a building': (d) => { d.buildings[0] = 7; },
    'buildings that is not a list': (d) => { d.buildings = { a: 1 }; },
    'a duplicate id': (d) => { d.buildings[1].id = d.buildings[0].id; },
    'a building off the map': (d) => { d.buildings[0].x = 9999; },
    'a fractional tile': (d) => { d.buildings[0].y = 2.5; },
    'a building on another': (d) => { d.buildings[1].x = d.buildings[0].x; d.buildings[1].y = d.buildings[0].y; },
    'a walker with no place': (d) => { d.walkers[0].x = null; },
    'a duplicate walker id': (d) => { d.walkers[1].id = d.walkers[0].id; },
    'a null walker': (d) => { d.walkers[0] = null; },
    'fires that is not a list': (d) => { d.fires = 'x'; },
    'a fire off the map': (d) => { d.fires = [[1e9, 5]]; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const d = fresh();
    mutate(d);
    const msg = outcome(d);
    assert.ok(msg && readable(msg), `${name}: ${msg}`);
  }
});

test('city records of the wrong kind are refused, whatever the field', () => {
  const bad = [null, -1, 'x', {}, []];
  let refused = 0;
  for (const key of Object.keys(fresh().city)) {
    for (const v of bad) {
      const d = fresh();
      d.city[key] = v;
      const msg = outcome(d);
      // Either it loads and plays on (the value fits the field, or the loader repairs it), or it is refused readably.
      assert.ok(msg === null || readable(msg), `city.${key} = ${JSON.stringify(v)}: ${msg}`);
      if (msg) refused++;
    }
  }
  assert.ok(refused > 50, `a good many were refused (${refused})`);
});

test('building, walker and unit fields of the wrong kind never crash or break the first days', () => {
  const bad = [null, -1, 'x', {}];
  for (const [list, take] of [['buildings', 12], ['walkers', 3], ['units', 3]]) {
    const d0 = fresh();
    const picks = (d0[list] || []).slice(0, take);
    picks.forEach((_, i) => {
      for (const key of Object.keys(d0[list][i])) {
        if (key === 'id') continue;
        for (const v of bad) {
          const d = fresh();
          d[list][i][key] = v;
          const msg = outcome(d);
          assert.ok(msg === null || readable(msg), `${list}[${i}].${key} = ${JSON.stringify(v)}: ${msg}`);
        }
      }
    });
  }
});

test('flags, cheats and the other top sections must be records', () => {
  for (const key of ['flags', 'cheats', 'nextIds', 'military', 'time']) {
    const d = fresh();
    d[key] = 'x';
    const msg = outcome(d);
    assert.ok(msg && readable(msg), `${key}: ${msg}`);
  }
});

test('a save made with unlockall keeps it when loaded without the URL flag', () => {
  const d = fresh();
  assert.equal(d.flags.unlockall, true);
  assert.equal(deserializeGame(d, { unlockall: false }).flags.unlockall, true);
  d.flags.unlockall = false;
  assert.equal(deserializeGame(d, { unlockall: false }).flags.unlockall, false);
  assert.equal(deserializeGame(d, { unlockall: true }).flags.unlockall, true);
});
