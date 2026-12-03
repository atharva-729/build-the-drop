// The phone's side of the relay (adapted from desk-band).
// Reads ?r=ROOM&b=BROKER from the page address (the stage's QR code fills these in), connects, keeps reconnecting,
// and keeps a clock offset to the stage: ping {ts} -> pong {ts, st}; offset = st - (ts + now) / 2, taken from the
// fastest of the recent round trips (the least affected by delays). With it, shake times go out on the stage's clock,
// so phones on Wi-Fi and on mobile data can be compared fairly.
(function (root) {
  "use strict";
  const R = root.Relay;

  function PhoneLink() {
    const q = new URLSearchParams(location.search);
    this.room = R.cleanRoom(q.get("r"));
    this.b = Math.max(0, Math.min(R.BROKERS.length - 1, +q.get("b") || 0));
    let name = q.get("n");
    try { if (name == null) name = localStorage.getItem("btd.name"); } catch {}
    this.name = String(name || "").trim().slice(0, 24);
    try { this.id = sessionStorage.getItem("btd.id"); if (!this.id) { this.id = R.newId(); sessionStorage.setItem("btd.id", this.id); } }
    catch { this.id = R.newId(); }
    this.c = null; this.seq = 0; this.rtt = null; this.stageAt = 0; this.tries = 0; this.closed = false;
    this.samples = []; this.offset = null;   // stage ms - phone ms
    this.hb = null; this.onstage = null;     // latest stage heartbeat, callback(msg)
    this.pings = 0;
    if (!this.room) return;
    this.T = R.topics(this.room);
    this._connect();
    const tick = () => {                     // fast pings at first to get the clock, then every 3 s
      this.ping();
      this.pt = setTimeout(tick, this.pings < 10 ? 350 : 3000);
    };
    this.pt = setTimeout(tick, 300);
    window.addEventListener("pagehide", () => this.bye());
  }
  PhoneLink.prototype._connect = function () {
    if (this.closed) return;
    const b = R.BROKERS[this.b];
    const c = new R.Mqtt(b.url, { timeoutMs: 10000, will: { topic: this.T.phone(this.id), payload: JSON.stringify({ t: "bye" }) } });
    c.connect().then(() => {
      this.c = c; this.tries = 0;
      c.subscribe(this.T.stage); c.subscribe(this.T.to(this.id));
      c.onmessage = (topic, s) => {
        let m; try { m = JSON.parse(s); } catch { return; }
        const now = performance.now();
        if (m.t === "pong" && m.ts != null) {
          const rtt = now - m.ts; this.rtt = Math.round(rtt); this.stageAt = now;
          if (m.st != null && rtt >= 0 && rtt < 5000) {
            this.samples.push({ rtt, off: m.st - (m.ts + now) / 2, at: now });
            if (this.samples.length > 12) this.samples.shift();
            let best = this.samples[0]; for (const x of this.samples) if (x.rtt < best.rtt) best = x;
            this.offset = best.off;
          }
        } else if (topic === this.T.stage) {
          this.stageAt = now;
          if (m.t === "hb") { this.hb = m; this.hbAt = now; }
          if (this.onstage) this.onstage(m);
        }
      };
      c.onclose = () => { this.c = null; this._retry(); };
      this.ping();
    }).catch(() => this._retry());
  };
  PhoneLink.prototype._retry = function () {
    if (this.closed) return;
    const ms = Math.min(8000, 1000 * Math.pow(2, this.tries++));
    clearTimeout(this.rt); this.rt = setTimeout(() => this._connect(), ms);
  };
  PhoneLink.prototype.ping = function () { if (this.send({ t: "ping", ts: performance.now() })) this.pings++; };
  // msg: any object. Adds the name and a sequence number. Returns false if it couldn't go.
  PhoneLink.prototype.send = function (msg) {
    if (!this.c || !this.c.open) return false;
    msg.seq = ++this.seq;   // no names are sent: phones are anonymous ids
    return this.c.publish(this.T.phone(this.id), msg);
  };
  PhoneLink.prototype.setName = function (n) { this.name = String(n || "").trim().slice(0, 24); try { localStorage.setItem("btd.name", this.name); } catch {} };
  PhoneLink.prototype.bye = function () { if (this.c && this.c.open) this.c.publish(this.T.phone(this.id), { t: "bye" }); };
  PhoneLink.prototype.toStage = function (phoneMs) { return this.offset == null ? null : phoneMs + this.offset; };
  PhoneLink.prototype.toPhone = function (stageMs) { return this.offset == null ? null : stageMs - this.offset; };
  // -> { state: "solo" | "connecting" | "nostage" | "ok", text }
  PhoneLink.prototype.status = function () {
    if (!this.room) return { state: "solo", text: "Practice mode (no room)" };
    if (!this.c || !this.c.open) return { state: "connecting", text: `Connecting to room ${this.room}…` };
    if (performance.now() - this.stageAt > 5000) return { state: "nostage", text: `Room ${this.room}: waiting for the big screen…` };
    return { state: "ok", text: `Connected · room ${this.room}` + (this.rtt == null ? "" : ` · ${this.rtt} ms`) };
  };

  root.PhoneLink = PhoneLink;
})(typeof window !== "undefined" ? window : globalThis);
