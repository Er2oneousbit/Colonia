/**
 * marks.js
 * ----------------------------------------------------------------------------
 * What is painted over the 3D figures of the army and the fleet: the ring at
 * a selected soldier's feet, the health bars of the wounded and of damaged
 * ships, a fort's rally standard and the number over it. Screen device px;
 * `k` the pixel scale (zoom * dpr).
 * ----------------------------------------------------------------------------
 */

/**
 * What is painted over a unit's 3D figure (render3d/units/): the ring at its feet when its fort is selected (or it
 * is), and its health bar `top` world px over its feet when it is wounded.
 */
export function drawUnitMarks(ctx, u, sx, sy, k, tick, highlight, top) {
  if (highlight) {
    ctx.strokeStyle = 'rgba(255,230,120,0.9)';
    ctx.lineWidth = 1.2 * k;
    ctx.beginPath();
    ctx.ellipse(sx, sy, (u.type === 'elephant' || u.type === 'chariot' ? 11 : 7) * k, 3 * k, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (u.hp < u.maxHp) drawHealth(ctx, u, sx, sy - top * k, k, tick);
}

/** Health bar over a wounded unit; flashes white for a moment after a hit. */
function drawHealth(ctx, u, sx, y, k, tick) {
  const w = 12 * k;
  const h = 2 * k;
  const f = Math.max(0, u.hp / u.maxHp);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(sx - w / 2 - 0.5 * k, y - 0.5 * k, w + k, h + k);
  ctx.fillStyle = f > 0.6 ? '#5ec04a' : f > 0.3 ? '#e0b03a' : '#d9412b';
  ctx.fillRect(sx - w / 2, y, w * f, h);
  if (tick - u.hitTick < 4) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 0.6 * k;
    ctx.strokeRect(sx - w / 2 - 0.5 * k, y - 0.5 * k, w + k, h + k);
  }
}

/** A health bar over a damaged ship; it flashes white for a moment after a hit. */
export function shipHealth(ctx, u, sx, y, K, tick) {
  const w = 16 * K;
  const h = 1.8 * K;
  const fr = Math.max(0, u.hp / u.maxHp);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(sx - w / 2 - 0.5 * K, y - 0.5 * K, w + K, h + K);
  ctx.fillStyle = fr > 0.6 ? '#5ec04a' : fr > 0.3 ? '#e0b03a' : '#d9412b';
  ctx.fillRect(sx - w / 2, y, w * fr, h);
  if (tick - u.hitTick < 4) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 0.6 * K;
    ctx.strokeRect(sx - w / 2 - 0.5 * K, y - 0.5 * K, w + K, h + K);
  }
}

/** Standard planted at a deployment point, in the fort's color. */
export function drawRallyFlag(ctx, sx, sy, k, color, t) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(sx, sy, 3 * k, 1.2 * k, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5e3b20';
  ctx.fillRect(sx - 0.7 * k, sy - 24 * k, 1.4 * k, 24 * k);
  const wave = Math.sin(t * 3) * 1.2 * k;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(sx + 0.7 * k, sy - 24 * k);
  ctx.lineTo(sx + 10 * k, sy - 23 * k + wave);
  ctx.lineTo(sx + 8 * k, sy - 20 * k + wave);
  ctx.lineTo(sx + 10 * k, sy - 17 * k + wave);
  ctx.lineTo(sx + 0.7 * k, sy - 18 * k);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#d6ab3c';
  ctx.fillRect(sx - 1.4 * k, sy - 27 * k, 2.8 * k, 3 * k);
}

/**
 * A fort's number in Roman numerals ("III") over its standard, so the
 * player can tell which army holds where and which Shift key finds it.
 * Gold on a dark edge to read on grass, sand and water alike. Left out
 * zoomed far out, where it would be larger than the standard itself.
 */
export function drawStandardNumber(ctx, sx, sy, k, text, dpr = 1) {
  if (k < 0.45 * dpr) return;
  const px = Math.round(Math.max(7 * k, 9 * dpr));
  ctx.save();
  ctx.font = `bold ${px}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, 0.3 * px);
  ctx.strokeStyle = 'rgba(30,20,10,0.85)';
  const x = sx + 4 * k;
  const y = sy - 29 * k;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = '#f3d27a';
  ctx.fillText(text, x, y);
  ctx.restore();
}
