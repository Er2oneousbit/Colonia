/**
 * allDrawn.test.mjs - nothing the game puts on the map is without a picture (node:test)
 * ----------------------------------------------------------------------------
 * Run:  npm test
 *
 * Everything is drawn as a 3D model, with nothing else to fall back on: a new
 * building, walker or unit without one would simply not be seen.
 * ----------------------------------------------------------------------------
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { BUILDINGS } from '../src/data/buildings.js';
import { WALKER_TYPES } from '../src/data/walkers.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { hasModel } from '../src/render3d/models.js';
import { drawnIn3D } from '../src/render3d/walkers/look.js';
import { unitDrawnIn3D } from '../src/render3d/units/look.js';

test('every building has a model, every walker and soldier a figure (ships and boats: the ships\' pass)', () => {
  for (const [type, def] of Object.entries(BUILDINGS)) if (def.size) assert.ok(hasModel(type), `${type} has no model (render3d/models.js)`);
  for (const [type, def] of Object.entries(WALKER_TYPES)) assert.ok(def.kind === 'ship' || drawnIn3D(type), `walker ${type} has no figure (render3d/walkers/look.js)`);
  for (const [type, def] of Object.entries(UNIT_TYPES)) assert.ok(def.naval || unitDrawnIn3D(type), `unit ${type} has no figure (render3d/units/look.js)`);
});
