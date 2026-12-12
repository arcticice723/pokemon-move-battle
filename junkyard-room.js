const { randomBytes, randomInt } = require("node:crypto");

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_TTL = 15 * 60_000;
const RESUME_WINDOW = 25_000;
const MAX_ROOMS = 120;
const MAX_SPECTATORS = 8;
const SPECTATOR = 2;
const MAP_COUNTS = [3, 3, 2, 2];

function boundedInt(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function boundedNumber(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function validSnapshot(frame) {
  if (!frame || !boundedInt(frame.epoch, 1, 1_000_000) || !Array.isArray(frame.map) ||
      frame.map.length !== 2 || !boundedInt(frame.map[0], 0, 3) ||
      !boundedInt(frame.map[1], 0, MAP_COUNTS[frame.map[0]] - 1)) return false;
  const { hud, trucks, scrap } = frame;
  if (!Array.isArray(hud) || hud.length !== 10 || !Array.isArray(trucks) || trucks.length !== 2 ||
      !Array.isArray(scrap) || scrap.length > 32) return false;
  if (!hud.slice(0, 5).every(value => boundedInt(value, 0, 100_000_000)) ||
      !boundedNumber(hud[5], 0, 120) || !boundedNumber(hud[6], -0.1, 3) ||
      !boundedInt(hud[7], 0, 4) ||
      !hud.slice(8).every(value => typeof value === "string" && value.length <= 45)) return false;
  const validPose = (x, z, yaw) => boundedNumber(x, -18, 18) &&
    boundedNumber(z, -14, 14) && boundedNumber(yaw, -15, 15);
  if (!trucks.every(row => Array.isArray(row) && row.length === 7 &&
      validPose(row[0], row[1], row[2]) && boundedInt(row[3], -1, 63) &&
      boundedInt(row[4], -1, 1) && typeof row[5] === "boolean" && typeof row[6] === "boolean")) return false;
  return scrap.every(row => Array.isArray(row) && row.length === 6 &&
    boundedInt(row[0], 0, 63) && boundedInt(row[1], 0, 3) &&
    boundedInt(row[2], 0, 100_000_000) && validPose(row[3], row[4], row[5]));
}

function roomCode(rooms) {
  let code;
  do {
    code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  } while (rooms.has(code));
  return code;
}

module.exports = function attachJunkyardRooms(io) {
  const lobby = io.of("/junkyard");
  const rooms = new Map();

  function status(room) {
    const joined = room.players[1] !== null;
    const connected = room.players.every(player => player?.socket?.connected);
    const ready = connected && room.players.every(player => player.loaded);
    for (const member of [...room.players, ...room.spectators.values()]) {
      member?.socket?.emit("room-status", { code: room.code, joined, connected, ready, started: room.started });
    }
  }

  function remove(room, message) {
    if (rooms.get(room.code) !== room) return;
    rooms.delete(room.code);
    clearTimeout(room.expire);
    for (const player of [...room.players, ...room.spectators.values()]) {
      if (!player) continue;
      clearTimeout(player.disconnect);
      player.socket?.emit("room-ended", { message });
      if (player.socket) player.socket.data.room = null;
    }
  }

  function extend(room) {
    clearTimeout(room.expire);
    room.expire = setTimeout(() => remove(room, "This room expired. Create a new room to play again."), ROOM_TTL);
    room.expire.unref();
  }

  function attach(room, socket, role) {
    const player = room.players[role] ?? { token: randomBytes(24).toString("hex"), loaded: false };
    const previous = player.socket;
    clearTimeout(player.disconnect);
    player.socket = socket;
    player.lastInput = 0;
    player.lastFrame = 0;
    room.players[role] = player;
    socket.data.room = room;
    socket.data.role = role;
    if (previous && previous !== socket) {
      previous.data.room = null;
      previous.disconnect();
    }
    extend(room);
    return { code: room.code, token: player.token, role, started: room.started };
  }

  function attachSpectator(room, socket, spectator = { token: randomBytes(24).toString("hex") }) {
    const previous = spectator.socket;
    clearTimeout(spectator.disconnect);
    spectator.socket = socket;
    spectator.loaded = false;
    room.spectators.set(spectator.token, spectator);
    socket.data.room = room;
    socket.data.role = SPECTATOR;
    socket.data.spectator = spectator;
    if (previous && previous !== socket) {
      previous.data.room = null;
      previous.disconnect();
    }
    return { code: room.code, token: spectator.token, role: SPECTATOR, started: room.started };
  }

  lobby.use((socket, next) => {
    try {
      const origin = new URL(socket.handshake.headers.origin);
      const host = socket.handshake.headers.host;
      if (origin.host !== host) throw new Error();
      next();
    } catch {
      next(new Error("Open Junkyard Magnets on Nexus to play online."));
    }
  });

  lobby.on("connection", socket => {
    let lastRequest = 0;
    const allowLobbyRequest = (ack) => {
      if (typeof ack !== "function") return false;
      const now = Date.now();
      if (now - lastRequest < 350) {
        ack({ error: "Try again in a moment." });
        return false;
      }
      lastRequest = now;
      return true;
    };

    socket.on("create", (ack) => {
      if (!allowLobbyRequest(ack)) return;
      if (socket.data.room) return ack({ error: "Leave your current room first." });
      if (rooms.size >= MAX_ROOMS) return ack({ error: "Rooms are busy right now. Try again shortly." });
      const code = roomCode(rooms);
      const room = { code, players: [null, null], spectators: new Map(), started: false, frame: null };
      rooms.set(code, room);
      ack(attach(room, socket, 0));
      status(room);
    });

    socket.on("join", (request, ack) => {
      if (!allowLobbyRequest(ack)) return;
      if (socket.data.room) return ack({ error: "Leave your current room first." });
      const code = String(request?.code ?? "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return ack({ error: "Room not found. Check the code and try again." });
      if (room.players[1]) return ack({ error: "That room already has two players." });
      ack(attach(room, socket, 1));
      status(room);
    });

    socket.on("resume", (request, ack) => {
      if (!allowLobbyRequest(ack)) return;
      const room = rooms.get(String(request?.code ?? ""));
      const role = room?.players.findIndex(player => player?.token === request?.token) ?? -1;
      const spectator = room?.spectators.get(request?.token);
      if (role < 0 && !spectator) return ack({ error: "Couldn’t reconnect. Open the room again." });
      if (socket.data.room && socket.data.room !== room) return ack({ error: "Leave your current room first." });
      ack(spectator ? attachSpectator(room, socket, spectator) : attach(room, socket, role));
      status(room);
    });

    socket.on("watch", (request, ack) => {
      if (!allowLobbyRequest(ack)) return;
      if (socket.data.room) return ack({ error: "Leave your current room first." });
      const code = String(request?.code ?? "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return ack({ error: "Room not found. Check the code and try again." });
      if (room.spectators.size >= MAX_SPECTATORS) return ack({ error: "That room is full for spectators." });
      ack(attachSpectator(room, socket));
      status(room);
    });

    socket.on("start", (ack) => {
      if (typeof ack !== "function") return;
      const room = socket.data.room;
      if (!room || socket.data.role !== 0 || !room.players[1]?.socket?.connected) {
        return ack({ error: "Wait for your teammate to join." });
      }
      room.started = true;
      ack({ ok: true });
      status(room);
    });

    socket.on("loaded", () => {
      const room = socket.data.room;
      if (!room?.started) return;
      if (socket.data.role === SPECTATOR) {
        socket.data.spectator.loaded = true;
        if (room.frame) socket.emit("frame", room.frame);
        return;
      }
      room.players[socket.data.role].loaded = true;
      status(room);
    });

    socket.on("controls", (mask) => {
      const room = socket.data.room;
      if (!room?.started || socket.data.role !== 1 || !boundedInt(mask, 0, 31)) return;
      const player = room.players[1];
      const now = Date.now();
      if (now - player.lastInput < 24) return;
      player.lastInput = now;
      room.players[0].socket?.volatile.emit("controls", mask);
    });

    socket.on("frame", (frame) => {
      const room = socket.data.room;
      if (!room?.started || socket.data.role !== 0) return;
      const player = room.players[0];
      const now = Date.now();
      if (now - player.lastFrame < 30 || !validSnapshot(frame)) return;
      player.lastFrame = now;
      room.frame = frame;
      if (!room.renewed || now - room.renewed >= 60_000) {
        room.renewed = now;
        extend(room);
      }
      room.players[1]?.socket?.volatile.emit("frame", frame);
      for (const spectator of room.spectators.values()) {
        if (spectator.loaded) spectator.socket?.volatile.emit("frame", frame);
      }
    });

    socket.on("leave", () => {
      const room = socket.data.room;
      if (!room) return;
      if (socket.data.role === SPECTATOR) {
        const spectator = socket.data.spectator;
        clearTimeout(spectator.disconnect);
        room.spectators.delete(spectator.token);
        socket.data.room = null;
        return;
      }
      if (socket.data.role === 0 || room.started) {
        remove(room, "Your teammate left the room.");
      } else {
        clearTimeout(room.players[1].disconnect);
        room.players[1] = null;
        socket.data.room = null;
        status(room);
      }
    });

    socket.on("disconnect", () => {
      const room = socket.data.room;
      if (!room) return;
      const role = socket.data.role;
      if (role === SPECTATOR) {
        const spectator = socket.data.spectator;
        if (spectator.socket !== socket) return;
        spectator.socket = null;
        spectator.disconnect = setTimeout(() => room.spectators.delete(spectator.token), RESUME_WINDOW);
        spectator.disconnect.unref();
        return;
      }
      const player = room.players[role];
      if (player?.socket !== socket) return;
      player.socket = null;
      player.disconnect = setTimeout(() => {
        if (role === 0 || room.started) remove(room, "Your teammate disconnected.");
        else {
          room.players[1] = null;
          status(room);
        }
      }, RESUME_WINDOW);
      player.disconnect.unref();
      status(room);
    });
  });
};
