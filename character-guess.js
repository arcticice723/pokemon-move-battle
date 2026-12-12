const $ = id => document.getElementById(id);
const entryViews = { solo: "soloGame", multiplayer: "multiplayerMenu", create: "createForm", join: "joinForm" };
let mode = new URLSearchParams(location.search).get("mode");
const socket = io({ transports: ["websocket"], autoConnect: mode !== "solo" });
const sessionKey = "nexusCharacterRoom";
const settingsKeys = ["genre", "franchise", "maxPlayers", "askSeconds", "answerSeconds"];
let roomCode = "";
let resumeToken = "";
let entering = false;
let state = null;
let topics = [];
let appliedSettings;
let deadline;
let dialogScene;
let reviewedResult;

function show(id, visible) {
  $(id).classList.toggle("hidden", !visible);
}

function showEntry() {
  show("modeMenu", !Object.hasOwn(entryViews, mode));
  for (const [key, view] of Object.entries(entryViews)) show(view, mode === key);
}
showEntry();

function feedback(message) {
  $(roomCode ? "roomStatus" : "entryStatus").textContent = message;
  $("dialogFeedback").textContent = message;
}

function setEntering(busy) {
  entering = busy;
  $("joinBtn").disabled = busy;
  $("createBtn").disabled = busy;
}

function join(create) {
  if (entering || roomCode) return;
  const username = create ? $("username").value.trim() :
    "Guest-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(36).padStart(4, "0").slice(-4).toUpperCase();
  const code = $("roomCodeInput").value.trim();
  if (!username) {
    $("username").focus();
    return feedback("Enter your name first.");
  }
  if (!create && !/^\d{5}$/.test(code)) {
    $("roomCodeInput").focus();
    return feedback("Enter the 5-digit room code.");
  }
  if (!socket.connected) return feedback("Connecting to the game server. Try again in a moment.");
  resumeToken = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, "0")).join("");
  setEntering(true);
  feedback(create ? "Creating room…" : "Joining room…");
  socket.emit(create ? "createGuessRoom" : "joinGuessRoom", { username, roomCode: code, resumeToken, mode: $("playMode").value });
}

function exitRoom(message = "") {
  sessionStorage.removeItem(sessionKey);
  $("roomCodeInput").value = roomCode || $("roomCodeInput").value;
  roomCode = "";
  state = null;
  appliedSettings = undefined;
  deadline = undefined;
  updateDialog(null);
  mode = "multiplayer";
  history.replaceState(null, "", "?mode=multiplayer");
  showEntry();
  setEntering(false);
  show("entry", true);
  show("room", false);
  feedback(message);
  $("multiplayerMenu").querySelector("a").focus();
}

function send(event, data) {
  if (!socket.connected) {
    feedback("Waiting to reconnect to the room.");
    return false;
  }
  feedback("");
  socket.emit(event, data);
  return true;
}

$("joinForm").onsubmit = event => {
  event.preventDefault();
  join(false);
};
$("createForm").onsubmit = event => {
  event.preventDefault();
  join(true);
};
$("leaveBtn").onclick = () => {
  if (send("leaveGuessRoom")) exitRoom();
};
$("copyBtn").onclick = async () => {
  try {
    await navigator.clipboard.writeText(roomCode);
    $("copyLabel").textContent = "Copied";
    feedback("Room code copied.");
  } catch {
    feedback("Share room code " + roomCode + ".");
  }
};

socket.on("connect", () => {
  const saved = JSON.parse(sessionStorage.getItem(sessionKey) || "null");
  if (!saved) return feedback("");
  resumeToken = saved.resumeToken;
  setEntering(true);
  feedback("Rejoining your room…");
  socket.emit("resumeRoom", { ...saved, game: "character" });
});
socket.on("disconnect", () => {
  setEntering(false);
  feedback("Connection lost. Reconnecting…");
});
socket.on("connect_error", () => feedback("Could not connect to the game server. Retrying…"));
socket.on("guessResumeFailed", () => exitRoom("Your room session expired. Enter a code to join again."));
socket.on("guessSessionMoved", () => exitRoom("Your room session moved to another tab."));
socket.on("guessRoomError", message => {
  setEntering(false);
  feedback(message);
});

