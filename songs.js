// The song list (the host picks one in the stage's host panel). Audio files go in media/ and are never committed
// (the one exception is songs/cancan/, below).
// Three kinds:
//   synth: true   the built-in layered beat (no file). Its tempo follows the "Shake every" slider.
//   stems: {...}  a song split into layer files, unlocked in the order drums, bass, chords, synth, melody, vocals
//                 (any subset). Make them with Demucs: `demucs -n htdemucs_6s song.mp3` -> drums, bass, vocals,
//                 guitar, piano, other; map those onto the layer names. All stems must be the same length.
//   layers: [...] the same with your own layer names: [{ name, file }, ...] in unlock order (tools/make_layers.py
//                 makes these from any recording, e.g. orchestral music that stem separators can't split)
//   file: "..."   one ordinary song file: each layer opens the sound a step (muffled -> clear).
// For stems and files:
//   bpm        the song's tempo (needed: the shake interval snaps to it)
//   firstBeat  seconds to the first downbeat (default 0)
//   loopFrom   seconds: start of the section that loops while the room builds (must be a downbeat; default firstBeat)
//   loopTo     seconds: end of it (snapped to whole bars; default 8 bars). When all layers are in, the loop is
//              released and the song plays on: put the loop just before the drop.
(function (root) {
  "use strict";
  root.SONGS = [
    { id: "demo", title: "Party EDM (built in)", synth: true },
    // Made with tools/make_layers.py (orchestral music: layers by sound type and pitch range, they add up to the
    // original). The loop is the main theme (32 beats); when complete it plays on through the finale.
    // The one song in the repo (free to use), so the stage works from GitHub Pages too: the layers are cut to the
    // last 44 s of the recording (from 88 s: loop + finale) and compressed (Opus), about 5 MB in all.
    { id: "cancan", title: "Can-Can (Offenbach)", bpm: 161.8175, loopFrom: 2.394, loopTo: 14.2593, shakeBeats: 2,
      layers: [
        { name: "Percussion", file: "songs/cancan/1-percussion.ogg" },
        { name: "Bass", file: "songs/cancan/2-bass.ogg" },
        { name: "Chords", file: "songs/cancan/3-chords.ogg" },
        { name: "Middle", file: "songs/cancan/4-middle.ogg" },
        { name: "Melody", file: "songs/cancan/5-melody.ogg" },
        { name: "Sparkle", file: "songs/cancan/6-sparkle.ogg" },
      ] },
    // { id: "mysong", title: "My song (stems)", bpm: 124, firstBeat: 0.35, loopFrom: 31.3, loopTo: 46.8,
    //   stems: { drums: "media/mysong/drums.wav", bass: "media/mysong/bass.wav", chords: "media/mysong/piano.wav",
    //            synth: "media/mysong/other.wav", melody: "media/mysong/guitar.wav", vocals: "media/mysong/vocals.wav" } },
    // { id: "other", title: "Another song (one file)", bpm: 128, file: "media/other.mp3", loopFrom: 30 },
  ];
})(typeof window !== "undefined" ? window : globalThis);
