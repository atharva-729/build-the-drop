// The big screen: makes a room (QR code), listens to every phone's shakes over the relay, measures how in sync the
// room is (sync.js), shows it as a growing circle with every phone as a dot at its timing, and unlocks the song's
// layers one by one (audio.js). Host panel on the right (H key). Fake room and Force next are always available.
(function () {
  "use strict";
  if (!document.documentElement.classList.contains("is-stage")) return;
  const $ = (id) => document.getElementById(id);
  const R = window.Relay, CFG = window.CONFIG;
  const VERSION = CFG.VERSION;
  const COLORS = ["#ff5a7a", "#ffb35a", "#ffe45a", "#5aff9c", "#5ad2ff", "#b07dff"];
  $("sVer").textContent = "Build the Drop " + VERSION;

  // ---------- settings (remembered on this laptop) ----------
  const KEYS = ["shakeEvery", "syncShare", "windowMs", "tempoTol", "holdSec", "drain", "beatPulse"];
  const SET_V = 2;   // bump to drop settings remembered from an older version
  const set = {}; KEYS.forEach((k) => (set[k] = CFG[k])); set.click = false; set.song = "demo";
  try { const st = JSON.parse(localStorage.getItem("btd.settings") || "{}"); if (st.v === SET_V) Object.assign(set, st); } catch {}
  set.v = SET_V;
  const save = () => { try { localStorage.setItem("btd.settings", JSON.stringify(set)); } catch {} };

  const eng = new window.SyncEngine(set);
  const audio = new window.AudioEngine();
  audio.shakeEvery = set.shakeEvery;
  const LOG = new window.EventLog("btd.log", 5000);
  const S = window.__stage = { eng, audio, set, log: LOG, msgs: 0, rate: 0, room: null, broker: null, lastHb: null };
  window.addEventListener("error", (e) => LOG.add("error", { msg: String(e.message || e), where: (e.filename || "").split("/").pop() + ":" + e.lineno }));
  window.addEventListener("unhandledrejection", (e) => LOG.add("error", { msg: String(e.reason && e.reason.message || e.reason) }));

  // ---------- room, QR, relay ----------
  const q = new URLSearchParams(location.search);
  let room = R.cleanRoom(location.hash.slice(1));
  if (!room) { room = R.newRoom(); history.replaceState(null, "", "#" + room); }
  S.room = room;
  LOG.add("stage-start", { room, version: VERSION, screen: `${screen.width}x${screen.height}` });
  const T = R.topics(room);
  let client = null, brokerIx = Math.max(0, Math.min(R.BROKERS.length - 1, +q.get("b") || 0));
  function showJoin() {
    // A stage run from this laptop (localhost) still sends phones to the live GitHub Pages copy: phones can't open
    // the laptop's localhost, and both sides meet on the public relay by room code anyway. ?phones=here keeps them local.
    const local = q.get("phones") !== "here" && (location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname));
    const u = new URL(local ? "https://atharva-729.github.io/build-the-drop/" : location.href);
    u.hash = ""; u.search = `?r=${room}&b=${brokerIx}&v=${encodeURIComponent(VERSION)}`;
    $("code").textContent = room; $("joinUrl").textContent = u.href.replace(/^https:\/\//, "");
    try { const qr = qrcode(0, "M"); qr.addData(u.href); qr.make(); $("qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
    catch { $("qr").textContent = "QR code didn't load: type the address below"; }
    S.joinUrl = u.href;
  }
  showJoin();
  async function connect() {
    pill("relay: connecting…", "");
    try {
      const { client: c, index } = await R.connectAny(brokerIx, {}, (b) => pill("relay: trying " + b.name + "…", ""));
      client = c;
      if (index !== brokerIx) { brokerIx = index; showJoin(); }
      S.broker = R.BROKERS[brokerIx].name;
      c.subscribe(T.phones); c.onmessage = onMessage;
      c.onclose = () => { client = null; pill("relay lost: reconnecting…", "bad"); LOG.add("relay", { state: "lost" }); setTimeout(connect, 1000); };
      pill("relay: " + S.broker + " ✓", "on");
      LOG.add("relay", { state: "connected", broker: S.broker });
      heartbeat();
    } catch { pill("relay: none reachable, retrying (Fake room still works)", "bad"); LOG.add("relay", { state: "unreachable" }); setTimeout(connect, 3000); }
  }
  function pill(t, cls) { const p = $("relayPill"); p.textContent = t; p.className = "small pill " + cls; }
  const send = (topic, m) => (client && client.open ? client.publish(topic, m) : false);
  const prefixLen = (R.PREFIX + room + "/p/").length;
  function onMessage(topic, s) {
    const id = topic.slice(prefixLen); if (!id || id.includes("/")) return;
    let m; try { m = JSON.parse(s); } catch { return; }
    const now = performance.now();
    S.msgs++;
    let p = null;
    if (m.t === "ping") { send(T.to(id), { t: "pong", ts: m.ts, st: now }); p = eng.report(id, { t: "ping", seq: m.seq }, now); }
    else if (m.t === "s") {
      p = eng.report(id, m, now);
      if (m.rt != null) p.rtt = m.rt;
      if (!seen.started.has(id)) { seen.started.add(id); LOG.add("phone-start", { phone: id, motion: m.mo, rtt: m.rt }); }
    }
    else if (m.t === "bye") { eng.bye(id); seen.state.delete(id); LOG.add("leave", { phone: id }); return; }
    if (p && p.isNew) LOG.add("join", { phone: id, joined: eng.phones.size });
  }
  const seen = { started: new Set(), state: new Map() };   // for logging changes in each phone's state
  connect();

  // ---------- the beat grid (stage clock = performance.now()) ----------
  let freeEpoch = performance.now();
  function grid() {
    const g = audio.state !== "off" && audio.grid();
    if (g) return g;
    return { epoch: freeEpoch, period: set.shakeEvery * 1000, beat: set.shakeEvery * 1000 };
  }

  // ---------- heartbeat to phones ----------
  function heartbeat(ev) {
    const a = eng.last || {}, g = grid();
    const m = { t: "hb", st: Math.round(performance.now()), ep: Math.round(g.epoch * 10) / 10, per: Math.round(g.period * 10) / 10,
      s: eng.complete ? "done" : eng.running ? "play" : "lobby", L: eng.layers, Ln: audio.names(), p: +eng.progress().toFixed(2),
      sc: +(a.score || 0).toFixed(2), c: a.centre == null ? null : +a.centre.toFixed(3), win: set.windowMs, tol: set.tempoTol,
      bp: set.beatPulse ? 1 : 0, n: a.joined || 0, z: a.inZone ? 1 : 0 };
    if (ev) m.ev = ev;
    S.lastHb = m;
    send(T.stage, m);
  }
  setInterval(() => heartbeat(), 1000);

  // ---------- fake room ----------
  let fakes = [];
  function makeFakes() {
    const n = +$("fakeN").value, sh = +$("fakeS").value, j = +$("fakeJ").value;
    $("vFakeN").textContent = n; $("vFakeS").textContent = Math.round(sh * 100) + "%"; $("vFakeJ").textContent = j + " ms";
    for (const id of [...eng.phones.keys()]) if (id.startsWith("fake")) eng.bye(id);
    fakes = [];
    const nSync = Math.round(n * sh);
    for (let i = 0; i < n; i++) {
      const synced = i < nSync;
      fakes.push(new window.FakePhone({ synced, jitterMs: j, phase: synced ? 0.04 : Math.random(), tempoErr: synced ? 0 : (Math.random() - 0.5) * 0.15 }));
    }
  }
  ["fakeN", "fakeS", "fakeJ"].forEach((id) => $(id).addEventListener("input", makeFakes));
  let fakeT = performance.now();
  setInterval(() => {
    const now = performance.now(), g = grid();
    fakes.forEach((f, i) => eng.report("fake" + i, { h: f.hitsBetween(fakeT, now, g.epoch, g.period), e: 0.6, fake: true }, now));
    fakeT = now;
  }, 250);
  makeFakes();

  // ---------- the game loop ----------
  let lastStep = performance.now();
  eng.onlayer = (n) => {
    audio.setLayers(n);
    const names = audio.names();
    if (n > 0 && n <= names.length) {
      if (eng.complete) { audio.complete(); banner(audio.kind === "demo" ? "THE DROP!" : "COMPLETE!", "#fff"); flash(); burst(80); }
      else { audio.celebrate(); banner(names[n - 1].toUpperCase() + "!", COLORS[(n - 1) % 6]); flash(); burst(30); }
    }
    renderLayers(); heartbeat(n > 0 ? "layer" : "reset");
    const a = eng.last || {};
    LOG.add(eng.complete ? "complete" : "layer", { layers: n, name: names[n - 1] || null, score: +(a.score || 0).toFixed(2), inSync: a.inSync, counted: a.alive, joined: a.joined });
  };
  // log each real phone's changes: goes quiet / comes back, motion sensor off / on, forgotten
  function logChanges(a) {
    const ids = new Set();
    for (const x of a.list) {
      if (x.fake) continue;
      ids.add(x.id);
      const st = { heard: x.heard, motion: x.motion }, old = seen.state.get(x.id);
      if (old) {
        if (old.heard && !st.heard) LOG.add("silent", { phone: x.id });
        if (!old.heard && st.heard) LOG.add("back", { phone: x.id });
        if (old.motion !== false && st.motion === false) LOG.add("motion-off", { phone: x.id });
        if (old.motion === false && st.motion === true) LOG.add("motion-on", { phone: x.id });
      }
      seen.state.set(x.id, st);
    }
    for (const id of [...seen.state.keys()]) if (!ids.has(id)) { seen.state.delete(id); LOG.add("gone", { phone: id }); }
  }
  // room stats every 10 s
  let lostSeen = 0;
  setInterval(() => {
    const a = eng.last; if (!a) return;
    const real = a.list.filter((x) => !x.fake);
    let lost = 0, got = 0; for (const p of eng.phones.values()) if (!p.fake) { lost += p.lost; got += p.got; }
    const lags = real.filter((x) => x.heard && x.n).map((x) => x.lag).sort((x, y) => x - y);
    const rtts = []; for (const p of eng.phones.values()) if (!p.fake && p.rtt != null) rtts.push(p.rtt); rtts.sort((x, y) => x - y);
    LOG.add("stats", { joined: real.length, fake: a.joined - real.length, counted: a.alive, shaking: a.shaking, onTempo: a.onTempo, inSync: a.inSync,
      score: +a.score.toFixed(2), noMotion: a.noMotion, notStarted: a.notStarted, msgsPerSec: S.rate, lost: lost - lostSeen, received: got,
      lagMs: lags.length ? Math.round(lags[lags.length >> 1]) : null, rttMs: rtts.length ? Math.round(rtts[rtts.length >> 1]) : null,
      state: eng.complete ? "done" : eng.running ? "play" : "lobby", layers: eng.layers, hold: +eng.hold.toFixed(1) });
    lostSeen = lost;
  }, 10000);
  setInterval(() => {
    const now = performance.now(), g = grid();
    eng.cfg.shakeEvery = set.shakeEvery;
    eng.setGrid(g.epoch, g.period);
    const a = eng.analyse(now);
    eng.step((now - lastStep) / 1000); lastStep = now;
    // the build-up in the music follows how close the room is to the next layer
    if (audio.beat && audio.beat.setTension) audio.beat.setTension(eng.running && !eng.complete ? eng.progress() : 0);
    try { logChanges(a); } catch {}
    updateText(a);
  }, 100);
  setInterval(() => { S.rate = S.msgs; S.msgs = 0; }, 1000);

  function updateText(a) {
    $("cJoined").textContent = a.joined; $("cShaking").textContent = a.shaking;
    const pct = Math.round(a.score * 100);
    $("bigPct").textContent = a.alive ? pct + "%" : "–";
    $("bigPct").style.color = a.inZone ? "#6affc8" : "#fff";
    let msg;
    if (audio.state === "off" && !eng.running) msg = "Press <b>Start sound</b> (host panel, or the H key)";
    else if (eng.complete) msg = "Complete! 🎉 Everyone, you built it.";
    else if (!eng.running) msg = a.alive ? `Practise: shake down on every kick drum · host presses Go` : "Scan the code to join";
    else if (a.inZone) msg = `<b>Hold it!</b> ${Math.max(0, set.holdSec - eng.hold).toFixed(1)} s to ${audio.names()[eng.layers] || "the end"}`;
    else if (!a.alive) msg = "Waiting for phones…";
    else msg = `Need ${Math.round(set.syncShare * 100)}% of the room in sync · shake on the beat, together!`;
    $("bigMsg").innerHTML = msg;
    renderLayersProgress();
    const real = a.list.filter((x) => !x.fake);
    let lost = 0, got = 0; for (const p of eng.phones.values()) if (!p.fake) { lost += p.lost; got += p.got; }
    $("stats").textContent =
      `phones: ${real.length} real, ${a.joined - real.length} fake · counted ${a.alive}\n` +
      `not started ${a.notStarted} · motion off ${a.noMotion}\n` +
      `on tempo ${a.onTempo} · in sync ${a.inSync} · R ${a.R.toFixed(2)}\n` +
      `relay: ${S.rate} msgs/s in · lost ${lost} of ${got + lost}\n` +
      `audio: ${audio.kind}${audio.state !== "off" ? " · " + audio.state : ""} · beat ${(audio.musicBeat * 1000).toFixed(0)} ms`;
  }

  // ---------- layers row ----------
  function renderLayers() {
    const names = audio.names();
    $("layers").innerHTML = names.map((n, i) => `<div class="chip${i < eng.layers ? " on" : ""}${i === eng.layers && eng.running ? " next" : ""}" style="--c:${COLORS[i % 6]}"><i></i><span>${n}</span></div>`).join("");
  }
  function renderLayersProgress() {
    const chips = $("layers").children, p = eng.progress();
    for (let i = 0; i < chips.length; i++) {
      const on = i < eng.layers, next = i === eng.layers && eng.running && !eng.complete;
      chips[i].classList.toggle("on", on); chips[i].classList.toggle("next", next);
      chips[i].firstChild.style.width = next ? (p * 100).toFixed(1) + "%" : "0";
    }
  }
  renderLayers();

  function banner(text, color) { const b = $("banner"); b.textContent = text; b.style.color = color; b.classList.remove("go"); void b.offsetWidth; b.classList.add("go"); }
  function flash() { const f = $("flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go"); }

  // ---------- controls ----------
  function bindRange(id, key, fmt, apply) {
    const el = $(id);
    el.value = set[key];
    const show = () => { $(id.replace(/^(.)/, (c) => "v" + c.toUpperCase())).textContent = fmt(+el.value); };
    let lt = null;
    el.addEventListener("input", () => { set[key] = +el.value; eng.cfg[key] = +el.value; if (apply) apply(+el.value); show(); save(); heartbeat();
      clearTimeout(lt); lt = setTimeout(() => LOG.add("setting", { key, value: set[key] }), 800); });
    show();
  }
  bindRange("every", "shakeEvery", (v) => `${v.toFixed(2)} s (${Math.round(60 / v)}/min)`, (v) => {
    const got = audio.setShakeEvery(v);
    if (Math.abs(got - v) > 0.005) { set.shakeEvery = got; $("vEvery").textContent = `${got.toFixed(2)} s (song tempo)`; }
    freeEpoch = performance.now();
  });
  bindRange("share", "syncShare", (v) => Math.round(v * 100) + "%");
  bindRange("win", "windowMs", (v) => v + " ms");
  bindRange("tol", "tempoTol", (v) => Math.round(v * 100) + "%");
  bindRange("hold", "holdSec", (v) => v + " s");
  bindRange("drain", "drain", (v) => v === 0 ? "never" : v + "× speed");
  $("pulse").checked = set.beatPulse; $("pulse").onchange = () => { set.beatPulse = $("pulse").checked; save(); heartbeat(); };
  $("click").checked = set.click; $("click").onchange = () => { set.click = $("click").checked; audio.setClick(set.click); save(); };

  const songs = window.SONGS || [{ id: "demo", title: "Demo beat (built in)", synth: true }];
  $("song").innerHTML = songs.map((s) => `<option value="${s.id}">${s.title}</option>`).join("");
  if (songs.some((s) => s.id === set.song)) $("song").value = set.song;
  $("song").onchange = async () => { set.song = $("song").value; save(); if (audio.ctx) await loadSong(); };
  let lastSongId = null;
  async function loadSong() {
    const s = songs.find((x) => x.id === $("song").value) || songs[0];
    $("songNote").textContent = "loading…"; $("bGo").disabled = true;
    eng.reset();
    await audio.load(s, (t) => ($("songNote").textContent = t));
    LOG.add("song", { song: s.id, kind: audio.kind, error: audio.error || undefined });
    audio.setClick(set.click);
    // a song can suggest its shake interval in beats (applied when switching to it; the slider still rules after)
    if (s.shakeBeats && s.bpm && s.id !== lastSongId && audio.kind !== "demo") set.shakeEvery = 60 / s.bpm * s.shakeBeats;
    lastSongId = s.id;
    const got = audio.setShakeEvery(set.shakeEvery); set.shakeEvery = got; $("every").value = got;
    $("vEvery").textContent = `${got.toFixed(2)} s (${Math.round(60 / got)}/min)` + (audio.kind !== "demo" ? " · song tempo" : "");
    $("songNote").textContent = audio.error || (audio.kind === "demo" ? "Built-in party EDM track: starts with drums, follows the shake interval." :
      audio.kind === "stems" ? `Stems: ${audio.layerList.join(", ")}. Loops ${audio.loopRange(1e9).from.toFixed(1)} s on, plays on when complete.` :
      "One file: each layer opens the sound a step.");
    eng.maxLayers = audio.layerList.length;
    audio.lobby(); renderLayers();
    $("bGo").disabled = false; $("bStart").textContent = "Restart sound";
  }
  $("bStart").onclick = async () => { await audio.init(); await loadSong(); };
  function go() {
    if (!audio.ctx || audio.state === "off") return;
    eng.layers = 0; eng.hold = 0; eng.complete = false; eng.running = true;
    audio.go(); renderLayers(); banner("GO!", "#fff"); heartbeat("go");
    const a = eng.last || {}; LOG.add("go", { joined: a.joined, counted: a.alive, score: +(a.score || 0).toFixed(2) });
  }
  $("bGo").onclick = go;
  $("bNext").onclick = () => { if (!eng.running) go(); LOG.add("force-next", { from: eng.layers }); eng.unlock(); };
  $("bBack").onclick = () => { LOG.add("layer-back", { from: eng.layers }); eng.back(); };
  $("bReset").onclick = () => { LOG.add("reset", { layers: eng.layers }); eng.reset(); if (audio.ctx) audio.lobby(); renderLayers(); heartbeat("reset"); };
  $("bFade").onclick = () => { LOG.add("fade-out", {}); audio.fadeOut(4); eng.running = false; };
  // the log: download, clear, and the last few entries in the host panel (never on the big screen)
  const logTail = () => { $("logCount").textContent = LOG.items.length + " entries"; $("logTail").textContent = LOG.items.slice(-6).map((e) => e.at.slice(11, 19) + " " + e.ev + (e.phone ? " " + e.phone : e.layers != null ? " " + e.layers : "")).join("\n"); };
  LOG.on(() => logTail()); logTail();
  $("bLog").onclick = () => LOG.download("build-the-drop-log");
  $("bLogClear").onclick = () => { if (confirm("Clear the whole log?")) { LOG.clear(); LOG.add("log-cleared", {}); } };
  $("fakeN").addEventListener("change", () => LOG.add("fake-room", { phones: +$("fakeN").value, inSync: +$("fakeS").value }));
  $("gear").onclick = () => $("host").classList.toggle("open");
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    const k = e.key.toLowerCase();
    if (k === "h") $("host").classList.toggle("open");
    else if (k === "l") LOG.download("build-the-drop-log");
    else if (k === "n") $("bNext").click();
    else if (k === "b") $("bBack").click();
    else if (k === "g") go();
    else if (k === "r") $("bReset").click();
    else if (k === "f") { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }
  });

  // ---------- the circle ----------
  const cv = $("viz"), cx = cv.getContext("2d");
  let W = 0, H = 0, DPR = 1;
  function resize() { DPR = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * DPR; cv.height = H * DPR; }
  window.addEventListener("resize", resize); resize();
  const dots = new Map();   // id -> { a (angle, smoothed), r, s }
  let parts = [], radius = 0, beatGlow = 0, lastBeatK = -1;
  function burst(n) {
    const m = Math.min(W, H);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = (0.2 + Math.random()) * m * 0.012;
      parts.push({ x: W / 2, y: H * 0.47, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, c: COLORS[(Math.random() * 6) | 0] }); }
  }
  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now(), a = eng.last, g = grid(), m = Math.min(W, H);
    const X = W / 2, Y = H * 0.47;
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const hue = 250 - eng.layers * 30;
    const bg = cx.createRadialGradient(X, Y, 0, X, Y, Math.max(W, H) * 0.7);
    bg.addColorStop(0, `hsl(${hue},45%,${10 + eng.layers * 1.5}%)`); bg.addColorStop(1, "#05060a");
    cx.fillStyle = bg; cx.fillRect(0, 0, W, H);
    if (!a) return;
    // beat pulse
    const ph = ((now - g.epoch) / g.period) % 1, k = Math.floor((now - g.epoch) / g.period);
    if (k !== lastBeatK) { lastBeatK = k; beatGlow = 1; }
    beatGlow *= 0.9;
    const target = m * (0.13 + eng.layers * 0.022 + eng.progress() * 0.02);
    radius += (target - radius) * 0.08;
    const r = radius * (1 + 0.05 * beatGlow), orbit = radius + m * 0.07;
    // the sync zone (a wedge around the room's sync point)
    if (a.centre != null) {
      const c0 = a.centre * Math.PI * 2 - Math.PI / 2, w = a.win * Math.PI * 2;
      cx.beginPath(); cx.moveTo(X, Y); cx.arc(X, Y, orbit + m * 0.05, c0 - w, c0 + w); cx.closePath();
      cx.fillStyle = a.inZone ? "rgba(106,255,200,.13)" : "rgba(255,255,255,.06)"; cx.fill();
    }
    // orbit ring + sweeping hand (one turn per shake)
    cx.beginPath(); cx.arc(X, Y, orbit, 0, Math.PI * 2); cx.strokeStyle = "rgba(255,255,255,.12)"; cx.lineWidth = 2; cx.stroke();
    const ha = ph * Math.PI * 2 - Math.PI / 2;
    cx.beginPath(); cx.arc(X + Math.cos(ha) * orbit, Y + Math.sin(ha) * orbit, m * 0.008, 0, Math.PI * 2); cx.fillStyle = "rgba(255,255,255,.7)"; cx.fill();
    // the circle
    const col = COLORS[Math.max(0, eng.layers - 1) % 6];
    const glow = cx.createRadialGradient(X, Y, r * 0.2, X, Y, r * 1.9);
    glow.addColorStop(0, eng.layers ? col : "#6c5cff"); glow.addColorStop(0.5, (eng.layers ? col : "#6c5cff") + "55"); glow.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = glow; cx.beginPath(); cx.arc(X, Y, r * 1.9, 0, Math.PI * 2); cx.fill();
    cx.beginPath(); cx.arc(X, Y, r, 0, Math.PI * 2); cx.fillStyle = "rgba(10,10,20,.55)"; cx.fill();
    // layer rings inside
    for (let i = 0; i < eng.layers; i++) { cx.beginPath(); cx.arc(X, Y, r * (0.35 + i * 0.11), 0, Math.PI * 2); cx.strokeStyle = COLORS[i % 6] + "aa"; cx.lineWidth = 3; cx.stroke(); }
    // hold progress arc
    if (eng.running && !eng.complete) {
      cx.beginPath(); cx.arc(X, Y, r + m * 0.012, -Math.PI / 2, -Math.PI / 2 + eng.progress() * Math.PI * 2);
      cx.strokeStyle = COLORS[eng.layers % 6]; cx.lineWidth = m * 0.012; cx.lineCap = "round"; cx.stroke(); cx.lineCap = "butt";
    }
    // phone dots: angle = where its shakes land in the beat
    const seen = new Set(), n = a.list.length, ds = Math.max(m * 0.005, Math.min(m * 0.014, m * 0.09 / Math.sqrt(n + 1)));
    for (const p of a.list) {
      seen.add(p.id);
      let d = dots.get(p.id);
      if (!d) { d = { a: Math.random() * Math.PI * 2, r: orbit + m * 0.12, off: (Math.random() - 0.5) }; dots.set(p.id, d); }
      let ta, tr;
      if (p.phase != null && p.n >= 3) { ta = p.phase * Math.PI * 2 - Math.PI / 2; tr = orbit + d.off * m * (p.onTempo ? 0.03 : 0.08) + (p.onTempo ? 0 : m * 0.07); }
      else { ta = d.a + 0.002; tr = orbit + m * 0.15 + d.off * m * 0.04; }
      let da = ta - d.a; da = Math.atan2(Math.sin(da), Math.cos(da)); d.a += da * 0.12; d.r += (tr - d.r) * 0.1;
      cx.beginPath(); cx.arc(X + Math.cos(d.a) * d.r, Y + Math.sin(d.a) * d.r, ds * (p.alive ? 1 : 0.6), 0, Math.PI * 2);
      cx.fillStyle = !p.alive ? "rgba(120,120,140,.35)" : p.inSync ? "#6affc8" : p.onTempo ? "#ffd36a" : "rgba(200,200,220,.55)";
      cx.fill();
    }
    for (const id of dots.keys()) if (!seen.has(id)) dots.delete(id);
    // particles
    parts = parts.filter((q) => q.life > 0);
    for (const q of parts) { q.x += q.vx; q.y += q.vy; q.vx *= 0.985; q.vy *= 0.985; q.life -= 0.012;
      cx.globalAlpha = Math.max(0, q.life); cx.fillStyle = q.c; cx.beginPath(); cx.arc(q.x, q.y, m * 0.006, 0, Math.PI * 2); cx.fill(); }
    cx.globalAlpha = 1;
  }
  requestAnimationFrame(frame);
})();
