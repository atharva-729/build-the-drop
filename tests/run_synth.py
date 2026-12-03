"""Render tests/synth-test.html offline in Chrome and print the checks. py tests/run_synth.py [out.wav]"""
import pathlib, sys
from playwright.sync_api import sync_playwright
url = (pathlib.Path(__file__).parent / "synth-test.html").resolve().as_uri()
wavpath = sys.argv[1] if len(sys.argv) > 1 else None
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required"])
    pg = b.new_page()
    pg.on("console", lambda m: print("console:", m.text) if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: print("pageerror:", e))
    pg.goto(url)
    pg.wait_for_selector("#out[data-done]", timeout=170000)
    print(pg.inner_text("#out"))
    if wavpath:
        data = pg.evaluate("window.__wav ? Array.from(window.__wav) : null")
        if data:
            open(wavpath, "wb").write(bytes(data)); print("wrote", wavpath)
    b.close()
