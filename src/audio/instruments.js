/**
 * instruments.js
 * ----------------------------------------------------------------------------
 * The music's band, synthesized with WebAudio (no sample files). Everything
 * takes a BaseAudioContext, so the same code plays live (AudioContext) or
 * renders offline (OfflineAudioContext: WAV export and the browser tests).
 *
 *   lyre     plucked gut on a tortoise shell; kithara the same on a big
 *            wooden box: the bass line and the low solos (models.js pluck)
 *   aulos    the double reed pipe: two pipes a hair apart, a reed's harmonics
 *            through its nasal resonances, the breath in them, a swell and a
 *            vibrato that grow as a note is held
 *   syrinx   pan flute: nearly a sine, with air blown across it tuned to the
 *            note, and the chiff that starts it
 *   choir    men humming low, four to a note, no two quite together
 *   pad      the soft drone under it all: a rank of stopped pipes
 *   horn     cornu: three players; the louder, the brassier
 *   drum     skins (models.js membrane: 'boom' 'dum' 'slap' 'tek'), 'clap'
 *            wooden clappers, 'cym' small cymbals
 *   jingle   sistrum: three tiny bursts of bright noise
 *
 * The breath instruments play phrases, not notes: an event with `from` (the
 * MIDI note it is slurred from) glides out of that note under a soft attack
 * instead of being tongued, as one breath carries several notes.
 *
 * Mixing: Studio holds what all pieces share (the room, a noise buffer, the
 * plucks and strokes made so far). Each playing piece gets a Band: its own
 * fader for the dry sound and the send to the room, so one piece can fade out
 * while the next begins. Per-note nodes disconnect themselves when they
 * finish.
 * ----------------------------------------------------------------------------
 */

import { pluck, membrane, clapper, cymbal, room } from './models.js';

/** MIDI note -> frequency (A4 = 440 Hz). */
export const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);

/** How much of each instrument the room gets (0..1): the far ones more. */
const SEND = { lyre: 0.3, kithara: 0.22, aulos: 0.34, syrinx: 0.5, choir: 0.7, pad: 0.5, drum: 0.2, horn: 0.55, jingle: 0.3 };

/** Takes of each plucked note and stroke: repeats never sound stamped. */
const TAKES = 2;

/** The reed's and the lips' harmonics (1st, 2nd, ...), for the oscillators' waves. */
const REED = [1, 0.62, 0.86, 0.5, 0.66, 0.36, 0.34, 0.24, 0.2, 0.15, 0.12, 0.1, 0.07, 0.06, 0.04, 0.03];
const LIPS = [1, 0.95, 0.88, 0.76, 0.63, 0.52, 0.42, 0.33, 0.26, 0.2, 0.15, 0.12, 0.09, 0.07, 0.05, 0.04];
const VOICE = [1, 0.7, 0.5, 0.38, 0.29, 0.22, 0.17, 0.13, 0.1, 0.08, 0.06, 0.05];

export class Studio {
  /**
   * @param {BaseAudioContext} ac
   * @param {AudioNode} out   where the finished mix goes (compressor / master)
   */
  constructor(ac, out) {
    this.ac = ac;
    // Everything passes a gentle high-pass first: no sub-bass rumble.
    this.out = ac.createBiquadFilter();
    this.out.type = 'highpass';
    this.out.frequency.value = 36;
    this.out.Q.value = 0.7;
    this.out.connect(out);
    this.made = new Map(); // what models.js made: name -> AudioBuffer
    this.noise = makeNoise(ac, 2);
    this.reverbIn = ac.createGain();
    const verb = ac.createConvolver();
    const ir = room(ac.sampleRate);
    verb.buffer = ac.createBuffer(2, ir[0].length, ac.sampleRate);
    ir.forEach((d, ch) => verb.buffer.getChannelData(ch).set(d));
    const wet = ac.createGain();
    wet.gain.value = 0.62;
    this.reverbIn.connect(verb).connect(wet).connect(this.out);
    const wave = (list) => ac.createPeriodicWave(new Float32Array(list.length + 1), Float32Array.from([0, ...list]));
    this.waves = { reed: wave(REED), lips: wave(LIPS), voice: wave(VOICE) };
  }

  /** The buffer called `name`, made by `make()` (samples) the first time it is wanted. */
  buffer(name, make) {
    let b = this.made.get(name);
    if (!b) {
      const d = make();
      b = this.ac.createBuffer(1, d.length, this.ac.sampleRate);
      b.getChannelData(0).set(d);
      this.made.set(name, b);
    }
    return b;
  }
}

