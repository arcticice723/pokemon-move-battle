const assert = require("node:assert/strict");
const path = require("node:path");
const { once, on, EventEmitter } = require("node:events");
const io = require(path.join(path.dirname(require.resolve("socket.io")), "../client-dist/socket.io.js"));
const base = process.argv[2] || "http://localhost:3000";

async function connect() {
  const socket = io(base, { transports: ["websocket"], forceNew: true, reconnection: false, autoConnect: false });
  const events = new EventEmitter();
  const states = on(events, "guessState");
  const entries = on(events, "guessRoomEntered");
  socket.onAny((event, data) => events.emit(event, data));
  socket.on("guessRoomError", message => events.emit("error", Error(message)));
  const connected = once(events, "ready");
  socket.on("connect", () => events.emit("ready"));
  socket.on("connect_error", error => events.emit("error", error));
  socket.connect();
  await connected;
  return {
    id: socket.id,
    async read(name) {
      const stream = name === "guessState" ? states : entries;
      const { value } = await stream.next();
      return value[0];
    },
    send: (name, data) => socket.emit(name, data),
    close: () => socket.disconnect()
  };
}

const timeout = setTimeout(() => { console.error("Room test timed out."); process.exit(1); }, 30000);
async function checkRound() {
  const host = await connect();
  const guest = await connect();
  try {
    await host.send("createGuessRoom", { username: "Host", resumeToken: crypto.randomUUID(), mode: "local" });
    const { roomCode } = await host.read("guessRoomEntered");
    assert.equal((await host.read("guessState")).canStart, false);
    await guest.send("joinGuessRoom", { username: "Guest", resumeToken: crypto.randomUUID(), roomCode });
    const lobby = await host.read("guessState");
    assert.equal(lobby.started, false);
    assert.equal(lobby.canStart, true);
    await host.send("startGuessRound");
    const round = await host.read("guessState");
    assert.equal(round.mode, "local");
    assert.equal(round.currentTurnId, host.id);
    assert.equal(round.remainingMs, null);
    assert.equal(round.characters.find(player => player.id === host.id).character, null);
    const answer = round.characters.find(player => player.id === guest.id).character;
    await host.send("passLocalGuessTurn");
    assert.equal((await host.read("guessState")).currentTurnId, guest.id);
    await guest.send("guessCharacter", { guess: answer });
    assert.equal((await host.read("guessState")).characters.find(player => player.id === guest.id).solved, true);
    console.log("Verified verbal room creation, joining, host start, hidden character, pass, and guess.");
  } finally {
    await Promise.allSettled([host.close(), guest.close()]);
  }
}

checkRound().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => clearTimeout(timeout));
