const byId = id => document.getElementById(id);
const clip = byId("clip-player");
let catalog = { packs: [], signedIn: false, ranked: false };
let mode = "artist";
let selected = null;
let game = null;
let gameType = null;
let busy = false;
let pollPending = false;
let revision = 0;
let rankingRevision = 0;
let roundKey = null;
let clipUrl = null;
let clockOffset = 0;
let clockState = null;
let expiryRetry = 0;
let roomScoreKey = null;

async function api(path, data) {
  const options = data === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  };
  const res = await fetch("/api/music" + path, options);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(payload.error || "Could not reach Music Guessing. Try again.");
    error.status = res.status;
    throw error;
  }
  return payload;
}

function message(text) {
  const status = byId("game-message");
  status.textContent = text;
  status.hidden = !text;
}

function focusIfHidden(element, fallback) {
  if (element.contains(document.activeElement)) fallback.focus();
}

function drawCatalog() {
  const list = byId("catalog");
  const term = byId("pack-search").value.trim().toLowerCase();
  const packs = catalog.packs.filter(pack => pack.mode === mode && pack.label.toLowerCase().includes(term));
  if (!packs.some(pack => pack.key === selected)) selected = packs[0]?.key ?? null;
  list.replaceChildren();
  for (const pack of packs) {
    const button = document.createElement("button");
    const rounds = document.createElement("small");
    button.type = "button";
    button.dataset.pack = pack.key;
    button.setAttribute("aria-pressed", String(selected === pack.key));
    button.textContent = pack.label;
    rounds.textContent = pack.rounds + " tracks";
    button.append(rounds);
    list.append(button);
  }
  if (!packs.length) {
    const empty = document.createElement("p");
    empty.textContent = term ? "No packs match this search." : "No packs available in this category.";
    list.append(empty);
  }
  drawSelection();
}

function drawSelection() {
  for (const button of byId("catalog").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.pack === selected));
  }
  byId("play-solo").disabled = busy || !selected;
  byId("create-room").disabled = busy || !selected || !catalog.signedIn;
  byId("join-button").disabled = busy || !catalog.signedIn;
  byId("pack-ranking").disabled = !selected;
  if (byId("pack-ranking").checked) loadRanking();
}

byId("modes").addEventListener("click", event => {
  const button = event.target.closest("[data-mode]");
  if (!button) return;
  mode = button.dataset.mode;
  byId("pack-search").value = "";
  for (const item of byId("modes").querySelectorAll("button")) {
    item.setAttribute("aria-pressed", String(item === button));
  }
  drawCatalog();
});
byId("pack-search").addEventListener("input", drawCatalog);
byId("catalog").addEventListener("click", event => {
  const button = event.target.closest("[data-pack]");
  if (!button) return;
  selected = button.dataset.pack;
  drawSelection();
});

async function loadRanking() {
  const version = ++rankingRevision;
  const list = byId("ranking");
  const status = byId("ranking-status");
  const query = new URLSearchParams({ scope: byId("scope").value });
  if (byId("pack-ranking").checked && selected) query.set("pack", selected);
  list.replaceChildren();
  status.textContent = "Loading scores…";
  try {
    const result = await api("/leaderboard?" + query);
    if (version !== rankingRevision) return;
    status.textContent = !result.available ? "Ranked scores are unavailable on this server."
      : result.scores.length ? "" : "No scores yet.";
    for (const score of result.scores) {
      const row = document.createElement("li");
      const points = document.createElement("strong");
      row.textContent = score.username + (score.yours ? " (you)" : "") + " · " + score.pack + " · ";
      points.textContent = score.score + " pts";
      row.append(points);
      list.append(row);
    }
  } catch (error) {
    if (version === rankingRevision) status.textContent = error.message;
  }
}

byId("scope").addEventListener("change", loadRanking);
byId("pack-ranking").addEventListener("change", loadRanking);

function updateClock() {
  if (!game) return;
  const now = Date.now() + clockOffset;
  if (game.phase === "countdown") {
    setText("room-status", "Starting in " + Math.max(0, Math.ceil((game.startsAt - now) / 1000)) + "s.");
  }
  if (!game.round) return;
  const seconds = Math.max(0, Math.min(20, (game.round.deadline - now) / 1000));
  setText("remaining", Math.ceil(seconds) + "s");
  byId("clock").value = seconds;
  if (seconds === 0 && gameType === "solo" && !game.round.answered && !busy && Date.now() >= expiryRetry) {
    expiryRetry = Date.now() + 3000;
    answer(null);
  }
}

