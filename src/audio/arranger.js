/**
 * arranger.js
 * ----------------------------------------------------------------------------
 * Plays the written pieces (scores.js) as a band would: the tune where the
 * score puts it, and everything the players would work out for themselves.
 * Pure and repeatable for a given random source, as composer.js is, whose
 * Piece it stands in for (nextBar, windDown, sections, duration...).
 *
 *   tune      phrased: each bar leans on its first beat, a phrase of four
 *             bars rises to its third and falls away
 *   thirds    a second pipe under the tune, on the chord's side of it
 *   counter   long notes against the tune: on the chord, moving the other
 *             way, stepping, never on the tune's own note
 *   lyre      figures over the chord, voiced so that the hand moves as little
 *             as it can from one chord to the next
 *   bass      the kithara: roots, fifths, a step into the next chord
 *   drums     stroke patterns, the accents of a hand, a fill into a new section
 *   level     each section's own swell; the last bars slow down
 * ----------------------------------------------------------------------------
 */

import { MODES, MOODS, RANGES, degreeToMidi, isChordTone, noteName } from './composer.js';
import { SCORES } from './scores.js';

/** The plucked figures, by eighths in a bar: a voice of the chord (0 lowest .. 4) an eighth, null a rest; a list a bar, in turn. */
export const FIGURES = {
  6: {
    rock: [[0, 2, 3, 1, 3, 2], [0, 2, 3, 2, 3, 1]],
    roll: [[0, 1, 2, 3, 2, 1], [0, 2, 1, 3, 1, 2], [0, 1, 2, 4, 3, 1]],
    drops: [[0, null, 3, null, 2, null], [1, null, null, 3, null, 2]],
  },
  8: {
    drive: [[0, 2, 1, 2, 3, 2, 1, 2], [0, 2, 1, 2, 3, 2, 4, 3]],
    walk: [[0, null, 2, 1, 3, null, 2, 1], [0, null, 2, 3, 4, null, 3, 1]],
    roll: [[0, 1, 2, 3, 4, 3, 2, 1], [0, 2, 1, 3, 2, 4, 3, 1]],
  },
};

/** The kithara's lines: [eighth, chord step (0 root, 4 fifth, 7 octave, 'to' a step into the next root), length]. */
const BASSES = {
  6: { root: [[0, 0, 6]], two: [[0, 0, 3], [3, 4, 3]], walk: [[0, 0, 3], [3, 4, 2], [5, 'to', 1]] },
  8: { root: [[0, 0, 8]], two: [[0, 0, 4], [4, 4, 4]], hammer: [[0, 0, 1], [2, 0, 1], [3, 0, 1], [4, 0, 1], [6, 0, 1], [7, 'to', 1]] },
};

/** The drums' strokes: a letter an eighth (a lower-case one soft), several voices at once; STROKE says what each is. */
const STROKES = {
  6: {
    pulse: ['D.....', 'D..d..'],
    lilt: ['D..t.t', 'D..td.'],
    dance: ['D.sD.t', 'D.sDts', '..c..c'],
  },
  8: {
    heart: ['B..b....', 'B..b..b.'],
    march: ['B..bB.s.', 'B..bB.st'],
    war: ['B.sbB.s.', 'B.sbB.st'],
    charge: ['B.sbBsst', 'BtsbB.sB'],
  },
};
/** What else sounds beside a pattern, by its name: [letters, every how many bars]. */
const ALONG = { dance: [['..c..c', 1]], charge: [['x.......', 4], ['..c...c.', 1]], war: [['x.......', 8]] };
const STROKE = { B: ['boom', 0.95], b: ['boom', 0.5], D: ['dum', 0.8], d: ['dum', 0.45], S: ['slap', 0.9], s: ['slap', 0.62], T: ['tek', 0.8], t: ['tek', 0.5], c: ['clap', 0.55], x: ['cym', 0.8] };
/** Where each sits: the big drum in the middle, the small ones about it. */
const PLACE = { boom: 0, dum: -0.08, slap: 0.22, tek: 0.3, clap: -0.4, cym: 0.35 };

