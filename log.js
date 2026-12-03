// The stage's event log: everything that happens (phones joining and leaving, layers, settings, relay trouble, room
// stats every 10 s). Phones appear only as anonymous ids, never names. Kept in memory and in this browser's storage
// (the last 5000 entries, so it survives a reload and never fills the storage), downloadable as JSON lines.
// It must never break the stage: every step is wrapped.
(function (root) {
  "use strict";
  function EventLog(key, max) {
    this.key = key; this.max = max || 5000; this.items = []; this.dirty = false; this.listeners = [];
    try { const s = localStorage.getItem(key); if (s) this.items = JSON.parse(s) || []; } catch { this.items = []; }
    this.saver = setInterval(() => this.save(), 3000);
    window.addEventListener("pagehide", () => this.save());
  }
  EventLog.prototype.add = function (ev, data) {
    try {
      const e = Object.assign({ at: new Date().toISOString(), ev }, data || {});
      this.items.push(e);
      if (this.items.length > this.max + 200) this.items.splice(0, this.items.length - this.max);
      this.dirty = true;
      for (const f of this.listeners) { try { f(e); } catch {} }
      return e;
    } catch { return null; }
  };
  EventLog.prototype.save = function () {
    if (!this.dirty) return;
    try { localStorage.setItem(this.key, JSON.stringify(this.items.slice(-this.max))); this.dirty = false; }
    catch { try { this.items = this.items.slice(-Math.floor(this.max / 2)); localStorage.setItem(this.key, JSON.stringify(this.items)); } catch {} }
  };
  EventLog.prototype.text = function () { return this.items.map((e) => JSON.stringify(e)).join("\n") + "\n"; };
  EventLog.prototype.download = function (prefix) {
    try {
      this.save();
      const d = new Date(), pad = (n) => String(n).padStart(2, "0");
      const name = `${prefix || "log"}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.jsonl`;
      const url = URL.createObjectURL(new Blob([this.text()], { type: "application/x-ndjson" }));
      const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {}
  };
  EventLog.prototype.clear = function () { this.items = []; this.dirty = true; this.save(); };
  EventLog.prototype.on = function (f) { this.listeners.push(f); };

  root.EventLog = EventLog;
})(typeof window !== "undefined" ? window : globalThis);
