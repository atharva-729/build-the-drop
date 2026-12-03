// Shake detection: turns the phone's motion sensor stream into one "hit" per salt-shaker shake.
// Pure logic (no DOM), so tests can feed it synthetic motion.
//
// How: track gravity with a slow low-pass of accelerationIncludingGravity; the rest is the phone's own acceleration.
// A salt-shaker shake is a sharp stop at the end of each stroke. If the motion is mostly vertical, take the
// acceleration along gravity (signed): its sharp peak is the stop at the bottom of the stroke, the same point in the
// shake for everyone however they hold the phone. If someone shakes sideways, fall back to the size of the
// acceleration (any direction) with a minimum gap so a back-and-forth counts once.
// A peak counts when it passes both an absolute floor and a share of the phone's recent strongest peaks.
(function (root) {
  "use strict";

  function ShakeDetector(opts) {
    const C = (root.CONFIG && root.CONFIG.shake) || {};
    this.o = Object.assign({ minPeak: 4.5, relPeak: 0.4, minGapFrac: 0.6, minGapMs: 150, gravityTau: 1.5 }, C, opts || {});
    this.targetMs = 500;      // the interval people are asked to shake at (the stage sends it)
    this.g = null;            // gravity estimate [x,y,z]
    this.lastT = null;
    this.vert = 0; this.tot = 0;         // running mean squares: vertical part, whole
    this.big = 0;             // decaying recent peak size
    this.armed = true; this.cand = null; // peak being tracked: { t, v }
    this.lastHit = -1e9;
    this.energy = 0;          // 0..1 smoothed shake strength, for meters
    this.onhit = null;        // (t, strength) => {}
    this.hits = 0;
  }

  // t: ms (performance.now()), x/y/z: accelerationIncludingGravity in m/s². Returns true if this sample made a hit.
  ShakeDetector.prototype.feed = function (t, x, y, z) {
    if (!(isFinite(x) && isFinite(y) && isFinite(z))) return false;
    const o = this.o;
    if (this.g == null) { this.g = [x, y, z]; this.lastT = t; return false; }
    const dt = Math.min(0.1, Math.max(0.001, (t - this.lastT) / 1000)); this.lastT = t;
    const k = 1 - Math.exp(-dt / o.gravityTau);
    const g = this.g;
    g[0] += (x - g[0]) * k; g[1] += (y - g[1]) * k; g[2] += (z - g[2]) * k;
    const gl = Math.hypot(g[0], g[1], g[2]) || 1;
    const lx = x - g[0], ly = y - g[1], lz = z - g[2];
    const v = (lx * g[0] + ly * g[1] + lz * g[2]) / gl;   // signed, along gravity (+ = pushed up = the stop at the bottom)
    const m = Math.hypot(lx, ly, lz);
    const km = 1 - Math.exp(-dt / 0.6);
    this.vert += (v * v - this.vert) * km; this.tot += (m * m - this.tot) * km;
    const vertical = this.vert >= 0.45 * this.tot;
    // In vertical mode a down-shake's stop shows as +v; tests and phones held upside down still agree because g is
    // measured by the same sensor. In sideways mode use the magnitude.
    const s = vertical ? v : m;

    this.energy += (Math.min(1, Math.sqrt(this.tot) / 15) - this.energy) * (1 - Math.exp(-dt / 0.25));
    this.big = Math.max(this.big * Math.exp(-dt / 3), 0);
    const thr = Math.max(o.minPeak, o.relPeak * this.big);
    const gap = Math.max(o.minGapMs, o.minGapFrac * this.targetMs);

    let hit = false;
    if (this.cand) {
      if (s > this.cand.v) { this.cand.v = s; this.cand.t = t; }
      else if (s < this.cand.v * 0.5 || t - this.cand.t > 120) {   // the peak is over: count it
        const c = this.cand; this.cand = null; this.armed = false;
        if (c.t - this.lastHit >= gap) {
          this.lastHit = c.t; this.hits++; hit = true;
          this.big = Math.max(this.big, c.v);
          if (this.onhit) this.onhit(c.t, c.v);
        }
      }
    } else if (!this.armed) {
      if (s < thr * 0.35) this.armed = true;   // fell back down: ready for the next one
    } else if (s >= thr) {
      this.cand = { t, v: s };
    }
    this.mode = vertical ? "vertical" : "any";
    return hit;
  };

  // The median of the last few intervals, or null.
  function medianInterval(times, n) {
    const iv = [];
    for (let i = Math.max(1, times.length - (n || 5)); i < times.length; i++) iv.push(times[i] - times[i - 1]);
    if (!iv.length) return null;
    iv.sort((a, b) => a - b);
    return iv[iv.length >> 1];
  }

  const api = { ShakeDetector, medianInterval };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== "undefined" ? window : globalThis);