/** Where the band stands (left -1 .. right 1). */
const SEAT = { lyre: -0.34, kithara: 0.06, aulos: 0.2, syrinx: -0.12, choir: 0, horn: -0.28, pad: 0 };
/** How strongly each plays its tune, so that they carry alike. */
const TOUCH = { aulos: 0.74, syrinx: 0.86, kithara: 0.95, horn: 0.85, choir: 0.95 };

/** The lowest and highest notes of what plays a line (composer.js RANGES, and the ones only written music uses). */
export const BAND_RANGES = Object.freeze({ ...RANGES, lyre: [50, 74], kithara: [36, 76], choir: [38, 64], horn: [43, 78], aulos: [55, 84], syrinx: [60, 88] });

/** A tune's bar as notes: [{ pos, len, deg, slur }]. */
export function readBar(text) {
  const out = [];
  let pos = 0;
  for (const word of text.split(' ')) {
    const m = /^(~?)(r|-?\d+):(\d+(?:\.\d+)?)$/.exec(word);
    if (!m) throw new Error(`Not a note: "${word}" in "${text}"`);
    const len = Number(m[3]);
    if (m[2] !== 'r') out.push({ pos, len, deg: Number(m[2]), slur: !!m[1] });
    pos += len;
  }
  return Object.assign(out, { len: pos });
}

export class ScoredPiece {
  /**
   * @param {string} id    a key of SCORES
   * @param {string} mood  the mood it is played in (its silence after it)
   * @param {() => number} rng
   * @param {object} [track]  a TRACKS entry, for its key, tempo and title
   */
  constructor(id, mood, rng = Math.random, track = null) {
    const S = SCORES[id];
    this.score = S;
    this.track = track;
    this.mood = mood;
    this.cfg = MOODS[mood];
    this.rng = rng;
    const t = { ...S, ...(track || {}) };
    this.title = t.title;
    this.bpm = t.bpm;
    this.eighth = 30 / t.bpm;
    this.slots = t.meter;
    this.modeName = t.mode;
    this.scale = MODES[t.mode];
    this.root = t.root;
    this.tonic = t.root + 12;
    this.ranges = BAND_RANGES;
    this.tunes = Object.fromEntries(Object.entries(S.tunes).map(([k, v]) => [k, { chords: v.chords, bars: v.bars.map(readBar) }]));
    this.sections = S.form.map((f) => this.section(f));
    this.lead = S.form.find((f) => f.lead).lead[0][0];
    this.bars = this.sections.reduce((n, s) => n + s.bars, 0);
    this.sectionIndex = 0;
    this.barInSection = 0;
    this.barCount = 0;
    this.hand = null; // the lyre's last voicing
    this.last = {}; // each line's last note
  }

  section(f) {
    const harmony = f.chords || this.tunes[f.tune].chords;
    return { ...f, bars: harmony.length, harmony, lead: f.lead ? f.lead[0][0] : null, leads: f.lead || [] };
  }

  get name() {
    return `${this.title}: ${noteName(this.root).replace(/\d+$/, '')} ${this.modeName}, ${this.bpm} bpm, ${this.slots === 6 ? '6/8' : '4/4'}, ${this.lead}`;
  }

  get barDur() { return this.slots * this.eighth; }

  get duration() { return this.bars * this.barDur; }

  gapAfter() { return this.cfg.gap[0] + (this.cfg.gap[1] - this.cfg.gap[0]) * this.rng(); }

  /** Finish the section playing, then the ending (the score's own, or a plain one). */
  windDown() {
    const cur = this.sections[this.sectionIndex];
    if (!cur || cur.name === 'outro') return;
    const end = this.score.form.find((f) => f.name === 'outro') || { name: 'outro', tune: null, chords: [0, 0], bass: 'root', choir: true, level: [0.5, 0.3], slow: 0.3, last: true };
    this.sections = [...this.sections.slice(0, this.sectionIndex + 1), this.section(end)];
    this.bars = this.sections.reduce((n, s) => n + s.bars, 0);
  }