/** One piece's mix: a fader for its dry sound and its send to the room. */
export class Band {
  /** @param {Studio} studio */
  constructor(studio) {
    const ac = studio.ac;
    this.studio = studio;
    this.ac = ac;
    this.dry = ac.createGain();
    this.send = ac.createGain();
    this.dry.connect(studio.out);
    this.send.connect(studio.reverbIn);
    this.count = 0; // notes played: which take, who is a little early
  }

  /** Fade this band out over `seconds`, then disconnect it. */
  fadeOut(seconds = 1.5) {
    const t = this.ac.currentTime;
    for (const g of [this.dry.gain, this.send.gain]) {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + seconds);
    }
    if (typeof setTimeout === 'function') setTimeout(() => { this.dry.disconnect(); this.send.disconnect(); }, (seconds + 4) * 1000);
  }

  /** The piece is over: disconnect once its last notes have rung out. */
  retire(afterSeconds = 0) {
    if (typeof setTimeout === 'function') setTimeout(() => { this.dry.disconnect(); this.send.disconnect(); }, (Math.max(0, afterSeconds) + 5) * 1000);
  }

  /** Play one composer event at audio time `when`. Unknown instruments are ignored. */
  play(ev, when) {
    const t = Math.max(when, this.ac.currentTime);
    this.count++;
    switch (ev.inst) {
      case 'lyre': case 'kithara': return this.string(ev, t);
      case 'aulos': return this.aulos(ev, t);
      case 'syrinx': return this.syrinx(ev, t);
      case 'choir': return this.choir(ev, t);
      case 'pad': return this.pad(ev, t);
      case 'drum': return this.drum(ev, t);
      case 'horn': return this.horn(ev, t);
      case 'jingle': return this.jingle(ev, t);
      default: return undefined;
    }
  }

  // --- plumbing --------------------------------------------------------

  gain(v) {
    const g = this.ac.createGain();
    g.gain.value = v;
    return g;
  }

  /** A stereo position node (falls back to a plain gain where unsupported). */
  panner(pan) {
    const ac = this.ac;
    if (typeof ac.createStereoPanner === 'function') {
      const p = ac.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan || 0));
      return p;
    }
    return ac.createGain();
  }

  /**
   * Route a note's output (`from`) through its place in the stereo picture to
   * the dry bus and the room, and disconnect its nodes when the last source
   * ends.
   */
  route(inst, from, pan, nodes, sources) {
    const p = this.panner(pan);
    const s = this.gain(SEND[inst] ?? 0.2);
    from.connect(p);
    p.connect(this.dry);
    p.connect(s).connect(this.send);
    const all = [...nodes, ...sources, from, p, s];
    let left = sources.length;
    for (const src of sources) {
      src.onended = () => {
        left--;
        if (left <= 0) for (const n of all) { try { n.disconnect(); } catch { /* already gone */ } }
      };
    }
  }

  noiseSource(t, dur) {
    const src = this.ac.createBufferSource();
    src.buffer = this.studio.noise;
    src.loop = true;
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur);
    return src;
  }

  filter(type, freq, q = 1, db = 0) {
    const f = this.ac.createBiquadFilter();
    f.type = type;
    f.frequency.value = Math.min(freq, this.ac.sampleRate * 0.45);
    f.Q.value = q;
    if (db) f.gain.value = db;
    return f;
  }

  /** An oscillator of one of the studio's waves (or a plain type) at `f`, from t to `end`. */
  osc(wave, f, t, end) {
    const o = this.ac.createOscillator();
    if (this.studio.waves[wave]) o.setPeriodicWave(this.studio.waves[wave]);
    else o.type = wave;
    o.frequency.setValueAtTime(f, t);
    o.start(t);
    o.stop(end);
    return o;
  }

  /** A stored sound played once at gain v. */
  sample(buffer, v, t, end = Infinity) {
    const src = this.ac.createBufferSource();
    src.buffer = buffer;
    const g = this.gain(v);
    src.connect(g);
    src.start(t);
    if (end < t + buffer.duration) src.stop(end);
    return { src, g };
  }

  // --- strings ---------------------------------------------------------

  string(ev, t) {
    const body = ev.inst;
    const take = this.count % TAKES;
    const sr = this.ac.sampleRate;
    const buf = this.studio.buffer(`${body}${ev.midi}.${take}`, () => pluck(sr, midiToHz(ev.midi), body, take));
    // Let it ring, then the hand damps it after about twice its written length.
    const damp = t + Math.max(0.3, ev.dur * (body === 'kithara' ? 1.3 : 2.2));
    const { src, g } = this.sample(buf, (body === 'kithara' ? 0.36 : 0.23) * ev.vel ** 1.2, t, damp + 1);
    g.gain.setTargetAtTime(0, damp, 0.16);
    // A string plucked harder is brighter.
    const lp = this.filter('lowpass', 900 + 5200 * ev.vel ** 1.6, 0.5);
    g.connect(lp);
    this.route(body, lp, ev.pan, [g], [src]);
  }

  // --- breath ----------------------------------------------------------

  /**
   * A wind note's pitch: tongued (a slight scoop up into it) or slurred out
   * of `from`; then a slow wander, and a vibrato that comes in as it is held.
   */
  blow(oscs, ev, t, { scoop = 0.985, rate = 5.2, depth = 0.006, onset = 0.45 } = {}) {
    const f = midiToHz(ev.midi);
    const extra = [];
    for (const [o, ratio] of oscs) {
      const p = o.frequency;
      p.cancelScheduledValues(t);
      if (ev.from !== undefined) {
        p.setValueAtTime(midiToHz(ev.from) * ratio, t);
        p.exponentialRampToValueAtTime(f * ratio, t + 0.055);
      } else {
        p.setValueAtTime(f * ratio * (ev.grace ? 1 : scoop), t);
        p.exponentialRampToValueAtTime(f * ratio, t + 0.06);
      }
    }
    if (!ev.grace && ev.dur > 0.35) {
      const end = t + ev.dur + 0.3;
      const lfo = this.osc('sine', rate * (0.94 + 0.12 * Math.random()), t, end);
      const d = this.gain(0);
      d.gain.setValueAtTime(0, t);
      d.gain.setValueAtTime(0, t + Math.min(0.22, ev.dur * 0.3));
      d.gain.linearRampToValueAtTime(f * depth, t + Math.min(onset + 0.3, ev.dur * 0.8));
      lfo.connect(d);
      for (const [o, ratio] of oscs) { void ratio; d.connect(o.frequency); }
      extra.push(lfo, d);
      return { lfo, extra };
    }
    return { lfo: null, extra };
  }

  /** A breath's loudness over a note: spoken (or slurred) in, swelling a little to its middle, let go. */
  breath(ev, t, v, { attack = 0.035, release = 0.05, swell = 0.18 } = {}) {
    const env = this.gain(0);
    const g = env.gain;
    const dur = Math.max(0.07, ev.dur);
    const slur = ev.from !== undefined;
    g.setValueAtTime(slur ? v * 0.55 : 0, t);
    g.linearRampToValueAtTime(v * (slur ? 0.92 : 1), t + (slur ? 0.05 : attack));
    if (dur > 0.3) {
      g.linearRampToValueAtTime(v * 0.86, t + Math.min(0.16, dur * 0.4));
      g.linearRampToValueAtTime(v * (0.86 + swell), t + dur * 0.62);
      g.linearRampToValueAtTime(v * 0.8, t + dur);
    } else g.setValueAtTime(v * 0.92, t + dur);
    g.setTargetAtTime(0, t + dur, ev.tied ? 0.022 : release);
    return env;
  }

  aulos(ev, t) {
    const f = midiToHz(ev.midi);
    const end = t + ev.dur + 0.35;
    const a = this.osc('reed', f, t, end);
    const b = this.osc('reed', f * 1.0035, t, end);
    const { lfo, extra } = this.blow([[a, 1], [b, 1.0035]], ev, t);
    const bus = this.gain(1);
    a.connect(this.link(extra, 0.6, bus));
    b.connect(this.link(extra, 0.42, bus));
    // Air through the reeds, on the note.
    const air = this.noiseSource(t, ev.dur + 0.3);
    const af = this.filter('bandpass', f * 3, 1.4);
    air.connect(af).connect(this.link(extra, 0.16, bus));
    // The pipe's nasal resonances; softer notes are duller.
    const nose = this.filter('peaking', 1150, 1.4, 6);
    const edge = this.filter('peaking', 2700, 2, 4);
    const top = this.filter('lowpass', Math.min(5200, f * (3 + 5 * ev.vel)), 0.6);
    const env = this.breath(ev, t, (ev.grace ? 0.15 : 0.21) * ev.vel);
    bus.connect(nose).connect(edge).connect(top).connect(env);
    this.route('aulos', env, ev.pan, [...extra, bus, af, nose, edge, top], [a, b, air, ...(lfo ? [lfo] : [])]);
  }

  /** A mixing gain on the way into `to`, remembered in `list` to be freed with the note. */
  link(list, v, to) {
    const g = this.gain(v);
    g.connect(to);
    list.push(g);
    return g;
  }

  syrinx(ev, t) {
    const f = midiToHz(ev.midi);
    const end = t + ev.dur + 0.4;
    const a = this.osc('sine', f, t, end);
    const b = this.osc('sine', f * 2, t, end);
    const c = this.osc('sine', f * 3, t, end);
    const { lfo, extra } = this.blow([[a, 1], [b, 2], [c, 3]], ev, t, { scoop: 0.975, rate: 4.7, depth: 0.0035, onset: 0.55 });
    const env = this.breath(ev, t, 0.2 * ev.vel, { attack: 0.055, release: 0.075, swell: 0.22 });
    a.connect(env);
    b.connect(this.link(extra, 0.07, env));
    c.connect(this.link(extra, 0.1 * ev.vel, env));
    // The air across the pipe's mouth, which the pipe tunes: a narrow band on the note, a wider one above it.
    const air = this.noiseSource(t, ev.dur + 0.35);
    const on = this.filter('bandpass', f, 14);
    const over = this.filter('bandpass', f * 3, 2);
    air.connect(on).connect(this.link(extra, 1.1, env));
    air.connect(over).connect(this.link(extra, 0.1, env));
    const sources = [a, b, c, air, ...(lfo ? [lfo] : [])];
    const out = this.gain(1);
    env.connect(out);
    if (ev.from === undefined) {
      // The chiff as the breath finds the pipe's edge.
      const chiff = this.noiseSource(t, 0.09);
      const cf = this.filter('bandpass', f * 3, 2.5);
      const cg = this.gain(0.0001);
      cg.gain.setValueAtTime(0.0001, t);
      cg.gain.exponentialRampToValueAtTime(0.16 * ev.vel, t + 0.012);
      cg.gain.exponentialRampToValueAtTime(0.0008, t + 0.08);
      chiff.connect(cf).connect(cg).connect(out);
      extra.push(cf, cg);
      sources.push(chiff);
    }
    this.route('syrinx', out, ev.pan, [...extra, env, on, over], sources);
  }

  /** Men's voices, humming ('oo') or opening to 'ah' with loudness. */
  choir(ev, t) {
    const f = midiToHz(ev.midi);
    const attack = Math.min(0.9, ev.dur * 0.35);
    const end = t + ev.dur + 1.4;
    const nodes = [];
    const sources = [];
    const bus = this.gain(1);
    for (let k = 0; k < 4; k++) {
      const ratio = 2 ** (((k - 1.5) * 5.5 + (Math.random() - 0.5) * 5) / 1200);
      const o = this.osc('voice', f * ratio, t, end);
      const lfo = this.osc('sine', 4.6 + k * 0.33 + Math.random() * 0.3, t, end);
      lfo.connect(this.link(nodes, f * 0.0042, o.frequency));
      o.connect(this.link(nodes, 0.25, bus));
      sources.push(o, lfo);
    }
    // The throat: its first resonances, further open the louder they sing.
    const open = 0.35 + 0.65 * ev.vel;
    const out = this.gain(0);
    for (const [hz, q, g] of [[340 + 330 * open, 3.5, 1], [780 + 320 * open, 5, 0.6 * open], [2500, 6, 0.16 * open]]) {
      const bp = this.filter('bandpass', hz, q);
      bus.connect(bp).connect(this.link(nodes, g, out));
      nodes.push(bp);
    }
    bus.connect(this.link(nodes, 0.12, out));
    const v = 0.55 * ev.vel;
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(v, t + attack);
    out.gain.linearRampToValueAtTime(v * 0.85, t + ev.dur);
    out.gain.setTargetAtTime(0, t + ev.dur, 0.3);
    this.route('choir', out, ev.pan, [...nodes, bus], sources);
  }

  /** The drone: a stopped pipe and its fifth harmonic, two ranks beating slowly. */
  pad(ev, t) {
    const f = midiToHz(ev.midi);
    const end = t + ev.dur + 2.2;
    const env = this.gain(0);
    const nodes = [];
    const sources = [];
    for (const [ratio, g] of [[0.9985, 0.5], [1.0017, 0.5], [2.001, 0.16], [2.997, 0.1]]) {
      const o = this.osc('triangle', f * ratio, t, end);
      o.connect(this.link(nodes, g, env));
      sources.push(o);
    }
    const v = 0.075 * ev.vel;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(v, t + Math.min(1.1, ev.dur * 0.3));
    env.gain.setValueAtTime(v, t + ev.dur);
    env.gain.setTargetAtTime(0, t + ev.dur, 0.45);
    const lp = this.filter('lowpass', 900, 0.5);
    env.connect(lp);
    this.route('pad', lp, ev.pan, [...nodes, env], sources);
  }

  horn(ev, t) {
    const f = midiToHz(ev.midi);
    const dur = Math.max(0.12, ev.dur);
    const end = t + dur + 0.5;
    const nodes = [];
    const sources = [];
    const bus = this.gain(1);
    // Three players: none exactly together, none exactly in tune.
    for (const [late, ratio, g] of [[0, 1, 0.4], [0.013, 1.0024, 0.33], [0.024, 0.9972, 0.33]]) {
      const at = t + late;
      const o = this.osc('lips', f * ratio, at, end);
      if (ev.from !== undefined) o.frequency.setValueAtTime(midiToHz(ev.from) * ratio, at);
      else o.frequency.setValueAtTime(f * ratio * 0.965, at); // the lips find the note
      o.frequency.exponentialRampToValueAtTime(f * ratio, at + 0.07);
      o.connect(this.link(nodes, g, bus));
      sources.push(o);
    }
    // The harder it is blown the more the bell opens: the brightness follows the loudness.
    const lp = this.filter('lowpass', f * 1.5, 0.9);
    const bright = f * (2.2 + 9 * ev.vel ** 1.5);
    lp.frequency.setValueAtTime(f * 1.5, t);
    lp.frequency.exponentialRampToValueAtTime(Math.min(7000, bright * 1.35), t + 0.085);
    lp.frequency.exponentialRampToValueAtTime(Math.min(6000, bright * 0.8), t + Math.min(0.35, dur * 0.7) + 0.09);
    lp.frequency.setTargetAtTime(f * 1.5, t + dur, 0.07);
    const bell = this.filter('peaking', 620, 0.9, 4);
    const env = this.gain(0);
    const v = 0.3 * ev.vel;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(v, t + 0.045);
    env.gain.linearRampToValueAtTime(v * 0.8, t + 0.16);
    env.gain.linearRampToValueAtTime(v * 0.92, t + Math.max(0.17, dur));
    env.gain.setTargetAtTime(0, t + Math.max(0.17, dur), 0.075);
    bus.connect(lp).connect(bell).connect(env);
    this.route('horn', env, ev.pan, [...nodes, bus, lp, bell], sources);
  }

  // --- struck ----------------------------------------------------------

  drum(ev, t) {
    const sr = this.ac.sampleRate;
    const take = this.count % TAKES;
    const kind = ev.kind;
    const make = kind === 'clap' ? () => clapper(sr, take) : kind === 'cym' ? () => cymbal(sr, take) : () => membrane(sr, kind, take);
    const level = { boom: 0.95, dum: 0.62, slap: 0.36, tek: 0.3, clap: 0.16, cym: 0.075 }[kind] ?? 0.3;
    const { src, g } = this.sample(this.studio.buffer(`${kind}.${take}`, make), level * ev.vel ** 1.25, t);
    // Struck softly a skin is duller.
    const lp = this.filter('lowpass', kind === 'cym' || kind === 'clap' ? 12000 : 500 + 6500 * ev.vel ** 1.5, 0.5);
    g.connect(lp);
    this.route('drum', lp, ev.pan, [g], [src]);
  }

  jingle(ev, t) {
    const nodes = [];
    const sources = [];
    const out = this.gain(1);
    for (let k = 0; k < 3; k++) {
      const at = t + k * 0.024;
      const n = this.noiseSource(at, 0.06);
      const hp = this.filter('highpass', 6000, 0.7);
      const bp = this.filter('bandpass', 8200, 3);
      const g = this.gain(0);
      g.gain.setValueAtTime(0.3 * ev.vel * (1 - k * 0.25), at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
      n.connect(hp).connect(bp).connect(g).connect(out);
      nodes.push(hp, bp, g);
      sources.push(n);
    }
    this.route('jingle', out, ev.pan, nodes, sources);
  }
}

/** Seconds of white noise (breath, jingles). */
function makeNoise(ac, seconds) {
  const len = Math.floor(ac.sampleRate * seconds);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
