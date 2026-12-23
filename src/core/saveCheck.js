/**
 * saveCheck.js
 * ----------------------------------------------------------------------------
 * Is a save file's data the right shape to build a game from? A save from a
 * file or pasted text is untrusted input: a hand-edited or damaged one used to
 * fail with a raw JavaScript error ("Cannot read properties of null"), load and
 * crash on the first game day, or freeze the page (a building 100,000 tiles
 * wide). These checks run before anything is built and refuse with one
 * readable message instead. They never change the data.
 *
 * The method for the big records (city, military, time, and each building,
 * walker and unit) is to compare with what a NEW game holds in the same place
 * (shapeProblems): a list must be a list, a record a record, a number a finite
 * number, a text a text. Keys a save lacks are fine (older saves, filled in
 * from the defaults by the loader); keys the defaults do not have are not
 * looked at. The fields that have no default to compare with (ids, positions,
 * sizes, types) have their own checks below.
 *
 * Used by core/save.js deserializeGame.
 * ----------------------------------------------------------------------------
 */

import { BUILDINGS } from '../data/buildings.js';

/** The largest footprint a building can have (the 5 x 5 monuments and arenas). */
const MAX_SIZE = Math.max(4, ...Object.values(BUILDINGS).map((d) => d.size || 1));

/** Keys of a saved record that are never copied onto the live object (they would replace code or the prototype). */
const UNSAFE_KEYS = new Set(['def', '__proto__', 'constructor', 'prototype']);

/** Fields the loader puts right itself, whatever a hand-edited file holds (core/save.js), so they are not refused. */
export const REPAIRED = {
  city: new Set(['games', 'monthsSinceFestival']),
  /** Fields that are null in a new game and a record while something is under way (a loan, a request, a raid, a siege). */
  recordOrNull: new Set(['loan', 'request', 'foodFlowLast', 'goodsFlowLast', 'lastYear', 'warned', 'active', 'battle', 'army']),
  entity: { skip: new Set(['turn', 'number']), nullOk: true },
};

/** Is it a plain record (not null, not a list)? */
export const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What a value is, for a message. */
function kindOf(v) {
  if (v === null) return 'nothing (null)';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'number') return Number.isFinite(v) ? 'a number' : 'not a number';
  return typeof v === 'object' ? 'a record' : `a ${typeof v}`;
}

/**
 * Compare `value` with the shape of `template` and collect what does not
 * match, as "path: should be a list, is a record". Stops at 3 problems.
 * @param {*} template  what a new game holds there
 * @param {*} value     what the save holds there
 * @param {string} path
 * @param {string[]} out
 * @param {{skip?:Set<string>, nullOk?:boolean}} [opts]
 *   skip: key names the loader repairs itself when they are out of shape (a
 *   hand-edited turn, fort number or games state), so they are not refused;
 *   nullOk: a null counts as missing (an older save wrote null where a new
 *   game has a record: the loader fills it in, core/save.js mergeDefaults)
 */
export function shapeProblems(template, value, path, out, opts = {}, depth = 0) {
  if (out.length >= 3 || depth > 8 || value === undefined) return out;
  if (value === null && opts.nullOk) return out;
  if (template === null || template === undefined) {
    // No shape to hold it to. Named fields (opts.recordOrNull: a loan, the raid under way) are a record or nothing, never a bare number or text.
    if (opts.recordOrNull && opts.recordOrNull.has(path.slice(path.lastIndexOf('.') + 1)) && value !== null && !isRecord(value)) out.push(`${path} should be a record or nothing, it is ${kindOf(value)}`);
    return out;
  }
  const want = Array.isArray(template) ? 'a list' : typeof template === 'object' ? 'a record' : typeof template === 'number' ? 'a number' : `a ${typeof template}`;
  const have = kindOf(value);
  if (have !== want) { out.push(`${path} should be ${want}, it is ${have}`); return out; }
  if (isRecord(template)) {
    for (const k of Object.keys(template)) {
      if (UNSAFE_KEYS.has(k) || (opts.skip && opts.skip.has(k))) continue;
      shapeProblems(template[k], value[k], `${path}.${k}`, out, opts, depth + 1);
    }
  }
  return out;
}

/** Throw the one readable message for a save that does not hold together. */
export function refuse(problems) {
  throw new Error(`Invalid save file: it is damaged (${problems.slice(0, 3).join('; ')}).`);
}