  midi(deg, inst, octaves = 0) {
    const [lo, hi] = this.ranges[inst];
    let m = degreeToMidi(inst === 'choir' || inst === 'horn' || inst === 'kithara' ? this.root : this.tonic, this.scale, deg) + octaves * 12;
    while (m < lo) m += 12;
    while (m > hi) m -= 12;
    return m;
  }

  /** The chord's notes for the hand: five voices up from near where it last was. */
  voicing(chord) {
    const [lo, hi] = this.ranges.lyre;
    const at = this.hand ? this.hand[0] : lo + 6;
    const all = [];
    for (let d = -14; d <= 21; d++) {
      if (!isChordTone(d, chord)) continue;
      const m = degreeToMidi(this.root, this.scale, d);
      if (m >= lo && m <= hi) all.push(m);
    }
    let best = 0;
    for (let i = 0; i + 4 < all.length; i++) if (Math.abs(all[i] - at) < Math.abs(all[best] - at)) best = i;
    this.hand = all.slice(best, best + 5);
    return this.hand;
  }

  /** The tune with a note of the chord a third or a sixth under each of its notes. */
  under(notes, chord) {
    return notes.map((n) => {
      const long = n.len >= 2 || n.pos === 0;
      let d = n.deg - 2;
      // (On a long note the voice under it is of the chord; between them it runs along in thirds.)
      if (long && !isChordTone(d, chord)) d = isChordTone(n.deg - 3, chord) ? n.deg - 3 : isChordTone(n.deg - 5, chord) ? n.deg - 5 : d;
      return { ...n, deg: d };
    });
  }

  /** Two long notes a bar against the tune: on the chord, near the last one, going the other way, never the tune's own. */
  against(notes, chord, key) {
    const half = this.slots / 2;
    const out = [];
    let prev = this.last[key] ?? 4;
    const at = (p) => notes.filter((n) => n.pos <= p).pop() ?? notes[0];
    for (const pos of [0, half]) {
      const tune = at(pos)?.deg ?? 4;
      const was = at(Math.max(0, pos - 1))?.deg ?? tune;
      let best = null;
      for (let d = prev - 5; d <= prev + 5; d++) {
        if (!isChordTone(d, chord) || (((d - tune) % 7) + 7) % 7 === 0) continue;
        const same = Math.sign(d - prev) === Math.sign(tune - was) && d !== prev;
        const cost = Math.abs(d - prev) + (same ? 1.5 : 0) + (d === prev && pos ? 0.6 : 0) + Math.abs(d - 2) * 0.35 + (Math.abs(d - tune) < 2 ? 2 : 0);
        if (!best || cost < best.cost) best = { d, cost };
      }
      const d = best ? best.d : chord;
      const before = out[out.length - 1];
      if (before && before.deg === d) before.len += half;
      else out.push({ pos, len: half, deg: d, slur: pos > 0 });
      prev = d;
    }
    this.last[key] = prev;
    return out;
  }

  /** A line of notes as events for `inst`. */
  line(events, notes, inst, { level, octaves = 0, touch = 1, pan = SEAT[inst] ?? 0, bar = 0, late = 0 }) {
    const e = this.eighth;
    // A phrase of four bars: up to its third, and away.
    const arch = [0.92, 1, 1.07, 0.95][bar % 4];
    const key = `${inst}${octaves}${pan}`;
    notes.forEach((n, i) => {
      const midi = this.midi(n.deg, inst, octaves);
      const strong = n.pos === 0 ? 1.06 : n.pos === this.slots / 2 ? 1 : 0.9;
      const next = notes[i + 1];
      const joined = !!next && next.slur && next.pos === n.pos + n.len;
      const sung = inst === 'choir';
      const ev = {
        t: Math.max(0, n.pos * e + late + (this.rng() - 0.5) * 0.012),
        dur: n.len * e * (joined || sung ? 1 : 0.9),
        inst, midi, pan,
        vel: Math.max(0.05, Math.min(1, level * arch * strong * touch * (0.96 + 0.08 * this.rng()))),
      };
      const prev = i ? this.midi(notes[i - 1].deg, inst, octaves) : this.last[key];
      if (n.slur && prev !== undefined && prev !== midi && Math.abs(prev - midi) <= 12) ev.from = prev;
      if (joined) ev.tied = true;
      events.push(ev);
      this.last[key] = midi;
    });
  }

