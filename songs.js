// The song list. The engine works with any song: add an entry, put the audio file in media/ (never committed).
// Only `title` and `file` are needed. Without `dropAt` the stage finds the drop itself (the biggest jump in loudness).
// The built-in "Demo beat" is synthesised in code, so the engine runs with no audio file at all.
(function (root) {
  "use strict";
  root.SONGS = [
    { id: "demo", title: "Demo beat (built in)", synth: true },
    // { id: "mysong", title: "My song", file: "media/mysong.mp3",
    //   buildFrom: 30,   // seconds: where the muffled build loop starts (optional; default = a stretch before the drop)
    //   buildTo: 45,     // seconds: where it loops back (optional)
    //   dropAt: 61.5,    // seconds: the big moment (optional; found automatically if left out)
    // },
  ];
})(typeof window !== "undefined" ? window : globalThis);
