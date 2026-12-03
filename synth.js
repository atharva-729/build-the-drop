// Build the Drop: the built-in demo beat. A layered dance loop made entirely with Web Audio (no audio files).
// A minor, 4/4, a 4-bar loop Am - F - C - G. Layers unlock one by one: drums, bass, chords, synth, melody, vocals.
// Every note is scheduled on an exact AudioContext time by a lookahead scheduler, so the beat stays tight even when
// the main thread is busy. Usage:
//   const beat = DemoBeat.create(ctx, ctx.destination);
//   beat.start(ctx.currentTime + 0.1); beat.setLayers(2); beat.hit(); beat.grid(); beat.stop();
(function (root) {
  "use strict";
  const LAYERS = ["drums", "bass", "chords", "synth", "melody", "vocals"];
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // One chord per bar. root: bass note; pad: the held chord; arp: chord tones for the 16th-note arpeggio.
  const PROG = [
    { name: "Am", root: 45, pad: [57, 60, 64], arp: [64, 69, 72, 76, 81] },
    { name: "F", root: 41, pad: [57, 60, 65], arp: [65, 69, 72, 77, 81] },
    { name: "C", root: 48, pad: [55, 60, 64], arp: [64, 67, 72, 76, 79] },
    { name: "G", root: 43, pad: [55, 59, 62], arp: [62, 67, 71, 74, 79] },
  ];
  const ARP = [0, 2, 1, 3, 2, 4, 3, 1, 0, 2, 1, 3, 2, 4, 3, 4];   // index into chord.arp, per 16th
  // The lead hook: per bar, [16th step, midi note, length in 16ths].
  const HOOK = [
    [[0, 76, 3], [3, 76, 1], [4, 74, 2], [6, 72, 2], [8, 74, 2], [10, 72, 2], [12, 69, 4]],
    [[0, 72, 3], [3, 72, 1], [4, 69, 2], [6, 72, 2], [8, 77, 4], [12, 76, 4]],
    [[0, 76, 3], [3, 76, 1], [4, 74, 2], [6, 72, 2], [8, 74, 2], [10, 76, 2], [12, 79, 4]],
    [[0, 79, 2], [2, 81, 2], [4, 79, 2], [6, 76, 2], [8, 74, 6]],
  ];
  // The choir counter-line: two half notes per bar, each gliding from one vowel to another.
  const CHOIR = [
    [[0, 64, "a", "o"], [8, 60, "o", "u"]],
    [[0, 65, "a", "e"], [8, 69, "o", "a"]],
    [[0, 67, "a", "o"], [8, 64, "e", "a"]],
    [[0, 62, "o", "a"], [8, 59, "a", "u"]],
  ];
  // Vowel formants: [frequency Hz, relative gain] x 3.
  const VOWELS = {
    a: [[800, 1], [1150, 0.5], [2900, 0.18]],
    e: [[400, 1], [1700, 0.35], [2600, 0.15]],
    o: [[450, 1], [800, 0.45], [2830, 0.1]],
    u: [[325, 1], [700, 0.25], [2530, 0.06]],
  };
  // Per-layer output level and reverb / delay send amounts.
  const LEVEL = { drums: 1, bass: 0.9, chords: 0.8, synth: 0.9, melody: 1.15, vocals: 1 };
  const REVERB = { drums: 0.04, bass: 0, chords: 0.25, synth: 0.15, melody: 0.2, vocals: 0.45 };
  const DELAY = { drums: 0, bass: 0, chords: 0, synth: 0.25, melody: 0.3, vocals: 0 };

  function create(ctx, destination) {
    const now = () => ctx.currentTime;
    const gainNode = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };

    // ---------- master chain: mix -> compressor -> trim -> soft clipper -> fade -> destination ----------
    const mix = gainNode(0.5);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8; comp.knee.value = 6; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.15;
    const trim = gainNode(0.75);   // x1.5 makeup; the clipper's curve covers input -2..2, mapped onto -1..1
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
      const len = Math.floor(ctx.sampleRate * 2.2), b = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      }
      return b;
    })();
    const reverbOut = gainNode(0.5);
    reverb.connect(reverbOut); reverbOut.connect(mix);
    const delay = ctx.createDelay(2), delayFb = gainNode(0.3), delayLp = ctx.createBiquadFilter(), delayOut = gainNode(0.6);
    delayLp.type = "lowpass"; delayLp.frequency.value = 2800;
    delay.connect(delayLp); delayLp.connect(delayFb); delayFb.connect(delay); delayLp.connect(delayOut); delayOut.connect(mix);

    // ---------- buses: one per layer (its fade), plus click and one-shot effects ----------
    const buses = LAYERS.map((name) => {
      const g = gainNode(0);
      let out = g;
      if (name === "chords") { const pump = gainNode(1); g.connect(pump); out = pump; g.pump = pump; }   // side-chain "pump"
      out.connect(mix);
      if (REVERB[name]) { const s = gainNode(REVERB[name]); out.connect(s); s.connect(reverb); }
      if (DELAY[name]) { const s = gainNode(DELAY[name]); out.connect(s); s.connect(delay); }
      return g;
    });
    const clickBus = gainNode(1); clickBus.connect(mix);
    const fxBus = gainNode(1); fxBus.connect(mix);
    const fxSend = gainNode(0.3); fxBus.connect(fxSend); fxSend.connect(reverb);
    const panner = (p) => {
      if (!ctx.createStereoPanner) return null;
      const n = ctx.createStereoPanner(); n.pan.value = p; return n;
    };

    // ---------- voices (every source is stopped after its note, so nothing piles up) ----------
    let noiseBuf = null;
    const noise = () => {
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s;
    };
    const env = (g, t, peak, decay, attack = 0.002) => {   // percussive envelope
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    };
    const hold = (g, t, peak, dur, attack, release) => {   // sustained envelope: attack, hold, release
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
      g.gain.linearRampToValueAtTime(0, t + dur);
    };
    const burst = (out, t, type, freq, q, dur, peak) => {
      const s = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      env(g, t, peak, dur); s.connect(f); f.connect(g); g.connect(out);
      s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
    };
    const sweepTone = (out, t, type, f0, f1, sweep, dur, peak) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
      env(g, t, peak, dur); o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.02);
    };

    const V = {
      click(t, accent) {   // woodblock-like tick
        sweepTone(clickBus, t, "triangle", accent ? 2100 : 1700, accent ? 1900 : 1550, 0.02, 0.045, accent ? 0.22 : 0.13);
        burst(clickBus, t, "bandpass", accent ? 3200 : 2600, 4, 0.02, accent ? 0.12 : 0.07);
      },
      kick(o, t, v) {
        sweepTone(o, t, "sine", 150, 46, 0.11, 0.42, 0.7 * v);
        burst(o, t, "highpass", 2500, 0.7, 0.012, 0.25 * v);
      },
      clap(o, t, v) {
        [0, 0.011, 0.022].forEach((d) => burst(o, t + d, "bandpass", 1250, 1.3, 0.028, 0.55 * v));
        burst(o, t + 0.03, "bandpass", 1300, 1.1, 0.22, 0.4 * v);
        sweepTone(o, t, "triangle", 210, 160, 0.08, 0.1, 0.25 * v);
      },
      hat(o, t, v, open) { burst(o, t, "highpass", open ? 7000 : 8500, 0.8, open ? 0.28 : 0.045, (open ? 0.22 : 0.26) * v); },
      crash(o, t, v) { burst(o, t, "highpass", 5000, 0.5, 1.4, 0.3 * v); },
      bass(o, t, m, dur, v) {
        const f = mtof(m), x = ctx.createOscillator(), y = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
        x.type = "sawtooth"; y.type = "square"; x.frequency.value = f; y.frequency.value = f; y.detune.value = 7;
        lp.type = "lowpass"; lp.Q.value = 5;
        lp.frequency.setValueAtTime(1600, t); lp.frequency.exponentialRampToValueAtTime(320, t + dur);
        hold(g, t, 0.08 * v, dur, 0.004, 0.03);
        x.connect(lp); y.connect(lp); lp.connect(g); g.connect(o);
        x.start(t); y.start(t); x.stop(t + dur + 0.02); y.stop(t + dur + 0.02);
      },
      pad(o, t, notes, dur, v) {
        const lp = ctx.createBiquadFilter(), g = ctx.createGain(), oscs = [];
        lp.type = "lowpass"; lp.Q.value = 0.8;
        lp.frequency.setValueAtTime(900, t); lp.frequency.linearRampToValueAtTime(1800, t + dur * 0.6);
        hold(g, t, 0.05 * v, dur + 0.15, 0.08, 0.3);
        notes.forEach((m) => [-9, 9].forEach((cents) => {
          const x = ctx.createOscillator(); x.type = "sawtooth"; x.frequency.value = mtof(m); x.detune.value = cents;
          x.connect(lp); oscs.push(x);
        }));
        lp.connect(g); g.connect(o);
        oscs.forEach((x) => { x.start(t); x.stop(t + dur + 0.2); });
      },
      pluck(o, t, m, v, pan) {
        const x = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain(), p = panner(pan);
        x.type = "sawtooth"; x.frequency.value = mtof(m);
        lp.type = "lowpass"; lp.Q.value = 3;
        lp.frequency.setValueAtTime(4200, t); lp.frequency.exponentialRampToValueAtTime(600, t + 0.14);
        env(g, t, 0.22 * v, 0.2, 0.003);
        x.connect(lp); lp.connect(g);
        if (p) { g.connect(p); p.connect(o); } else g.connect(o);
        x.start(t); x.stop(t + 0.23);
      },
      lead(o, t, m, dur, v) {
        const f = mtof(m), x = ctx.createOscillator(), y = ctx.createOscillator(), lfo = ctx.createOscillator();
        const depth = ctx.createGain(), yg = gainNode(0.5), lp = ctx.createBiquadFilter(), g = ctx.createGain();
        x.type = "sawtooth"; y.type = "square"; x.frequency.value = f; y.frequency.value = f; y.detune.value = 6;
        lfo.frequency.value = 5.5; depth.gain.setValueAtTime(0, t); depth.gain.linearRampToValueAtTime(14, t + Math.min(0.25, dur));
        lfo.connect(depth); depth.connect(x.detune); depth.connect(y.detune);
        lp.type = "lowpass"; lp.Q.value = 2;
        lp.frequency.setValueAtTime(5000, t); lp.frequency.exponentialRampToValueAtTime(2600, t + 0.12);
        hold(g, t, 0.08 * v, dur + 0.06, 0.008, 0.06);
        x.connect(lp); y.connect(yg); yg.connect(lp); lp.connect(g); g.connect(o);
        const end = t + dur + 0.1;
        [x, y, lfo].forEach((n) => { n.start(t); n.stop(end); });
      },
      choir(o, t, m, dur, v1, v2) {   // saws through three formant band-passes, gliding from vowel v1 to v2
        const f = mtof(m), src = gainNode(1), out = ctx.createGain(), lfo = ctx.createOscillator(), depth = gainNode(10), oscs = [];
        lfo.frequency.value = 4.8; lfo.connect(depth);
        [-11, 0, 11].forEach((cents, i) => {
          const x = ctx.createOscillator(); x.type = "sawtooth"; x.frequency.value = i === 1 ? f / 2 : f; x.detune.value = cents;
          depth.connect(x.detune); x.connect(src); oscs.push(x);
        });
        const A = VOWELS[v1], B = VOWELS[v2];
        for (let k = 0; k < 3; k++) {
          const bp = ctx.createBiquadFilter(), bg = ctx.createGain();
          bp.type = "bandpass"; bp.Q.value = [9, 12, 20][k];
          bp.frequency.setValueAtTime(A[k][0], t); bp.frequency.setValueAtTime(A[k][0], t + dur * 0.35);
          bp.frequency.linearRampToValueAtTime(B[k][0], t + dur * 0.75);
          bg.gain.setValueAtTime(A[k][1], t); bg.gain.setValueAtTime(A[k][1], t + dur * 0.35);
          bg.gain.linearRampToValueAtTime(B[k][1], t + dur * 0.75);
          src.connect(bp); bp.connect(bg); bg.connect(out);
        }
        hold(out, t, 0.3, dur + 0.1, 0.18, 0.3);
        out.connect(o);
        const end = t + dur + 0.15;
        oscs.concat([lfo]).forEach((n) => { n.start(t); n.stop(end); });
      },
    };

    // ---------- state ----------
    let spb = 0.5;                 // seconds per beat (current segment)
    let pendingSpb = null;         // a tempo change waiting for the next bar line
    let segs = [];                 // tempo segments: { fromStep, fromTime, spb }, newest last
    let nextStep = 0;              // next 16th-note step to schedule (0 = beat 0)
    let target = 0, active = 0;    // layers asked for / layers currently scheduled
    let click = true, running = false, timer = null, manual = false, solo = -1;

    const seg = () => segs[segs.length - 1];
    const stepTime = (s) => { const g = seg(); return g.fromTime + ((s - g.fromStep) / 4) * g.spb; };
    const layerOn = (i) => i < active && (solo < 0 || solo === i);
    const clampBeat = (s) => Math.min(1.2, Math.max(0.25, s));

    function barLine(t) {   // called as the scheduler reaches each bar line: tempo and layer changes land here
      if (pendingSpb != null) {
        spb = pendingSpb; pendingSpb = null;
        segs.push({ fromStep: nextStep, fromTime: t, spb });
        if (segs.length > 4) segs.shift();
      }
      delay.delayTime.setValueAtTime(spb * 0.75, t);   // dotted 8th
      if (target > active) {
        const from = Math.max(now(), t - 0.05), to = Math.max(from, t) + 0.02;
        for (let i = active; i < target; i++) {
          buses[i].gain.cancelScheduledValues(from);
          buses[i].gain.setValueAtTime(0, from);
          buses[i].gain.linearRampToValueAtTime(LEVEL[LAYERS[i]], to);
        }
        active = target;
      }
    }

    function playStep(step, t) {
      const sib = step % 16, bar = Math.floor(step / 16), ch = PROG[bar % 4], s16 = spb / 4, barLen = spb * 4;
      if (sib % 4 === 0) {   // a beat
        const b = step / 4;
        if (click) V.click(t, sib === 0);
        if (layerOn(0) && layerOn(2)) {   // pads duck under the kick
          const p = buses[2].pump.gain; p.setValueAtTime(0.45, t); p.linearRampToValueAtTime(1, t + spb * 0.6);
        }
        if (typeof api.onBeat === "function") { try { api.onBeat(b, t); } catch (e) { console.error(e); } }
      }
      if (layerOn(0)) {   // drums
        const o = buses[0];
        if (sib % 4 === 0) V.kick(o, t, 1);
        if (sib === 4 || sib === 12) V.clap(o, t, 1);
        if (sib % 2 === 0) V.hat(o, t, sib % 4 === 2 ? 1 : 0.55, sib === 14);
        if (sib === 0 && bar % 4 === 0 && active >= 5) V.crash(o, t, 1);
      }
      if (layerOn(1) && sib % 2 === 0) {   // bass: 8ths on the root, octave pops on the off-beats
        const pop = sib % 4 === 2;
        V.bass(buses[1], t, ch.root + (pop ? 12 : 0), s16 * 1.7, pop ? 0.85 : 1);
      }
      if (layerOn(2) && sib === 0) V.pad(buses[2], t, ch.pad, barLen, 1);
      if (layerOn(3)) V.pluck(buses[3], t, ch.arp[ARP[sib]], sib % 4 === 0 ? 1 : 0.75, sib % 2 ? 0.35 : -0.35);
      if (layerOn(4)) HOOK[bar % 4].forEach(([s, m, len]) => { if (s === sib) V.lead(buses[4], t, m, len * s16 * 0.92, 1); });
      if (layerOn(5)) CHOIR[bar % 4].forEach(([s, m, a, b]) => { if (s === sib) V.choir(buses[5], t, m, 8 * s16, a, b); });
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
        if (nextStep % 16 === 0) { barLine(t); t = stepTime(nextStep); }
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
        nextStep = 0; active = 0; running = true;
        manual = !!(opts && opts.timer === false);
        const n = now();
        buses.forEach((b) => { b.gain.cancelScheduledValues(n); b.gain.setValueAtTime(0, n); });
        master.gain.cancelScheduledValues(n); master.gain.setValueAtTime(master.gain.value, n); master.gain.linearRampToValueAtTime(1, n + 0.03);
        clickBus.gain.cancelScheduledValues(n); clickBus.gain.setValueAtTime(click ? 1 : 0, n);
        if (!manual) { timer = setInterval(tick, 25); tick(); }
      },
      stop() {
        running = false;
        if (timer) { clearInterval(timer); timer = null; }
        const n = now();
        master.gain.cancelScheduledValues(n); master.gain.setValueAtTime(master.gain.value, n); master.gain.linearRampToValueAtTime(0, n + 0.25);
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
        n = Math.max(0, Math.min(LAYERS.length, Math.round(Number(n)) || 0));
        target = n;
        if (n < active) {   // removing layers: fade out now
          const t = now();
          for (let i = n; i < active; i++) {
            const g = buses[i].gain;
            g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.15);
          }
          active = n;
        }
      },
      get layers() { return target; },
      setClick(on) {
        click = !!on;
        const t = now();
        clickBus.gain.cancelScheduledValues(t); clickBus.gain.setValueAtTime(clickBus.gain.value, t);
        clickBus.gain.linearRampToValueAtTime(click ? 1 : 0, t + 0.05);
      },
      hit() {   // celebration: boom + crash + upward sweep
        const t = now() + 0.01;
        if (!running) { master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(1, t); }
        sweepTone(fxBus, t, "sine", 110, 30, 1.0, 1.6, 0.9);
        burst(fxBus, t, "lowpass", 300, 0.7, 0.12, 0.5);
        burst(fxBus, t, "highpass", 4500, 0.5, 1.8, 0.35);
        const s = noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();   // upward whoosh
        f.type = "bandpass"; f.Q.value = 2.5;
        f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(9000, t + 0.8);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.6); g.gain.linearRampToValueAtTime(0, t + 0.9);
        s.connect(f); f.connect(g); g.connect(fxBus); s.start(t); s.stop(t + 0.95);
        sweepTone(fxBus, t, "sawtooth", 220, 1760, 0.7, 0.8, 0.06);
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
      set _solo(i) { solo = Number.isInteger(i) ? i : -1; },
    };
    return api;
  }

  root.DemoBeat = { LAYERS, create };
})(typeof window !== "undefined" ? window : globalThis);