  /**
   * Write the next bar.
   * @returns {{dur:number, events:Array, section:string, bar:number}|null} null when the piece is over
   */
  nextBar() {
    const sec = this.sections[this.sectionIndex];
    if (!sec) return null;
    const b = this.barInSection;
    const { slots } = this;
    const events = [];
    const chord = sec.harmony[b];
    const following = b + 1 < sec.bars ? sec.harmony[b + 1] : this.sections[this.sectionIndex + 1]?.harmony[0] ?? 0;
    const lastBar = b === sec.bars - 1;
    const closing = lastBar && !!sec.last;
    const level = sec.level[0] + ((sec.level[1] - sec.level[0]) * b) / Math.max(1, sec.bars - 1);
    // The last bars take their time.
    const pace = sec.slow ? 1 + sec.slow * (b / Math.max(1, sec.bars - 1)) ** 2 : 1;
    const e = this.eighth;

    // The tune, and who goes with it.
    const notes = sec.tune ? this.tunes[sec.tune].bars[b] : [];
    sec.leads.forEach(([inst, oct], k) => this.line(events, notes, inst, { level, octaves: oct, touch: (TOUCH[inst] ?? 0.8) * (k ? 0.72 : 1), bar: b, late: k * 0.008, pan: SEAT[inst] + (k ? 0.14 : 0) }));
    if (sec.thirds) this.line(events, this.under(notes, chord), sec.thirds, { level, touch: (TOUCH[sec.thirds] ?? 0.8) * 0.62, bar: b, late: 0.01, pan: -0.32 });
    if (sec.counter) this.line(events, this.against(notes, chord, `c${sec.counter}`), sec.counter, { level, touch: (TOUCH[sec.counter] ?? 0.8) * 0.5, bar: b, pan: sec.counter === 'aulos' ? 0.42 : -0.42 });

    // The lyre's figure.
    if (sec.lyre && !closing) {
      const list = FIGURES[slots][sec.lyre];
      const hand = this.voicing(chord);
      const fig = list[(b + (this.rng() < 0.2 ? 1 : 0)) % list.length];
      fig.forEach((v, s) => {
        if (v === null) return;
        const lean = s === 0 ? 1 : s === slots / 2 ? 0.86 : 0.66 + 0.1 * (v / 4);
        events.push({ t: Math.max(0, s * e + (this.rng() - 0.5) * 0.014), dur: e * 2.5, inst: 'lyre', midi: hand[Math.min(v, hand.length - 1)], vel: Math.min(1, level * lean * (0.92 + 0.14 * this.rng())), pan: SEAT.lyre + v * 0.05 });
      });
    }
    // A strummed chord where a section opens, and to close the piece.
    if (closing || (b === 0 && sec.lyre && sec.lyre !== 'drops' && this.barCount)) {
      this.voicing(chord).forEach((midi, k) => events.push({ t: k * (closing ? 0.07 : 0.022), dur: e * (closing ? slots * 1.5 : 4), inst: 'lyre', midi, vel: Math.min(1, level * (closing ? 0.9 : 0.62)), pan: SEAT.lyre + k * 0.08 }));
    }

    // The bass.
    if (sec.bass) {
      for (const [s, step, len] of closing ? [[0, 0, slots]] : BASSES[slots][sec.bass]) {
        // (A step into the next chord's root, from the side it is nearer.)
        const deg = step === 'to' ? following + (following > chord ? -1 : 1) : chord + step;
        const [lo] = this.ranges.kithara;
        let midi = degreeToMidi(this.root - 12, this.scale, deg);
        while (midi < lo) midi += 12;
        while (midi > lo + 19) midi -= 12;
        events.push({ t: s * e, dur: len * e, inst: 'kithara', midi, vel: Math.min(1, level * (s === 0 ? 0.95 : step === 'to' ? 0.6 : 0.76) * (0.95 + 0.08 * this.rng())), pan: SEAT.kithara });
      }
    }

    // Those who hold the chord: the pipes' drone, the men.
    const hold = slots * e * pace;
    if (sec.pad) for (const [d, v, pan] of [[0, 0.8, -0.2], [4, 0.55, 0.2]]) events.push({ t: 0, dur: hold + 0.1, inst: 'pad', midi: this.low(chord + d, 'pad'), vel: level * v, pan });
    if (sec.choir) for (const [d, v, pan] of [[0, 0.9, -0.35], [4, 0.75, 0.35], [2, 0.5, 0]]) events.push({ t: 0, dur: hold + 0.15, inst: 'choir', midi: this.low(chord + d, 'choir', d === 2 ? 12 : 0), vel: level * v * 0.8, pan });

    this.drums(events, sec, b, level, lastBar && !sec.last);
    this.horns(events, sec, b, chord, level);

    if (pace !== 1) for (const ev of events) { ev.t *= pace; ev.dur *= pace; }
    events.sort((x, y) => x.t - y.t);
    const out = { dur: this.barDur * pace, events: events.filter((ev) => ev.t < this.barDur * pace), section: sec.name, bar: this.barCount };
    this.barCount++;
    this.barInSection++;
    if (this.barInSection >= sec.bars) {
      this.barInSection = 0;
      this.sectionIndex++;
    }
    return out;
  }

