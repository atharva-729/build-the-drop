// A simulated phone on the real relay: its own MQTT connection, its own clock (deliberately skewed, like a real
// phone's), the same ping/pong clock sync, batching and messages as phonelink.js + phone.js, shakes from sync.js's
// FakePhone, and optionally a bad network and a not-so-good shaker.
// Used by tools/fake-phones.html (to fill a real stage's room) and tests/relay-load.html / tests/party_sim.py.
(function (root) {
  "use strict";
  const R = root.Relay;

  // Networks: extra delay (ms, about half each way), random jitter on top, stalls (everything held for stallMs,
  // every ~stallEvery seconds), lost messages (%), and dropped connections every ~dropEvery s (reconnect after 2-6 s).
  const NETS = {
    wifi: { delay: 20, jitter: 20 },
    busywifi: { delay: 150, jitter: 150, stallEvery: 25, stallMs: 1200 },
    mobile: { delay: 400, jitter: 300, stallEvery: 30, stallMs: 3000, dropEvery: 120, lossPct: 1 },
    terrible: { delay: 1200, jitter: 800, stallEvery: 25, stallMs: 5000, dropEvery: 60, lossPct: 5 },
  };
  // People: how they shake.
  const KINDS = {
    good: { synced: true, jitterMs: 40 },
    sloppy: { synced: true, jitterMs: 90, miss: 0.15 },                  // wobbly, misses a beat now and then
    random: { synced: false },                                           // right speed, ignores the beat
    wrongtempo: { synced: false, tempoErr: 0.4 },                       // much too slow or too fast
    nomotion: { idle: true, motion: false },                            // tapped Start, motion blocked
    lurker: { idle: true, neverStart: true },                           // scanned, never tapped Start
    quitter: { synced: true, jitterMs: 50, quitAfter: 40000 },          // shakes for a while, then stops
    leaver: { synced: true, jitterMs: 50, leaveAfter: 50000 },          // leaves the page
  };

  // opts: room, broker, kind, net, synced, phase, jitterMs, tempoErr, skewMs, sendMs, idleSendMs, idle
  function RelayPhone(opts) {
    opts = opts || {};
    const kind = Object.assign({}, KINDS[opts.kind || "good"] || {});
    this.o = Object.assign({ broker: 0, synced: true, phase: 0.03, jitterMs: 40, tempoErr: 0, skewMs: 0, sendMs: 500, idleSendMs: 2000, idle: false, motion: true },
      kind, opts);
    if (kind.tempoErr && opts.tempoErr == null) this.o.tempoErr = (Math.random() < 0.5 ? -1 : 1) * kind.tempoErr;
    this.net = Object.assign({ delay: 0, jitter: 0, stallEvery: 0, stallMs: 0, dropEvery: 0, lossPct: 0 }, NETS[this.o.net] || {}, this.o.netOpts || {});
    this.id = "f" + R.newId();
    this.T = R.topics(this.o.room);
    this.c = null; this.seq = 0; this.samples = []; this.offset = null; this.hb = null; this.pings = 0;
    this.pending = []; this.lastSend = 0; this.lastGen = null; this.born = performance.now();
    this.gen = new root.FakePhone({ synced: this.o.synced, phase: this.o.synced ? 0.03 : this.o.phase, jitterMs: this.o.jitterMs,
      tempoErr: this.o.tempoErr, idle: this.o.idle, miss: this.o.miss || 0 });
    this.stats = { sent: 0, failed: 0, pongs: 0, connects: 0, rtt: null, drops: 0, lostByNet: 0 };
    this.closed = false; this.upAt = 0; this.downAt = 0; this.stallUntil = 0;
    const now = performance.now();
    this.nextStall = this.net.stallEvery ? now + Math.random() * this.net.stallEvery * 1000 : Infinity;
    this.nextDrop = this.net.dropEvery ? now + (0.3 + Math.random()) * this.net.dropEvery * 1000 : Infinity;
  }
  RelayPhone.prototype.now = function () { return performance.now() + this.o.skewMs; };   // this phone's clock
  // how long a message sent/received now takes to get through this phone's network (in order, like TCP)
  RelayPhone.prototype._through = function (dir) {
    const now = performance.now(), n = this.net;
    if (now > this.nextStall) { this.stallUntil = now + n.stallMs * (0.5 + Math.random()); this.nextStall = now + n.stallEvery * 1000 * (0.6 + Math.random() * 0.8); }
    let at = now + n.delay / 2 + Math.random() * n.jitter / 2;
    if (at < this.stallUntil) at = this.stallUntil + Math.random() * 100;
    const k = dir === "up" ? "upAt" : "downAt";
    at = Math.max(at, this[k]); this[k] = at;
    return at - now;
  };
  RelayPhone.prototype.start = function () {
    const c = new R.Mqtt(R.BROKERS[this.o.broker].url, { timeoutMs: 10000, will: { topic: this.T.phone(this.id), payload: JSON.stringify({ t: "bye" }) } });
    return c.connect().then(() => {
      if (this.closed) { c.close(); return; }
      this.c = c; this.stats.connects++; this.upAt = this.downAt = 0;
      c.subscribe(this.T.stage); c.subscribe(this.T.to(this.id));
      c.onmessage = (topic, s) => { const d = this._through("down"); if (d < 5) this._receive(topic, s); else setTimeout(() => this._receive(topic, s), d); };
      c.onclose = () => { this.c = null; clearInterval(this.tick); clearTimeout(this.pt); if (!this.closed) setTimeout(() => this.start().catch(() => {}), 2000); };
      const ping = () => { if (this.closed || this.c !== c) return; if (this.send({ t: "ping", ts: this.now() })) this.pings++; this.pt = setTimeout(ping, this.pings < 10 ? 350 : 3000); };
      clearTimeout(this.pt); ping();
      clearInterval(this.tick); this.tick = setInterval(() => this._tick(), 100);
    }).catch((e) => {   // like a real phone: keep trying
      this.stats.connectFails = (this.stats.connectFails || 0) + 1;
      if (!this.closed) return new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500)).then(() => this.start());
      throw e;
    });
  };
  RelayPhone.prototype._receive = function (topic, s) {
    if (this.closed) return;
    let m; try { m = JSON.parse(s); } catch { return; }
    const now = this.now();
    if (m.t === "pong" && m.ts != null) {
      const rtt = now - m.ts; this.stats.pongs++; this.stats.rtt = rtt;
      this.samples.push({ rtt, off: m.st - (m.ts + now) / 2 }); if (this.samples.length > 12) this.samples.shift();
      let b = this.samples[0]; for (const x of this.samples) if (x.rtt < b.rtt) b = x; this.offset = b.off;
    } else if (m.t === "hb") this.hb = m;
  };
  RelayPhone.prototype._tick = function () {
    const pnow = performance.now(), now = this.now(), age = pnow - this.born;
    // a dropped connection (mobile networks): gone for 2-6 s, then reconnects like the real phone does
    if (pnow > this.nextDrop && this.c) {
      this.stats.drops++; this.nextDrop = pnow + this.net.dropEvery * 1000 * (0.6 + Math.random() * 0.8);
      const c = this.c; this.c = null; clearInterval(this.tick); clearTimeout(this.pt); c.onclose = null; c.close();
      setTimeout(() => { if (!this.closed) this.start().catch(() => {}); }, 2000 + Math.random() * 4000);
      return;
    }
    if (this.o.leaveAfter && age > this.o.leaveAfter) { this.stop(); return; }
    if (this.o.neverStart) return;                                  // only pings: never tapped Start
    const shaking = !this.o.idle && !(this.o.quitAfter && age > this.o.quitAfter);
    if (shaking && this.hb && this.offset != null) {
      const epoch = this.hb.ep - this.offset, per = this.hb.per;   // the grid on this phone's clock
      if (this.lastGen == null) this.lastGen = now;
      for (const t of this.gen.hitsBetween(this.lastGen, now, epoch, per)) this.pending.push(t);
      this.lastGen = now;
    } else this.lastGen = null;
    this.pending = this.pending.filter((t) => t > now - 4000);
    const has = this.pending.length > 0 && this.offset != null;
    if (!has && now - this.lastSend < this.o.idleSendMs) return;
    if (has && now - this.lastSend < this.o.sendMs - 20) return;
    const h = has ? this.pending.map((t) => Math.round(t + this.offset)) : [];
    if (this.send({ t: "s", h, e: shaking ? 0.6 : 0, mo: this.o.motion === false ? 0 : 1, rt: this.stats.rtt == null ? null : Math.round(this.stats.rtt), ts: now })) {
      this.pending = []; this.lastSend = now; this.stats.sent++;
    } else this.stats.failed++;
  };
  RelayPhone.prototype.send = function (m) {
    if (!this.c || !this.c.open) return false;
    m.seq = ++this.seq;
    if (this.net.lossPct && Math.random() * 100 < this.net.lossPct) { this.stats.lostByNet++; return true; }   // vanished on the way
    const c = this.c, d = this._through("up"), topic = this.T.phone(this.id);
    if (d < 5) return c.publish(topic, m);
    setTimeout(() => { if (c.open) c.publish(topic, m); }, d);
    return true;
  };
  RelayPhone.prototype.stop = function () {
    this.closed = true; clearInterval(this.tick); clearTimeout(this.pt);
    if (this.c) { try { this.c.publish(this.T.phone(this.id), { t: "bye" }); } catch {} this.c.close(); }
  };

  root.RelayPhone = RelayPhone;
  root.RelayPhone.NETS = NETS; root.RelayPhone.KINDS = KINDS;
})(typeof window !== "undefined" ? window : globalThis);
