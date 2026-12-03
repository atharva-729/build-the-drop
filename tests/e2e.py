"""End-to-end check of the real pages through the real public relay (Playwright + installed Chrome).

Serves this folder on localhost, opens the stage, opens a phone page from the stage's join address, feeds the phone
synthetic salt-shaker motion on the beat it hears from the stage, and checks: the phone joins, its shakes reach the
stage on the shared clock, it counts as in sync, a layer unlocks by itself, Force next completes the song, the fake
room adds phones, and no page throws an error. Screenshots go to the folder given as the first argument (optional).

    py tests/e2e.py [screenshot-folder]
"""
import pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8765
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
fails = []
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg, flush=True)
    if not cond:
        fails.append(msg)


SHAKER = """
(() => {
  const P = window.__phone; let t0 = performance.now();
  window.__shaker = setInterval(() => {
    const L = P.link, hb = L.hb, now = performance.now();
    let a = 0;
    if (hb && L.offset != null) {
      const ep = hb.ep - L.offset, per = hb.per;
      const ph = ((now - ep - 40) / per) % 1;              // shakes land 40 ms after the beat (human + speaker delay)
      const x = (ph > 0.5 ? ph - 1 : ph) * per / 28;
      a = 0.35 * 18 * Math.cos(2 * Math.PI * ph) + 18 * Math.exp(-x * x);
    }
    const n = () => (Math.random() - 0.5) * 0.8;
    window.dispatchEvent(new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: n(), y: n(), z: 9.81 + a + n() }, interval: 16 }));
  }, 16);
})();
"""


def main():
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    errors = []
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel="chrome", headless=True, args=["--autoplay-policy=no-user-gesture-required"])
            ctx = b.new_context(viewport={"width": 1600, "height": 900})
            stage = ctx.new_page()
            stage.on("pageerror", lambda e: errors.append("stage: " + str(e)))
            stage.on("console", lambda m: errors.append("stage console: " + m.text) if m.type == "error" else None)
            stage.goto(f"http://127.0.0.1:{PORT}/?phones=here")
            stage.wait_for_function("window.__stage && window.__stage.broker", timeout=20000)
            check(True, "stage connected to the relay: " + stage.evaluate("__stage.broker"))
            ver = stage.inner_text("#sVer")
            check("v" in ver, "stage shows its version: " + ver)
            stage.click("#bStart")
            stage.wait_for_function("__stage.audio.state === 'lobby'", timeout=10000)
            check(True, "Start sound: demo beat running (lobby, click only)")
            # make the hold short for the test
            stage.evaluate("(() => { const h = document.getElementById('hold'); h.value = 3; h.dispatchEvent(new Event('input')); })()")
            join = stage.evaluate("__stage.joinUrl")
            check("?r=" in join, "join address: " + join)

            phone = b.new_context(viewport={"width": 390, "height": 800}, is_mobile=True, has_touch=True).new_page()
            phone.on("pageerror", lambda e: errors.append("phone: " + str(e)))
            phone.on("console", lambda m: errors.append("phone console: " + m.text) if m.type == "error" else None)
            phone.goto(join)
            check(phone.evaluate("document.documentElement.className") == "is-phone", "same page opens as the phone view with ?r=")
            phone.click("#pGo")
            phone.wait_for_function("__phone.link.offset != null && __phone.link.hb", timeout=20000)
            check(True, "phone: clock synced (offset %d ms, round trip %s ms)" % (phone.evaluate("__phone.link.offset"), phone.evaluate("__phone.link.rtt")))
            phone.evaluate(SHAKER)
            time.sleep(9)
            a = stage.evaluate("(() => { const a = __stage.eng.last; const p = a.list.find(x => !x.fake); return p && { alive: p.alive, onTempo: p.onTempo, inSync: p.inSync, tempo: p.tempo, n: p.n, score: a.score }; })()")
            check(bool(a) and a["alive"], f"stage hears the phone: {a}")
            check(bool(a) and a["onTempo"] and a["inSync"], "phone counts as on tempo and in sync")
            word = phone.inner_text("#pWord")
            check("sync" in word.lower(), "phone says: " + word)
            hits = phone.evaluate("__phone.det.hits")
            check(15 <= hits <= 22, f"phone detected {hits} shakes in ~9 s at 2 a second")
            if SHOTS:
                stage.screenshot(path=str(SHOTS / "stage-lobby.png")); phone.screenshot(path=str(SHOTS / "phone-insync.png"))

            stage.click("#bGo")
            stage.wait_for_function("__stage.eng.layers >= 1", timeout=15000)
            check(True, "Go: a layer unlocked by itself while in sync (%d)" % stage.evaluate("__stage.eng.layers"))
            time.sleep(2.5)
            chips = phone.evaluate("document.querySelectorAll('#pLayers span.on').length")
            check(chips >= 1, f"phone shows {chips} unlocked layer(s)")
            for _ in range(6):
                if stage.evaluate("__stage.eng.complete"):
                    break
                stage.click("#bNext"); time.sleep(0.3)
            check(stage.evaluate("__stage.eng.complete && __stage.audio.state === 'done'"), "Force next: all layers in, complete, audio released")
            time.sleep(2)
            check(phone.evaluate("document.querySelectorAll('#pLayers span.on').length") == 6, "phone shows all 6 layers")
            if SHOTS:
                stage.screenshot(path=str(SHOTS / "stage-complete.png")); phone.screenshot(path=str(SHOTS / "phone-complete.png"))

            stage.click("#bReset")
            stage.evaluate("(() => { document.querySelector('.h-fake').open = true; const f = document.getElementById('fakeN'); f.value = 60; f.dispatchEvent(new Event('input')); })()")
            time.sleep(5)
            a = stage.evaluate("(() => { const a = __stage.eng.last; return { joined: a.joined, alive: a.alive, inSync: a.inSync, score: a.score }; })()")
            check(a["joined"] >= 60, f"fake room: 60 fake phones + the real one: {a}")
            if SHOTS:
                stage.screenshot(path=str(SHOTS / "stage-fakeroom.png"))
            phone.evaluate("clearInterval(window.__shaker)")
            b.close()
    finally:
        srv.terminate()
    check(not errors, "no page errors" + ("" if not errors else ": " + " | ".join(errors[:5])))
    print("ALL PASS" if not fails else f"FAILED {len(fails)}")


if __name__ == "__main__":
    main()