function appendChat({ username, message }) {
  const log = $("chatLog");
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 30;
  const row = document.createElement("p");
  const name = document.createElement("strong");
  name.textContent = username;
  row.append(name, document.createTextNode(": " + message));
  log.append(row);
  if (log.children.length > 50) log.firstElementChild.remove();
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

socket.on("guessRoomEntered", data => {
  const firstEntry = !roomCode;
  roomCode = data.roomCode;
  topics = data.topics;
  sessionStorage.setItem(sessionKey, JSON.stringify({ roomCode, resumeToken }));
  $("username").value = data.username;
  $("roomCode").textContent = roomCode;
  $("copyBtn").setAttribute("aria-label", "Copy room code " + roomCode);
  $("copyLabel").textContent = "Copy";
  $("chatLog").replaceChildren();
  if (firstEntry) {
    for (const id of ["chatInput", "questionInput", "guessInput"]) $(id).value = "";
  }
  setEntering(false);
  show("entry", false);
  show("room", true);
  data.chat.forEach(appendChat);
  $("chatLog").scrollTop = $("chatLog").scrollHeight;
  feedback("");
  if (firstEntry) $("roomTitle").focus();
});
socket.on("guessChat", appendChat);

function profileAvatar({ avatarData, username }) {
  const avatar = document.createElement(avatarData ? "img" : "span");
  avatar.className = "guess-avatar";
  if (avatarData) {
    avatar.src = avatarData;
    avatar.alt = "";
  } else {
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = Array.from(username)[0].toUpperCase();
  }
  return avatar;
}

function renderMembers(listId, members, emptyText) {
  const rows = members.map(member => {
    const row = document.createElement("li");
    row.className = "guess-member";
    const current = member.id === state.currentTurnId;
    if (current) row.setAttribute("aria-current", "true");

    const details = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = member.username + (member.id === socket.id ? " (you)" : "");
    details.append(label);
    const flags = [current && (member.id === socket.id ? "Your turn" : "Taking a turn"),
      member.id === state.hostId && "Host", member.away && "Reconnecting"].filter(Boolean);
    if (flags.length) {
      const meta = document.createElement("small");
      meta.textContent = flags.join(" · ");
      details.append(meta);
    }
    row.append(profileAvatar(member), details);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.className = "guess-empty";
    empty.textContent = emptyText;
    rows.push(empty);
  }
  $(listId).replaceChildren(...rows);
}

function setOptions(id, values, allLabel) {
  $(id).replaceChildren(new Option(allLabel, "all"), ...[...new Set(values)].sort().map(value => new Option(value)));
}

function selectFranchises(selection) {
  const genre = $("genre").value;
  setOptions("franchise", topics.filter(topic => genre === "all" || topic.genre === genre).map(topic => topic.franchise), "All franchises");
  $("franchise").value = [...$("franchise").options].some(option => option.value === selection) ? selection : "all";
}

function renderSettings() {
  const editable = state.hostId === socket.id && !state.started;
  const { settings } = state;
  const signature = JSON.stringify(settings);
  if (signature !== appliedSettings || !editable) {
    const changed = appliedSettings !== undefined && signature !== appliedSettings;
    appliedSettings = signature;
    setOptions("genre", topics.map(topic => topic.genre), "All topics");
    $("genre").value = settings.genre;
    selectFranchises(settings.franchise);
    for (const key of settingsKeys.slice(2)) $(key).value = settings[key];
    if (changed && editable) feedback("Game settings saved.");
  }
  const verbal = state.mode === "local";
  show("chatPanel", !verbal);
  show("askTimerSetting", !verbal);
  show("answerTimerSetting", !verbal);
  $("settingsFields").disabled = !editable;
  show("saveSettings", editable);
  $("settingsHint").textContent = state.started ? "Settings are locked for this round." :
    editable ? "Changes apply when you save." : "The host manages these settings.";
  $("matchTopic").textContent = settings.franchise !== "all" ? settings.franchise :
    settings.genre === "all" ? "All topics" : settings.genre;
}

function updateStartButton() {
  const unsaved = settingsKeys.some(key => $(key).value !== String(state.settings[key]));
  $("saveSettings").disabled = !unsaved;
  $("startBtn").disabled = !state.canStart || unsaved;
}

$("genre").onchange = () => selectFranchises($("franchise").value);
$("settingsForm").addEventListener("input", () => {
  if (state) updateStartButton();
});
$("settingsForm").addEventListener("change", () => {
  if (state) updateStartButton();
});
$("settingsForm").onsubmit = event => {
  event.preventDefault();
  send("updateGuessSettings", Object.fromEntries(new FormData(event.currentTarget)));
};
$("roleBtn").onclick = () => send("setGuessRole", { playing: !state.playing });
$("startBtn").onclick = () => send("startGuessRound");
$("passBtn").onclick = () => send("passLocalGuessTurn");
$("resetBtn").onclick = () => send("resetGuessRound");

function renderLobby(seated) {
  const full = seated.length === state.settings.maxPlayers;
  const host = state.hostId === socket.id;
  $("lobbyTitle").textContent = full ? "Player seats filled" : "Waiting for players";
  if (state.playing) {
    $("lobbyHelp").textContent = full
      ? host ? "Start the round when everyone is ready." : "The host will start the round."
      : "Share the room code to fill the remaining seats.";
  } else {
    $("lobbyHelp").textContent = full ? "You’ll watch this round as a spectator." :
      "Take a player seat to join the round, or stay here to watch.";
  }
  if (state.mode === "local" && state.playing) {
    $("lobbyHelp").textContent = "Share the code so everyone can join on their own device. The host can start with two or more seated players.";
  }
  $("roleBtn").textContent = state.playing ? "Watch instead" : "Take a seat";
  $("roleBtn").disabled = !state.playing && full;
  show("startBtn", host);
  updateStartButton();
}

function renderAnswers(id, answers) {
  $(id).replaceChildren(...answers.map(answer => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = answer.username;
    const value = document.createElement("strong");
    value.textContent = answer.answer;
    row.append(profileAvatar(answer), name, value);
    return row;
  }));
}

function updateDialog(scene) {
  const dialog = $("turnDialog");
  const changed = scene !== dialogScene;
  dialogScene = scene;
  show("reopenTurn", Boolean(scene));
  if (!scene) {
    if (dialog.open) dialog.close();
    return;
  }

  const { pending, result } = state;
  const isTurn = scene === "turn";
  const isWaiting = scene === "waiting";
  const isResult = scene === "answers";
  $("dialogTitle").textContent = isTurn ? "Your turn!" : isWaiting ? "Waiting for responses" : "Responses";
  show("dialogClock", !isResult && state.mode !== "local");
  show("questionForm", state.mode !== "local");
  show("verbalActions", state.mode === "local");
  show("turnActions", isTurn);
  show("dialogQuestion", !isTurn);
  show("dialogProgress", isWaiting);
  show("dialogAnswers", isResult);
  show("dialogNote", isResult && result.timedOut);
  $("dialogQuestion").textContent = isWaiting ? pending.question : isResult ? result.question : "";
  if (isWaiting) $("dialogProgress").textContent = pending.answered + " of " + pending.required + " answered";
  if (isResult) {
    renderAnswers("dialogAnswers", result.answers);
    $("dialogNote").textContent = $("resultNote").textContent;
  }
  const canContinue = isResult && state.currentTurnId === socket.id && !pending;
  $("closeTurn").textContent = canContinue ? "Continue to your turn" : "View match";
  $("reopenTurn").textContent = isResult ? "View responses" : isWaiting ? "View question" : "Open your turn";

  if (changed) openTurn();
}

function openTurn() {
  const dialog = $("turnDialog");
  if (!dialog.open) dialog.showModal();
  const turnInput = state.mode === "local" ? "guessInput" : "questionInput";
  $(dialogScene === "turn" ? turnInput : "dialogTitle").focus();
}

function closeTurn() {
  $("turnDialog").close();
  if (dialogScene === "answers" && state.currentTurnId === socket.id && !state.pending) {
    reviewedResult = state.result.number;
    updateDialog("turn");
    return;
  }
  $("reopenTurn").focus();
}

$("reopenTurn").onclick = openTurn;
$("closeTurn").onclick = closeTurn;
$("turnDialog").addEventListener("cancel", event => {
  event.preventDefault();
  closeTurn();
});

function renderRound() {
  const { finished, pending, currentTurnId, playing, solved } = state;
  const current = state.roster.find(member => member.id === currentTurnId);
  const yourTurn = currentTurnId === socket.id;
  $("turnTitle").textContent = finished ? "Round complete" :
    pending ? "Answering a question" : yourTurn ? "Your turn" : current.username + "’s turn";
  $("turnHelp").textContent = finished ? state.endMessage : !playing ? "You’re spectating this round." :
    solved ? "You guessed your character! You can still answer questions." :
    pending ? "The turn advances when answers are in or the timer ends." :
    yourTurn ? "Ask a question or guess your mystery character." : "Wait for your turn.";
  if (state.mode === "local" && !finished) {
    $("turnHelp").textContent = yourTurn ? "Ask out loud, then guess or pass." : "Listen to the question and answer out loud.";
  }
  show("clock", !finished && state.mode !== "local");
  show("resetBtn", finished && state.hostId === socket.id);
  $("characters").classList.toggle("guess-character-grid", state.characters.length > 2);
  $("characters").replaceChildren(...state.characters.map(player => {
    const row = document.createElement("li");
    const member = state.roster.find(person => person.id === player.id);
    const header = document.createElement("div");
    header.className = "guess-character-player";
    const name = document.createElement("span");
    name.textContent = player.id === socket.id ? "Your character" : player.username;
    header.append(profileAvatar(member), name);
    const character = document.createElement("strong");
    character.textContent = player.character || "?";
    if (player.solved) character.textContent += " ✓";
    row.classList.toggle("guess-character-current", player.id === currentTurnId);
    row.classList.toggle("guess-character-secret", !player.character);
    if (!player.character) character.setAttribute("aria-label", "Mystery character");
    row.append(header, character);
    return row;
  }));

  show("pendingQuestion", Boolean(pending));
  if (pending) {
    $("pendingQuestionText").textContent = pending.askerUsername + " asks: “" + pending.question + "”";
    $("answerProgress").textContent = pending.answered + " of " + pending.required + " answered";
    show("answerButtons", playing && !yourTurn && !pending.myAnswer);
    show("submittedAnswer", Boolean(pending.myAnswer));
    $("submittedAnswer").textContent = pending.myAnswer ? "Your answer: " + pending.myAnswer : "";
  }

  const result = state.result;
  show("questionResult", Boolean(result));
  if (result) {
    $("resultQuestion").textContent = result.askerUsername + " asked: “" + result.question + "”";
    renderAnswers("resultAnswers", result.answers);
    show("resultNote", result.timedOut);
    $("resultNote").textContent = result.answers.length ? "Answer time expired." : "Answer time expired before anyone answered.";
  }
  const me = state.roster.find(person => person.id === socket.id);
  const myResult = playing && result?.askerUsername === me.username && result.number !== reviewedResult;
  const scene = finished ? null : yourTurn && pending ? "waiting" :
    myResult ? "answers" : yourTurn ? "turn" : null;
  updateDialog(scene);
}

function updateClock() {
  if (deadline === undefined) return;
  const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  const time = Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0");
  for (const id of ["clock", "dialogClock"]) {
    if ($(id).textContent !== time) $(id).textContent = time;
    $(id).classList.toggle("is-low", remaining <= 10);
  }
}
setInterval(updateClock, 200);

socket.on("guessState", data => {
  state = data;
  deadline = data.remainingMs === null ? undefined : performance.now() + data.remainingMs;
  updateClock();
  const seated = state.roster.filter(person => person.playing);
  const watching = state.roster.filter(person => !person.playing);
  renderMembers("players", seated, "No players seated");
  renderMembers("spectators", watching, "No spectators");
  $("playerCount").textContent = seated.length + " / " + state.settings.maxPlayers;
  $("spectatorCount").textContent = watching.length;
  $("roomPhase").textContent = state.finished ? "Round complete" : state.started ? "Round live" : "Lobby open";
  renderSettings();
  show("waiting", !state.started);
  show("activeMatch", state.started);
  const chatReadOnly = state.started && !state.finished && !state.playing;
  show("chatForm", !chatReadOnly);
  show("chatHint", chatReadOnly);
  if (state.started) renderRound();
  else {
    reviewedResult = undefined;
    updateDialog(null);
    renderLobby(seated);
  }
});

function sendForm(formId, inputId, eventName, key) {
  $(formId).onsubmit = event => {
    event.preventDefault();
    const input = $(inputId);
    const value = input.value.trim();
    if (value && send(eventName, { [key]: value })) input.value = "";
  };
}
sendForm("questionForm", "questionInput", "askGuessQuestion", "question");
sendForm("guessForm", "guessInput", "guessCharacter", "guess");
sendForm("chatForm", "chatInput", "guessChat", "message");
for (const button of document.querySelectorAll("[data-answer]")) {
  button.onclick = () => send("answerGuessQuestion", { answer: button.dataset.answer });
}
socket.on("guessResult", ({ correct, character }) => {
  feedback(correct ? "Correct! You guessed " + character + "." : "Incorrect guess. Your turn ended.");
});

if (mode === "solo") {
  const puzzles = [
    { names: ["Pikachu"], clues: ["I travel with a trainer.", "I have red cheeks and a lightning-bolt tail.", "My signature attack is Thunderbolt."] },
    { names: ["Mario", "Super Mario"], clues: ["I often race against my friends.", "I have a brother who wears green.", "My red cap has the first letter of my name on it."] },
    { names: ["Link"], clues: ["I explore dungeons and solve puzzles.", "I carry a sword and shield through Hyrule.", "I often help Princess Zelda."] },
    { names: ["Elsa", "Queen Elsa"], clues: ["I grew up in a castle with my sister.", "My powers let me create ice and snow.", "I sing “Let It Go.”"] },
    { names: ["Batman", "Bruce Wayne"], clues: ["I work mostly at night.", "I use gadgets to fight crime in Gotham.", "My signal in the sky is shaped like a bat."] },
    { names: ["SpongeBob SquarePants", "SpongeBob"], clues: ["I have a pet named Gary.", "I work as a fry cook in Bikini Bottom.", "I live in a pineapple under the sea."] },
    { names: ["Yoda"], clues: ["I am a mentor.", "I train Luke Skywalker on Dagobah.", "I am a green Jedi who speaks in an unusual word order."] },
    { names: ["Sonic", "Sonic the Hedgehog"], clues: ["I collect gold rings.", "My best friend can fly using his two tails.", "I am a blue hedgehog famous for my speed."] }
  ];
  const normalize = text => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  let index = Math.floor(Math.random() * puzzles.length);
  let clueCount;

  function finishSolo(message) {
    $("soloFeedback").textContent = message;
    show("soloForm", false);
    $("soloHint").disabled = true;
    $("soloNext").focus();
  }

  function showClue() {
    const puzzle = puzzles[index];
    if (clueCount >= puzzle.clues.length) return finishSolo("The character was " + puzzle.names[0] + ".");
    const clue = document.createElement("li");
    clue.textContent = puzzle.clues[clueCount++];
    $("soloClues").append(clue);
    $("soloHint").textContent = clueCount === puzzle.clues.length ? "Reveal answer" : "Next clue";
  }

  function startSolo() {
    clueCount = 0;
    $("soloClues").replaceChildren();
    $("soloFeedback").textContent = "";
    $("soloGuess").value = "";
    $("soloHint").disabled = false;
    show("soloForm", true);
    showClue();
    $("soloGuess").focus();
  }

  $("soloHint").onclick = showClue;
  $("soloNext").onclick = () => {
    index = (index + 1) % puzzles.length;
    startSolo();
  };
  $("soloForm").onsubmit = event => {
    event.preventDefault();
    const guessed = normalize($("soloGuess").value);
    const puzzle = puzzles[index];
    if (puzzle.names.some(name => normalize(name) === guessed)) {
      finishSolo("Correct! It was " + puzzle.names[0] + ". Clues used: " + clueCount + ".");
    } else {
      $("soloFeedback").textContent = "Try another guess or reveal the next clue.";
      $("soloGuess").select();
    }
  };
  startSolo();
}

fetch("/api/auth/me", { credentials: "same-origin" }).then(async response => {
  if (!response.ok) return;
  const { account } = await response.json();
  if (!account) return;
  if (!$("username").value) $("username").value = account.username;
  if (account.avatarData) {
    $("topProfileAvatar").src = account.avatarData;
    show("topProfileAvatar", true);
    show("topProfileInitial", false);
  } else {
    $("topProfileInitial").textContent = account.username[0].toUpperCase();
  }
  $("topProfileLink").title = "Account: " + account.username;
  $("topProfileLink").setAttribute("aria-label", "Account: " + account.username);
}).catch(() => {});
