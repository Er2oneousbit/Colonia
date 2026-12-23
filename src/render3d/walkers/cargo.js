/**
 * walkers/cargo.js
 * ----------------------------------------------------------------------------
 * How much a cart shows: the load as 1 to 4 items against what that cart can
 * hold, so a full cart looks full and a part load looks part full; who drives
 * an ox wagon; and what is led on foot instead of carted. The goods' models
 * are the warehouses' (walkers/look.js, models/wares.js).
 * ----------------------------------------------------------------------------
 */

import { CONFIG } from '../../config.js';
import { GOODS } from '../../data/goods.js';
import { WAREHOUSE_GET_LOAD, GRANARY_GET_LOAD } from '../../sim/storageOrders.js';

/** Items a full cart shows. */
export const CARGO_STEPS = 4;

/**
 * How much a cart can carry, by the building that sent it: farm wagons haul
 * the whole harvest; storage carts the most their orders move (a warehouse's
 * Get load, a granary's; a routine lot or an Empty load shows part full);
 * dock workers a DOCK_LOAD; everyone else (quarries, workshops) up to
 * CART_LOAD. A bigger load counts as full.
 * @param {object|null} originDef  the sending building's def, null if gone
 * @param {number} [amount]        units on board
 */
export function cartCapacity(originDef, amount = 0) {
  const kind = originDef?.kind;
  const cap = kind === 'farm' ? CONFIG.FARM_CART_LOAD
    : kind === 'warehouse' ? WAREHOUSE_GET_LOAD
      : kind === 'granary' ? GRANARY_GET_LOAD
        : kind === 'dock' ? CONFIG.DOCK_LOAD
          : CONFIG.CART_LOAD;
  return Math.max(cap, amount || 0);
}

/**
 * Is this cart an ox wagon? Only a farm's: who sent it decides, not the
 * size of the load (a granary's Get cart can bring 800 and is still pushed
 * by hand; deciding by load turned it into a wagon halfway home).
 */
export function isWagon(originDef) {
  return originDef?.kind === 'farm';
}

/**
 * Items to draw for `amount` units on a cart that holds `capacity`: 0 for an
 * empty cart, else 1 to CARGO_STEPS, rounded up so any load shows at least one.
 */
export function cargoLevel(amount, capacity) {
  if (!(amount > 0) || !(capacity > 0)) return 0;
  return Math.min(CARGO_STEPS, Math.max(1, Math.ceil((amount / capacity) * CARGO_STEPS - 1e-9)));
}

/** Horses a drover leads: one per horse on the books (100 units), 1 to 4. */
export function horsesLed(amount) {
  const per = GOODS.horses.unitSize || CONFIG.CART_CAPACITY;
  return Math.min(CARGO_STEPS, Math.max(1, Math.floor((amount || 0) / per)));
}

/** Goods that are led on foot rather than carted. */
export const LED_GOODS = Object.freeze(['horses']);
