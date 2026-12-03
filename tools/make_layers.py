"""Split any song into 6 layer files for Build the Drop, and find a seamless loop. Good for music that stem
separators don't handle (orchestral, acoustic): the layers are made from the recording itself and add back up to it
exactly, so the last unlock sounds like the original.

  1 Percussion  the percussive part (hits, attacks) from harmonic/percussive separation
  2 Bass        the sustained part below ~220 Hz
  3 Chords      220-600 Hz
  4 Middle      600-1300 Hz
  5 Melody      1.3-4 kHz (where a violin or flute tune and its brightness sit)
  6 Sparkle     above 4 kHz

Needs numpy, scipy, soundfile, librosa (a separate venv is fine) and ffmpeg for mp3 input.

    python tools/make_layers.py song.mp3 media/song --search 76 100 --beats 32

--search: where to look for the loop (seconds); --beats: loop length in beats. Prints the songs.js entry. Also writes
preview-loop.wav (the loop three times) and preview-build.wav (the loop with layers added one by one) to listen to.
"""
import argparse, json, os, numpy as np, soundfile as sf, librosa, scipy.signal as sg

NAMES = ["Percussion", "Bass", "Chords", "Middle", "Melody", "Sparkle"]
EDGES = [220, 600, 1300, 4000]          # Hz between the harmonic bands


def band_masks(freqs, edges, width=0.25):
    """Smooth band masks over frequency that sum to exactly 1 (log-frequency crossovers)."""
    lf = np.log2(np.maximum(freqs, 1.0))
    ups = [1 / (1 + np.exp(-(lf - np.log2(e)) / (width / 4))) for e in edges]   # 0 below edge, 1 above
    # bands: [1-u0, u0-u1, u1-u2, ..., u_last]
    out = [1 - ups[0]] + [ups[i] - ups[i + 1] for i in range(len(ups) - 1)] + [ups[-1]]
    return [np.clip(m, 0, 1) for m in out]


def make_layers(y, sr, n_fft=4096, hop=1024):
    """y: (channels, samples). Returns list of 6 arrays shaped like y; they sum to y (up to STFT round-off)."""
    X = [librosa.stft(c, n_fft=n_fft, hop_length=hop) for c in y]
    mag = np.mean([np.abs(x) for x in X], axis=0)
    Mh, Mp = librosa.decompose.hpss(mag, mask=True, margin=1.0, kernel_size=(17, 31))
    s = Mh + Mp + 1e-12; Mh, Mp = Mh / s, Mp / s
    freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)
    bands = band_masks(freqs, EDGES)
    masks = [Mp] + [Mh * b[:, None] for b in bands]
    out = []
    for M in masks:
        out.append(np.stack([librosa.istft(x * M, hop_length=hop, length=y.shape[1]) for x in X]))
    return out


def beat_grid(y_mono, sr, a, b, bpm_hint=None):
    """Beats around [a, b] seconds: librosa beats on that stretch only, then a straight-line fit (the tempo must be
    steady there). Returns period, offset (time of beat 0 on the fitted grid), residual sd."""
    lo, hi = max(0, a - 4), min(len(y_mono) / sr, b + 20)
    y = librosa.resample(y_mono[int(lo * sr):int(hi * sr)], orig_sr=sr, target_sr=22050)
    env = librosa.onset.onset_strength(y=y, sr=22050)
    kw = {"start_bpm": bpm_hint} if bpm_hint else {}
    _, beats = librosa.beat.beat_track(onset_envelope=env, sr=22050, units="time", tightness=100, **kw)
    t = beats + lo
    t = t[(t >= a - 2) & (t <= b + 16)]
    # fit by phase, not by counting (a skipped or extra beat would throw a count-based fit off): find the period
    # where all beats line up best, then the offset as their circular mean
    p0 = 60 / (bpm_hint or (60 / np.median(np.diff(t))))
    pers = np.linspace(p0 * 0.97, p0 * 1.03, 3001)
    R = np.abs(np.exp(2j * np.pi * t[None, :] / pers[:, None]).mean(axis=1))
    per = pers[np.argmax(R)]
    ph = np.angle(np.exp(2j * np.pi * t / per).mean())
    off = (ph / (2 * np.pi)) * per
    d = (t - off) / per; resid = (d - np.round(d)) * per
    good = np.mean(np.abs(resid) < 0.03)
    print(f"  beat fit: {len(t)} beats, median error {np.median(np.abs(resid))*1000:.1f} ms, {good*100:.0f}% within 30 ms")
    if good < 0.8:
        print(f"  WARNING: beats do not fit a steady tempo here: try --bpm or another --search")
    return per, off, resid.std()


