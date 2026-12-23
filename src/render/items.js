/**
 * items.js
 * ----------------------------------------------------------------------------
 * What a frame has over its models: the kinds of depth-sorted items the
 * renderer collects (Renderer.render) and the back end draws
 * (render3d/webglBackend.js), and where a cached sprite lands on the screen.
 * ----------------------------------------------------------------------------
 */

/** Item kinds; at equal depth the smaller kind is drawn first. */
export const K_STRIP = 0; // a cached sprite: a bridge's deck or ramp, a roadblock (and, for clicks only, a building's cover)
export const K_WALKER = 1;
export const K_FIRE = 2;
export const K_COLUMN = 3; // an overlay's info column
export const K_FOOTPRINT = 4; // a building's flat footprint (an overlay that hides it, a model not ready yet)
export const K_UNIT = 5;
export const K_PROJ = 6;
export const K_FLAG = 7;
export const K_GATE = 8; // the gateway at the map entrance / exit

/** The rectangle spriteRect() fills in (one object, reused: thousands are placed a frame). */
const RECT = { sx: 0, sw: 0, dx: 0, dy: 0, dw: 0, dh: 0, exact: true };

/**
 * Where a cached sprite (sprites.js) with its anchor at world px (wx, wy)
 * lands on the screen: source columns `sx`..`sx + sw` of its canvas (all
 * rows) drawn to device px (dx, dy), `dw` x `dh`. `exact`: drawn 1:1 at whole
 * pixels (a sprite made for this scale); otherwise stretched by scale / s
 * (a zoom still easing, a sprite borrowed from the other zoom level, or one
 * capped at SPRITE_SCALE_MAX at the WebGL renderer's closest zooms).
 * `n` > 0 asks for strip `j` of `n` (a vertical slice, see Renderer
 * stripsFor): stretched strips snap their edges to whole pixels so
 * neighbouring strips meet exactly (no hairline seams through buildings).
 * Returns null for an empty strip. The object returned is reused by the
 * next call.
 */
export function spriteRect(spr, wx, wy, cam, j = 0, n = 0) {
  const k = cam.scale;
  const r = RECT;
  if (!n) {
    r.sx = 0;
    r.sw = spr.w;
    if (spr.s === k) {
      r.exact = true;
      r.dx = Math.round((wx - cam.x) * k) - spr.ax;
      r.dy = Math.round((wy - cam.y) * k) - spr.ay;
      r.dw = spr.w;
      r.dh = spr.h;
      return r;
    }
    const f = k / spr.s;
    r.exact = false;
    r.dx = (wx - cam.x) * k - spr.ax * f;
    r.dy = (wy - cam.y) * k - spr.ay * f;
    r.dw = spr.w * f;
    r.dh = spr.h * f;
    return r;
  }
  const sx0 = Math.round((j * spr.w) / n);
  const sx1 = Math.round(((j + 1) * spr.w) / n);
  if (sx1 <= sx0) return null;
  r.sx = sx0;
  r.sw = sx1 - sx0;
  if (spr.s === k) {
    r.exact = true;
    r.dx = Math.round((wx - cam.x) * k) - spr.ax + sx0;
    r.dy = Math.round((wy - cam.y) * k) - spr.ay;
    r.dw = sx1 - sx0;
    r.dh = spr.h;
    return r;
  }
  const f = k / spr.s;
  const X = (wx - cam.x) * k - spr.ax * f;
  const d0 = Math.round(X + sx0 * f);
  const d1 = Math.round(X + sx1 * f);
  if (d1 <= d0) return null;
  r.exact = false;
  r.dx = d0;
  r.dy = Math.round((wy - cam.y) * k - spr.ay * f);
  r.dw = d1 - d0;
  r.dh = Math.round(spr.h * f);
  return r;
}
