/**
 * liveArt.js
 * ----------------------------------------------------------------------------
 * Small painted details drawn anew each frame, in device px (`k` the pixel
 * scale, zoom * dpr): the gateway over the Imperial road where it enters the
 * map (green pennants) and leaves it (red), with its cloth in the wind, and
 * the signs over a building with no road to use or a sick home. Visual only.
 * ----------------------------------------------------------------------------
 */

import { hash01, shade, SNOW } from './draw.js';

/**
 * Flag cloth waving from a pole top at (sx, sy) (device px).
 * @param {{w:number,ch:number,color:string,swallow:boolean}} f  from flagsFor()
 */
export function drawFlag(ctx, sx, sy, k, f, t, seed = 0) {
  const N = 6;
  const w = f.w * k;
  const ch = f.ch * k;
  const top = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    const ph = t * 6.5 - s * 3.4 + seed;
    // The free end moves most; the cloth bunches up a little as it waves.
    const wave = Math.sin(ph) * (0.25 + s) * 1.1 * k;
    top[i] = [sx + 0.6 * k + s * (w - 0.6 * k) * (0.93 + 0.07 * Math.cos(ph)), sy + wave];
  }
  ctx.fillStyle = f.color;
  ctx.beginPath();
  ctx.moveTo(top[0][0], top[0][1]);
  for (let i = 1; i <= N; i++) ctx.lineTo(top[i][0], top[i][1]);
  if (f.swallow) {
    const e = top[N];
    ctx.lineTo(e[0] - w * 0.2, e[1] + ch / 2);
  }
  for (let i = N; i >= 0; i--) ctx.lineTo(top[i][0], top[i][1] + ch);
  ctx.closePath();
  ctx.fill();
  // Folds: darken the parts of the cloth turned away from the light.
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let i = 0; i < N; i++) {
    if (top[i + 1][1] <= top[i][1]) continue;
    ctx.beginPath();
    ctx.moveTo(top[i][0], top[i][1]);
    ctx.lineTo(top[i + 1][0], top[i + 1][1]);
    ctx.lineTo(top[i + 1][0], top[i + 1][1] + ch);
    ctx.lineTo(top[i][0], top[i][1] + ch);
    ctx.closePath();
    ctx.fill();
  }
}

/** A tiny person: feet at (x, y), device px. */
function person(ctx, x, y, k, cloth, skin) {
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(x - 1.6 * k, y - 0.4 * k, 3.2 * k, 0.8 * k);
  ctx.fillStyle = shade(cloth, -0.25);
  ctx.fillRect(x - 1 * k, y - 2.2 * k, 2 * k, 2.2 * k); // legs/hem
  ctx.fillStyle = cloth;
  ctx.fillRect(x - 1.3 * k, y - 5.4 * k, 2.6 * k, 3.4 * k); // tunic
  ctx.fillStyle = skin;
  ctx.fillRect(x - 0.9 * k, y - 7.2 * k, 1.8 * k, 1.8 * k); // head
}

/** Radius of the no-road sign's disc (art px, before scaling). */
export const NO_ROAD_SIGN_R = 8.5;

/**
 * A "no road" sign floating over a building that cannot work for want of a
 * road: a round white sign with a red rim, a short grey road with its
 * dashed middle line, and a red bar struck across it, on a pointed tail
 * that points down at the building. (sx, sy) is the tip of the tail in
 * device px, s the size (device px per art px; the caller keeps it from
 * getting too small to see when zoomed far out).
 */
export function drawNoRoadSign(ctx, sx, sy, s) {
  const r = NO_ROAD_SIGN_R * s;
  const cx = sx;
  const cy = sy - r - 4 * s;
  ctx.save();
  // Tail and a dark rim, so the sign reads on grass, roofs and snow alike.
  ctx.fillStyle = 'rgba(40,16,12,0.85)';
  ctx.beginPath();
  ctx.moveTo(cx - 3.2 * s, cy + r * 0.7);
  ctx.lineTo(sx, sy);
  ctx.lineTo(cx + 3.2 * s, cy + r * 0.7);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 1.2 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d42a1e';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f6f1e6';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
  ctx.fill();
  // The road: a grey strip with a dashed white middle line.
  ctx.fillStyle = '#6e665c';
  ctx.fillRect(cx - r * 0.62, cy - r * 0.22, r * 1.24, r * 0.44);
  ctx.fillStyle = '#f6f1e6';
  for (let d = -2; d <= 1; d++) ctx.fillRect(cx + d * r * 0.3 + r * 0.04, cy - r * 0.04, r * 0.18, r * 0.08);
  // The bar across it.
  ctx.strokeStyle = '#d42a1e';
  ctx.lineWidth = r * 0.24;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.5, cy - r * 0.5);
  ctx.lineTo(cx + r * 0.5, cy + r * 0.5);
  ctx.stroke();
  ctx.restore();
}

/**
 * The sign over a sick home (sim/disease.js), drawn like the no-road sign
 * so it reads at any zoom, by night and in snow: a round sign on a pointed
 * tail, sickly green with a cream middle and a dark green cross (a
 * physician wanted). The pale house and its cloth were easy to miss
 * zoomed out (playtest). (sx, sy) is the tail's tip in device px, s the size.
 */
