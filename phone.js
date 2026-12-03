// The phone: motion sensor -> shakes (shake.js) -> batches of shake times on the stage's clock -> relay.
// Shows each shake as it lands, flashes the beat (shared clock), says "faster / slower / in sync" by comparing its own
// timing with the room's sync point from the stage's heartbeat, and lights up as layers unlock.
// Without a room in the address it's a practice page (beat from the slider, everything local).
(function () {
  "use strict";
  if (!document.documentElement.classList.contains("is-phone")) return;
  const $ = (id) => document.getElementById(id);
  const CFG = window.CONFIG, VERSION = CFG.VERSION;
  const COLORS = ["#ff5a7a", "#ffb35a", "#ffe45a", "#5aff9c", "#5ad2ff", "#b07dff"];
  const TAU = Math.PI * 2, wrap = (x) => x - Math.floor(x);
  $("pVer").textContent = "Build the Drop " + VERSION;

  const link = new window.PhoneLink();
  const solo = !link.room;
  const det = new window.ShakeDetector();
  const P = window.__phone = { link, det, hits: [], pending: [], sent: 0, motion: 0, lastMotion: 0, started: false };
  const practice = { epoch: performance.now(), per: 500 };
  if (solo) {
    $("pPractice").classList.remove("hidden");
    const sl = $("pEvery"), show = () => { practice.per = +sl.value * 1000; practice.epoch = performance.now(); $("pEveryV").textContent = (+sl.value).toFixed(2) + " s"; };
    sl.oninput = show; show();
  }

  // ---------- the grid this phone follows (local clock) ----------
  function grid() {
    if (solo) return { epoch: practice.epoch, per: practice.per, pulse: true };
    const hb = link.hb;
    if (!hb || link.offset == null) return null;
    return { epoch: link.toPhone(hb.ep), per: hb.per, pulse: !!hb.bp };
  }

  // ---------- motion ----------
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const now = performance.now();
    P.motion++; P.lastMotion = now;
    if (P.started && P.motion % 30 === 0) $("pResume").classList.add("hidden");   // motion is back: no tap needed
    det.feed(now, a.x, a.y, a.z);
  }
  det.onhit = (t) => {
    P.hits.push(t); if (P.hits.length > 24) P.hits.shift();
    P.pending.push(t);
    const d = $("pDot"); d.classList.remove("hit"); void d.offsetWidth; d.classList.add("hit");
  };

  let wake = null;
  async function keepAwake() {
    try { if ("wakeLock" in navigator && !wake && document.visibilityState === "visible") { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => (wake = null)); } } catch {}
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && P.started) { keepAwake(); P.lastMotion = performance.now(); } });

  async function start() {
    try {
      if (window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === "function") {
        const r = await DeviceMotionEvent.requestPermission();
        if (r !== "granted") { showResume("Motion access was refused. On iPhone: close this tab, scan again, and tap Allow."); return; }
      }
    } catch (e) { showResume("Couldn't turn on the motion sensor: " + e.message); return; }
    if (!P.started) window.addEventListener("devicemotion", onMotion);
    P.started = true; P.lastMotion = performance.now();
    $("pStart").classList.add("hidden"); $("pResume").classList.add("hidden");
    keepAwake();
  }
  function showResume(why) { $("pResumeWhy").textContent = why; $("pResume").classList.remove("hidden"); }
  $("pGo").onclick = start; $("pResumeBtn").onclick = start;
  // the sensor went quiet while the page is showing: ask for a tap
  setInterval(() => {
    if (!P.started || document.visibilityState !== "visible") return;
    if (performance.now() - P.lastMotion > 3500)
      showResume(P.motion ? "The motion sensor stopped. Tap to turn it back on." : "No motion sensor readings yet. Tap Resume; if it keeps happening, this browser may not allow motion.");
  }, 1000);

  // ---------- sending ----------
  let lastSend = 0;
  setInterval(() => {
    if (solo || !P.started) return;
    const now = performance.now();
    P.pending = P.pending.filter((t) => t > now - 4000);
    const has = P.pending.length > 0 && link.offset != null;
    if (!has && now - lastSend < CFG.idleSendMs) return;
    if (has && now - lastSend < CFG.sendMs - 20) return;
    const h = has ? P.pending.map((t) => Math.round(link.toStage(t))) : [];
    const mo = now - P.lastMotion < 3000 ? 1 : 0;    // is the motion sensor delivering? (the stage leaves out phones without it)
    if (link.send({ t: "s", h, e: +det.energy.toFixed(2), mo, rt: link.rtt })) { if (has) P.pending = []; lastSend = now; P.sent++; }
  }, 100);

  // ---------- feedback ----------
  let lastL = null, lastState = null, lastBeat = -1, wordUntil = 0;
  function word(text, ms) { $("pWord").textContent = text; wordUntil = ms ? performance.now() + ms : 0; }
  function celebrate(text, vib) {
    document.body.classList.remove("flash"); void document.body.offsetWidth; document.body.classList.add("flash");
    if (navigator.vibrate) try { navigator.vibrate(vib || [120, 60, 120]); } catch {}
    word(text, 2200);
  }
  function myTiming(g) {
    const now = performance.now(), hs = P.hits.filter((t) => t > now - CFG.lookbackMs);
    if (hs.length < 3) return null;
    const iv = []; for (let i = 1; i < hs.length; i++) iv.push(hs[i] - hs[i - 1]); iv.sort((a, b) => a - b);
    let sx = 0, sy = 0; for (const t of hs) { const a = TAU * wrap((t - g.epoch) / g.per); sx += Math.cos(a); sy += Math.sin(a); }
    return { iv: iv[iv.length >> 1], phase: wrap(Math.atan2(sy, sx) / TAU), last: hs[hs.length - 1] };
  }
  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now(), g = grid(), hb = link.hb;
    det.targetMs = g ? g.per : 500;
    // beat flash on the shared clock
    if (g && g.pulse && P.started) {
      const k = Math.floor((now - g.epoch) / g.per);
      if (k !== lastBeat) { lastBeat = k; const r = $("pRing"); r.classList.remove("beat"); void r.offsetWidth; r.classList.add("beat"); }
    }
    // layers
    if (hb && hb.Ln) {
      if (lastL !== hb.L || $("pLayers").children.length !== hb.Ln.length) {
        $("pLayers").innerHTML = hb.Ln.map((n, i) => `<span class="${i < hb.L ? "on" : ""}" style="--c:${COLORS[i % 6]}">${n}</span>`).join("");
        if (lastL != null && hb.L > lastL) celebrate(hb.s === "done" ? "Complete! 🎉" : hb.Ln[hb.L - 1] + "!", hb.s === "done" ? [200, 80, 200, 80, 400] : null);
        lastL = hb.L;
      }
      if (hb.s !== lastState) { if (hb.s === "play" && lastState === "lobby") celebrate("Go!", [80]); lastState = hb.s; }
    }
    // words and hint
    const st = link.status();
    $("pLink").className = "link " + st.state; $("pLinkText").textContent = st.text;
    if (!P.started) return;
    const t = g && myTiming(g);
    let w = "Shake!", hint = "", sync = false;
    if (!t || now - t.last > 1500) { w = "Shake!"; hint = solo ? "Shake on the ring's flash" : "Shake down on every kick drum (boom)"; }
    else {
      const per = g.per, tol = hb ? hb.tol : CFG.tempoTol;
      if (t.iv < per * (1 - tol)) { w = "Slower"; hint = "You're shaking too fast"; }
      else if (t.iv > per * (1 + tol)) { w = "Faster"; hint = "You're shaking too slow"; }
      else if (solo) { w = "On tempo ✓"; hint = "Now with the room, on the beat"; sync = true; }
      else if (hb && hb.c != null) {
        let d = wrap(t.phase - hb.c); if (d > 0.5) d -= 1;     // + = late
        const win = hb.win / per;
        if (Math.abs(d) <= win) { w = "In sync ✓"; hint = hb.s === "done" ? "You built it! 🎉" : hb.s === "play" ? (hb.z ? "Hold it! Keep going" : "Get more people with you!") : "Nice. Waiting for Go"; sync = true; }
        else { w = d > 0 ? "Bit earlier" : "Bit later"; hint = "Match the room (and the beat)"; }
      } else { w = "Good tempo"; hint = "Lock in with the others"; }
    }
    $("pDot").classList.toggle("sync", sync);
    if (now > wordUntil) $("pWord").textContent = w;
    $("pHint").textContent = hint || " ";
    if ($("pDebug").offsetParent) $("pDebug").textContent =
      `shakes ${det.hits} · mode ${det.mode || "–"} · strength ${det.energy.toFixed(2)}\n` +
      `my gap ${t ? Math.round(t.iv) : "–"} ms · target ${g ? Math.round(g.per) : "–"} ms\n` +
      `clock offset ${link.offset == null ? "–" : Math.round(link.offset)} ms · round trip ${link.rtt ?? "–"} ms\n` +
      `sent ${P.sent} batches · motion events ${P.motion}\nphone ${link.id} · ${VERSION}`;
  }
  requestAnimationFrame(frame);
  word(solo ? "Tap Start" : "Tap Start");
})();
