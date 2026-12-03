# Build the Drop

**A room full of people shakes their phones on the beat, together, to build a song layer by layer.**

Everyone scans a QR code on the big screen and shakes their phone like a salt shaker, once per beat. The screen
shows a glowing circle, with every phone as a dot around it, placed by *when* in the beat that phone shakes. When
enough of the room shakes together (the dots bunch up) and holds it for a few seconds, the next layer of the song
comes in. The built-in track is a happy, festival-style EDM anthem: it starts with **drums** (the kick is the beat to
shake on), then **bass → chords → arp → lead → vocals → THE DROP**. Each layer grows the circle. The song always moves
forward: with no sync the next layer still comes after 30 s, and the more the room shakes together, the faster it goes
(one layer every 6 s when the room is in sync).

- Works with **any song**: a song split into layer files (stems) gives the real layer-by-layer build; a single song file
  works too (each layer opens the sound a step). A built-in synthesised loop means it runs with no audio file at all.
- Phones send only their shake times (no microphone, no camera). Nothing to install; phones can be on mobile data.
- No server of our own: phones and the stage meet on a free public MQTT relay by room code.
- Tested with simulated phones through the real relay: **20, 50 and 100 phones** (see [Tests](#tests)).

## Running it at the party

1. **Laptop** (projector + speakers): in this folder run `python -m http.server 8000`, open http://localhost:8000/ in
   Chrome, press **F** for full screen. The host panel is on the right (**H** hides it).
2. Click **Start sound**. The drums start (a four-on-the-floor kick: that's the beat to shake on); the room code and
   QR code are on screen.
3. **Everyone** scans the QR code. Their phone opens https://atharva-729.github.io/build-the-drop/?r=ROOM. Tap
   **Start** (iPhone asks to allow motion: tap Allow). Shake down on every kick drum. Each phone says *Faster*, *Slower*,
   *Bit earlier/later* or **In sync ✓**, and flashes its ring on the beat.
4. The room stays open the whole time: latecomers just scan and join in.
5. When enough people are in, press **Go!** (or **G**). Now holding sync unlocks the layers.
6. When the last layer is in, the screen says **COMPLETE!**, every phone flashes and buzzes, and a real song is released
   from its loop to play on to the end. **Fade out** ends it; **Reset** goes back to the lobby for another round.

**Manual ways out, always there:** **Force next ▶** (**N**) unlocks the next layer by hand, **◀ Layer** (**B**) takes
one away, and **Fake room** (in the host panel) adds simulated phones with a chosen share in sync, so the host can
drive the whole show even if the relay or the phones fail.

The stage runs from the laptop rather than GitHub Pages so song files stay on the laptop. Phones can't open the
laptop's `localhost`, so the QR code points them at the GitHub Pages copy of the same page; both sides meet on the relay
by room code. (Opening the stage on GitHub Pages also works with the built-in beat.)

## The event log

The stage logs everything that happens, for looking back after the party: the stage starting, the relay connecting or
dropping, each phone joining, tapping Start, going quiet and coming back, its motion sensor turning off, leaving; Go,
every layer (with the score and how many were in sync), Force next, Reset, settings changes, the song, errors, and room
stats every 10 s (phones, counted, shaking, in sync, score, messages per second, lost messages, network lag).

- Phones are anonymous ids. **No names** are sent, shown or logged.
- Kept in the laptop browser's storage (last 5000 entries), so it survives a reload. **Download log** in the host
  panel (or **L**) saves it as a `.jsonl` file (one JSON object per line). The host panel shows the last few entries;
  the big screen shows none.

## Host settings

All in the host panel, remembered on the laptop. Defaults are in [`config.js`](config.js).

| Setting | Default | What it does |
|---|---|---|
| Shake every | 0.48 s (125 a minute) | The interval people shake at. The built-in beat follows it. With a real song it snaps to ½, 1, 2 or 4 of the song's beats. |
| Room in sync needed | 60% | Share of the room (phones heard from in the last 6 s) that must be in sync. Idle phones count against it. |
| Sync window ± | 90 ms | A phone is in sync if its shakes land within this of the room's sync point. |
| Tempo tolerance ± | 25% | How far off the target interval a phone's shaking may be. |
| In sync, next layer every | 6 s | How fast layers come while the room is in sync (the fastest it goes). |
| Without sync, next layer after | 30 s | The song moves on regardless: with no sync at all, the next layer comes after this long. Partial sync goes up to twice as fast; a room at the target goes at full speed. |
| Phones flash the beat | on | Each phone's ring flashes on the beat (shared clock). Makes sync much easier; turn off for a harder game. |
| Metronome click | off | An optional soft tick on the beat (the drums already carry it). |

**Rule of thumb for the room:** phones shaking at *random* timing land in the window by chance about 36% of the time
(±90 ms of a 500 ms beat), and a small room can score ~50% by luck. Keep "Room in sync needed" above that (60% default).
For a loose, drunk room: widen the window to ±120 ms or lower the share to 50%. For a challenge: ±60 ms and 75%.

## How it works

### Phone: one hit per shake

- `devicemotion` `accelerationIncludingGravity`; gravity is tracked with a slow low-pass filter and the rest is the
  phone's own movement.
- A salt-shaker shake ends each stroke with a sharp stop. If the movement is mostly vertical, the detector uses the
  acceleration along gravity (signed): its peak is the stop at the bottom of the stroke, the same point in the shake for
  everyone however they hold the phone. Sideways shakers fall back to the size of the movement.
- A peak counts when it is at least 6 m/s² and at least 40% of the phone's recent strongest shakes (adapts to gentle
  shakers), with at least 60% of the target interval between hits (a back-and-forth counts once).
- The phone shows each hit (the circle pops) and compares its own median interval and timing with the room's sync
  point, which arrives in the stage's heartbeat: *Faster / Slower / Bit earlier / Bit later / In sync ✓*.
- Screen wake lock; a **Tap to resume** screen if the motion sensor goes quiet (it clears itself when motion returns).

### Shared clock

Phones and the laptop have different clocks, and phones on mobile data are slower to reach the relay than phones on
Wi-Fi. Each phone pings the stage (10 quick pings, then one every 3 s); the stage answers with its own time; the phone
keeps the offset from the fastest round trip (`offset = stage time − (sent + received) / 2`). Shake times then go to
the stage on the stage's clock, so a phone's network delay doesn't make it look late. Measured through the public relay:
**clock error 3–9 ms** (phones given up to ±20 s of deliberate clock skew).

### Slow networks and phones that can't play

- **Slow or patchy networks:** each phone's shakes are judged on its own timeline. The stage measures how late each
  phone's reports arrive (batching + network) and looks at that phone's last 4 s *as of then*, so a phone on a slow
  mobile connection, or one that just stalled for a few seconds, isn't mistaken for one that stopped shaking. Shake times
  carry the shared clock, so late arrival doesn't make them look off the beat either.
- **Motion off / never started:** a phone that tapped Start but whose motion sensor delivers nothing (motion blocked in
  settings, unsupported browser) reports that, and a phone that scanned but never tapped Start sends no shakes. Neither
  counts towards the room's score: nothing can be done about them, so they don't hold the room back. They are shown in
  the host panel and logged.
- **People who don't know how to shake:** the detector takes any shaking style (up-down, sideways, back-and-forth,
  stirring, gentle wiggles, very hard shakes that max out the sensor) and only cares about one shake per beat. Shaking
  twice per beat still counts as on the beat. The phone says *Faster / Slower / Bit earlier / Bit later / In sync ✓*.

### Stage: who is in sync

Every 100 ms, for each phone, using its shakes from the last 4 s:

- **Tempo** = median gap between shakes. *On tempo* if within ±25% of the target, still shaking, and steady.
- **Timing (phase)** = where in the beat its shakes land, 0–1, averaged on the circle (so 0.98 and 0.02 average to 0).
- **Room sync point** = the timing where the most on-tempo phones agree (the biggest cluster within the window), not
  the plain average, so a room half in sync isn't dragged off by the other half.
- **In sync** = on tempo and within ±window of the sync point. **Score** = in sync ÷ phones heard from lately.
- Progress towards the next layer always moves: at full speed (a layer every 6 s) while the score is at or above the
  target, partly faster with partial sync, and at the slow baseline (a layer every 30 s) with none. It never goes back.
- Before **Go!**, all this is measured and shown (practice) but nothing unlocks.

On screen: each phone is a dot on the ring at its timing (green in sync, yellow on tempo but off the group, grey not
shaking on tempo); the shaded wedge is the sync window around the room's sync point; a small white dot sweeps the ring
once per beat; an arc around the circle fills with the hold; the circle grows with each layer.

### Audio

| Song kind | How the layers work |
|---|---|
| **Built-in track** (`synth.js`) | A happy, uplifting EDM anthem synthesised in code (major key, sidechain pumping, 125 a minute by default; tempo follows the shake interval). It **starts with drums** (four-on-the-floor kick, claps, hats: no metronome), then unlocks Bass (rolling off-beat), Chords (supersaws), Arp (plucky 16ths), Lead (the hook), Vocals (formant "oh/ah/hey" chops) and finally **THE DROP**: a beat of silence, an impact, and the full festival drop. While the room holds sync, a build-up grows with the progress (noise riser, snare roll getting denser, rising filter), and each unlock lands with an impact. |
| **Stems** | One file per layer (`drums`, `bass`, `chords`, `synth`, `melody`, `vocals`, any subset), all the same length. They play together, looping a section; each unlock fades the next stem in on the next bar line. When complete, the loop is released and the song plays on (put the loop before the drop, and the drop is the reward). |
| **Named layers** | The same as stems, with your own layer names (`layers: [{name, file}, …]`). [`tools/make_layers.py`](tools/make_layers.py) makes six from any recording: Percussion (the hits, by harmonic/percussive separation), then the sustained sound split by pitch range into Bass, Chords, Middle, Melody and Sparkle. They add back up to the original exactly. Made for music that stem separators can't split (orchestral, acoustic). |
| **One file** | Each unlock opens a low-pass filter a step (muffled → clear) and raises the volume. Layer chips read Level 1–6. |

Songs are listed in [`songs.js`](songs.js). Audio files go in `media/` and are **never committed**. The one exception is
the **Can-Can** (Offenbach, free to use): its six layers, cut to the loop and finale and compressed to about 5 MB, are in
`songs/cancan/`, so it plays even when the stage is opened from GitHub Pages.

**Making stems from any song:** [Demucs](https://github.com/adefossez/demucs) splits a song into drums, bass, vocals,
guitar, piano and other (`demucs -n htdemucs_6s song.mp3`). Map them onto the layers, e.g. `drums`, `bass`,
`chords: piano`, `synth: other`, `melody: guitar`, `vocals`. Set `bpm`, `firstBeat` (seconds to the first downbeat)
and `loopFrom`/`loopTo` (a section a few bars long, starting on a downbeat; the end snaps to whole bars).

Demucs is built for pop: on an orchestral recording (tried: Offenbach's Can-Can) nearly everything lands in "other" and
the drums, bass and vocals stems are close to silent. For music like that use
`python tools/make_layers.py song.mp3 media/song --search 77 98 --beats 32 --bpm 161 --shake-beats 2`: it makes the
six layers, finds the steadiest seamless loop in the search window (start on a strong beat, end matched to the start,
fine-aligned on the waveform), prints the `songs.js` entry, and writes `preview-loop.wav` and `preview-build.wav`
(the loop with layers added one at a time) to check by ear. `shakeBeats` sets the song's default shake interval in beats
(2 beats at 162 bpm = one shake every 0.74 s).

### Transport

A tiny MQTT-over-WebSocket client ([`relay.js`](relay.js), no library) on HiveMQ's free public broker (wss 8884), with
Mosquitto's as a fallback. Topics are named after the room code.

| Message | Who | How often |
|---|---|---|
| `s` `{h:[shake times on the stage clock], e: strength}` | phone → stage | every 0.5 s while shaking, every 2 s while still |
| `ping` / `pong` `{ts, st}` | phone ↔ stage | 10 at first, then every 3 s |
| `hb` heartbeat: beat grid, state, layers, score, sync point, window | stage → all | every second, and at once on a change |
| `bye` (also the MQTT last will) | phone → stage | on leaving |

At 100 phones the stage receives about 250 messages a second.

## Tests

No Node needed: everything runs in Chrome (headless) or Python + Playwright with the installed Chrome.

| Test | Run | What it checks |
|---|---|---|
| `tests/engine-test.html` | headless Chrome `--dump-dom` | Shake detector on simulated salt-shaker motion (random grips, sideways, gentle, too fast, too slow, lying still, walking); sync engine on simulated rooms of 1–100 phones; layer progression, drain, lobby, phones leaving, lost messages, speed |
| `tests/synth-test.html` | `py tests/run_synth.py` | The built-in beat rendered offline: every layer sounds, loudness rises with each layer, no clipping, tempo changes land on bar lines |
| `tests/songs_e2e.py` | `py tests/songs_e2e.py` | Stems, named layers (the Can-Can, if its files are in `media/`), one-file songs and the fallback when a file is missing |
| `tests/e2e.py` | `py tests/e2e.py` | The real page on localhost through the real relay: stage starts, a phone page joins from the join address, synthetic shakes on the beat count as in sync, a layer unlocks by itself, Force next completes, the phone shows the layers, Fake room adds 60 phones, no page errors |
| `tests/party_sim.py` | `py tests/party_sim.py 100 150` | **The party, simulated**: the real stage page plus 100 simulated phones over the real relay, with bad networks (busy Wi-Fi, slow mobile with stalls and dropouts, terrible) and all kinds of people (good, sloppy, random, wrong tempo, motion off, never started, quitting, leaving). Reports whether the room unlocks the layers, who counts in sync by kind and network, clock errors, load, and the event log |
| `tests/relay-load.html` | `py tests/run_load.py` | **Load test through the real public relay**: N simulated phones in one Chrome page, each on its own connection with a skewed clock, real clock sync and batching, plus a stage listener |
| `tools/fake-phones.html` | open in a browser | Fills a real stage's room with N simulated phones (share in sync, timing wobble, joining over a period) |

### Can it run for 100 people?

The party may have ~100 people; maybe 50 join. Results through the real public relay (3 Dec 2026, from India, one
laptop running all the simulated phones):

| Phones | In sync | Connected | Messages/s into stage | Lost | Lag p50 / p95 | Clock error p95 | Score (expected) |
|---|---|---|---|---|---|---|---|
| 20 | 80% | 20/20 | 47 | 0 | 172 / 186 ms | 8 ms | 0.87 (0.87) |
| 50 | 80% | 50/50 | 113 | 0 | 168 / 188 ms | 8 ms | 0.86 (0.87) |
| **100 (joined over 40 s)** | 80% | **100/100**, no retries | 232 (peak 283) | **0 of 18,630** | 170 / 393 ms | 7 ms | 0.88 (0.87) |
| 100 (all joined within 4 s) | 80% | 82/100 within the test (312 retries) | 145 (peak 197) | 0 | 170 / 184 ms | 9 ms | 0.85 (0.87) |
| 50 | 0% (random timing) | 50/50 | 113 | 0 | 164 / 184 ms | 9 ms | 0.42 (stays under the 60% bar) |

**Reading it:** once connected, the relay carried everything at 100 phones (no lost messages, steady ~170 ms lag,
clocks within 10 ms), and the measured sync score matched the true share in sync. A room shaking at random timing
stayed under the default 60% bar. The weak point is **connecting a burst**: with all 100 simulated phones opening their
connections within 4 s from one browser, connections queued up (a phone took up to ~6 s to connect, then retried); 82
were on within the test and the rest were still retrying. Spread over 40 s, all 100 connected first time (median 1.2 s,
slowest 5.7 s). Part of that queueing is from running all the phones in one browser on one laptop; real phones each
connect on their own. Phones wait up to 10 s for a connection and then keep retrying by themselves.

#### The party, simulated (bad networks, real people)

`py tests/party_sim.py 100 150`, 3 Dec 2026: the **real stage page** and 100 simulated phones over the public relay,
joining over 40 s. Networks: 40% good Wi-Fi, 25% busy Wi-Fi (+150 ms, stalls), 25% slow mobile (+400 ms ± 300, 3 s
stalls, dropped connections), 10% terrible (+1.2 s ± 0.8, 5 s stalls, dropouts every minute, 5% messages lost).
People: 45% good shakers, 20% sloppy (±90 ms wobble, miss 15% of beats), 8% random timing, 7% wrong tempo, 8% motion
blocked, 5% never tapped Start, 4% stop after 40 s, 3% leave.

| | Result |
|---|---|
| Phones the stage saw | 100 of 100 (log: 100 joins, 95 taps on Start, 8 motion-off, 3 leaves) |
| Layers after Go | **all 6 in 43 s** (at 6, 21, 27, 33, 37, 43 s) with the default settings |
| Room score | mean 0.68 (bar 0.60); counted ~84 phones (motion-off and never-started left out) |
| In sync, share of the time | good shakers 0.94, sloppy 0.54, random 0.39, wrong tempo 0, stopped 0.07 |
| By network | Wi-Fi 0.55, busy Wi-Fi 0.58, slow mobile 0.66, terrible 0.57: the network barely matters |
| Clock error p50 / p95 | Wi-Fi 4 / 15 ms, busy Wi-Fi 11 / 27, slow mobile 25 / 46, terrible 27 / 85 |
| Relay | 188 messages/s into the stage (peak 246), 57 dropped-and-reconnected phone connections |
| Stage | ~57 frames/s while drawing 100 dots, no page errors |

The margin over the bar is about 8 points. If the real crowd is sloppier than this one, lower "Room in sync needed" to
50% or widen the window, watching the % in the lobby before pressing Go; **Force next** is always there.

**Still to test with real people:** 100 real phones on the office Wi-Fi (all behind one public IP address) joining
within a minute or two. If many phones show "Connecting…" for long: they keep retrying by themselves; have people join
in waves; and the Fake room slider can carry the show.

## Real-phone checklist (before the room fills)

- [ ] iPhone (Safari): scan → Start → **Allow** motion → the circle pops on each shake → "In sync ✓" when shaking on the beat
- [ ] Android (Chrome): the same, plus a buzz when a layer unlocks
- [ ] One phone on mobile data and one on office Wi-Fi, both in sync with each other (green dots together on the stage)
- [ ] The phone ring flashes on the beat in time with the speakers (if it's consistently off, that's the speakers' delay; the sync still works because it compares phones with each other)
- [ ] Screen stays on for 5 minutes; locking and unlocking the phone brings it back (Tap to resume clears itself)
- [ ] A latecomer joins after **Go!** and is counted
- [ ] Laptop: QR scannable from the back of the room; sound through the speakers; **Force next** and **Fake room** work
- [ ] Tune "Room in sync needed" and "Sync window" with the actual crowd in the lobby (watch the % before pressing Go)

## Risks and fallbacks

| Risk | Fallback |
|---|---|
| Too hard: the room never reaches the target | Lower "Room in sync needed", widen "Sync window", shorten "Hold"; keep "Phones flash the beat" on; **Force next** |
| Too easy | Raise the share, narrow the window, turn off the phone beat flash |
| Phones slow to connect with a big crowd | They retry by themselves; join in waves; Fake room |
| Relay down | Fake room + Force next: the host plays it by hand, people still shake |
| Song file won't load | It falls back to the built-in beat automatically (the host panel says why) |
| iPhone motion refused | The phone shows how to fix it (close the tab, scan again, tap Allow) |

## Files

| File | What |
|---|---|
| `index.html` | The one page: stage on the laptop, phone view when opened with `?r=ROOM` |
| `stage.js`, `stage.css` | Room, QR, relay, sync loop, circle, host panel |
| `phone.js`, `phone.css` | Motion → shakes → batches, feedback, beat flash, layer lights |
| `shake.js` | Shake detector (pure logic) |
| `sync.js` | Sync engine, layer progression, simulated phones (pure logic) |
| `audio.js` | Audio engine: built-in beat, stems, one-file songs |
| `synth.js` | The built-in layered beat |
| `config.js` | Every tunable value |
| `log.js` | The stage's event log |
| `songs.js` | Song list |
| `relay.js`, `phonelink.js` | MQTT-over-WebSocket client; phone side of the relay with clock sync |
| `tools/fakephone.js`, `tools/fake-phones.html` | Simulated phones on the real relay |
| `vendor/qrcode.js` | qrcode-generator 1.4.4 (MIT) |

## License

MIT, see [LICENSE](LICENSE). `vendor/qrcode.js` is qrcode-generator by Kazuhiko Arase (MIT).
