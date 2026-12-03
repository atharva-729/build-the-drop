# Build the Drop

**A room full of people shakes their phones to bring a song to its drop.**

A song plays on the big screen, muffled and quiet, as if from the next room. Everyone scans a QR code and shakes their
phone. The harder and the more *together* the room shakes, the clearer and louder the song gets and a bar on the
screen fills. When most of the room keeps it up for a few beats, the song jumps to its big moment: the **drop**, with
the screen flashing and every phone lighting up. Slack off and the song sinks back under water.

- Works with **any song**: pick an audio file, the engine finds the drop (or you set it). A built-in synthesised beat
  means it runs with no audio file at all.
- Phones send only one number a few times a second (how hard they're shaking). **No microphone, no camera.**
- Nothing to install. Phones can be on mobile data. No server of our own.
- Built for 10–20 people; the design (one shared number, not one card per person) should hold for more. **Not yet tested at any size.**

> **Status: not built yet.** This README is the plan. Pieces copied from my earlier project
> [desk-band](https://github.com/atharva-729/desk-band) are in place: the relay, phone link, QR code and phone styling.

## How it will run

1. **Laptop** (plugged into a projector and proper speakers): in this folder run `python -m http.server 8000` and open
   http://localhost:8000/. Click **Start sound**. A room code and QR code appear.
2. **Everyone** scans the QR code. Their phone opens the phone page on GitHub Pages
   (https://atharva-729.github.io/build-the-drop/?r=ROOM). Tap **Start**, allow motion, keep the screen on.
3. **Laptop:** pick the song, press **Go**. The song starts muffled. Shake!
4. The drop fires on its own when the room gets there. **Force drop** is always one click away if the room is struggling.

The stage runs from the laptop, not GitHub Pages: the song file stays on the laptop, and a page served from
`localhost` can load it. Phones can't open the laptop's `localhost`, so the QR code points them at the GitHub Pages copy
of the phone page; both sides meet on the public relay by room code (the same trick desk-band's band stage uses).

## How it works

### Phone: shake strength

- `devicemotion` acceleration (with gravity), high-passed to drop gravity and slow arm movement.
- Shake strength = RMS of that over the last 250 ms, mapped to 0–1 (about 0 below 1 m/s², 1 at 15 m/s² and above;
  tune in `config.js`).
- Sends `{t:"e", e:0.63}` 5 times a second. Shows a big meter so people see it reacting, and flashes and vibrates
  (Android) on the drop.
- Screen wake lock; a clear "tap to resume" if motion stops arriving (iPhone permission, locked screen).

### Stage: room energy

- **Energy** = mean shake strength of the phones heard from in the last 2 s (smoothed: rises over ~1 s, falls over ~3 s).
- **Together** = share of those phones above 0.4.
- **Progress bar** fills while Together ≥ 70% (slider) and empties slowly otherwise. Full for 8 beats (~4 s) → **drop**.
- Works with 1 phone for testing; thresholds are shares, not head counts.

### Stage: the audio engine (song-agnostic)

One Web Audio graph: song → low-pass filter → gain → speakers.

| Phase | What plays |
|---|---|
| **Build** | A stretch of the song before the drop, looping seamlessly. Energy opens the filter (300 Hz muffled → fully open) and raises the volume. |
| **Drop** | Short riser and a beat of silence, then jump to `dropAt` with the filter fully open. Screen flash, phones flash. Plays for 30 s (setting). |
| **After** | Back to Build for another round, or fade out. |

- **Songs** are listed in [`songs.js`](songs.js): a title and a file in `media/`. `dropAt`, `buildFrom`, `buildTo` are
  optional.
- **Finding the drop automatically:** decode the file, measure loudness every 0.1 s, take the point in the middle 70%
  of the track where the next 4 s are loudest compared with the 4 s before. The stage shows it with **Preview drop**
  and ±0.5 s nudge buttons, so you check it by ear before the party.
- **Demo beat (built in):** synthesised in code, no file. Layers unlock with energy (hi-hat → kick → bass → chords),
  and the drop brings everything in at once. It keeps the engine testable and gives a fallback if a song file fails.
- **Song audio is never committed** (`.gitignore` blocks `media/*` and audio types). Use a file you own.

### Transport

Phones and stage meet on a free public MQTT broker (HiveMQ, wss port 8884) using topics named after the room code.
Client: [`relay.js`](relay.js), about 150 lines, no library. Phone messages: `e` (shake strength), `ping` (lag),
`bye`. Stage messages: a heartbeat every second carrying the phase (`build` / `drop` / `after`) so phones can react.

At 5 messages a second, 20 phones is 100 messages a second into the stage, and 100 phones is 500. Desk-band measured
300 of 300 messages delivered at 30 a second per phone; **many phones at once is untested.**

## Files

| File | What |
|---|---|
| `index.html` | *(to build)* One page: stage on the laptop, phone view when opened with `?r=ROOM` |
| `stage.js` | *(to build)* Room, QR, energy, progress, audio engine, drop finder, controls |
| `phone.js` | *(to build)* Motion → shake strength, meter, sending, drop flash |
| `synth.js` | *(to build)* The built-in demo beat |
| `config.js` | *(to build)* Every tunable value |
| `songs.js` | Song list |
| `relay.js`, `phonelink.js` | MQTT-over-WebSocket client and phone side of the relay (copied from desk-band) |
| `phone.css` | Phone styling (copied from desk-band) |
| `vendor/qrcode.js` | qrcode-generator 1.4.4 (MIT) |
| `tests/` | *(to build)* Headless tests (see below) |
| `tools/fake-phones.html` | *(to build)* N simulated phones over the real relay, each with a chosen shake pattern |

## Build plan and checks

1. **Engine first, no phones:** stage page with the demo beat and an on-screen "fake room" slider for energy and
   Together. Build → drop → after works by ear.
2. **Real songs:** load a file from `songs.js`, seamless build loop, filter and gain, drop finder with Preview and nudge.
3. **Phone page:** shake meter, sending, drop flash. Stage listens to the relay.
4. **Fake phones:** `tools/fake-phones.html?r=ROOM&n=20&mode=mixed` (idle, shaking, shaking in bursts, joining late, leaving).
5. **Tests, headless Chrome:**
   - `tests/engine-test.html`: energy, Together, progress, drop timing, drop finder on a generated test track.
   - Load test through the real relay: 20 fake phones, then 100. Record messages per second received, how many were
     lost, and lag.
6. **Real phones**, before the room fills up:
   - [ ] iPhone (Safari): Start → motion permission → meter moves when shaking → drop flash
   - [ ] Android (Chrome): the same, plus vibration on the drop
   - [ ] A phone on mobile data and one on office Wi-Fi
   - [ ] Screen stays on for 5 minutes
   - [ ] Laptop: projector shows the QR big enough to scan from the back; sound through the speakers; **Force drop** works
   - [ ] The song's drop lands on the right moment (Preview drop)

## Risks and fallbacks

| Risk | Fallback |
|---|---|
| Public relay slow or dropping messages with many phones | Lower the send rate (5 → 2 a second); the stage only needs a rough average |
| Relay down | **Force drop** + **Fake room** slider: the host plays it by hand, people still shake |
| Song file won't load or the drop is wrong | Built-in demo beat; drop time set by hand in `songs.js` |
| Someone's phone shows no motion | "Tap to resume" screen; the room average doesn't need everyone |
| GitHub Pages not live yet | Phones can't join; build and push the phone page first |

## License

MIT, see [LICENSE](LICENSE). `vendor/qrcode.js` is qrcode-generator by Kazuhiko Arase (MIT).