def best_loop(y_mono, sr, per, off, a, b, nbeats):
    """Choose the loop start (a beat in [a, b]) whose loop end sounds most like its start, then fine-tune the loop
    length so the waveform lines up at the splice."""
    chroma = librosa.feature.chroma_cqt(y=y_mono, sr=sr, hop_length=512)
    env = librosa.onset.onset_strength(y=y_mono, sr=sr, hop_length=512)
    fr = lambda t: int(round(t * sr / 512))
    best = None
    k0 = int(np.ceil((a - off) / per)); k1 = int(np.floor((b - off) / per))
    for k in range(k0, k1 + 1):
        t0 = off + k * per; t1 = t0 + nbeats * per
        w = fr(2 * per)                                   # compare 2 beats after each point
        c0, c1 = chroma[:, fr(t0):fr(t0) + w], chroma[:, fr(t1):fr(t1) + w]
        e0, e1 = env[fr(t0):fr(t0) + w], env[fr(t1):fr(t1) + w]
        if c1.shape[1] < w: continue
        cs = np.sum(c0 * c1) / (np.linalg.norm(c0) * np.linalg.norm(c1) + 1e-9)
        es = np.corrcoef(e0, e1)[0, 1]
        score = cs + 0.5 * es + 0.3 * env[fr(t0) - 2:fr(t0) + 3].max() / (env.max() + 1e-9)   # prefer a strong beat
        if best is None or score > best[0]: best = (score, t0, t1)
    _, t0, t1 = best
    # fine alignment: cross-correlate 0.5 s after t0 with around t1 (±25 ms)
    L, R = int(0.5 * sr), int(0.025 * sr)
    i0, i1 = int(t0 * sr), int(t1 * sr)
    ref = y_mono[i0:i0 + L]
    seg = y_mono[i1 - R:i1 + L + R]
    cc = sg.correlate(seg, ref, mode="valid")
    lag = int(np.argmax(cc)) - R
    t1 = (i1 + lag) / sr
    # centre the loop's even beat grid on the music's actual beats (strongest onset near each grid beat)
    per2 = (t1 - t0) / nbeats
    times = librosa.times_like(env, sr=sr, hop_length=512)
    dev = []
    for k in range(nbeats + 1):
        g = t0 + k * per2; m = np.abs(times - g) < 0.08
        if m.any(): dev.append(times[m][np.argmax(env[m])] - g)
    dev = np.array(dev); shift = float(np.median(dev))
    print(f"  beats in the loop vs an even grid: median {np.median(np.abs(dev - shift))*1000:.0f} ms, 90% within {np.percentile(np.abs(dev - shift), 90)*1000:.0f} ms; grid moved {shift*1000:+.0f} ms")
    return t0 + shift, t1 + shift, best[0], lag / sr * 1000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("song"); ap.add_argument("out")
    ap.add_argument("--search", nargs=2, type=float, default=None, help="seconds: where to look for the loop")
    ap.add_argument("--beats", type=int, default=32)
    ap.add_argument("--bpm", type=float, default=None, help="tempo hint for the beat finder")
    ap.add_argument("--id", default=None); ap.add_argument("--title", default=None)
    ap.add_argument("--shake-beats", type=int, default=1)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    y, sr = librosa.load(a.song, sr=44100, mono=False)
    if y.ndim == 1: y = y[None, :]
    mono = y.mean(axis=0)
    dur = y.shape[1] / sr
    s0, s1 = a.search or (dur * 0.3, dur * 0.6)

    print("finding the beat and the loop…", flush=True)
    per, off, sd = beat_grid(mono, sr, s0, s1, a.bpm)
    t0, t1, score, lag = best_loop(mono, sr, per, off, s0, s1, a.beats)
    bpm = 60 * a.beats / (t1 - t0)
    print(f"  beat {per*1000:.1f} ms ({60/per:.2f} bpm, fit sd {sd*1000:.1f} ms); loop {t0:.3f}-{t1:.3f} s, {a.beats} beats = {bpm:.3f} bpm, splice nudge {lag:+.1f} ms, score {score:.2f}")

    print("making the layers…", flush=True)
    layers = make_layers(y, sr)
    err = np.abs(sum(layers) - y).max()
    print(f"  layers add back to the original within {err:.2e}")
    files = []
    for i, (name, L) in enumerate(zip(NAMES, layers)):
        f = os.path.join(a.out, f"{i + 1}-{name.lower()}.flac")
        sf.write(f, L.T, sr, subtype="PCM_24"); files.append(f)
        print(f"  {f}: rms {np.sqrt(np.mean(L ** 2)):.4f}")

    # previews
    i0, i1 = int(t0 * sr), int(t1 * sr)
    loop = y[:, i0:i1]
    sf.write(os.path.join(a.out, "preview-loop.wav"), np.concatenate([loop] * 3, axis=1).T, sr)
    build = [sum(layers[j][:, i0:i1] for j in range(k + 1)) for k in range(6)]
    sf.write(os.path.join(a.out, "preview-build.wav"), np.concatenate(build, axis=1).T, sr)
    print("  previews: preview-loop.wav (loop ×3), preview-build.wav (layers added one per loop)")

    rel = lambda f: os.path.relpath(f, os.getcwd()).replace(os.sep, "/")
    entry = {"id": a.id or os.path.basename(a.out.rstrip("/\\")), "title": a.title or os.path.splitext(os.path.basename(a.song))[0],
             "bpm": round(bpm, 4), "firstBeat": round(t0 % (60 / bpm * 4), 4), "loopFrom": round(t0, 4), "loopTo": round(t1, 4),
             "shakeBeats": a.shake_beats, "layers": [{"name": n, "file": rel(f)} for n, f in zip(NAMES, files)]}
    print("\nsongs.js entry:\n" + json.dumps(entry, indent=1))


if __name__ == "__main__":
    main()
