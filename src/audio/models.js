/**
 * models.js
 * ----------------------------------------------------------------------------
 * The struck and plucked instruments and the room, computed as plain sample
 * arrays (no WebAudio here, so node tests can check them): instruments.js
 * turns each into an AudioBuffer once and plays it as often as it is wanted.
 *
 *   pluck      a gut string on a wooden body: a delay line whose loop loses a
 *              little brightness each round trip (Karplus-Strong), tuned to a
 *              fraction of a sample by an all-pass; plucked at a point along
 *              its length (which takes harmonics out), two polarisations a
 *              hair apart (the slow shimmer of a real string), then the
 *              soundbox's own resonances
 *   membrane   a drum skin: the inharmonic modes of a round membrane, each
 *              dying at its own rate, the pitch falling as the skin relaxes,
 *              and the hand's or the stick's noise on top
 *   clapper    wood on wood (krotala); cymbal: small bronze cymbals
 *   room       a stone courtyard: the first reflections off its walls, then a
 *              tail whose highs die long before its lows
 * ----------------------------------------------------------------------------
 */

const TAU = Math.PI * 2;

/** A repeatable noise source in [-1, 1): a note's sound is the same after a reload. */
function noiseFrom(seed) {
  let a = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

/** Scale to a peak of `to`, and fade the last `tail` seconds so a cut end never clicks. */
function finish(d, sr, to, tail = 0.05) {
  let peak = 1e-9;
  for (const v of d) peak = Math.max(peak, Math.abs(v));
  const g = to / peak;
  const f = Math.max(1, Math.floor(sr * tail));
  for (let i = 0; i < d.length; i++) d[i] *= g * Math.min(1, (d.length - i) / f);
  return d;
}

/** Two-pole resonances added to a signal: [[Hz, seconds to die by 60 dB, share], ...]. */
function resonate(d, sr, modes, dry) {
  const out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = d[i] * dry;
  for (const [hz, t60, share] of modes) {
    const r = Math.exp(-6.91 / (t60 * sr));
    const a1 = 2 * r * Math.cos((TAU * hz) / sr);
    const a2 = -r * r;
    const g = share * (1 - r) * 2;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < d.length; i++) {
      const y = g * d[i] + a1 * y1 + a2 * y2;
      y2 = y1;
      y1 = y;
      out[i] += y;
    }
  }
  return out;
}

/** The soundboxes: a lyre's tortoise shell, small and bright; a kithara's deep wooden box. */
const BODIES = {
  lyre: { modes: [[215, 0.09, 1.6], [410, 0.07, 1.3], [690, 0.05, 0.9], [1240, 0.03, 0.5]], dry: 0.72, at: 0.19, ring: 1 },
  kithara: { modes: [[98, 0.16, 2.2], [196, 0.12, 1.8], [335, 0.08, 1.1], [610, 0.05, 0.6]], dry: 0.7, at: 0.27, ring: 1.5 },
};

/**
 * One plucked note at `f` Hz: `body` 'lyre' or 'kithara', `take` a number
 * (another take of the same note: no two plucks are quite alike).
 */
export function pluck(sr, f, body = 'lyre', take = 0) {
  const B = BODIES[body] || BODIES.lyre;
  const noise = noiseFrom(Math.round(f * 100) + take * 7919);
  // Gut rings two or three seconds low down, under one at the top.
  const t60 = B.ring * (0.75 + 1.7 / (1 + (f / 230) ** 1.3));
  const len = Math.floor(sr * (t60 * 0.9 + 0.1));
  const sum = new Float32Array(len);
  for (const [cents, share, slower] of [[-0.6, 0.6, 1], [1.1, 0.4, 1.35]]) {
    const period = sr / (f * 2 ** (cents / 1200));
    // The loop: a whole number of samples, the loss filter's own delay (`dull`), the all-pass making up the rest.
    const dull = Math.min(0.4, 0.1 + f / 4600);
    const N = Math.floor(period - dull - 0.2);
    const rest = period - dull - N;
    const ap = (1 - rest) / (1 + rest);
    const loss = Math.exp(-6.91 / (t60 * slower * f));
    const line = new Float32Array(N);
    // The finger: soft noise let go at a point of the string (the comb takes out the harmonics with a node there).
    const raw = new Float32Array(N);
    let lp = 0;
    let mean = 0;
    for (let i = 0; i < N; i++) { lp += (noise() - lp) * 0.42; raw[i] = lp; mean += lp / N; }
    const at = Math.max(1, Math.round(N * (B.at + 0.02 * noise())));
    for (let i = 0; i < N; i++) line[i] = raw[i] - mean - 0.85 * (raw[(i + N - at) % N] - mean);
    let i0 = 0;
    let last = 0;
    let x1 = 0;
    let y1 = 0;
    for (let i = 0; i < len; i++) {
      const x = line[i0];
      sum[i] += x * share;
      const soft = ((1 - dull) * x + dull * last) * loss;
      last = x;
      const y = ap * soft + x1 - ap * y1;
      x1 = soft;
      y1 = y;
      line[i0] = y;
      i0 = i0 + 1 === N ? 0 : i0 + 1;
    }
  }
  const out = resonate(sum, sr, B.modes, B.dry);
  // The finger's touch as it leaves the string.
  const touch = Math.floor(sr * 0.012);
  let hp = 0;
  for (let i = 0; i < touch && i < len; i++) { const n = noise(); out[i] += (n - hp) * 0.05 * (1 - i / touch); hp = n; }
  return finish(out, sr, 0.9);
}

/** A round skin's modes: how many times its lowest each sounds. */
const SKIN = [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501];

