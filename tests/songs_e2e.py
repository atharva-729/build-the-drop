"""Checks the real-song paths of the stage (stems and one file) with test tones, plus the fallback when a file is
missing. Needs test files in media/test/ (gitignored), made with ffmpeg:

    for n in drums bass chords synth melody vocals; do ffmpeg -f lavfi -i sine=frequency=220:duration=20 -ac 2 media/test/$n.mp3; done
    ffmpeg -f lavfi -i sine=frequency=330:duration=20 media/test/mix.mp3
    py tests/songs_e2e.py
"""
import pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8766
fails = []
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SONGS = """(function (root) { root.SONGS = [
  { id: "demo", title: "Demo", synth: true },
  { id: "stems", title: "Test stems", bpm: 120, firstBeat: 0, loopFrom: 2, loopTo: 10,
    stems: { drums: "media/test/drums.mp3", bass: "media/test/bass.mp3", chords: "media/test/chords.mp3",
             synth: "media/test/synth.mp3", melody: "media/test/melody.mp3", vocals: "media/test/vocals.mp3" } },
  { id: "mix", title: "Test mix", bpm: 128, file: "media/test/mix.mp3" },
  { id: "missing", title: "Missing file", bpm: 120, file: "media/test/nope.mp3" },
]; })(window);"""


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg, flush=True)
    if not cond:
        fails.append(msg)


def main():
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    errors = []
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel="chrome", headless=True, args=["--autoplay-policy=no-user-gesture-required"])
            pg = b.new_page()
            pg.route("**/songs.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=SONGS))
            pg.on("pageerror", lambda e: errors.append(str(e)))
            pg.goto(f"http://127.0.0.1:{PORT}/?phones=here")
            pg.evaluate("localStorage.removeItem('btd.settings')")
            pg.reload()
            pg.wait_for_function("window.__stage", timeout=10000)
            pg.click("#bStart"); pg.wait_for_function("__stage.audio.state === 'lobby'", timeout=10000)

            pg.select_option("#song", "stems")
            pg.wait_for_function("__stage.audio.kind === 'stems' && __stage.audio.state === 'lobby'", timeout=20000)
            every = pg.evaluate("__stage.set.shakeEvery")
            check(abs(every - 0.5) < 0.01, f"stems: shake interval snapped to the song's beat: {every}")
            pg.click("#bGo"); time.sleep(0.5)
            for k in range(1, 7):
                pg.click("#bNext"); time.sleep(0.3)
                if k in (1, 3, 6):
                    time.sleep(2.4)   # changes land on the next bar line (2 s at 120 bpm)
                g = pg.evaluate("__stage.audio.layerList.map(n => +__stage.audio.stems[n].gain.gain.value.toFixed(2))")
                if k in (1, 3, 6):
                    check(sum(1 for x in g if x > 0.5) == k, f"stems: after {k} unlock(s), stem gains {g}")
            check(pg.evaluate("__stage.audio.state === 'done' && !__stage.audio.stems.drums.src.loop"), "stems: complete releases the loop")
            pg.click("#bBack"); time.sleep(2.6)
            g = pg.evaluate("__stage.audio.layerList.map(n => +__stage.audio.stems[n].gain.gain.value.toFixed(2))")
            check(sum(1 for x in g if x > 0.5) == 5, f"stems: ◀ Layer takes one away: {g}")

            pg.select_option("#song", "mix")
            pg.wait_for_function("__stage.audio.kind === 'mix' && __stage.audio.state === 'lobby'", timeout=20000)
            every = pg.evaluate("__stage.set.shakeEvery")
            check(abs(every - 60 / 128) < 0.01, f"one-file song at 128 bpm: shake interval {every:.3f} s")
            pg.click("#bGo"); time.sleep(0.3)
            f0 = pg.evaluate("__stage.audio.mix.filter.frequency.value")
            for _ in range(3):
                pg.click("#bNext"); time.sleep(0.4)
            time.sleep(1.5)
            f3 = pg.evaluate("__stage.audio.mix.filter.frequency.value")
            check(f3 > f0 * 3, f"one-file song: filter opens with layers ({f0:.0f} -> {f3:.0f} Hz)")
            names = pg.evaluate("__stage.audio.names()")
            check(names[0] == "Level 1", f"one-file song: chips read {names[:2]}…")

            if (ROOT / "media/cancan/1-percussion.flac").exists():
                pg2 = b.new_page(); pg2.on("pageerror", lambda e: errors.append("cancan: " + str(e)))
                pg2.goto(f"http://127.0.0.1:{PORT}/?phones=here")   # the real songs.js
                pg2.wait_for_function("window.__stage", timeout=10000)
                pg2.click("#bStart"); pg2.wait_for_function("__stage.audio.state === 'lobby'", timeout=10000)
                t = time.time()
                pg2.select_option("#song", "cancan")
                pg2.wait_for_function("__stage.audio.kind === 'stems' && __stage.audio.state === 'lobby'", timeout=60000)
                names = pg2.evaluate("__stage.audio.names()"); every = pg2.evaluate("__stage.set.shakeEvery")
                check(names[0] == "Percussion" and len(names) == 6, f"Can-Can: loaded 6 layers in {time.time() - t:.1f} s: {names}")
                check(abs(every - 2 * 60 / 161.8175) < 0.005, f"Can-Can: shake every {every:.3f} s (2 beats at 161.8 bpm)")
                L = pg2.evaluate("__stage.audio.loopRange(1e9)")
                check(abs(L["from"] - 90.394) < 0.001 and abs(L["to"] - 102.2593) < 0.002, f"Can-Can: loop {L['from']:.3f}-{L['to']:.3f} s")
                pg2.click("#bGo"); time.sleep(0.3)
                for _ in range(6):
                    pg2.click("#bNext"); time.sleep(0.2)
                time.sleep(3.2)
                g = pg2.evaluate("__stage.audio.layerList.map(n => +__stage.audio.stems[n].gain.gain.value.toFixed(2))")
                check(all(x > 0.9 for x in g) and pg2.evaluate("!__stage.audio.stems.Percussion.src.loop"), f"Can-Can: all layers in, loop released: {g}")
                pg2.close()
            else:
                print("(skipped the Can-Can check: media/cancan not here)")

            pg.select_option("#song", "missing")
            pg.wait_for_function("__stage.audio.state === 'lobby' && __stage.audio.kind === 'demo'", timeout=20000)
            note = pg.inner_text("#songNote")
            check("demo" in note.lower(), "missing file falls back to the demo beat: " + note)
            b.close()
    finally:
        srv.terminate()
    check(not errors, "no page errors" + ("" if not errors else ": " + " | ".join(errors[:5])))
    print("ALL PASS" if not fails else f"FAILED {len(fails)}")


if __name__ == "__main__":
    main()
