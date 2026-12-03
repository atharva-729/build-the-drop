// Build the Drop: the built-in party track. A happy festival-house anthem made entirely with Web Audio (no audio files).
// A major, 4/4, a 4-bar loop A - E - F#m - D (I-V-vi-IV), an 8-bar lead hook (call and answer).
// The drums play from the very first beat (four-on-the-floor kick: that is what tells people when to shake).
// Layers unlock one by one on bar lines: bass, chords, arp, lead, vocals, and finally THE DROP.
// setTension(0..1) drives a build-up (riser, snare roll, high-pass); hit() is the impact when a layer unlocks.
// Every note is scheduled on an exact AudioContext time by a lookahead scheduler, so the beat stays tight even when
// the main thread is busy, and every source is stopped after its note. Usage:
//   const beat = DemoBeat.create(ctx, ctx.destination);
//   beat.start(ctx.currentTime + 0.1); beat.setTension(0.7); beat.setLayers(2); beat.hit(); beat.grid(); beat.stop();
(function (root) {
  "use strict";
  const LAYERS = ["bass", "chords", "arp", "lead", "vocals", "drop"];
  const NAMES = ["Bass", "Chords", "Arp", "Lead", "Vocals", "DROP!"];
  const N = LAYERS.length, DROP = N - 1;
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // One chord per bar. root: bass note; pad: supersaw chord; arp: chord tones for the 16th pluck; vox: chop pitches.
  const PROG = [
    { name: "A", root: 45, pad: [57, 61, 64, 69], arp: [69, 73, 76, 81, 85], vox: [69, 73, 76] },
    { name: "E", root: 40, pad: [56, 59, 64, 68], arp: [68, 71, 76, 80, 83], vox: [68, 71, 76] },
    { name: "F#m", root: 42, pad: [57, 61, 66, 69], arp: [69, 73, 78, 81, 85], vox: [69, 73, 78] },
    { name: "D", root: 38, pad: [57, 62, 66, 69], arp: [69, 74, 78, 81, 86], vox: [69, 74, 78] },
  ];
  const ARP = [0, 1, 2, 4, 2, 3, 4, 3, 0, 1, 2, 4, 3, 2, 4, 1];   // index into chord.arp, per 16th
  // The lead hook, 8 bars: per bar [16th step, midi note, length in 16ths]. An octave above the arp (A5-F#6) so the two
  // don't fight, almost all A-major pentatonic (fits every chord), syncopated 3-3-2-2-2-4 festival rhythm, call and answer.
  const H_A = [[0, 88, 3], [3, 85, 3], [6, 83, 2], [8, 81, 2], [10, 83, 2], [12, 85, 4]];   // E C# B A B C#   (over A, F#m)
  const H_E = [[0, 83, 3], [3, 83, 3], [6, 85, 2], [8, 83, 6], [14, 81, 2]];                // B B C# B . A    (over E)
  const H_D = [[0, 90, 3], [3, 88, 3], [6, 85, 2], [8, 88, 8]];                             // F# E C# E       (over D)
  const H_E2 = [[0, 83, 3], [3, 85, 3], [6, 88, 2], [8, 90, 4], [12, 88, 4]];               // B C# E F# E     (lifts)
  const H_F2 = [[0, 85, 3], [3, 85, 3], [6, 88, 2], [8, 85, 2], [10, 83, 2], [12, 81, 4]];  // C# C# E C# B A
  const H_END = [[0, 85, 3], [3, 83, 3], [6, 81, 10]];                                      // C# B A (home)
  const HOOK = [H_A, H_E, H_A, H_D, H_A, H_E2, H_F2, H_END];
  // Vocal chops: [16th step, vowel, index into chord.vox, length in 16ths]. Odd bars end with a "hey!" shout.
  const CHOPS = [
    [[0, "a", 2, 2], [3, "o", 1, 2], [6, "o", 2, 2], [8, "a", 0, 2], [11, "a", 2, 3], [14, "o", 1, 2]],
    [[0, "a", 2, 2], [3, "o", 1, 2], [6, "o", 2, 2], [8, "a", 1, 2], [10, "o", 0, 2]],
  ];
  // Vowel formants: [frequency Hz, relative gain] x 3.
  const VOWELS = {
    a: [[850, 1], [1250, 0.6], [2800, 0.2]],
    o: [[480, 1], [850, 0.5], [2800, 0.12]],
    e: [[560, 1], [1850, 0.55], [2500, 0.25]],
    i: [[300, 1], [2300, 0.45], [3000, 0.25]],
  };
  // Per-layer output level and reverb / delay send amounts.
  const LEVEL = { bass: 0.9, chords: 0.85, arp: 0.95, lead: 1.1, vocals: 0.8, drop: 1 };
  const REVERB = { bass: 0, chords: 0.2, arp: 0.15, lead: 0.2, vocals: 0.35, drop: 0.15 };
  const DELAY = { bass: 0, chords: 0, arp: 0.3, lead: 0.22, vocals: 0.12, drop: 0.08 };

  function create(ctx, destination) {
    const now = () => ctx.currentTime;
    const gainNode = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const panNode = (p) => {
      if (!ctx.createStereoPanner) return gainNode(1);
      const n = ctx.createStereoPanner(); n.pan.value = p; return n;
    };
    const filter = (type, freq, q) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; };

    // ---------- master chain: mix -> compressor -> trim -> soft clipper -> fade -> destination ----------
    const MIX = 0.4, DROP_BOOST = 1.25;   // the drop also pushes the whole mix a little harder
    const mix = gainNode(MIX);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.12;
    const trim = gainNode(0.8);   // makeup; the clipper's curve covers input -2..2, mapped onto -1..1
    const shaper = ctx.createWaveShaper();
    shaper.curve = (() => {
      const n = 4097, c = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = ((i / (n - 1)) * 2 - 1) * 2, s = Math.sign(a), x = Math.abs(a);
        c[i] = s * (x < 0.7 ? x : 0.7 + 0.27 * Math.tanh((x - 0.7) / 0.27));   // linear to 0.7, then soft to max 0.97
      }
      return c;
    })();
    const master = gainNode(0);
    mix.connect(comp); comp.connect(trim); trim.connect(shaper); shaper.connect(master); master.connect(destination);

    // ---------- shared effects: reverb and a tempo-synced delay ----------
    const reverb = ctx.createConvolver();
    reverb.buffer = (() => {
      const len = Math.floor(ctx.sampleRate * 2), b = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      }
      return b;
    })();
    const reverbOut = gainNode(0.45);
    reverb.connect(reverbOut); reverbOut.connect(mix);
    const delay = ctx.createDelay(2), delayFb = gainNode(0.32), delayLp = filter("lowpass", 3200, 0.7), delayOut = gainNode(0.55);
    delay.connect(delayLp); delayLp.connect(delayFb); delayFb.connect(delay); delayLp.connect(delayOut); delayOut.connect(mix);
    const send = (from, amount, to) => { if (amount) { const s = gainNode(amount); from.connect(s); s.connect(to); } };

    // ---------- groups ----------
    // gap: the pre-drop silence. Drums and music go through it; reverb, delay, build-up and impacts do not.
    const gap = gainNode(1); gap.connect(mix);
    const drumGroup = gainNode(1); drumGroup.connect(gap);
    const musicHP = filter("highpass", 20, 0.7); musicHP.connect(gap);   // rises with the tension
    // side-chain "pump": ducked on every kick. Heavy for bass/chords/sub, light for arp/lead/vocals.
    const pumpHeavy = gainNode(1), pumpLight = gainNode(1);
    pumpHeavy.connect(musicHP); pumpLight.connect(musicHP);

    const drumBus = gainNode(1); drumBus.connect(drumGroup);            // on/off: setDrums()
    const clapBus = gainNode(1); clapBus.connect(drumBus); send(clapBus, 0.22, reverb);
    const hatBus = panNode(0.18); hatBus.connect(drumBus);
    const shakerBus = panNode(-0.22); shakerBus.connect(drumBus);

    // A layer is one or more "gates" (gain nodes) that fade in and out together.
    const gate = (dest, name) => {
      const g = gainNode(0); g.connect(dest);
      send(g, REVERB[name], reverb); send(g, DELAY[name], delay);
      return g;
    };
    const gates = LAYERS.map((name) => {
      if (name === "bass" || name === "chords") return [gate(pumpHeavy, name)];
      if (name === "drop") {   // main (big lead) + sub bass (pumped hard) + extra percussion (with the drums)
        const main = gate(pumpLight, name), sub = gainNode(0), perc = gainNode(0);
        sub.connect(pumpHeavy); perc.connect(drumBus); send(perc, 0.12, reverb);
        return [main, sub, perc];
      }
      return [gate(pumpLight, name)];
    });
    const out = (i, k) => gates[i][k || 0];
    const buildBus = gainNode(1); buildBus.connect(mix); send(buildBus, 0.18, reverb);
    const fxBus = gainNode(1); fxBus.connect(mix); send(fxBus, 0.3, reverb);
    const clickBus = gainNode(0); clickBus.connect(mix);

    // Shared tone filters with fixed settings: notes only need oscillators and an envelope (moving per-note filters
    // cost far more CPU, and this runs for an hour next to the stage animation).
    const chain = (dest, type, freq, q, p) => {
      const f = filter(type, freq, q);
      if (p == null) f.connect(dest); else { const pn = panNode(p); f.connect(pn); pn.connect(dest); }
      return f;
    };
    const bassLP = chain(out(0), "lowpass", 1150, 2.5);
    const chordMid = [chain(out(1), "lowpass", 3400, 0.6)];
    const chordWide = [chain(out(1), "lowpass", 7000, 0.5, -0.7), chain(out(1), "lowpass", 7000, 0.5, 0.7)];
    const arpLP = [chain(out(2), "lowpass", 4200, 1.8, -0.4), chain(out(2), "lowpass", 4200, 1.8, 0.4)];
    const leadLP = chain(out(3), "lowpass", 9000, 0.7);
    const dropWide = [chain(out(DROP), "lowpass", 6500, 0.5, -0.7), chain(out(DROP), "lowpass", 6500, 0.5, 0.7)];
    const formant = {};   // one formant bank per vowel, shared by every chop
    ["a", "o"].forEach((v) => {
      const inp = gainNode(1);
      VOWELS[v].forEach(([hz, lvl], k) => {
        const bp = filter("bandpass", hz, [7, 10, 14][k]), bg = gainNode(lvl * 2.2);
        inp.connect(bp); bp.connect(bg); bg.connect(out(4));
      });
      formant[v] = inp;
    });

    // ---------- one-shot sounds, synthesised once into buffers (a hit is then one source + one gain) ----------
    const SR = ctx.sampleRate;
    function jsFilter(type, freq, q) {   // RBJ biquad, same shapes as BiquadFilterNode; f.tune(hz) keeps the state
      let b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      const tune = (hz) => {
        const w = 2 * Math.PI * Math.min(hz, SR * 0.45) / SR, cw = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
        if (type === "lowpass") { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
        else if (type === "highpass") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
        else { b0 = al; b1 = 0; b2 = -al; }
        b0 /= a0; b1 /= a0; b2 /= a0; a1 = -2 * cw / a0; a2 = (1 - al) / a0;
      };
      tune(freq);
      const f = (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
      f.tune = tune;
      return f;
    }
    const expEnv = (t, attack, hold, decay, floor) =>   // linear attack, hold, exponential fall to `floor` at `decay`
      t < attack ? t / attack : t < hold ? 1 : Math.exp(Math.log(floor) * (t - hold) / Math.max(1e-3, decay - hold));
    const makeBuf = (seconds, channels, fill) => {
      const b = ctx.createBuffer(channels, Math.max(1, Math.ceil(seconds * SR)), SR);
      for (let c = 0; c < channels; c++) fill(b.getChannelData(c));
      return b;
    };
    function addNoise(d, start, type, freq, q, decay, peak, attack = 0.002) {
      const f = jsFilter(type, freq, q), a = Math.floor(start * SR), n = Math.min(d.length - a, Math.ceil(decay * SR));
      for (let i = 0; i < n; i++) d[a + i] += peak * expEnv(i / SR, attack, attack, decay, 1e-4) * f(Math.random() * 2 - 1);
    }
    function addTone(d, wave, f0, f1, tau, hold, decay, peak) {   // pitch glides f0 -> f1 (time constant tau)
      let ph = 0;
      const n = Math.min(d.length, Math.ceil(decay * SR));
      for (let i = 0; i < n; i++) {
        const t = i / SR; ph += (f1 + (f0 - f1) * Math.exp(-t / tau)) / SR;
        const p = ph - Math.floor(ph), s = wave === "sine" ? Math.sin(2 * Math.PI * p) : 4 * Math.abs(p - 0.5) - 1;
        d[i] += peak * expEnv(t, 0.002, hold, decay, 1e-3) * s;
      }
    }
    const B = {
      kick: makeBuf(0.42, 1, (d) => {
        addTone(d, "sine", 185, 46, 0.0224, 0.035, 0.42, 0.92);
        addNoise(d, 0, "highpass", 2800, 0.7, 0.014, 0.26);        // beater click
        addTone(d, "triangle", 420, 120, 0.008, 0.002, 0.05, 0.22); // knock
      }),
      kickBig: makeBuf(0.5, 1, (d) => {
        addTone(d, "sine", 220, 41, 0.021, 0.04, 0.5, 1.05);
        addNoise(d, 0, "highpass", 2800, 0.7, 0.016, 0.32);
        addTone(d, "triangle", 420, 120, 0.008, 0.002, 0.05, 0.3);
      }),
      clap: makeBuf(0.26, 1, (d) => {
        [0, 0.01, 0.021].forEach((s) => addNoise(d, s, "bandpass", 1300, 1.2, 0.026, 0.5));
        addNoise(d, 0.031, "bandpass", 1350, 1, 0.22, 0.42);
      }),
      openHat: makeBuf(0.16, 1, (d) => addNoise(d, 0, "highpass", 7500, 0.8, 0.15, 0.2)),
      shaker: makeBuf(0.05, 1, (d) => addNoise(d, 0, "bandpass", 8200, 1.1, 0.045, 0.16, 0.006)),
      snare: makeBuf(0.1, 1, (d) => {
        addNoise(d, 0, "bandpass", 1700, 0.9, 0.09, 0.5);
        addTone(d, "triangle", 230, 175, 0.015, 0.002, 0.07, 0.35);
      }),
      tamb: makeBuf(0.065, 1, (d) => addNoise(d, 0, "bandpass", 10500, 2, 0.06, 0.18, 0.003)),
      crash: makeBuf(2, 2, (d) => {   // independent noise per channel: wide
        addNoise(d, 0, "highpass", 4800, 0.5, 2, 0.2);
        addNoise(d, 0, "bandpass", 9000, 1.5, 1.2, 0.08);
      }),
      boom: makeBuf(1.6, 1, (d) => {
        addTone(d, "sine", 110, 32, 0.3, 0.002, 1.6, 0.85);
        addNoise(d, 0, "lowpass", 260, 0.7, 0.16, 0.6);
      }),
      down: makeBuf(1.6, 2, (d) => {   // falling whoosh: band-pass noise sweeping 7 kHz -> 220 Hz
        const f = jsFilter("bandpass", 7000, 2.2);
        for (let i = 0; i < d.length; i++) {
          const t = i / SR;
          if (i % 32 === 0) f.tune(7000 * Math.pow(220 / 7000, t / 1.6));
          d[i] = 0.28 * expEnv(t, 0.05, 0.05, 1.6, 1e-4) * f(Math.random() * 2 - 1);
        }
      }),
      breath: makeBuf(0.07, 1, (d) => addNoise(d, 0, "bandpass", 1900, 1.4, 0.06, 0.35, 0.01)),
      tick: makeBuf(0.045, 1, (d) => addTone(d, "triangle", 1700, 1550, 0.01, 0.002, 0.04, 0.05)),
    };
    const play = (buf, dest, t, gain, rate) => {
      const s = ctx.createBufferSource(); s.buffer = buf;
      if (rate && rate !== 1) s.playbackRate.value = rate;
      if (gain === 1) s.connect(dest); else { const g = gainNode(gain); s.connect(g); g.connect(dest); }
      s.start(t);
    };

    // ---------- synth voices (every source is stopped after its note, so nothing piles up) ----------
    let noiseBuf = null;
    const noise = () => {
      if (!noiseBuf) noiseBuf = makeBuf(1, 1, (d) => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });
      const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s;
    };
    const env = (g, t, peak, decay, attack = 0.002) => {   // percussive envelope
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(decay, attack + 0.005));
    };
    const hold = (g, t, peak, dur, attack, release) => {   // sustained envelope: attack, hold, release
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
      g.gain.linearRampToValueAtTime(0, t + Math.max(attack + 0.001, dur));
    };
    const osc = (type, freq, detune) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; if (detune) o.detune.value = detune; return o;
    };
    // Detuned saw stack ("supersaw"): voices alternate between the given (shared) filters, one envelope per filter.
    const stack = (dests, t, notes, detunes, dur, peak, attack, release) => {
      const gs = dests.map((d) => { const g = ctx.createGain(); hold(g, t, peak, dur, attack, release); g.connect(d); return g; });
      notes.forEach((m) => detunes.forEach((c, i) => {
        const o = osc("sawtooth", mtof(m), c); o.connect(gs[i % gs.length]); o.start(t); o.stop(t + dur + 0.03);
      }));
    };

    let leadPrev = null;   // the lead's last note, for the glide into the next
    const V = {
      click(t, accent) { play(B.tick, clickBus, t, accent ? 1.6 : 1, accent ? 1.23 : 1); },   // a very quiet optional tick
      kick(t, big) { play(big ? B.kickBig : B.kick, drumBus, t, 1); },
      clap(t, v) { play(B.clap, clapBus, t, v); },
      openHat(t, v) { play(B.openHat, hatBus, t, v); },
      shaker(t, v) { play(B.shaker, shakerBus, t, v); },
      snare(dest, t, v, pitch) { play(B.snare, dest, t, v, 1 + 0.5 * pitch); },   // build-up roll and drop snare
      tamb(dest, t, v) { play(B.tamb, dest, t, v); },
      crash(dest, t, v) { play(B.crash, dest, t, v); },
      bass(t, m, dur, v) {
        const f = mtof(m), x = osc("sawtooth", f), y = osc("square", f, -10), g = ctx.createGain();
        hold(g, t, 0.13 * v, dur, 0.003, 0.025);
        x.connect(g); y.connect(g); g.connect(bassLP);
        x.start(t); y.start(t); x.stop(t + dur + 0.02); y.stop(t + dur + 0.02);
      },
      sub(t, m, dur) {   // sub bass under the rolling bass: the three 16ths after each kick, so the kick stays clean
        const x = osc("sine", mtof(m - 12)), g = ctx.createGain();
        hold(g, t, 0.28, dur, 0.006, 0.02);
        x.connect(g); g.connect(out(DROP, 1)); x.start(t); x.stop(t + dur + 0.02);
      },
      chords(t, notes, dur, wide) {   // supersaw chord, 4 voices per note (6 in the drop, spread wide)
        if (wide) stack(chordWide, t, notes, [-24, -13, -5, 5, 13, 24], dur, 0.06, 0.006, 0.05);
        else stack(chordMid, t, notes, [-15, -5, 5, 15], dur, 0.055, 0.01, 0.05);
      },
      pluck(t, m, v, side) {
        const x = osc("sawtooth", mtof(m)), g = ctx.createGain(), len = Math.min(0.3, spb * 0.6);
        env(g, t, 0.7 * v, len, 0.003);
        x.connect(g); g.connect(arpLP[side]); x.start(t); x.stop(t + len + 0.03);
      },
      lead(t, m, dur, v) {
        // Festival pluck-lead: 5 detuned saws + a soft square an octave down, through a per-note low-pass whose
        // envelope snaps open and settles (the "pluck"), a short glide from the previous note, no vibrato wobble.
        const f = mtof(m), g = ctx.createGain(), lp = ctx.createBiquadFilter(), sg = gainNode(0.22);
        const from = leadPrev && t - leadPrev.end < 0.08 ? mtof(leadPrev.m) : f;   // legato: glide in from the last note
        leadPrev = { m, end: t + dur };
        lp.type = "lowpass"; lp.Q.value = 2.2;
        lp.frequency.setValueAtTime(1400, t);
        lp.frequency.exponentialRampToValueAtTime(7800, t + 0.006);
        lp.frequency.exponentialRampToValueAtTime(3000, t + Math.min(0.28, dur * 0.9));
        hold(g, t, 0.1 * v, dur + 0.03, 0.004, 0.07);
        const oscs = [-14, -7, 0, 7, 14].map((c) => {
          const o = osc("sawtooth", f, c);
          if (from !== f) { o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03); }
          o.connect(lp); return o;
        });
        const s = osc("square", f / 2); s.connect(sg); sg.connect(lp);
        lp.connect(g); g.connect(leadLP);
        const end = t + dur + 0.12;
        oscs.concat([s]).forEach((n) => { n.start(t); n.stop(end); });
      },
      bigLead(t, m, dur) {   // the drop: wide supersaw on the hook, plus an octave below
        stack(dropWide, t, [m], [-28, -14, 0, 14, 28], dur + 0.05, 0.075, 0.004, 0.05);
        stack(dropWide, t, [m - 12], [-10, 10], dur + 0.05, 0.06, 0.004, 0.05);
      },
      chop(t, m, dur, vowel) {   // vocal chop: two saws with a little pitch scoop into a shared formant bank
        const f = mtof(m), a = osc("sawtooth", f), b = osc("sawtooth", f, 9), g = ctx.createGain();
        [a, b].forEach((o) => { o.frequency.setValueAtTime(f * 0.94, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03); o.connect(g); });
        hold(g, t, 0.26, dur, 0.008, 0.03);
        g.connect(formant[vowel]);
        a.start(t); b.start(t); a.stop(t + dur + 0.02); b.stop(t + dur + 0.02);
      },
      hey(t, v) {   // crowd shout: breathy "h", then "eh" gliding to "ee", pitch falling (every other bar: own filters)
        const dest = out(4), src = gainNode(1), g = ctx.createGain(), len = 0.27;
        play(B.breath, dest, t, v);
        const oscs = [57, 61, 64].map((m, i) => {
          const o = osc("sawtooth", mtof(m), i * 7 - 7);
          o.frequency.setValueAtTime(mtof(m + 1), t); o.frequency.exponentialRampToValueAtTime(mtof(m - 2), t + len);
          o.connect(src); return o;
        });
        const n = noise(), ng = gainNode(0.25); n.connect(ng); ng.connect(src);
        VOWELS.e.forEach(([hz, lvl], k) => {
          const bp = filter("bandpass", hz, [6, 9, 12][k]), bg = gainNode(lvl * 2.2);
          bp.frequency.setValueAtTime(hz, t + 0.06); bp.frequency.linearRampToValueAtTime(VOWELS.i[k][0], t + 0.2);
          src.connect(bp); bp.connect(bg); bg.connect(g);
        });
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.4 * v, t + 0.035);
        g.gain.setValueAtTime(0.4 * v, t + 0.15); g.gain.linearRampToValueAtTime(0, t + len);
        g.connect(dest);
        oscs.concat([n]).forEach((o) => { o.start(t); o.stop(t + len + 0.02); });
      },
      impact(t, down) {   // boom + thump + crash (+ a falling whoosh after a hit)
        play(B.boom, fxBus, t, 1);
        play(B.crash, fxBus, t, 1.3);
        if (down) play(B.down, fxBus, t, 1);
      },
    };

    // ---------- build-up (persistent while running: noise riser + rising synth; levels follow setTension) ----------
    let build = null;
    function ensureBuild() {
      if (build) return;
      const t = now(), src = noise(), bp = filter("bandpass", 250, 1.3), rg = gainNode(0);
      src.connect(bp); bp.connect(rg); rg.connect(buildBus);
      const lp = filter("lowpass", 2600, 0.7), sg = gainNode(0);
      const oscs = [-14, 14].map((c) => { const o = osc("sawtooth", mtof(57), c); o.connect(lp); return o; });
      lp.connect(sg); sg.connect(buildBus);
      src.start(t); oscs.forEach((o) => o.start(t));
      build = { src, bp, rg, sg, oscs };
    }
    function stopBuild(t) {
      if (!build) return;
      const b = build; build = null;
      [b.rg, b.sg].forEach((g) => { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.03); });
      try { b.src.stop(t + 0.3); b.oscs.forEach((o) => o.stop(t + 0.3)); } catch (e) { /* already stopped */ }
    }
    function applyBuild(x, t, tau) {   // smooth: every parameter glides with setTargetAtTime
      musicHP.frequency.setTargetAtTime(20 + 330 * x * x, t, tau);
      if (!build) return;
      build.rg.gain.setTargetAtTime(0.2 * x * x, t, tau);
      build.bp.frequency.setTargetAtTime(250 * Math.pow(2, 5.1 * x), t, tau);
      build.sg.gain.setTargetAtTime(0.03 * x * x * x, t, tau);
      build.oscs.forEach((o) => o.frequency.setTargetAtTime(mtof(57 + 24 * x), t, tau));
    }
    function cutBuild(t) {   // the riser stops dead (pre-drop gap or the drop itself)
      if (!build) return;
      build.rg.gain.setTargetAtTime(0, t, 0.006);
      build.sg.gain.setTargetAtTime(0, t, 0.006);
    }

    // ---------- state ----------
    let spb = 0.5;                 // seconds per beat (current segment)
    let pendingSpb = null;         // a tempo change waiting for the next bar line
    let segs = [];                 // tempo segments: { fromStep, fromTime, spb }, newest last
    let nextStep = 0;              // next 16th-note step to schedule (0 = beat 0)
    let target = 0, active = 0;    // layers asked for / layers currently scheduled
    let click = false, drums = true, running = false, timer = null, manual = false, solo = -1;
    let tension = 0;               // 0..1, from setTension
    let holdUntil = 0;             // build-up automation is pre-scheduled until then (drop): setTension waits
    let gapFrom = -1, gapTo = -1;  // the pre-drop silence
    let phraseBar = 0;             // bar where the chord loop / hook restarted (each new layer starts a phrase)
    let dropBar = 0;

    const seg = () => segs[segs.length - 1];
    const stepTime = (s) => { const g = seg(); return g.fromTime + ((s - g.fromStep) / 4) * g.spb; };
    const layerOn = (i) => i < active && (solo === -1 || solo === i);
    const drumsOn = () => drums && (solo === -1 || solo === "drums");
    const buildOn = () => solo === -1 || solo === "build";
    const rollOn = () => solo === -1 || solo === "roll";
    const armed = () => running && target === N && active < N;   // the drop is on its way to the next bar line
    const clampBeat = (s) => Math.min(1.2, Math.max(0.25, s));

    function fadeLayer(i, to, from, at) {
      gates[i].forEach((g) => {
        g.gain.cancelScheduledValues(from);
        g.gain.setValueAtTime(g.gain.value, from);
        g.gain.linearRampToValueAtTime(to, at);
      });
    }

    function barLine(t, bar) {   // called as the scheduler reaches each bar line: tempo and layer changes land here
      if (pendingSpb != null) {
        spb = pendingSpb; pendingSpb = null;
        segs.push({ fromStep: nextStep, fromTime: t, spb });
        if (segs.length > 4) segs.shift();
      }
      delay.delayTime.setValueAtTime(spb * 0.75, t);   // dotted 8th
      if (target > active) {
        const from = Math.max(now(), t - 0.05), to = Math.max(from, t) + 0.015;
        for (let i = active; i < target; i++) {
          gates[i].forEach((g) => {
            g.gain.cancelScheduledValues(from); g.gain.setValueAtTime(0, from); g.gain.linearRampToValueAtTime(LEVEL[LAYERS[i]], to);
          });
        }
        if (target === N) {   // THE DROP: impact, the build-up stops dead, the high-pass opens
          dropBar = bar;
          holdUntil = t + 0.05;
          cutBuild(t);
          musicHP.frequency.setTargetAtTime(20, t, 0.004);
          mix.gain.setTargetAtTime(MIX * DROP_BOOST, t, 0.01);
          V.impact(t, false);
        }
        active = target;
        phraseBar = bar;
      }
    }

    function playStep(step, t) {
      const sib = step % 16, bar = Math.floor(step / 16), pb = bar - phraseBar, ch = PROG[pb % 4], s16 = spb / 4, barLen = spb * 4;
      const beatNow = sib % 4 === 0, drop = layerOn(DROP);
      // Pre-drop gap: the drop is waiting for the next bar line and there is a whole beat left: silence that beat.
      if (sib === 12 && armed() && gapTo < t) {
        gapFrom = t; gapTo = t + spb;
        gap.gain.cancelScheduledValues(t); gap.gain.setValueAtTime(1, t); gap.gain.linearRampToValueAtTime(0, t + 0.012);
        gap.gain.setValueAtTime(0, gapTo - 0.006); gap.gain.linearRampToValueAtTime(1, gapTo);
        cutBuild(t);
        holdUntil = gapTo + 0.05;
      }
      const inGap = t >= gapFrom - 1e-6 && t < gapTo - 1e-6;
      if (beatNow) {
        const b = step / 4;
        if (click) V.click(t, sib === 0);
        // side-chain pump on every kick
        pumpHeavy.gain.setTargetAtTime(0.15, t, 0.004); pumpHeavy.gain.setTargetAtTime(1, t + 0.03, spb * 0.13);
        pumpLight.gain.setTargetAtTime(0.55, t, 0.004); pumpLight.gain.setTargetAtTime(1, t + 0.03, spb * 0.12);
        if (typeof api.onBeat === "function") { try { api.onBeat(b, t); } catch (e) { console.error(e); } }
      }
      if (inGap) return;

      if (drumsOn()) {
        if (beatNow) V.kick(t, drop);
        if (sib === 4 || sib === 12) V.clap(t, 1);
        if (sib % 4 === 2) V.openHat(t, 1);
        else V.shaker(t, sib % 4 === 0 ? 0.45 : sib % 4 === 3 ? 1 : 0.7);
        if (pb % 4 === 3 && sib === 14) V.clap(t, 0.55);   // little pickup at the end of each phrase
        if (sib === 0 && pb % 8 === 0 && active >= 2 && !drop) V.crash(drumBus, t, 0.6);
      }
      // build-up snare roll: quarters -> 8ths -> 16ths as the tension rises (full 16ths while the drop is armed)
      const x = armed() ? 1 : tension;
      if (x >= 0.12 && rollOn()) {
        const every = x < 0.45 ? 4 : x < 0.75 ? 2 : 1;
        if (sib % every === 0) V.snare(buildBus, t, (0.25 + 0.75 * x) * (0.85 + 0.15 * (sib / 16)), x);
      }
      if (layerOn(0) && sib % 4 !== 0) {   // rolling bass: the three 16ths after each kick, octave pop on the off-beat
        const pop = sib % 4 === 2;
        V.bass(t, ch.root + (pop ? 12 : 0), sib % 4 === 3 ? Math.min(0.045, s16 * 0.45) : s16 * 0.85, pop ? 1 : sib % 4 === 3 ? 0.7 : 0.75);
      }
      if (layerOn(1) && sib === 0) V.chords(t, ch.pad, barLen, drop);
      if (layerOn(2)) V.pluck(t, ch.arp[ARP[sib]], sib % 4 === 0 ? 1 : sib % 2 ? 0.7 : 0.85, sib % 2);
      if (layerOn(3) || drop) {
        HOOK[pb % 8].forEach(([s, m, len]) => {
          if (s !== sib) return;
          if (layerOn(3)) V.lead(t, m, len * s16 * 0.92, 1);
          if (drop) V.bigLead(t, m, len * s16 * 0.92);
        });
      }
      if (layerOn(4)) {
        const odd = pb % 2 === 1;
        CHOPS[odd ? 1 : 0].forEach(([s, vowel, k, len]) => { if (s === sib) V.chop(t, ch.vox[k], len * s16 * 0.85, vowel); });
        if (odd && sib === 12) V.hey(t, 1);
      }
      if (drop) {
        const db = bar - dropBar;
        if (sib % 4 === 1) V.sub(t, ch.root, s16 * 2.2);
        if (sib === 4 || sib === 12) V.snare(out(DROP, 2), t, 0.8, 0.3);
        if (sib % 2 === 1) V.tamb(out(DROP, 2), t, sib % 4 === 3 ? 1 : 0.6);
        if (sib === 0 && db % 4 === 0) V.crash(out(DROP, 2), t, db % 8 === 0 ? 1.2 : 0.9);
      }
    }

    function scheduleUntil(limit) {
      if (!segs.length) return;
      // Fell far behind (tab frozen, laptop asleep)? Jump ahead by whole bars so the grid stays continuous.
      const late = now() - stepTime(nextStep);
      if (late > 1) {
        const barSec = seg().spb * 4;
        nextStep += Math.floor(late / barSec) * 16;
      }
      let guard = 0;
      for (;;) {
        let t = stepTime(nextStep);
        if (t >= limit || ++guard > 4096) break;
        if (nextStep % 16 === 0) { barLine(t, nextStep / 16); t = stepTime(nextStep); }
        if (manual || t >= now() - 0.03) playStep(nextStep, t);   // skip notes that are already late
        nextStep++;
      }
    }

    function tick() {
      if (!running) return;
      const hidden = typeof document !== "undefined" && document.hidden;
      try { scheduleUntil(now() + (hidden ? 1.5 : 0.12)); } catch (e) { console.error("DemoBeat scheduler", e); }
    }

    const api = {
      onBeat: null,
      get running() { return running; },
      start(when, opts) {
        if (timer) { clearInterval(timer); timer = null; }
        const t0 = Math.max(Number.isFinite(when) ? when : now(), now());
        if (pendingSpb != null) { spb = pendingSpb; pendingSpb = null; }
        segs = [{ fromStep: 0, fromTime: t0, spb }];
        nextStep = 0; active = 0; running = true; phraseBar = 0; dropBar = 0;
        gapFrom = gapTo = -1; holdUntil = 0;
        manual = !!(opts && opts.timer === false);
        const n = now();
        gates.forEach((gs) => gs.forEach((g) => { g.gain.cancelScheduledValues(n); g.gain.setValueAtTime(0, n); }));
        [gap, pumpHeavy, pumpLight].forEach((g) => { g.gain.cancelScheduledValues(n); g.gain.setValueAtTime(1, n); });
        master.gain.cancelScheduledValues(n); master.gain.setValueAtTime(master.gain.value, n); master.gain.linearRampToValueAtTime(1, n + 0.03);
        mix.gain.cancelScheduledValues(n); mix.gain.setValueAtTime(MIX, n);
        clickBus.gain.cancelScheduledValues(n); clickBus.gain.setValueAtTime(click ? 1 : 0, n);
        drumBus.gain.cancelScheduledValues(n); drumBus.gain.setValueAtTime(drums ? 1 : 0, n);
        if (buildOn()) ensureBuild();
        musicHP.frequency.cancelScheduledValues(n); musicHP.frequency.setValueAtTime(20, n);
        applyBuild(tension, n, 0.05);
        if (!manual) { timer = setInterval(tick, 25); tick(); }
      },
      stop() {
        running = false;
        if (timer) { clearInterval(timer); timer = null; }
        const n = now();
        master.gain.cancelScheduledValues(n); master.gain.setValueAtTime(master.gain.value, n); master.gain.linearRampToValueAtTime(0, n + 0.25);
        stopBuild(n);
        active = 0;
      },
      setBeat(sec) {
        sec = Number(sec);
        if (!Number.isFinite(sec)) return;
        sec = clampBeat(sec);
        if (!running) { spb = sec; pendingSpb = null; return; }
        pendingSpb = Math.abs(sec - spb) < 1e-9 ? null : sec;
      },
      setLayers(n) {
        n = Math.max(0, Math.min(N, Math.round(Number(n)) || 0));
        target = n;
        const t = now();
        if (n < active) {   // removing layers: fade out now
          for (let i = n; i < active; i++) fadeLayer(i, 0, t, t + 0.15);
          if (active === N) mix.gain.setTargetAtTime(MIX, t, 0.05);
          active = n;
        }
        if (armed()) applyBuild(1, t, 0.25);       // the drop is coming: full build-up into the bar line
        else if (t >= holdUntil) applyBuild(tension, t, 0.1);
      },
      get layers() { return target; },
      // How close the room is to the next unlock, 0..1 (call it often, e.g. 10 times a second). Drives the build-up.
      setTension(x) {
        x = Number(x);
        if (!Number.isFinite(x)) return;
        tension = Math.max(0, Math.min(1, x));
        if (!running || armed() || now() < holdUntil) return;
        applyBuild(tension, now(), 0.1);
      },
      get tension() { return tension; },
      setClick(on) {
        click = !!on;
        const t = now();
        clickBus.gain.cancelScheduledValues(t); clickBus.gain.setValueAtTime(clickBus.gain.value, t);
        clickBus.gain.linearRampToValueAtTime(click ? 1 : 0, t + 0.05);
      },
      // Drums on (default) / off. Turn them off when the beat only keeps time under a real song.
      setDrums(on) {
        drums = on !== false;
        const t = now();
        drumBus.gain.cancelScheduledValues(t); drumBus.gain.setValueAtTime(drumBus.gain.value, t);
        drumBus.gain.linearRampToValueAtTime(drums ? 1 : 0, t + 0.05);
      },
      // A layer unlocked: impact (boom + crash + falling whoosh) and the build-up drops away.
      // If the drop is on its way, the impact waits for it: build-up, one beat of silence, then everything.
      hit() {
        const t = now() + 0.01;
        tension = 0;
        if (armed()) { applyBuild(1, now(), 0.25); return; }
        if (!running) { master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(1, t); }
        V.impact(t, true);
        if (t >= holdUntil) applyBuild(0, t, 0.03);
      },
      grid(at) {   // { t0, beat }: beat k is at t0 + k*beat, for the tempo in force at time `at` (default: now)
        if (!segs.length) return { t0: now(), beat: pendingSpb != null ? pendingSpb : spb };
        const time = Number.isFinite(at) ? at : now();
        let g = segs[0];
        for (const s of segs) if (s.fromTime <= time + 1e-9) g = s;
        return { t0: g.fromTime - (g.fromStep / 4) * g.spb, beat: g.spb };
      },
      destroy() { api.stop(); try { master.disconnect(); } catch (e) { /* already gone */ } },
      // ---- test hooks ----
      _scheduleUntil(time) { scheduleUntil(time); },   // drive the scheduler by hand (OfflineAudioContext tests)
      // only one part: a layer index, "drums", "build" (riser + rising synth) or "roll"; anything else = all
      set _solo(i) { solo = Number.isInteger(i) || i === "drums" || i === "build" || i === "roll" ? i : -1; },
    };
    return api;
  }

  root.DemoBeat = { LAYERS, NAMES, create };
})(typeof window !== "undefined" ? window : globalThis);
