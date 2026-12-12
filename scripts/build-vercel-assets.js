const fs = require("node:fs");
const path = require("node:path");
const { brotliDecompressSync } = require("node:zlib");

const root = path.join(__dirname, "..");
const output = path.join(root, "public");
const assets = ["styles.css", "character-guess.css", "character-guess.js", "music-guessing.css", "music-guessing.js", "junkyard-magnets-menu.js", "jeopardy.html", "jeopardy.css", "jeopardy.js", "scattergories.html", "scattergories.css", "scattergories.js"];

fs.mkdirSync(path.join(output, "socket.io"), { recursive: true });
for (const asset of assets) {
  fs.copyFileSync(path.join(root, asset), path.join(output, asset));
}
const junkyard = path.join("games", "junkyard-magnets");
const junkyardSource = path.join(root, junkyard);
const junkyardOutput = path.join(output, junkyard);
const compressedEngine = path.join(junkyardSource, "index.wasm.br");
fs.cpSync(junkyardSource, junkyardOutput, { recursive: true, filter: file => file !== compressedEngine });
fs.writeFileSync(path.join(junkyardOutput, "index.wasm"), brotliDecompressSync(fs.readFileSync(compressedEngine)));

const socketClient = path.resolve(path.dirname(require.resolve("socket.io")), "../client-dist/socket.io.js");
fs.copyFileSync(socketClient, path.join(output, "socket.io", "socket.io.js"));
