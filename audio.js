// The stage's audio engine: one interface over three kinds of song.
//   demo   the built-in synthesised loop (synth.js). Its tempo follows the shake interval.
//   stems  a real song split into layer files (drums, bass, chords, synth, melody, vocals; any subset). They play
//          together, looping a section, and each unlock fades the next stem in. Once complete, the loop is released
//          and the song plays on to its end (put the loop before the drop and the drop arrives as the reward).
//   mix    one ordinary song file: each unlock opens a low-pass filter a step (muffled -> clear) and raises the volume.
// A soft click on the beat plays from the start so the room can find the pulse.
(function (root) {
  "use strict";
  const LAYERS = ["drums", "bass", "chords", "synth", "melody", "vocals"];
  const LAYER_NAMES = { drums: "Drums", bass: "Bass", chords: "Chords", synth: "Synth", melody: "Melody", vocals: "Vocals" };
  const MIX_CUTOFF = [320, 650, 1300, 2600, 5200, 10000, 20000];
  const MIX_GAIN = [0.45, 0.55, 0.65, 0.75, 0.85, 0.93, 1];

  // Music beat for a shake interval: the shake interval itself if it's a danceable beat, else halved/doubled.
  // the built-in beat names its own layers (it starts with drums already playing)
  const demoLayers = () => ((root.DemoBeat && root.DemoBeat.LAYERS) || LAYERS).slice();
  function musicBeatFor(shake) { let b = shake; while (b > 0.76) b /= 2; while (b < 0.34) b *= 2; return b; }

  function AudioEngine() {
    this.ctx = null; this.out = null; this.song = null; this.kind = "demo";
    this.beat = null;            // DemoBeat (also provides the click for real songs)
    this.layers = 0; this.state = "off";   // off | lobby | play | done
    this.shakeEvery = 0.5; this.musicBeat = 0.5;
    this.stems = null;           // { name: { buf, src, gain } }
    this.mix = null;             // { buf, src, filter, gain }
    this.start = 0;              // ctx time the song sources started
    this.layerList = demoLayers();
    this.clickOn = false; this.autoClick = true;
    this.error = null;
  }

  AudioEngine.prototype.init = async function () {
    if (this.ctx) { if (this.ctx.state !== "running") await this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: "interactive" });
    this.out = this.ctx.createGain(); this.out.gain.value = 0.9; this.out.connect(this.ctx.destination);
    if (this.ctx.state !== "running") await this.ctx.resume();
  };

  // Load a song from songs.js. Falls back to the demo if anything fails (and keeps the error to show).
  AudioEngine.prototype.load = async function (song, onProgress) {
    this.stopAll();
    this.song = song; this.error = null;
    this.kind = song.synth ? "demo" : (song.stems || song.layers) ? "stems" : "mix";
    this.defs = null;
    try {
      if (this.kind === "stems") {
        // layers: [{ name, file }] in unlock order (any names), or stems: { drums, bass, ... } (standard names)
        const defs = song.layers ? song.layers.map((l) => ({ key: l.name, name: l.name, file: l.file }))
          : LAYERS.filter((n) => song.stems[n]).map((n) => ({ key: n, name: LAYER_NAMES[n], file: song.stems[n] }));
        this.stems = {}; this.layerList = defs.map((d) => d.key);
        let k = 0;
        if (onProgress) onProgress(`loading ${defs.length} layers…`);
        const bufs = await Promise.all(defs.map((d) => this.fetchDecode(d.file).then((b) => { if (onProgress) onProgress(`loaded ${++k}/${defs.length} layers…`); return b; })));
        defs.forEach((d, i) => (this.stems[d.key] = { buf: bufs[i] }));
        this.defs = defs;
      } else if (this.kind === "mix") {
        this.layerList = LAYERS.slice();
        if (onProgress) onProgress("loading song…");
        this.mix = { buf: await this.fetchDecode(song.file) };
      } else this.layerList = demoLayers();
    } catch (e) {
      this.error = `Couldn't load "${song.title}": ${e.message}. Using the demo beat.`;
      this.kind = "demo"; this.layerList = demoLayers(); this.stems = null; this.mix = null; this.defs = null;
    }
    this.setShakeEvery(this.shakeEvery);
  };
  AudioEngine.prototype.fetchDecode = async function (url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const b = await r.arrayBuffer();
    return await new Promise((res, rej) => this.ctx.decodeAudioData(b, res, rej));
  };

  // For real songs the beat is the song's; the shake interval snaps to ½, 1, 2 or 4 beats nearest the slider.
  AudioEngine.prototype.setShakeEvery = function (sec) {
    this.shakeEvery = sec;
    if (this.kind === "demo") { this.musicBeat = musicBeatFor(sec); }
    else {
      const b = 60 / (this.song.bpm || 120); this.musicBeat = b;
      let best = b; for (const m of [0.5, 1, 2, 4]) if (Math.abs(b * m - sec) < Math.abs(best - sec)) best = b * m;
      this.shakeEvery = best;
    }
    if (this.beat) this.beat.setBeat(this.musicBeat);
    return this.shakeEvery;
  };

  // Lobby: the click alone, so people can practise. Starts the clock.
  AudioEngine.prototype.lobby = function () {
    if (!this.ctx) return;
    this.stopAll();
    this.beat = root.DemoBeat.create(this.ctx, this.out);
    this.beat.setBeat(this.musicBeat); this.beat.setClick(this.clickOn); this.beat.setLayers(0);
    this.beat.start(this.ctx.currentTime + 0.15);
    this.layers = 0; this.state = "lobby";
  };

  // Go: start the song (real songs start on the next bar line, in time with the click).
  AudioEngine.prototype.go = function () {
    if (!this.ctx) return;
    if (!this.beat) this.lobby();
    this.state = "play"; this.layers = 0;
    if (this.kind === "demo") { this.beat.setLayers(0); return; }
    const g = this.beat.grid(), now = this.ctx.currentTime, bar = 4 * g.beat;
    const k = Math.ceil((now + 0.2 - g.t0) / bar);
    const at = g.t0 + k * bar;                       // next bar line of the click
    if (this.kind === "stems") {
      const any = this.stems[this.layerList[0]].buf, L = this.loopRange(any.duration);
      for (const n of this.layerList) {
        const st = this.stems[n], src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
        src.buffer = st.buf; src.loop = true; src.loopStart = L.from; src.loopEnd = L.to;
        gain.gain.value = 0; src.connect(gain).connect(this.out);
        src.start(at, L.from); st.src = src; st.gain = gain;
      }
      this.loop = L;
    } else {
      const m = this.mix, L = this.loopRange(m.buf.duration);
      m.src = this.ctx.createBufferSource(); m.src.buffer = m.buf; m.src.loop = true; m.src.loopStart = L.from; m.src.loopEnd = L.to;
      m.filter = this.ctx.createBiquadFilter(); m.filter.type = "lowpass"; m.filter.frequency.value = MIX_CUTOFF[0]; m.filter.Q.value = 0.8;
      m.gain = this.ctx.createGain(); m.gain.gain.value = MIX_GAIN[0];
      m.src.connect(m.filter).connect(m.gain).connect(this.out);
      m.src.start(at, L.from); this.loop = L;
    }
    this.start = at;   // loopFrom must be a downbeat: then the song's bars line up with the click's
  };
  // The looping section, whole bars long so the beat grid stays continuous.
  AudioEngine.prototype.loopRange = function (dur) {
    const s = this.song, bar = 4 * 60 / (s.bpm || 120);
    let from = s.loopFrom != null ? s.loopFrom : (s.firstBeat || 0);
    let to = s.loopTo != null ? s.loopTo : Math.min(dur, from + 8 * bar);
    const bars = Math.max(1, Math.round((to - from) / bar));
    to = Math.min(dur, from + bars * bar);
    return { from, to };
  };

  // Unlock (or remove) layers: n = 0..6. Changes land on the next bar line.
  AudioEngine.prototype.setLayers = function (n) {
    n = Math.max(0, Math.min(this.layerList.length, n));
    this.layers = n;
    if (!this.ctx || !this.beat) return;
    const g = this.beat.grid(), now = this.ctx.currentTime, bar = 4 * g.beat;
    const at = Math.max(now + 0.05, g.t0 + Math.ceil((now + 0.05 - g.t0) / bar) * bar);
    if (this.kind === "demo") this.beat.setLayers(n);
    else if (this.kind === "stems") this.layerList.forEach((name, i) => {
      const st = this.stems[name]; if (!st.gain) return;
      st.gain.gain.cancelScheduledValues(now); st.gain.gain.setValueAtTime(st.gain.gain.value, now);
      st.gain.gain.setTargetAtTime(i < n ? 1 : 0, at, 0.08);
    });
    else if (this.mix && this.mix.filter) {
      const k = Math.round(n / this.layerList.length * 6);
      this.mix.filter.frequency.setTargetAtTime(MIX_CUTOFF[k], at, 0.25);
      this.mix.gain.gain.setTargetAtTime(MIX_GAIN[k], at, 0.25);
    }
    // the click steps back once the drums carry the beat
    if (this.autoClick) this.beat.setClick(this.clickOn && n === 0);
  };
  AudioEngine.prototype.setClick = function (on) { this.clickOn = on; if (this.beat) this.beat.setClick(on && (!this.autoClick || this.layers === 0)); };

  // Everything in: celebration, and a real song is released from its loop to play on.
  AudioEngine.prototype.complete = function () {
    this.state = "done";
    this.setLayers(this.layerList.length);
    if (this.beat) this.beat.hit();
    if (this.kind === "stems") for (const n of this.layerList) { const st = this.stems[n]; if (st.src) st.src.loop = false; }
    if (this.kind === "mix" && this.mix.src) this.mix.src.loop = false;
  };
  AudioEngine.prototype.celebrate = function () { if (this.beat) this.beat.hit(); };

  AudioEngine.prototype.fadeOut = function (sec) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t); this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.linearRampToValueAtTime(0, t + (sec || 4));
    setTimeout(() => { this.stopAll(); this.out.gain.value = 0.9; this.state = "off"; }, (sec || 4) * 1000 + 100);
  };
  AudioEngine.prototype.stopAll = function () {
    if (this.beat) { try { this.beat.stop(); } catch {} this.beat = null; }
    if (this.stems) for (const n in this.stems) { const st = this.stems[n]; if (st.src) { try { st.src.stop(); } catch {} st.src = null; st.gain = null; } }
    if (this.mix && this.mix.src) { try { this.mix.src.stop(); } catch {} this.mix.src = null; }
    this.state = "off"; this.layers = 0;
  };

  // The shake grid in stage clock (performance.now() ms): { epoch, period } or null before the clock starts.
  // Uses getOutputTimestamp so the epoch is when the beat comes out of the laptop, not when it was scheduled.
  AudioEngine.prototype.grid = function () {
    if (!this.ctx || !this.beat) return null;
    const g = this.beat.grid();
    let ct = this.ctx.currentTime, pt = performance.now();
    if (this.ctx.getOutputTimestamp) { const o = this.ctx.getOutputTimestamp(); if (o && o.performanceTime > 0) { ct = o.contextTime; pt = o.performanceTime; } }
    return { epoch: pt + (g.t0 - ct) * 1000, period: this.shakeEvery * 1000, beat: g.beat * 1000 };
  };
  AudioEngine.prototype.names = function () {
    if (this.kind === "stems" && this.defs) return this.defs.map((d) => d.name);
    if (this.kind === "demo" && root.DemoBeat && root.DemoBeat.NAMES) return root.DemoBeat.NAMES.slice(0, this.layerList.length);
    return this.layerList.map((n, i) => this.kind === "mix" ? "Level " + (i + 1) : LAYER_NAMES[n]);
  };

  root.AudioEngine = AudioEngine;
  root.musicBeatFor = musicBeatFor;
})(typeof window !== "undefined" ? window : globalThis);
