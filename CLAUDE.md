# Working notes for this repo

Read README.md first. Built 3 Dec 2026: shake-on-the-beat sync game (phones detect shakes, shared clock, stage unlocks
song layers drums → bass → chords → synth → melody → vocals). Tests: `tests/engine-test.html` (headless Chrome),
`py tests/run_synth.py`, `py tests/e2e.py`, `py tests/run_load.py` (real relay). Use `py` (3.14, has Playwright), not `python`.

## Context
- Built for a live party, today (3 Dec 2026), about 10–20 people realistically. It must work in the room. **Robust and
  forgiving beats features.** Always keep a manual way out (Force drop, Fake room slider).
- Song is **not decided**. The engine must work with any file in `songs.js`, plus the built-in synth beat.
- Came out of desk-band (`../desk-band`). Its band stage (`docs/band/stage.js`) has room/QR/heartbeat code and the
  "local stage sends phones to the live GitHub Pages phone page" logic (lines ~19–23) to copy.

## This laptop
- **No Node.** Run JS test pages in headless Chrome:
  `& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu --allow-file-access-from-files --dump-dom file:///.../tests/<page>.html`
  (add `--virtual-time-budget=400000` for pages that wait on timers). Python 3.14 + Playwright available. ffmpeg is in the WinGet Gyan.FFmpeg folder.
- **github.com and *.github.io are not reachable over HTTPS** from this laptop (git over SSH works). The user checks the
  live Pages site on their phone. No `gh` CLI: the user creates the GitHub repo and turns on Pages themselves.
- HiveMQ's public broker (wss 8884) is reachable; **test.mosquitto.org is not**, so the fallback broker can't be tested here.
- curl: add `--ssl-no-revoke` for HTTPS.

## Rules
- One page, one URL; phone vs stage chosen from the address. Show a visible version label on both, so a cached copy is obvious.
- Before calling anything ready: run the headless tests and the fake-phone relay load test, then give the user the
  real-phone checklist from the README (iPhone + Android).
- Song audio never goes in the repo (`media/` is gitignored). Only exception, agreed 3 Dec 2026: the compressed
  Can-Can layers in `songs/cancan/` (free to use), so the stage works from GitHub Pages. Ask before adding any other.
- Public GitHub repo: keep it neutral, personal work only (no employer or internal names, URLs or env var names).
  Check with `git grep -i` before each push.