export function drawSickSign(ctx, sx, sy, s) {
  const r = NO_ROAD_SIGN_R * s;
  const cx = sx;
  const cy = sy - r - 4 * s;
  ctx.save();
  ctx.fillStyle = 'rgba(24,36,12,0.85)';
  ctx.beginPath();
  ctx.moveTo(cx - 3.2 * s, cy + r * 0.7);
  ctx.lineTo(sx, sy);
  ctx.lineTo(cx + 3.2 * s, cy + r * 0.7);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 1.2 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8fb03a';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f4f1dc';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3d5a14';
  const a = r * 0.46;
  const b = r * 0.16;
  ctx.fillRect(cx - b, cy - a, b * 2, a * 2);
  ctx.fillRect(cx - a, cy - b, a * 2, b * 2);
  ctx.restore();
}

/** Height of a map gate's pillars (art px, before scaling). */
export const GATE_H = 34;

/**
 * The gateway over the Imperial road where it meets the map edge: two stone
 * pillars on either side of the road, a timber lintel with a colored plaque
 * between them and a pennant on each pillar (green at the entrance, where
 * settlers and caravans arrive; red at the exit, where people leave). Big
 * enough to spot at a glance: it is how the player finds the two ends.
 *
 * Drawn in two parts so people on the road pass between the pillars:
 * `part` 'back' is the pillar further from the viewer (drawn before the
 * walkers on the tile), 'front' the lintel and the nearer pillar (after).
 * (sx, sy) is the road tile's center on screen, (px, py) the offset from it
 * to one pillar (device px), `snow` 0..1 caps the stone with snow.
 */
export function drawMapGate(ctx, sx, sy, k, px, py, color, t, seed, part, snow = 0) {
  // The back pillar is the one higher on screen.
  const a = py <= 0 ? { x: sx + px, y: sy + py } : { x: sx - px, y: sy - py };
  const b = py <= 0 ? { x: sx - px, y: sy - py } : { x: sx + px, y: sy + py };
  const H = GATE_H * k;
  const pillar = (p, n) => {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(p.x + 2 * k, p.y, 5 * k, 2.2 * k, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d6cbb0'; // plinth
    ctx.fillRect(p.x - 3.4 * k, p.y - 3 * k, 6.8 * k, 3 * k);
    ctx.fillStyle = '#cfc4a8'; // shaft
    ctx.fillRect(p.x - 2.6 * k, p.y - H, 5.2 * k, H - 3 * k);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(p.x + 0.6 * k, p.y - H, 2 * k, H); // shaded side
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    for (let r = 1; r < 4; r++) ctx.fillRect(p.x - 2.6 * k, p.y - H + r * (H / 4), 5.2 * k, 0.6 * k); // stone courses
    ctx.fillStyle = '#e8e0c8';
    ctx.fillRect(p.x - 3.6 * k, p.y - H - 2.4 * k, 7.2 * k, 2.6 * k); // cap
    if (snow > 0) {
      ctx.fillStyle = SNOW;
      ctx.fillRect(p.x - 3.6 * k, p.y - H - (2.4 + snow * 1.6) * k, 7.2 * k, (0.8 + snow * 1.6) * k);
    }
    // pennant pole and cloth
    ctx.fillStyle = '#5e3b20';
    ctx.fillRect(p.x - 0.6 * k, p.y - H - 14 * k, 1.2 * k, 12 * k);
    ctx.fillStyle = '#d9b44a';
    ctx.fillRect(p.x - 1 * k, p.y - H - 15 * k, 2 * k, 1.4 * k); // gilded finial
    drawFlag(ctx, p.x, p.y - H - 13.5 * k, k, { w: 12, ch: 7, color, swallow: true }, t, seed + n * 1.7);
  };
  if (part === 'back') {
    pillar(a, 0);
    return;
  }
  // Lintel between the pillar tops, with the colored plaque in the middle.
  const ly = 3 * k;
  ctx.strokeStyle = '#5a3c22';
  ctx.lineWidth = 3.6 * k;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y - H + ly);
  ctx.lineTo(b.x, b.y - H + ly);
  ctx.stroke();
  ctx.strokeStyle = '#7d5634';
  ctx.lineWidth = 1.4 * k;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y - H + ly - 0.9 * k);
  ctx.lineTo(b.x, b.y - H + ly - 0.9 * k);
  ctx.stroke();
  if (snow > 0) {
    ctx.strokeStyle = SNOW;
    ctx.lineWidth = (0.8 + snow * 1.2) * k;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y - H + ly - 2 * k);
    ctx.lineTo(b.x, b.y - H + ly - 2 * k);
    ctx.stroke();
  }
  // Plaque: the gate's color with a pale band, hanging under the lintel.
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2 - H + ly + 1.5 * k;
  ctx.fillStyle = '#3b2716';
  ctx.fillRect(mx - 5 * k, my - 0.5 * k, 10 * k, 7 * k);
  ctx.fillStyle = color;
  ctx.fillRect(mx - 4.3 * k, my, 8.6 * k, 6 * k);
  ctx.fillStyle = 'rgba(255,245,214,0.9)';
  ctx.fillRect(mx - 3 * k, my + 2.5 * k, 6 * k, 1 * k);
  pillar(b, 1);
}
