"""Render tests/synth-test.html offline in Chrome and print the checks.
py tests/run_synth.py [folder]   with a folder: also write the listening files (edm-progression.wav, edm-drop.wav) there."""
import base64, pathlib, sys
from playwright.sync_api import sync_playwright
url = (pathlib.Path(__file__).parent / "synth-test.html").resolve().as_uri()
outdir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required"])
    pg = b.new_page()
    pg.on("console", lambda m: print("console:", m.text) if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: print("pageerror:", e))
    pg.goto(url + ("?wav" if outdir else ""))
    pg.wait_for_selector("#out[data-done]", timeout=600000)
    text = pg.inner_text("#out")
    print(text)
    if outdir:
        wavs = pg.evaluate("window.__wavs || {}")
        outdir.mkdir(parents=True, exist_ok=True)
        for name, data in wavs.items():
            (outdir / name).write_bytes(base64.b64decode(data)); print("wrote", outdir / name)
    b.close()
    sys.exit(1 if "FAIL" in text else 0)
