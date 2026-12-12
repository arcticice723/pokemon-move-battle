const path = require("node:path");

// Original melodies and fictional credits written for the Nexus starter catalog.
const music = [
  ["Rain on Glass",       [0, 7, 10, 12, 10, 7, 3, 5],    [0, 3, 8, 10]],
  ["Paper Satellites",    [12, 10, 7, 3, 5, 7, 0, 7],   [0, 5, 8, 3]],
  ["Window Seat",         [3, 0, 3, 7, 5, 10, 7, 5],    [0, 8, 3, 10]],
  ["After the Rain",      [7, 12, 15, 14, 10, 7, 5, 3], [0, 10, 5, 8]],
  ["Midnight Circuit",    [0, 0, 12, 7, 0, 15, 12, 10], [0, 3, 10, 5]],
  ["Chrome Skyline",      [7, 9, 12, 16, 14, 12, 9, 4], [0, 9, 5, 7]],
  ["Redline Signal",      [0, 3, 6, 7, 12, 10, 6, 3],   [0, 6, 5, 3]],
  ["Escape Velocity",     [12, 7, 14, 7, 16, 9, 19, 11],[0, 7, 9, 5]]
];
const games = [
  ["Mosswood Entrance",   [0, 4, 7, 9, 7, 4, 2, 4],    [0, 5, 7, 0]],
  ["Lantern Keep",        [7, 4, 2, 0, 7, 9, 4, 2],    [0, 7, 5, 7]],
  ["The Hollow Bridge",   [0, 3, 7, 6, 3, 5, 1, 0],    [0, 1, 5, 7]],
  ["Firefly Festival",    [12, 9, 7, 4, 9, 11, 14, 16],[0, 9, 2, 7]],
  ["Tideglass Harbor",    [7, 12, 14, 12, 9, 4, 7, 2], [0, 4, 5, 7]],
  ["Current Below",       [0, 2, 3, 7, 2, 3, 5, 8],    [0, 10, 8, 5]],
  ["Where the Beacon Was",[12, 7, 4, 11, 7, 2, 9, 7],  [0, 7, 9, 4]],
  ["Stormgate Chase",     [0, 7, 3, 10, 7, 12, 8, 15],  [0, 8, 10, 3]]
];
const starterTracks = [
  ...music.map(([title, melody, chords], index) => {
    const electronic = index >= 4;
    return {
      title, melody, chords, style: electronic ? 1 : 0,
      artist: electronic ? "Quartz Relay" : "Marrow Lane",
      album: electronic ? "Signal Drift" : "Small Weather",
      genre: electronic ? "Synthwave" : "Lo-fi",
      credit: "Original Nexus track"
    };
  }),
  ...games.map(([title, melody, chords], index) => ({
    title, melody, chords, style: index < 4 ? 2 : 3,
    game: index < 4 ? "Lantern Vale" : "Lantern Vale: Tideglass",
    series: "Lantern Vale", credit: "Original Nexus demo soundtrack"
  }))
];

const clipCache = new WeakMap();
const SAMPLE_RATE = 22_050;
const TAU = 2 * Math.PI;
const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);

function renderClip(track) {
  if (clipCache.has(track)) return clipCache.get(track);
  const preset = [
    { root: 60, beat: 0.55, wave: 0, drums: 0.38 },
    { root: 55, beat: 0.44, wave: 1, drums: 0.70 },
    { root: 65, beat: 0.39, wave: 2, drums: 0.30 },
    { root: 62, beat: 0.51, wave: 3, drums: 0.42 }
  ][track.style];
  const duration = preset.beat * 16;
  const count = Math.ceil(SAMPLE_RATE * duration);
  const wav = Buffer.alloc(44 + count * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(count * 2, 40);

  const notes = track.melody.map(note => frequency(preset.root + note));
  const bassNotes = track.chords.map(note => frequency(preset.root - 24 + note));
  for (let i = 0; i < count; i++) {
    const time = i / SAMPLE_RATE;
    const beat = Math.floor(time / preset.beat);
    const beatTime = time % preset.beat;
    const halfTime = time % (preset.beat / 2);
    const note = notes[beat % notes.length];
    const pitch = TAU * note * beatTime;
    const envelope = Math.min(1, beatTime * 90) * Math.exp(-beatTime * 4);
    const fundamental = Math.sin(pitch);
    const harmonics = [
      fundamental + 0.23 * Math.sin(pitch * 2),
      fundamental + 0.35 * Math.sin(pitch * 3) + 0.13 * Math.sin(pitch * 5),
      Math.asin(fundamental) * 0.62 + 0.28 * Math.sin(pitch * 2),
      Math.sin(pitch + 0.6 * Math.sin(pitch * 2)) + 0.18 * Math.sin(pitch * 0.5)
    ];
    const bassNote = bassNotes[Math.floor(beat / 4)];
    const bass = Math.sin(TAU * (bassNote || bassNotes[3]) * beatTime) * envelope;
    const arp = Math.sin(TAU * note * (beat % 2 === 0 ? 1.5 : 2) * halfTime) *
      Math.min(1, halfTime * 100) * Math.exp(-halfTime * 19);
    const kick = (beat % 2 === 0 ? 1 : 0.3) *
      Math.sin(TAU * (45 * beatTime + 2 * (1 - Math.exp(-beatTime * 51)))) * Math.exp(-beatTime * 22);
    const hat = Math.sin(i * 2.772 + 2 * Math.sin(i * 0.89)) * Math.exp(-halfTime * 70);
    const fade = Math.min(1, (duration - time) * 12);
    const sample = (harmonics[preset.wave] * envelope * 0.42 + bass * 0.24 + arp * 0.1 +
      preset.drums * (kick * 0.24 + hat * 0.13)) * fade;
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), 44 + i * 2);
  }
  clipCache.set(track, wav);
  return wav;
}


const licensedMusic = [
  ["01", "Disco Lounge"],
  ["02", "Stringed Disco"],
  ["03", "Ether Disco"],
  ["04", "Disco con Tutti"],
  ["05", "Who Likes to Party"]
].map(([id, title]) => ({
  title, artist: "Kevin MacLeod", album: "Disco and Lounge", genre: "Disco",
  credit: "Kevin MacLeod (Incompetech) · CC BY 4.0 · excerpt",
  file: path.join(__dirname, "clips", id + ".mp3")
}));

const licensedSoundtracks = [
  ["06", "Glacier", "SnugglyBun"],
  ["07", "Underwater", "SnugglyBun"],
  ["08", "Snow Fort", "SnugglyBun"],
  ["09", "Crystal Mine", "SnugglyBun"],
  ["10", "Tropical Breeze", "Flan"]
].map(([id, title, author]) => ({
  title, game: "SuperTux",
  credit: author + " (SuperTux) · CC BY-SA 4.0 · excerpt",
  file: path.join(__dirname, "clips", id + ".mp3")
}));

const bundledTracks = [...starterTracks, ...licensedMusic, ...licensedSoundtracks];

module.exports = { bundledTracks, renderClip };
