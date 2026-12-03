"""Run tests/relay-load.html in Chrome (Playwright) through the real public relay and print the results.

    py tests/run_load.py                 # 20, 50 and 100 phones, 80% in sync, plus 50 phones at random timing
    py tests/run_load.py 100 0.8 60 400  # one run: phones, share in sync, seconds, ms between phones joining
"""
import json, pathlib, sys, time
from playwright.sync_api import sync_playwright

PAGE = (pathlib.Path(__file__).parent / "relay-load.html").resolve().as_uri()


def run(page, n, sync, secs, send=500, gap=40):
    page.goto(f"{PAGE}?n={n}&sync={sync}&secs={secs}&send={send}&gap={gap}")
    deadline = time.time() + secs + n * gap / 1000 + 60
    while time.time() < deadline:
        r = page.evaluate("window.__result || null")
        if r and r.get("phase") in ("done", "error"):
            return r
        time.sleep(2)
    return {"phase": "timeout", "last": page.evaluate("window.__result || null")}


def main():
    runs = [(20, 0.8, 40), (50, 0.8, 45), (100, 0.8, 50), (50, 0.0, 40)]
    if len(sys.argv) > 1:
        runs = [(int(sys.argv[1]), float(sys.argv[2]) if len(sys.argv) > 2 else 0.8, int(sys.argv[3]) if len(sys.argv) > 3 else 45)]
    gap = int(sys.argv[4]) if len(sys.argv) > 4 else 40
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", headless=True, args=["--allow-file-access-from-files"])
        for n, sync, secs in runs:
            page = b.new_page()
            r = run(page, n, sync, secs, gap=gap if len(sys.argv) > 4 else 40)
            print(json.dumps(r), flush=True)
            page.close()
            time.sleep(3)
        b.close()


if __name__ == "__main__":
    main()
