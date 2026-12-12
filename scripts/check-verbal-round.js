const assert = require("node:assert/strict");
const base = new URL("/socket.io/?EIO=4&transport=polling", process.argv[2] || "http://localhost:3000");

async function request(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200);
  return response.text();
}

async function connect() {
  const handshake = await request(base);
  const url = new URL(base);
  url.searchParams.set("sid", JSON.parse(handshake.slice(1)).sid);
  const post = body => request(url, { method: "POST", body });
  const queue = [];
  async function read(name) {
    while (true) {
      if (!queue.length) queue.push(...(await request(url)).split(String.fromCharCode(30)));
      const packet = queue.shift();
      if (packet === "2") await post("3");
      if (packet.startsWith("40") && name === "connect") return JSON.parse(packet.slice(2));
      if (packet.startsWith("42")) {
        const [event, data] = JSON.parse(packet.slice(2));
        if (event === "guessRoomError") throw Error(data);
        if (event === name) return data;
      }
    }
  }
  await post("40");
  const { sid: id } = await read("connect");
  return { id, read, send: (name, data) => post("42" + JSON.stringify([name, data])), close: () => post("41") };
}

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

checkRound().catch(error => { console.error(error); process.exitCode = 1; });