function setText(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

function setClip(url) {
  if (clipUrl === url) return;
  clipUrl = url;
  byId("clip-error").hidden = true;
  clip.pause();
  clip.hidden = !url;
  if (url) clip.src = url;
  else clip.removeAttribute("src");
  clip.load();
}

function drawRoom() {
  const room = game;
  const inLobby = room.phase === "lobby";
  byId("room-invite").hidden = !inLobby;
  setText("room-label", "Room " + room.code + " · " + room.label);
  if (room.phase !== "countdown") {
    setText("room-status", inLobby ? "Share the code or invite link with your friends." : "");
  }
  const start = byId("start-room");
  if (!inLobby) focusIfHidden(start, byId("play-heading"));
  start.hidden = !inLobby || !room.host;
  start.disabled = busy || room.players.length < 2;
  const key = JSON.stringify(room.players);
  if (roomScoreKey !== key) {
    roomScoreKey = key;
    const scores = byId("room-scores");
    scores.replaceChildren();
    for (const player of room.players) {
      const row = document.createElement("li");
      row.textContent = player.username + " · " + player.score + " pts";
      scores.append(row);
    }
  }
}

function drawRound() {
  const round = game.round;
  const panel = byId("round");
  const hadRoundFocus = panel.contains(document.activeElement);
  if (!round) {
    if (hadRoundFocus) byId("play-heading").focus();
    panel.hidden = true;
    roundKey = null;
    setClip(null);
    return;
  }
  panel.hidden = false;
  setText("progress", "Track " + round.number + " of " + game.total);
  setText("score", "Score " + game.score);
  setText("streak", "Streak " + game.streak);
  const key = String(round.number);
  const choices = byId("answers");
  if (key !== roundKey) {
    const focusNextRound = roundKey !== null && hadRoundFocus;
    roundKey = key;
    choices.replaceChildren();
    round.options.forEach((title, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = title;
      button.dataset.choice = index;
      choices.append(button);
    });
    if (focusNextRound) {
      byId("question").tabIndex = -1;
      byId("question").focus();
    }
  }
  const prefix = gameType === "solo" ? "/solo/" + game.id : "/rooms/" + game.code;
  const focusedChoice = choices.contains(document.activeElement);
  const focusedAudio = document.activeElement === clip;
  setClip(round.clip ? "/api/music" + prefix + "/clip/" + round.clip : null);
  for (const button of choices.children) {
    button.disabled = busy || round.answered || Boolean(round.result);
    const index = Number(button.dataset.choice);
    button.dataset.result = round.result?.correct === index ? "correct"
      : round.result?.choice === index ? "wrong" : "";
  }

  let feedback = round.answered ? "Answer locked. Waiting for the round to end." : "";
  if (round.result) {
    const title = round.options[round.result.correct];
    const verdict = round.result.choice == null ? "Time’s up." : round.result.points ? "Correct." : "Incorrect.";
    feedback = verdict + " " + title + " · " + round.result.points + " pts · " + round.result.credit;
  }
  setText("feedback", feedback);
  const next = byId("next");
  next.hidden = gameType !== "solo" || !round.result;
  next.disabled = busy;
  next.textContent = round.number === game.total ? "Finish run" : "Next track";
  if ((focusedChoice || focusedAudio) && (round.answered || round.result)) {
    if (!next.hidden && !next.disabled) next.focus();
    else {
      byId("feedback").tabIndex = -1;
      byId("feedback").focus();
    }
  }
}

function showGame(state) {
  game = state;
  if (state !== clockState) {
    clockState = state;
    clockOffset = state.now - Date.now();
  }
  const finished = state.finished || state.phase === "finished";
  setText("play-heading", finished ? "Results" : gameType === "solo" ? state.label : "Private room");
  byId("room-info").hidden = gameType !== "room";
  if (gameType === "room") drawRoom();
  byId("summary").hidden = !finished;
  if (finished) {
    let summary = state.score + " points · " + state.correct + " of " + state.total + " correct.";
    if (gameType === "solo") summary += state.saved ? " Score saved." : " Practice run.";
    setText("summary-text", summary);
  }
  drawRound();
  updateClock();
}

function openGame(type, state) {
  gameType = type;
  expiryRetry = 0;
  roomScoreKey = null;
  byId("setup").hidden = true;
  byId("play").hidden = false;
  showGame(state);
  byId("play-heading").focus();
}

function leaveGame() {
  revision++;
  game = null;
  gameType = null;
  roundKey = null;
  setClip(null);
  message("");
  byId("play").hidden = true;
  byId("setup").hidden = false;
  const solo = byId("play-solo");
  if (solo.disabled) byId("pack-search").focus();
  else solo.focus();
}

async function act(work) {
  if (busy) return;
  busy = true;
  revision++;
  message("");
  byId("play-solo").disabled = true;
  byId("create-room").disabled = true;
  byId("join-button").disabled = true;
  byId("start-room").disabled = true;
  byId("next").disabled = true;
  try {
    await work();
  } catch (error) {
    message(error.message);
  } finally {
    busy = false;
    byId("play-solo").disabled = !selected;
    byId("create-room").disabled = !selected || !catalog.signedIn;
    byId("join-button").disabled = !catalog.signedIn;
    if (game) showGame(game);
  }
}

function gameAction(endpoint, body, after) {
  const current = game;
  const type = gameType;
  const prefix = type === "solo" ? "/solo/" + current.id : "/rooms/" + current.code;
  act(async () => {
    const version = revision;
    const state = await api(prefix + endpoint, body);
    if (version !== revision) return;
    game = state;
    if (after) after(state);
  });
}

function answer(choice) {
  if (!game?.round || game.round.answered || game.round.result) return;
  gameAction("/answer", { round: game.round.number, choice });
}

async function pollRoom() {
  if (gameType !== "room" || !game || game.phase === "finished" || busy || pollPending) return;
  const version = revision;
  pollPending = true;
  try {
    const state = await api("/rooms/" + game.code);
    if (version !== revision) return;
    message("");
    showGame(state);
  } catch (error) {
    if (version !== revision) return;
    if ([401, 403, 404].includes(error.status)) leaveGame();
    message(error.message);
  } finally {
    pollPending = false;
  }
}

byId("play-solo").addEventListener("click", () => act(async () => {
  openGame("solo", await api("/solo", { pack: selected }));
}));
byId("create-room").addEventListener("click", () => act(async () => {
  openGame("room", await api("/rooms", { pack: selected }));
}));
byId("join-form").addEventListener("submit", event => {
  event.preventDefault();
  act(async () => openGame("room", await api("/rooms/join", { code: byId("room-code").value })));
});
byId("start-room").addEventListener("click", () => gameAction("/start", {}));
byId("answers").addEventListener("click", event => {
  const button = event.target.closest("[data-choice]");
  if (button) answer(Number(button.dataset.choice));
});
byId("next").addEventListener("click", () => gameAction("/next", { round: game.round.number }, state => {
  if (state.finished) loadRanking();
}));
byId("back").addEventListener("click", leaveGame);
byId("copy-invite").addEventListener("click", async () => {
  const url = new URL("/music-guessing", location.origin);
  const code = game.code;
  url.searchParams.set("room", code);
  try {
    await navigator.clipboard.writeText(url.href);
    message("Invite link copied.");
  } catch {
    message("Send your friends room code " + code + ".");
  }
});
clip.addEventListener("error", () => { byId("clip-error").hidden = !clipUrl; });
byId("retry-audio").addEventListener("click", () => {
  if (clipUrl) {
    byId("clip-error").hidden = true;
    clip.load();
  }
});

const invite = new URLSearchParams(location.search).get("room");
if (invite && /^[a-f0-9]{10}$/i.test(invite)) byId("room-code").value = invite.toUpperCase();
api("/catalog").then(result => {
  catalog = result;
  byId("signin-hint").hidden = result.signedIn;
  if (result.signedIn && !result.ranked) {
    setText("ranked-hint", "Solo play is in practice mode on this server.");
    byId("ranked-hint").hidden = false;
  }
  drawCatalog();
}).catch(error => message(error.message));
loadRanking();
setInterval(updateClock, 200);
setInterval(pollRoom, 850);