/** The drums: lowest mode (Hz), seconds to die, how fast the overtones go, the pitch's fall, noise [share, low-pass 0..1, seconds]. */
export const DRUM_KINDS = Object.freeze({
  // A war drum, a barrel of a thing: felt as much as heard.
  boom: { hz: 47, t60: 1.5, over: 0.5, drop: 0.35, skin: [1, 0.75, 0.4, 0.3, 0.2, 0.12], noise: [0.5, 0.1, 0.05] },
  // The frame drum (tympanum): the open stroke, the slap that is stopped by the hand, the rim.
  dum: { hz: 84, t60: 0.75, over: 0.55, drop: 0.22, skin: [1, 0.6, 0.35, 0.25, 0.18, 0.1, 0.08], noise: [0.35, 0.18, 0.03] },
  slap: { hz: 128, t60: 0.2, over: 0.8, drop: 0.12, skin: [0.5, 0.7, 0.8, 0.6, 0.5, 0.4, 0.3, 0.3], noise: [1.1, 0.5, 0.05] },
  tek: { hz: 232, t60: 0.12, over: 1, drop: 0.03, skin: [0.4, 0.6, 0.7, 0.7, 0.6, 0.6, 0.5, 0.5], noise: [0.9, 0.75, 0.025] },
});

/** One stroke of a drum of DRUM_KINDS. */
export function membrane(sr, kind, take = 0) {
  const D = DRUM_KINDS[kind];
  const noise = noiseFrom(kind.length * 1031 + D.hz + take * 7919);
  const len = Math.floor(sr * D.t60);
  const out = new Float32Array(len);
  const base = D.hz * (1 + 0.012 * noise());
  D.skin.forEach((a, m) => {
    const t60 = D.t60 / (1 + D.over * m);
    const amp = a * (1 + 0.25 * noise());
    let ph = noise() * 0.6;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      ph += (TAU * base * SKIN[m] * (1 + D.drop * Math.exp(-t / 0.035))) / sr;
      out[i] += amp * Math.sin(ph) * Math.exp((-6.91 * t) / t60) * Math.min(1, t / 0.0015);
    }
  });
  const [share, open, secs] = D.noise;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    lp += (noise() - lp) * open;
    out[i] += (lp * share * Math.exp(-i / (sr * secs)) * 1.6) / Math.sqrt(open);
  }
  return finish(out, sr, 0.95, 0.03);
}

/** Wooden clappers (krotala): two clicks a few milliseconds apart. */
export function clapper(sr, take = 0) {
  const noise = noiseFrom(4243 + take * 7919);
  const len = Math.floor(sr * 0.14);
  const out = new Float32Array(len);
  for (const [at, g] of [[0, 1], [0.011 + 0.003 * noise(), 0.6]]) {
    const s = Math.floor(at * sr);
    for (const [hz, a, t60] of [[1080, 1, 0.07], [1730, 0.8, 0.05], [2610, 0.5, 0.035], [3900, 0.25, 0.02]]) {
      const w = (TAU * hz * (1 + 0.01 * noise())) / sr;
      for (let i = s; i < len; i++) out[i] += g * a * Math.sin(w * (i - s)) * Math.exp((-6.91 * (i - s)) / (t60 * sr));
    }
  }
  return finish(out, sr, 0.8, 0.02);
}

/** Small bronze cymbals (cymbala): a cluster of high inharmonic partials, the highest gone first. */
export function cymbal(sr, take = 0) {
  const noise = noiseFrom(977 + take * 7919);
  const len = Math.floor(sr * 1.6);
  const out = new Float32Array(len);
  for (let k = 0; k < 18; k++) {
    const hz = 1650 * 1.121 ** k * (1 + 0.03 * noise());
    if (hz > sr * 0.45) break;
    const t60 = 1.7 / (1 + k * 0.14);
    const a = (0.6 + 0.4 * noise()) / (1 + k * 0.12);
    const w = (TAU * hz) / sr;
    for (let i = 0; i < len; i++) out[i] += a * Math.sin(w * i) * Math.exp((-6.91 * i) / (t60 * sr));
  }
  return finish(out, sr, 0.7);
}

/** The room's answer to a clap, left and right: `seconds` long. */
export function room(sr, seconds = 2.6) {
  const len = Math.floor(sr * seconds);
  return [0, 1].map((ch) => {
    const noise = noiseFrom(311 + ch * 5077);
    const out = new Float32Array(len);
    // The walls: a few plain echoes, each ear its own.
    for (const [ms, g] of [[13, 0.5], [19, -0.36], [27, 0.42], [34, 0.3], [43, -0.26], [57, 0.24], [71, 0.17]]) {
      const at = Math.floor(((ms * (1 + ch * 0.083)) / 1000) * sr);
      for (let k = 0; k < 24 && at + k < len; k++) out[at + k] += g * Math.exp(-k / 5) * 0.7;
    }
    // The tail in three bands: the lows ring for `seconds`, the highs a third as long.
    let l1 = 0;
    let l2 = 0;
    const start = Math.floor(0.03 * sr);
    for (let i = start; i < len; i++) {
      const t = (i - start) / sr;
      const n = noise();
      l1 += (n - l1) * 0.045;
      l2 += (n - l2) * 0.32;
      const grow = Math.min(1, t / 0.045);
      out[i] += grow * (l1 * 2.1 * Math.exp((-6.91 * t) / seconds) + (l2 - l1) * 0.8 * Math.exp((-6.91 * t) / (seconds * 0.72)) + (n - l2) * 0.32 * Math.exp((-6.91 * t) / (seconds * 0.34))) * 0.34;
    }
    const f = Math.floor(sr * 0.1);
    for (let i = 0; i < f; i++) out[len - 1 - i] *= i / f;
    return out;
  });
}