/** Refuse unless the section `data[key]` is a record that matches the new-game shape (if there is one). */
export function checkSection(data, key, template, opts = {}) {
  if (data[key] === undefined || data[key] === null) return; // (absent: the loader's defaults)
  const problems = shapeProblems(template ?? {}, data[key], key, [], opts);
  if (!isRecord(data[key])) problems.unshift(`${key} should be a record, it is ${kindOf(data[key])}`);
  if (problems.length) refuse(problems);
}

/**
 * A copy of a saved record without the keys that must not land on a live
 * object (`def`, `__proto__`...), to Object.assign onto it.
 */
export function safeCopy(raw) {
  const out = {};
  for (const k of Object.keys(raw)) if (!UNSAFE_KEYS.has(k)) out[k] = raw[k];
  return out;
}

/**
 * The list a section must be, with every entry a record: refuses a list that
 * is not one (a null where the buildings go) or an entry that is not a record.
 */
export function checkEntries(data, key, label) {
  const list = data[key];
  if (list === undefined) return [];
  if (!Array.isArray(list)) refuse([`${key} should be a list, it is ${kindOf(list)}`]);
  list.forEach((e, i) => { if (!isRecord(e)) refuse([`${label} ${i + 1} should be a record, it is ${kindOf(e)}`]); });
  return list;
}

/** A positive whole number? */
const isId = (v) => Number.isInteger(v) && v > 0;

/**
 * A building's own numbers must make sense before it is built: a whole,
 * unused id, whole tile coordinates and a footprint of 1 to MAX_SIZE that lies
 * on the map. (A size of 100,000 once froze the page in the footprint loops.)
 * Its place on the map is claimed in `claimed` (tile -> id) to find two
 * buildings on one tile.
 * @param {object} raw       the saved building
 * @param {{w:number,h:number}} map
 * @param {Set<number>} ids  ids seen so far
 * @param {Map<number,number>} claimed
 */
export function checkBuildingPlace(raw, map, ids, claimed) {
  const name = `building ${raw.id}`;
  if (!isId(raw.id)) refuse([`a building has no whole number for an id (${JSON.stringify(raw.id)})`]);
  if (ids.has(raw.id)) refuse([`two buildings share the id ${raw.id}`]);
  ids.add(raw.id);
  const size = raw.size ?? BUILDINGS[raw.type].size;
  if (!Number.isInteger(size) || size < 1 || size > MAX_SIZE) refuse([`${name} has a footprint of ${JSON.stringify(size)}, which is not 1 to ${MAX_SIZE}`]);
  if (![raw.x, raw.y].every(Number.isInteger) || raw.x < 0 || raw.y < 0 || raw.x + size > map.w || raw.y + size > map.h) refuse([`${name} stands off the map (${raw.x}, ${raw.y})`]);
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const i = (raw.y + dy) * map.w + raw.x + dx;
      if (claimed.has(i)) refuse([`buildings ${claimed.get(i)} and ${raw.id} stand on the same tile`]);
      claimed.set(i, raw.id);
    }
  }
}

/** A walker or unit: a whole, unused id and a place on the map. */
export function checkMobilePlace(raw, map, ids, what) {
  if (!isId(raw.id)) refuse([`a ${what} has no whole number for an id (${JSON.stringify(raw.id)})`]);
  if (ids.has(raw.id)) refuse([`two ${what}s share the id ${raw.id}`]);
  ids.add(raw.id);
  if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) refuse([`${what} ${raw.id} has no place (${JSON.stringify(raw.x)}, ${JSON.stringify(raw.y)})`]);
}

/** A list of whole tile numbers or pairs (fires, wall health): each entry a list whose first item is a tile on the map. */
export function checkTileList(data, key, map) {
  const list = data[key];
  if (list === undefined) return;
  if (!Array.isArray(list)) refuse([`${key} should be a list, it is ${kindOf(list)}`]);
  const size = map.w * map.h;
  for (const e of list) {
    if (!Array.isArray(e) || !Number.isInteger(e[0]) || e[0] < 0 || e[0] >= size || !Number.isFinite(e[1])) refuse([`${key} holds an entry that is not a tile and a number`]);
  }
}

/** The goods books hold one record per good (the dynamic keys the new-game shape cannot show). */
export function checkLedgers(city) {
  if (!isRecord(city)) return;
  for (const key of ['goodsFlow', 'goodsFlowLast']) {
    if (!isRecord(city[key])) continue;
    for (const [good, row] of Object.entries(city[key])) if (!isRecord(row)) refuse([`city.${key}.${good} should be a record, it is ${kindOf(row)}`]);
  }
}
