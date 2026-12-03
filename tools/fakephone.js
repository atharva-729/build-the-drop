// A simulated phone on the real relay: its own MQTT connection, its own clock (deliberately skewed, like a real
// phone's), the same ping/pong clock sync and batching as phonelink.js + phone.js, and shakes from sync.js's FakePhone.
// Used by tools/fake-phones.html (to fill a real stage's room) and tests/relay-load.html (load test).
(function (root) {
  "use strict";
  const R = root.Relay;

  // opts: room, broker (index), synced, phase (0..1, for unsynced), jitterMs, tempoErr, skewMs, sendMs, idleSendMs, idle
  function RelayPhone(opts) {
    this.o = Object.assign({ broker: 0, synced: true, phase: 0.03, jitterMs: 40, tempoErr: 0, skewMs: 0, sendMs: 500, idleSendMs: 2000, idle: false }, opts);
    this.id = "f" + R.newId();
    this.T = R.topics(this.o.room);
    this.c = null; this.seq = 0; this.samples = []; this.offset = null; this.hb = null; this.pings = 0;
    this.pending = []; this.lastSend = 0; this.lastGen = null;
    this.gen = new root.FakePhone({ synced: this.o.synced, phase: this.o.synced ? 0.03 : this.o.phase, jitterMs: this.o.jitterMs, tempoErr: this.o.tempoErr, idle: this.o.idle });
    this.stats = { sent: 0, failed: 0, pongs: 0, connects: 0, rtt: null };
    this.closed = false;
  }
  RelayPhone.prototype.now = function () { return performance.now() + this.o.skewMs; };   // this phone's clock
  RelayPhone.prototype.start = function () {
    const c = new R.Mqtt(R.BROKERS[this.o.broker].url, { timeoutMs: 10000, will: { topic: this.T.phone(this.id), payload: JSON.stringify({ t: "bye" }) } });
    return c.connect().then(() => {
      if (this.closed) { c.close(); return; }
      this.c = c; this.stats.connects++;
      c.subscribe(this.T.stage); c.subscribe(this.T.to(this.id));
      c.onmessage = (topic, s) => {
        let m; try { m = JSON.parse(s); } catch { return; }
        const now = this.now();
        if (m.t === "pong" && m.ts != null) {
          const rtt = now - m.ts; this.stats.pongs++; this.stats.rtt = rtt;
          this.samples.push({ rtt, off: m.st - (m.ts + now) / 2 }); if (this.samples.length > 12) this.samples.shift();
          let b = this.samples[0]; for (const x of this.samples) if (x.rtt < b.rtt) b = x; this.offset = b.off;
        } else if (m.t === "hb") this.hb = m;
      };
      c.onclose = () => { this.c = null; if (!this.closed) setTimeout(() => this.start().catch(() => {}), 2000); };
      const ping = () => { if (this.closed) return; this.send({ t: "ping", ts: this.now() }) && this.pings++; this.pt = setTimeout(ping, this.pings < 10 ? 350 : 3000); };
      clearTimeout(this.pt); ping();
      clearInterval(this.tick); this.tick = setInterval(() => this._tick(), 100);
    }).catch((e) => {   // like a real phone: keep trying
      this.stats.connectFails = (this.stats.connectFails || 0) + 1;
      if (!this.closed) return new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500)).then(() => this.start());
      throw e;
    });
  };
  RelayPhone.prototype._tick = function () {
    const now = this.now();
    if (this.hb && this.offset != null) {
      const epoch = this.hb.ep - this.offset, per = this.hb.per;   // the grid on this phone's clock
      if (this.lastGen == null) this.lastGen = now;
      for (const t of this.gen.hitsBetween(this.lastGen, now, epoch, per)) this.pending.push(t);
      this.lastGen = now;
    }
    const has = this.pending.length > 0 && this.offset != null;
    if (!has && now - this.lastSend < this.o.idleSendMs) return;
    if (has && now - this.lastSend < this.o.sendMs - 20) return;
    const h = has ? this.pending.map((t) => Math.round(t + this.offset)) : [];
    if (this.send({ t: "s", h, e: 0.6, ts: now })) { this.pending = []; this.lastSend = now; this.stats.sent++; } else this.stats.failed++;
  };
  RelayPhone.prototype.send = function (m) {
    if (!this.c || !this.c.open) return false;
    m.seq = ++this.seq;
    return this.c.publish(this.T.phone(this.id), m);
  };
  RelayPhone.prototype.stop = function () {
    this.closed = true; clearInterval(this.tick); clearTimeout(this.pt);
    if (this.c) { try { this.c.publish(this.T.phone(this.id), { t: "bye" }); } catch {} this.c.close(); }
  };

  root.RelayPhone = RelayPhone;
})(typeof window !== "undefined" ? window : globalThis);
