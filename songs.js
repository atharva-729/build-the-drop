// The song list (the host picks one in the stage's host panel). Audio files go in media/ and are never committed.
// Three kinds:
//   synth: true   the built-in layered beat (no file). Its tempo follows the "Shake every" slider.
//   stems: {...}  a song split into layer files, unlocked in the order drums, bass, chords, synth, melody, vocals
//                 (any subset). Make them with Demucs: `demucs -n htdemucs_6s song.mp3` -> drums, bass, vocals,
//                 guitar, piano, other; map those onto the layer names. All stems must be the same length.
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
    { id: "demo", title: "Demo beat (built in)", synth: true },
    // { id: "mysong", title: "My song (stems)", bpm: 124, firstBeat: 0.35, loopFrom: 31.3, loopTo: 46.8,
    //   stems: { drums: "media/mysong/drums.wav", bass: "media/mysong/bass.wav", chords: "media/mysong/piano.wav",
    //            synth: "media/mysong/other.wav", melody: "media/mysong/guitar.wav", vocals: "media/mysong/vocals.wav" } },
    // { id: "other", title: "Another song (one file)", bpm: 128, file: "media/other.mp3", loopFrom: 30 },
  ];
})(typeof window !== "undefined" ? window : globalThis);
