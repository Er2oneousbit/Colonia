/**
 * scores.js
 * ----------------------------------------------------------------------------
 * The written music: each piece's tunes, note by note, its harmony, and the
 * order and dress its tunes come in. arranger.js plays them.
 *
 * A tune is a list of bars, one string a bar: `degree:length` with the length
 * in eighth notes, the degree of the piece's mode counted from the tonic (0;
 * 7 the octave above, -1 the step below), `r` a rest, and `~` before a note
 * slurred to from the one before (one breath). `chords` is the root degree of
 * each bar's chord.
 *
 * A section of the form:
 *   tune     whose bars it plays (null: only the band)
 *   lead     the instrument with the tune, or two in unison or octaves
 *            [[instrument, octaves up], ...]
 *   thirds   an instrument following the tune a third (or a sixth) under it
 *   counter  an instrument with a slow line of its own against it
 *   lyre     the plucked figure (arranger.js FIGURES), or null
 *   bass     the kithara's line (BASSES), or null
 *   drums    the stroke pattern (arranger.js STROKES), or null
 *   choir, pad, horns   who else is in
 *   level    [from, to]: how loud it starts and ends (0..1)
 *
 * All original, written for the game.
 * ----------------------------------------------------------------------------
 */

export const SCORES = Object.freeze({
  /**
   * First light: a pan flute over a lyre in a rocking 6/8, the reed pipe
   * answering, a low string solo in the middle, everyone at the end.
   */
  'prima-lux': {
    tunes: {
      A: {
        chords: [0, 6, 3, 0, 5, 3, 6, 0],
        bars: ['4:3 ~5:1 ~4:1 2:1', '3:2 ~1:1 3:3', '5:3 ~7:1 ~5:1 4:1', '4:5 r:1', '7:3 ~6:1 ~5:1 4:1', '5:2 ~3:1 5:3', '3:2 ~2:1 ~1:2 2:1', '0:5 r:1'],
      },
      // The same, its end turned upward: it wants to go on.
      A2: {
        chords: [0, 6, 3, 0, 5, 3, 6, 0],
        bars: ['4:3 ~5:1 ~4:1 2:1', '3:2 ~1:1 3:3', '5:3 ~7:1 ~5:1 4:1', '4:2 ~5:1 7:3', '9:3 ~8:1 ~7:1 5:1', '7:2 ~5:1 3:3', '3:1 ~4:1 ~3:1 1:2 2:1', '0:5 r:1'],
      },
      B: {
        chords: [3, 0, 6, 3, 5, 3, 6, 6],
        bars: ['7:3 ~8:1 ~7:1 5:1', '7:2 ~6:1 4:3', '6:3 ~8:1 ~6:1 5:1', '5:5 r:1', '9:3 ~8:1 ~7:1 5:1', '7:2 ~5:1 7:3', '8:2 ~6:1 3:2 4:1', '1:5 r:1'],
      },
      // The low strings alone.
      C: {
        chords: [5, 3, 0, 6, 5, 3, 6, 0],
        bars: ['2:3 4:3', '3:2 2:1 0:3', '2:3 1:1 0:1 2:1', '-1:5 r:1', '2:3 5:3', '3:2 5:1 3:3', '3:1 2:1 1:1 -1:3', '0:6'],
      },
    },
    form: [
      { name: 'intro', tune: null, chords: [0, 6, 3, 0], lyre: 'rock', bass: null, choir: false, level: [0.35, 0.6] },
      { name: 'A', tune: 'A', lead: [['syrinx', 0]], lyre: 'rock', bass: null, pad: true, level: [0.6, 0.68] },
      { name: 'A2', tune: 'A2', lead: [['syrinx', 0]], lyre: 'rock', bass: 'two', pad: true, drums: 'pulse', level: [0.66, 0.74] },
      { name: 'B', tune: 'B', lead: [['aulos', 0]], counter: 'syrinx', lyre: 'roll', bass: 'two', pad: true, drums: 'lilt', level: [0.72, 0.8] },
      { name: 'A3', tune: 'A', lead: [['aulos', 0]], thirds: 'syrinx', lyre: 'roll', bass: 'walk', pad: true, drums: 'lilt', choir: true, level: [0.78, 0.84] },
      { name: 'C', tune: 'C', lead: [['kithara', 0]], lyre: 'drops', bass: null, choir: true, level: [0.5, 0.56] },
      { name: 'C2', tune: 'C', lead: [['kithara', 0]], counter: 'syrinx', lyre: 'rock', bass: 'root', choir: true, drums: 'pulse', level: [0.56, 0.66] },
      { name: 'B2', tune: 'B', lead: [['syrinx', 0]], counter: 'aulos', lyre: 'roll', bass: 'two', pad: true, drums: 'lilt', level: [0.7, 0.8] },
      { name: 'A4', tune: 'A2', lead: [['aulos', 0], ['syrinx', 0]], lyre: 'roll', bass: 'walk', pad: true, choir: true, drums: 'dance', level: [0.84, 0.95] },
      { name: 'B2', tune: 'B', lead: [['aulos', 0]], thirds: 'syrinx', lyre: 'roll', bass: 'walk', pad: true, choir: true, drums: 'dance', level: [0.92, 0.86] },
      { name: 'A3', tune: 'A', lead: [['syrinx', 0]], lyre: 'rock', bass: 'two', pad: true, drums: 'pulse', level: [0.72, 0.6] },
      { name: 'outro', tune: null, chords: [3, 6, 0, 0], lyre: 'rock', bass: 'root', choir: true, level: [0.55, 0.3], slow: 0.35, last: true },
    ],
  },

  /**
   * Raiders on the road: a four-note drum figure that never lets go, the
   * horns' call in fifths over it, the pipes above like alarm cries, a
   * breath held low in the middle, and all of it again, bigger.
   */
  'ad-arma': {
    title: 'Ad Arma', bpm: 126, mode: 'phrygian', root: 50, meter: 8,
    tunes: {
      A: {
        chords: [0, 0, 1, 0, 0, 6, 1, 0],
        bars: ['0:3 4:1 4:4', '5:2 ~4:1 ~3:1 4:4', '5:3 3:1 1:2 3:2', '2:2 ~1:2 0:4', '0:3 4:1 7:4', '8:2 ~6:2 ~5:1 3:3', '5:3 3:1 5:2 8:2', '7:6 r:2'],
      },
      B: {
        chords: [0, 0, 6, 6, 1, 1, 3, 1],
        bars: ['7:1 ~8:1 ~7:1 ~5:1 4:2 7:2', '7:1 ~8:1 ~9:1 ~8:1 7:4', '6:1 ~8:1 ~6:1 ~5:1 3:2 6:2', '8:2 6:2 ~3:4', '8:1 ~9:1 ~8:1 ~7:1 5:2 8:2', '10:2 ~8:2 5:4', '7:1 ~8:1 ~7:1 ~5:1 3:2 5:2', '3:2 5:2 ~1:4'],
      },
      // Held low: the men, waiting.
      C: {
        chords: [0, 0, 1, 1, 0, 0, 6, 1],
        bars: ['0:8', '0:4 2:4', '1:8', '3:4 1:4', '0:8', '4:4 2:4', '-1:8', '1:8'],
      },
    },
    form: [
      { name: 'intro', tune: null, chords: [0, 0, 1, 0], drums: 'march', bass: null, horns: 'far', level: [0.45, 0.75] },
      { name: 'A', tune: 'A', lead: [['horn', 1], ['horn', 0]], bass: 'hammer', drums: 'war', level: [0.75, 0.82] },
      { name: 'A2', tune: 'A', lead: [['horn', 1], ['horn', 0]], counter: 'aulos', bass: 'hammer', lyre: 'drive', drums: 'war', choir: true, level: [0.82, 0.88] },
      { name: 'B', tune: 'B', lead: [['aulos', 0]], bass: 'hammer', lyre: 'drive', drums: 'charge', horns: 'stabs', level: [0.84, 0.92] },
      { name: 'A3', tune: 'A', lead: [['horn', 1], ['aulos', 0]], bass: 'hammer', lyre: 'drive', drums: 'charge', choir: true, level: [0.92, 0.96] },
      { name: 'C', tune: 'C', lead: [['choir', -1]], drums: 'heart', bass: null, level: [0.6, 0.66] },
      { name: 'C2', tune: 'C', lead: [['choir', -1]], bass: 'hammer', drums: 'march', horns: 'far', level: [0.62, 0.86] },
      { name: 'B2', tune: 'B', lead: [['aulos', 0]], thirds: 'aulos', bass: 'hammer', lyre: 'drive', drums: 'charge', horns: 'stabs', level: [0.88, 0.96] },
      { name: 'A4', tune: 'A', lead: [['horn', 1], ['aulos', 0]], bass: 'hammer', lyre: 'drive', drums: 'charge', choir: true, level: [0.95, 1] },
      { name: 'B2', tune: 'B', lead: [['aulos', 0]], thirds: 'aulos', bass: 'hammer', lyre: 'drive', drums: 'charge', choir: true, horns: 'stabs', level: [0.96, 1] },
      { name: 'A4', tune: 'A', lead: [['horn', 1], ['horn', 0]], counter: 'aulos', bass: 'hammer', lyre: 'drive', drums: 'war', choir: true, level: [0.92, 0.85] },
    ],
  },
});
