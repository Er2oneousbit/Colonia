/**
 * strays.js
 * ----------------------------------------------------------------------------
 * The town's street dogs: a handful, for the eye alone. They trot along the
 * roads near where people live, stop to sniff at a corner, sit and watch who
 * goes by, lie down in the road. Nothing in the simulation knows of them
 * (no walker of its, nothing saved, no random number of its drawn): the
 * renderer keeps them, as it does the birds (ambient.js), and draws each
 * with the walkers (render3d/walkers/: type 'dog').
 *
 * They live by the game's clock (its ticks): still while it is paused,
 * quicker as it runs quicker, like everyone else in the street. One dog for
 * about every DOG_EACH people, MAX_DOGS at most; none in a town nobody
 * lives in.
 *
 * A dog carries what the walkers' pass reads of a walker: its tile (x, y)
 * and the next (tx, ty), `progress` between them, `moving`, `lastDir`,
 * `walked` (tiles), and `state`, the clip it plays ('dog:<state>':
 * units/quadRig.js); `ox`, `oy` where in the road's width it keeps to.
 * ----------------------------------------------------------------------------
 */

import { CONFIG } from '../config.js';

/** People to a dog, and the most there ever are. */
export const DOG_EACH = 150;
export const MAX_DOGS = 6;
/** Tiles a second (of the game's at 1x) at a trot and at a walk: the gaits' own pace (4 m a tile). */
const TROT = 0.52;
const WALK = 0.2;
/** Tiles round a home a dog may first be seen on the road. */
const NEAR_HOME = 3;
/** Looks for a place a frame, while the town wants another dog. */
const TRIES = 6;
/** w.walked wraps at this, as the walkers' does (sim/walkers.js STRIDE_WRAP). */
const WRAP = 100;
/** The map's four directions (N E S W), as sim/movement.js. */
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/** What a dog stops for: [state, how often against the others, the least seconds, the most]. */
const STOPS = [['sniff', 5, 3, 8], ['sit', 4, 8, 22], ['stand', 3, 2, 6], ['lie', 2, 20, 50]];

/** How many dogs a town of `population` has. */
export function dogsFor(population) {
  return population > 0 ? Math.min(MAX_DOGS, 1 + Math.floor(population / DOG_EACH)) : 0;
}

export class Strays {
  /** @param {() => number} [random] where its chances come from (a test's own) */
  constructor(random = Math.random) {
    this.random = random;
    this.reset();
  }

  /** A new or loaded game: its dogs are other dogs. */
  reset() {
    this.dogs = [];
    this.clock = null;
    this.next = 1;
  }

  /** Move the dogs on to `tick` (the game's ticks with the frame's share of the next). */
  update(game, tick) {
    // (A jump, a fast-forward: a moment of it, no dash across the town.)
    const dt = this.clock === null ? 0 : Math.max(0, Math.min(0.5, (tick - this.clock) / CONFIG.TICKS_PER_SECOND));
    this.clock = tick;
    const want = dogsFor(game.city.population);
    while (this.dogs.length > want) this.dogs.pop();
    // (A few looks for a place a frame: a town with no road near its homes yet has no dogs.)
    for (let k = 0; k < TRIES && this.dogs.length < want; k++) this.settle(game);
    if (!dt) return;
    const map = game.map;
    for (let i = this.dogs.length - 1; i >= 0; i--) {
      const d = this.dogs[i];
      // (Its road dug up from under it: it is off, and another turns up elsewhere.)
      if (!map.hasRoad(d.x, d.y) || !map.hasRoad(d.tx, d.ty)) this.dogs.splice(i, 1);
      else this.live(map, d, dt);
    }
  }

  /** A new dog on a road tile near somebody's home, if one is found at the first try. */
  settle(game) {
    const homes = [...game.buildings.values()].filter((b) => b.house && b.house.pop > 0);
    if (!homes.length) return;
    const h = homes[Math.floor(this.random() * homes.length)];
    const span = h.size + 2 * NEAR_HOME;
    const x = h.x - NEAR_HOME + Math.floor(this.random() * span);
    const y = h.y - NEAR_HOME + Math.floor(this.random() * span);
    if (!game.map.hasRoad(x, y)) return;
    // (Its number under every walker's: theirs count up from 1.)
    const d = { id: -1000 - this.next++, type: 'dog', x, y, tx: x, ty: y, progress: 0, speed: 0, moving: false, lastDir: Math.floor(this.random() * 4), walked: 0, state: 'stand', left: 0, ox: (this.random() - 0.5) * 0.56, oy: (this.random() - 0.5) * 0.56 };
    this.stop(d);
    this.dogs.push(d);
  }

  /** Stop for something: a sniff, a sit, a look round, a lie down. */
  stop(d) {
    let r = this.random() * STOPS.reduce((n, s) => n + s[1], 0);
    const s = STOPS.find((q) => (r -= q[1]) < 0) || STOPS[0];
    d.moving = false;
    d.state = s[0];
    d.left = s[2] + this.random() * (s[3] - s[2]);
  }

  /** `dt` seconds of a dog's day. */
  live(map, d, dt) {
    if (!d.moving) {
      d.left -= dt;
      if (d.left <= 0) this.go(map, d);
      return;
    }
    const step = d.pace * dt;
    d.walked = (d.walked + step) % WRAP;
    d.progress += step;
    if (d.progress < 1) return;
    d.x = d.tx;
    d.y = d.ty;
    d.progress = 0;
    if (this.random() < 0.13) this.stop(d);
    else this.go(map, d);
  }

  /** On along the road: a way on it from here, back the way it came only at a dead end. */
  go(map, d) {
    const ways = [];
    for (let k = 0; k < 4; k++) if (map.hasRoad(d.x + DX[k], d.y + DY[k])) ways.push(k);
    const back = (d.lastDir + 2) & 3;
    const on = ways.filter((k) => k !== back);
    const list = on.length ? on : ways;
    if (!list.length) {
      this.stop(d);
      return;
    }
    const k = list[Math.floor(this.random() * list.length)];
    // (Setting out: at a trot mostly, now and then an amble.)
    if (!d.moving) d.state = this.random() < 0.7 ? 'trot' : 'walk';
    d.pace = d.state === 'trot' ? TROT : WALK;
    d.moving = true;
    d.lastDir = k;
    d.tx = d.x + DX[k];
    d.ty = d.y + DY[k];
  }
}
