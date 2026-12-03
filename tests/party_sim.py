"""The party, simulated: the REAL stage page and 100 simulated phones over the real public relay, with bad networks
and all kinds of shakers (see tools/fakephone.js: wifi / busy wifi / slow mobile / terrible networks; good, sloppy,
random, wrong-tempo, motion-blocked, never-started, quitting and leaving people). Phones join over 40 s, the host
presses Go, and the game runs. Reports whether the room unlocks the layers, who counts as in sync by kind and network,
clock errors, relay load, and what the stage's event log recorded.

    py tests/party_sim.py [phones] [play-seconds] [out-folder]
"""
import collections, json, pathlib, statistics, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8768
N = int(sys.argv[1]) if len(sys.argv) > 1 else 100
PLAY = int(sys.argv[2]) if len(sys.argv) > 2 else 150
OUT = pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else None
JOIN = 40
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def main():
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    errors, samples, persec = [], [], collections.defaultdict(lambda: [0, 0])
    try:
        with sync_playwright() as p:
            bs = p.chromium.launch(channel="chrome", headless=True, args=["--autoplay-policy=no-user-gesture-required"])
            stage = bs.new_page(viewport={"width": 1600, "height": 900})
            stage.on("pageerror", lambda e: errors.append("stage: " + str(e)))
            stage.goto(f"http://127.0.0.1:{PORT}/?phones=here")
            stage.evaluate("localStorage.clear()"); stage.reload()
            stage.wait_for_function("window.__stage && window.__stage.broker", timeout=30000)
            stage.click("#bStart"); stage.wait_for_function("__stage.audio.state === 'lobby'", timeout=15000)
            room = stage.evaluate("__stage.room")
            print(f"stage up, room {room}, relay {stage.evaluate('__stage.broker')}", flush=True)

            bp = p.chromium.launch(channel="chrome", headless=True)
            ph = bp.new_page()
            ph.on("pageerror", lambda e: errors.append("phones: " + str(e)))
            ph.goto(f"http://127.0.0.1:{PORT}/tools/fake-phones.html?r={room}&n={N}&mix=party&late={JOIN}")

            def snap():
                return stage.evaluate("""(() => { const S = __stage, a = S.eng.last;
                  return { t: performance.now(), joined: a.joined, counted: a.alive, inSync: a.inSync, onTempo: a.onTempo, score: a.score,
                    noMotion: a.noMotion, notStarted: a.notStarted, layers: S.eng.layers, hold: S.eng.hold, complete: S.eng.complete, rate: S.rate,
                    list: a.list.filter(x => !x.fake).map(x => [x.id, x.alive ? 1 : 0, x.inSync ? 1 : 0, Math.round(x.lag)]) }; })()""")

            t0 = time.time()
            while time.time() - t0 < JOIN + 8:
                s = snap(); print(f"  joining {time.time() - t0:5.0f} s: joined {s['joined']}, counted {s['counted']}, in sync {s['inSync']}, score {s['score']:.2f}", flush=True)
                time.sleep(5)
            stage.click("#bGo")
            print("Go!", flush=True)
            t1 = time.time(); unlocks = []
            last_layers = 0
            while time.time() - t1 < PLAY:
                s = snap(); s["since_go"] = time.time() - t1; samples.append(s)
                for pid, alive, ins, lag in s["list"]:
                    persec[pid][0] += 1; persec[pid][1] += ins
                if s["layers"] != last_layers:
                    unlocks.append((round(s["since_go"], 1), s["layers"])); last_layers = s["layers"]
                    print(f"  layer {s['layers']} at {s['since_go']:.0f} s after Go (score {s['score']:.2f}, {s['inSync']}/{s['counted']})", flush=True)
                if int(s["since_go"]) % 15 < 2:
                    print(f"  {s['since_go']:5.0f} s: joined {s['joined']} counted {s['counted']} in sync {s['inSync']} score {s['score']:.2f} layers {s['layers']} msgs/s {s['rate']}", flush=True)
                time.sleep(2)

            fakes = ph.evaluate("__fake.phones()")
            # the two browsers' clocks start at different moments: true offset = (phone origin - stage origin) - skew
            origin_diff = ph.evaluate("performance.timeOrigin") - stage.evaluate("performance.timeOrigin")
            log = stage.evaluate("__stage.log.items")
            fps = stage.evaluate("new Promise(r => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); })")
            ph.evaluate("document.getElementById('stop').click()")
            time.sleep(2)
            bp.close(); bs.close()
    finally:
        srv.terminate()

    # ---- report ----
    byid = {f["id"]: f for f in fakes}
    groups = collections.defaultdict(list)
    for pid, (n, ins) in persec.items():
        f = byid.get(pid)
        if f: groups[("kind", f["kind"])].append(ins / n); groups[("net", f["net"])].append(ins / n)
    clock = collections.defaultdict(list)
    for f in fakes:
        if f["offset"] is not None: clock[f["net"]].append(abs(f["offset"] - (origin_diff - f["skew"])))
    scores = [s["score"] for s in samples]
    ev = collections.Counter(e["ev"] for e in log)
    res = {
        "phones": N, "connectedAtEnd": sum(1 for f in fakes if f["connected"]), "joinedSeenByStage": max(s["joined"] for s in samples),
        "layersUnlocked": samples[-1]["layers"], "complete": samples[-1]["complete"], "unlocks(sec after Go, layer)": unlocks,
        "score": {"mean": round(statistics.mean(scores), 2), "median": round(statistics.median(scores), 2), "min": round(min(scores), 2)},
        "counted (mean)": round(statistics.mean(s["counted"] for s in samples), 1),
        "excluded: motion off / not started (last)": [samples[-1]["noMotion"], samples[-1]["notStarted"]],
        "msgsPerSec into stage (mean/max)": [round(statistics.mean(s["rate"] for s in samples)), max(s["rate"] for s in samples)],
        "share of time in sync, by kind": {k[1]: round(statistics.mean(v), 2) for k, v in sorted(groups.items()) if k[0] == "kind"},
        "share of time in sync, by network": {k[1]: round(statistics.mean(v), 2) for k, v in sorted(groups.items()) if k[0] == "net"},
        "clock error ms p50/p95 by network": {k: [round(statistics.median(v)), round(sorted(v)[int(0.95 * (len(v) - 1))])] for k, v in sorted(clock.items())},
        "phone dropouts (reconnects)": sum(f["drops"] for f in fakes),
        "stage frames/s (headless)": fps,
        "log events": dict(ev), "page errors": errors[:5],
    }
    print(json.dumps(res, indent=1))
    if OUT:
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"party-sim-{N}.json").write_text(json.dumps(res, indent=1))
        (OUT / f"party-sim-{N}-log.jsonl").write_text("\n".join(json.dumps(e) for e in log))


if __name__ == "__main__":
    main()
