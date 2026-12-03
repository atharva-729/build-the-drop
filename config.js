// Every tunable value in one place. The stage's host panel changes the starred ones live (and remembers them on that
// laptop); the rest are here so they can be tuned without hunting through code.
(function (root) {
  "use strict";
  root.CONFIG = {
    VERSION: "v1.5",

    // ---- the game (host panel) ----
    shakeEvery: 0.48,     // * seconds between shakes people should hit (0.48 = 125 a minute). The built-in beat follows it.
    syncShare: 0.6,       // * share of the room (phones heard from lately) that must be in sync
    windowMs: 90,         // * a phone is "in sync" if its shakes land within ± this many ms of the biggest group's
    tempoTol: 0.25,       // * a phone's shake interval may be off the target by this fraction (0.25 = ±25%)
    holdSec: 6,           // * seconds per layer while the room is in sync (the fastest it goes)
    autoSec: 30,          // * with no sync at all, the next layer still comes after this many seconds (sync speeds it up)
    beatPulse: true,      // * phones flash on the beat (a shared clock), which makes sync much easier

    // ---- shake detection (phone) ----
    shake: {
      minPeak: 4.5,       // m/s²: a jolt must reach at least this to count as a shake (low: gentle shakers count)
      relPeak: 0.4,       // ... and at least this share of the phone's recent strongest jolts (adapts to gentle shakers)
      minGapFrac: 0.6,    // two shakes at least this share of the target interval apart (stops double counting)
      minGapMs: 150,      // ... and never closer than this
      gravityTau: 1.5,    // s: how slowly the gravity estimate follows the phone's tilt
    },

    // ---- sync analysis (stage) ----
    lookbackMs: 4000,     // hits from the last 4 s decide a phone's tempo and timing
    minHits: 3,           // a phone needs at least this many hits in the look-back to count as shaking
    aliveMs: 6000,        // a phone silent for this long stops counting towards the room
    goneMs: 30000,        // ... and is forgotten after this

    // ---- relay (phone) ----
    sendMs: 500,          // a phone sends its shakes in batches this often while shaking
    idleSendMs: 2000,     // ... and an "I'm here" this often while still
  };
})(typeof window !== "undefined" ? window : globalThis);
