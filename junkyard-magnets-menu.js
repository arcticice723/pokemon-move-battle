"use strict";

const find = (id) => document.getElementById(id);
const panels = ["modes", "online", "join", "lobby"];
const gameUrl = "/games/junkyard-magnets/index.html";
const codePattern = /^[A-HJ-NP-Z2-9]{6}$/;

let socket;
let room;
let roomStatus;
let loaded = false;
let latestFrame = "";
let remoteInput = 0;
let inputReceivedAt = 0;
let requestPending = false;

function openMenu(panel, message = "") {
  find("menu").hidden = false;
  find("play").hidden = true;
  for (const name of panels) find(name).hidden = name !== panel;
  find("menu-error").textContent = message;
  if (panel === "join") {
    find("join-title").textContent = "Join a room";
    find("join-button").hidden = false;
    find("invite").focus();
  }
}

function showGame(online) {
  find("menu").hidden = true;
  find("play").hidden = false;
  find("local-controls").hidden = online;
  find("online-controls").hidden = !online || room?.role === 2;
  find("full-window").hidden = online;
  find("copy-watch-game").hidden = !online || room?.role === 2;
  find("game-status").textContent = online ? "Loading both players…" : "";
  const src = online ? gameUrl + "?online=1" : gameUrl;
  if (find("game").getAttribute("src") !== src) find("game").src = src;
}

function closeRoom(message = "") {
  if (socket) {
    if (socket.connected && room) socket.emit("leave");
    socket.disconnect();
    socket = undefined;
  }
  const wasOnline = Boolean(room) || message.length > 0;
  room = undefined;
  roomStatus = undefined;
  loaded = false;
  latestFrame = "";
  remoteInput = 0;
  inputReceivedAt = 0;
  find("game").removeAttribute("src");
  openMenu(wasOnline ? "online" : "modes", message);
}

function updateStatus(status) {
  if (!room || room.code !== status.code) return;
  roomStatus = status;
  if (status.started) {
    showGame(true);
    find("game-status").textContent = status.ready
      ? (room.role === 2 ? "Watching live" : room.role === 0 ? "You’re the amber forklift." : "You’re the teal forklift.")
      : (status.connected ? "Loading both players…" : "Waiting for your teammate to reconnect…");
  } else {
    find("room-code").textContent = status.code;
    find("room-status").textContent = room.role === 2 ? "Spectating. The yard will open when the host starts."
      : !status.joined ? "Waiting for a teammate…"
      : !status.connected ? "Waiting for your teammate to reconnect…"
      : room.role === 0 ? "Both players are here. Start when ready." : "Waiting for the host to start…";
    find("start").hidden = room.role !== 0;
    find("start").disabled = !status.connected;
  }
}

function makeSocket() {
  if (typeof window.io !== "function") throw new Error("The connection couldn’t load. Refresh and try again.");
  const connection = window.io("/junkyard", {
    transports: ["websocket"], forceNew: true, autoConnect: false,
    reconnectionAttempts: 10, reconnectionDelayMax: 2000, timeout: 5000
  });
  connection.on("room-status", updateStatus);
  connection.on("room-ended", ({ message }) => closeRoom(message));
  connection.on("controls", (mask) => {
    remoteInput = mask;
    inputReceivedAt = performance.now();
  });
  connection.on("frame", frame => { latestFrame = JSON.stringify(frame); });
  connection.on("disconnect", () => {
    if (!room) return;
    roomStatus = undefined;
    remoteInput = 0;
    const status = find("play").hidden ? "room-status" : "game-status";
    find(status).textContent = "Connection lost. Reconnecting…";
    find("start").disabled = true;
  });
  connection.on("connect", async () => {
    if (!room) return;
    try {
      const resumed = await connection.timeout(6000).emitWithAck("resume", { code: room.code, token: room.token });
      if (resumed.error) throw new Error(resumed.error);
      if (loaded) connection.emit("loaded");
    } catch (error) {
      closeRoom(error.message || "Couldn’t reconnect. Start a new room.");
    }
  });
  connection.io.on("reconnect_failed", () => closeRoom("Couldn’t reconnect. Start a new room."));
  return connection;
}