  /** A chord's note low down for those who hold it, `up` semitones over their floor. */
  low(deg, inst, up = 0) {
    const [lo, hi] = this.ranges[inst];
    let m = degreeToMidi(this.root - 12, this.scale, deg);
    while (m < lo + up) m += 12;
    while (m > hi) m -= 12;
    return m;
  }

  drums(events, sec, b, level, fill) {
    if (!sec.drums) return;
    const e = this.eighth;
    const hit = (letter, s, k = 1) => {
      const [kind, v] = STROKE[letter];
      events.push({ t: Math.max(0, s * e + (this.rng() - 0.5) * 0.008), dur: 0.4, inst: 'drum', kind, vel: Math.max(0.05, Math.min(1, v * k * (0.35 + 0.65 * level) * (0.9 + 0.2 * this.rng()))), pan: PLACE[kind] });
    };
    const list = STROKES[this.slots][sec.drums];
    const row = list[b % 2];
    const until = fill ? this.slots / 2 : this.slots;
    for (let s = 0; s < until; s++) if (row[s] !== '.') hit(row[s], s);
    for (const [letters, every] of ALONG[sec.drums] || []) if (b % every === 0) for (let s = 0; s < until; s++) if (letters[s] !== '.') hit(letters[s], s);
    // Into the next section: sixteenths across the skins, growing.
    if (fill && sec.drums !== 'heart' && sec.drums !== 'pulse') {
      const n = this.slots;
      for (let k = 0; k < n; k++) hit(k % 4 === 3 ? 'D' : k % 2 ? 't' : 's', this.slots / 2 + k * 0.5, 0.55 + (0.6 * k) / n);
    } else if (fill) for (let s = until; s < this.slots; s++) if (row[s] !== '.') hit(row[s], s);
  }

  horns(events, sec, b, chord, level) {
    if (!sec.horns) return;
    const e = this.eighth;
    const blow = (s, len, d, v) => events.push({ t: s * e, dur: len * e * 0.92, inst: 'horn', midi: this.low(chord + d, 'horn', 0), vel: Math.min(1, v * level), pan: SEAT.horn });
    // Far off, a call on the root and the fifth; near, short blows on the off-beats.
    if (sec.horns === 'far') {
      if (b % 2 === 1) { blow(0, 1, 0, 0.5); blow(1, 1, 0, 0.5); blow(2, 5, 4, 0.6); }
    } else {
      blow(3, 1, 0, 0.75);
      blow(3, 1, 4, 0.6);
      if (b % 2) { blow(6, 1, 0, 0.8); blow(7, 1, 0, 0.85); }
    }
  }
}
