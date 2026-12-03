// The sync engine (stage side). Pure logic, no DOM, so tests drive it with simulated phones.
//
// Every phone reports its shake times on the stage's clock (each phone works out its clock offset from ping/pong).
// For each phone heard from lately:
//   tempo   = median gap between its recent shakes; "on tempo" if within ±tempoTol of the target interval
//   phase   = where its shakes land within the beat (0..1), averaged over its recent shakes (circular mean)
// The room's sync point is the phase where the most on-tempo phones agree (the biggest cluster within ±window), not
// the plain average, so half a room in sync isn't dragged off by the other half. A phone is "in sync" if it is on
// tempo and its phase is within ±window of that point.
//   score = phones in sync / phones heard from lately (alive), so idle phones count against the room.
// Progress always moves forward: with no sync the next layer comes after autoSec (30 s); sync makes it faster, up to
// one layer every holdSec (6 s) while the room is at the target, and partly faster for partial sync.
(function (root) {
  "use strict";
  const TAU = Math.PI * 2;
  const wrap = (x) => x - Math.floor(x);                     // to 0..1
  const pdist = (a, b) => { const d = Math.abs(wrap(a - b)); return Math.min(d, 1 - d); };   // 0..0.5

  function SyncEngine(cfg) {
    this.cfg = Object.assign({}, root.CONFIG || {}, cfg || {});
    this.phones = new Map();   // id -> { id, hits: [ms], lastHeard, energy, seq, lost, got, fake, started, motion, lag }
    this.epoch = 0;            // stage ms of a beat (phase 0)
    this.periodMs = this.cfg.shakeEvery * 1000;
    this.layers = 0; this.maxLayers = 6;
    this.hold = 0;             // progress towards the next layer, in "seconds of full sync" (full at holdSec)
    this.rate = 0;             // current speed (1 = in sync at the target)
    this.running = false;      // false: lobby (sync is measured and shown, nothing unlocks)
    this.complete = false;
    this.last = null;          // last analysis
    this.onlayer = null;       // (n) => {} when a layer unlocks
  }

  SyncEngine.prototype.setGrid = function (epochMs, periodMs) { this.epoch = epochMs; this.periodMs = periodMs; };

  // A message from a phone. m: { t, h: [stage-ms hit times], e: energy, mo: motion sensor working (0/1), seq }
  SyncEngine.prototype.report = function (id, m, now) {
    let p = this.phones.get(id);
    let isNew = false;
    if (!p) { p = { id, hits: [], lastHeard: now, energy: 0, seq: 0, lost: 0, got: 0, joined: now, fake: !!m.fake, started: false, motion: null, lag: 0 }; this.phones.set(id, p); isNew = true; }
    p.lastHeard = now;
    p.isNew = isNew;
    // a shake report means the phone tapped Start; `mo` says whether its motion sensor is delivering
    if (m.t === "s" || Array.isArray(m.h)) p.started = true;
    if (m.mo != null) p.motion = !!m.mo;
    if (typeof m.e === "number") p.energy = Math.max(0, Math.min(1, m.e));
    if (typeof m.seq === "number") {
      if (p.seq && m.seq > p.seq + 1) p.lost += m.seq - p.seq - 1;
      if (m.seq > p.seq) p.seq = m.seq;
      p.got++;
    }
    if (Array.isArray(m.h)) {
      let newest = -Infinity;
      for (const t of m.h) if (typeof t === "number" && isFinite(t) && t > now - 15000 && t < now + 2000) { p.hits.push(t); newest = Math.max(newest, t); }
      p.hits.sort((a, b) => a - b);
      // how late this phone's shakes reach us (batching + network): judge it on its own timeline, so a phone on a
      // slow network isn't mistaken for one that stopped. Smoothed, and quick to come down when the network recovers.
      if (newest > -Infinity) {
        const lag = Math.max(0, Math.min(5000, now - newest));
        p.lag = lag < p.lag ? p.lag + (lag - p.lag) * 0.5 : p.lag + (lag - p.lag) * 0.2;
      }
      const cut = now - this.cfg.lookbackMs - 7000;
      while (p.hits.length && p.hits[0] < cut) p.hits.shift();
      if (p.hits.length > 64) p.hits.splice(0, p.hits.length - 64);
    }
    return p;
  };
  SyncEngine.prototype.bye = function (id) { this.phones.delete(id); };

  // Analyse the room at stage time `now` (ms). Returns a summary; also kept in this.last.
  SyncEngine.prototype.analyse = function (now) {
    const c = this.cfg, P = this.periodMs, win = Math.min(0.5, c.windowMs / P);
    const list = [];
    for (const p of this.phones.values()) {
      if (now - p.lastHeard > c.goneMs) { this.phones.delete(p.id); continue; }
      // counts towards the room: heard from lately, has tapped Start, and its motion sensor isn't known to be off
      // (someone who blocked motion can't take part; they shouldn't hold the room back)
      const alive = now - p.lastHeard <= c.aliveMs && p.started && p.motion !== false;
      const ref = now - p.lag;   // "now" on this phone's timeline
      const hs = p.hits.filter((t) => t >= ref - c.lookbackMs && t <= ref + 500);
      let tempo = null, phase = null, steady = 0, onTempo = false;
      if (hs.length >= c.minHits) {
        const iv = []; for (let i = 1; i < hs.length; i++) iv.push(hs[i] - hs[i - 1]);
        iv.sort((a, b) => a - b); tempo = iv[iv.length >> 1];
        let sx = 0, sy = 0;
        for (const t of hs) { const a = TAU * wrap((t - this.epoch) / P); sx += Math.cos(a); sy += Math.sin(a); }
        phase = wrap(Math.atan2(sy, sx) / TAU); steady = Math.hypot(sx, sy) / hs.length;
        // the most recent shake must be recent: someone who stopped isn't shaking any more
        onTempo = Math.abs(tempo - P) <= c.tempoTol * P && ref - hs[hs.length - 1] < 2.5 * P + 700 && steady >= 0.5;
      }
      list.push({ id: p.id, alive, tempo, phase, steady, onTempo, inSync: false, energy: p.energy, n: hs.length, fake: p.fake,
        started: p.started, motion: p.motion, lag: p.lag, heard: now - p.lastHeard <= c.aliveMs });
    }
    const alive = list.filter((x) => x.alive);
    const cands = alive.filter((x) => x.onTempo);
    // biggest cluster: try each on-tempo phone's phase as the centre, refine to the circular mean of its members
    let best = null, bestN = 0;
    for (const a of cands) {
      const mem = cands.filter((b) => pdist(a.phase, b.phase) <= win);
      if (mem.length > bestN) {
        let sx = 0, sy = 0; for (const b of mem) { sx += Math.cos(TAU * b.phase); sy += Math.sin(TAU * b.phase); }
        const centre = wrap(Math.atan2(sy, sx) / TAU);
        const n2 = cands.filter((b) => pdist(centre, b.phase) <= win).length;
        if (n2 >= mem.length) { best = centre; bestN = n2; } else { best = a.phase; bestN = mem.length; }
      }
    }
    let inSync = 0;
    if (best != null) for (const x of cands) if (pdist(best, x.phase) <= win) { x.inSync = true; inSync++; }
    // R: classic phase coherence of the on-tempo phones (1 = all together), shown for interest
    let sx = 0, sy = 0; for (const x of cands) { sx += Math.cos(TAU * x.phase); sy += Math.sin(TAU * x.phase); }
    const R = cands.length ? Math.hypot(sx, sy) / cands.length : 0;
    const score = alive.length ? inSync / alive.length : 0;
    this.last = { now, list, joined: list.length, alive: alive.length,
      noMotion: list.filter((x) => x.heard && x.started && x.motion === false).length, notStarted: list.filter((x) => x.heard && !x.started).length, shaking: alive.filter((x) => x.n >= c.minHits).length,
      onTempo: cands.length, inSync, score, centre: best, R, win, inZone: alive.length > 0 && inSync > 0 && score >= c.syncShare };
    return this.last;
  };

  // Advance the game by dt seconds using the latest analysis. Returns "layer" when a layer unlocked this step.
  SyncEngine.prototype.step = function (dt) {
    const a = this.last;
    if (!this.running || this.complete || !a) return null;
    // speed, as a share of full speed: 1 at the target, up to 0.5 for partial sync, and the slow baseline always
    const c = this.cfg, k = a.inZone ? 1 : 0.5 * Math.min(1, (a.score || 0) / c.syncShare);
    const slow = c.autoSec > 0 ? c.holdSec / c.autoSec : 0;           // in "hold seconds" per second
    this.rate = slow + (1 - slow) * k;
    this.hold += dt * this.rate;
    if (this.hold >= c.holdSec) return this.unlock();
    return null;
  };
  SyncEngine.prototype.unlock = function () {
    if (this.complete) return null;
    this.layers = Math.min(this.maxLayers, this.layers + 1); this.hold = 0;
    if (this.layers >= this.maxLayers) this.complete = true;
    if (this.onlayer) this.onlayer(this.layers);
    return "layer";
  };
  SyncEngine.prototype.back = function () { this.complete = false; this.layers = Math.max(0, this.layers - 1); this.hold = 0; if (this.onlayer) this.onlayer(this.layers); };
  SyncEngine.prototype.reset = function () { this.layers = 0; this.hold = 0; this.complete = false; this.running = false; if (this.onlayer) this.onlayer(0); };
  SyncEngine.prototype.progress = function () { return Math.min(1, this.hold / this.cfg.holdSec); };
  // seconds to the next layer at the current speed
  SyncEngine.prototype.eta = function () { return this.rate > 0 ? Math.max(0, (this.cfg.holdSec - this.hold) / this.rate) : Infinity; };

  // ---- simulated phones (the stage's "fake room", tests, the load tool) ----------------------------------------
  // A fake phone shakes at the target period with human timing jitter. `synced` phones lock to a shared phase;
  // others pick their own phase and drift (tempo off by a few %).
  function FakePhone(opts) {
    this.o = Object.assign({ synced: true, jitterMs: 40, phase: 0, tempoErr: 0, idle: false, miss: 0 }, opts || {});
    this.next = null;
  }
  // Hits between t0 and t1 (ms) for a grid of (epoch, period). Returns an array of times.
  FakePhone.prototype.hitsBetween = function (t0, t1, epoch, period) {
    const o = this.o, out = [];
    if (o.idle) { this.next = null; return out; }
    const per = period * (1 + o.tempoErr);
    if (this.next == null || this.next < t0 - per) {
      const k = Math.ceil((t0 - epoch) / period);
      this.next = epoch + k * period + (o.synced ? 0 : o.phase * period);
    }
    while (this.next < t1) {
      const j = gauss() * o.jitterMs;
      if (this.next >= t0 && !(o.miss && Math.random() < o.miss)) out.push(this.next + j);
      if (o.synced) {
        // re-lock to the grid each beat, like a person following the music
        const k = Math.round((this.next - epoch) / period) + 1;
        this.next = epoch + k * period + o.phase * period;
      } else this.next += per;
    }
    return out;
  };
  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); }

  const api = { SyncEngine, FakePhone, wrap, pdist };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== "undefined" ? window : globalThis);