async function ensureConnection() {
  if (!socket) socket = makeSocket();
  if (socket.connected) return;
  const connection = socket;
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      connection.off("connect", onConnect);
      connection.off("connect_error", onError);
      if (error) reject(error);
      else resolve();
    };
    const onConnect = () => finish();
    const onError = () => finish(new Error("Couldn’t connect to online play. Try again shortly."));
    const timeout = setTimeout(onError, 6000);
    connection.once("connect", onConnect);
    connection.once("connect_error", onError);
    connection.connect();
  });
}

async function enterRoom(event, code, button) {
  if (requestPending) return;
  requestPending = true;
  button.disabled = true;
  find("menu-error").textContent = "";
  try {
    await ensureConnection();
    const request = code === undefined ? [] : [{ code }];
    const reply = await socket.timeout(6000).emitWithAck(event, ...request);
    if (reply.error) throw new Error(reply.error);
    room = reply;
    openMenu("lobby");
    updateStatus({ code: reply.code, connected: event === "join", joined: event === "join", started: Boolean(reply.started), ready: false });
  } catch (error) {
    find("menu-error").textContent = error.message || "Couldn’t reach online play.";
  } finally {
    button.disabled = false;
    requestPending = false;
  }
}

window.nexusJunkyard = Object.freeze({
  role: () => room?.role ?? -1,
  connected: () => Boolean(socket?.connected && roomStatus?.ready),
  loaded() {
    loaded = true;
    socket?.emit("loaded");
  },
  input: () => performance.now() - inputReceivedAt <= 320 ? remoteInput : 0,
  sendInput(mask) {
    if (room?.role === 1 && socket?.connected && roomStatus?.ready) socket.volatile.emit("controls", mask);
  },
  takeFrame() {
    const frame = latestFrame;
    latestFrame = "";
    return frame;
  },
  sendFrame(json) {
    if (socket?.connected && roomStatus?.ready) socket.volatile.emit("frame", JSON.parse(json));
  }
});

for (const button of document.querySelectorAll("[data-menu]")) {
  button.addEventListener("click", () => openMenu(button.dataset.menu));
}
for (const button of document.querySelectorAll("[data-leave]")) {
  button.addEventListener("click", () => closeRoom());
}
find("local").addEventListener("click", () => showGame(false));
find("create").addEventListener("click", () => enterRoom("create", undefined, find("create")));
function openWatch() {
  openMenu("join");
  find("join-title").textContent = "Watch a room";
  find("join-button").hidden = true;
}
find("watch").addEventListener("click", openWatch);
find("join").addEventListener("submit", (event) => {
  event.preventDefault();
  const code = find("invite").value.trim().toUpperCase();
  if (!codePattern.test(code)) {
    find("menu-error").textContent = "Enter the six characters from your teammate’s room.";
    return;
  }
  const watching = event.submitter?.value === "watch" || find("join-button").hidden;
  enterRoom(watching ? "watch" : "join", code, find(watching ? "watch-button" : "join-button"));
});
find("start").addEventListener("click", async () => {
  find("start").disabled = true;
  try {
    const result = await socket.timeout(6000).emitWithAck("start");
    if (result.error) throw new Error(result.error);
  } catch (error) {
    find("menu-error").textContent = error.message;
    find("start").disabled = !roomStatus?.connected;
  }
});
async function copyInvite(watch) {
  if (!room) return;
  const invite = new URL("/junkyard-magnets", window.location.origin);
  invite.searchParams.set("room", room.code);
  if (watch) invite.searchParams.set("watch", "1");
  const status = find(find("play").hidden ? "room-status" : "game-status");
  try {
    await navigator.clipboard.writeText(invite.href);
    status.textContent = watch ? "Spectator link copied." : "Invite copied.";
  } catch {
    status.textContent = "Share room code " + room.code + ".";
  }
}
find("copy").addEventListener("click", () => copyInvite(false));
find("copy-watch").addEventListener("click", () => copyInvite(true));
find("copy-watch-game").addEventListener("click", () => copyInvite(true));

const invite = new URLSearchParams(window.location.search).get("room")?.trim().toUpperCase();
if (codePattern.test(invite ?? "")) {
  find("invite").value = invite;
  if (new URLSearchParams(window.location.search).get("watch") === "1") openWatch();
  else openMenu("join");
}
