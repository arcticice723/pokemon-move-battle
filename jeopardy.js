"use strict";

const $ = id => document.getElementById(id);
const values = [200, 400, 600, 800, 1000];
const money = value => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0
}).format(value);

const starter = [
  ["Space", [
    ["Which planet is known as the Red Planet?", "Mars"],
    ["What is the largest planet in our solar system?", "Jupiter"],
    ["What is the name of our galaxy?", "The Milky Way"],
    ["What do we call the boundary beyond which light cannot escape a black hole?", "The event horizon"],
    ["Which moon of Saturn has a thick atmosphere and lakes of liquid methane and ethane?", "Titan"]
  ]],
  ["Food", [
    ["What fruit is mashed to make guacamole?", "Avocado"],
    ["What is the main ingredient in traditional hummus?", "Chickpeas"],
    ["What Japanese paste is made by fermenting soybeans with salt and koji?", "Miso"],
    ["Which Italian dessert traditionally layers coffee-soaked ladyfingers with mascarpone?", "Tiramisu"],
    ["What French term describes cooking food in a sealed bag in temperature-controlled water?", "Sous vide"]
  ]],
  ["World map", [
    ["What is the largest ocean on Earth?", "The Pacific Ocean"],
    ["What is the capital of Canada?", "Ottawa"],
    ["Which continent contains the Andes mountain range?", "South America"],
    ["Which strait separates Spain and Morocco?", "The Strait of Gibraltar"],
    ["What is the only country whose territory is completely surrounded by South Africa?", "Lesotho"]
  ]],
  ["Everyday science", [
    ["What gas do humans need to breathe to survive?", "Oxygen"],
    ["What form of energy can you measure in decibels to describe its level?", "Sound"],
    ["What is the name for the change from gas directly to solid?", "Deposition"],
    ["What is the SI unit of electrical resistance?", "The ohm"],
    ["What effect makes a passing siren sound lower in pitch as it moves away?", "The Doppler effect"]
  ]],
  ["Words", [
    ["What is the plural of mouse when talking about the animal?", "Mice"],
    ["What do we call a word that means the opposite of another word?", "An antonym"],
    ["What do we call a word like radar that reads the same backward and forward?", "A palindrome"],
    ["What term describes words like buzz and hiss that imitate sounds?", "Onomatopoeia"],
    ["What term describes a word formed by rearranging another word's letters?", "An anagram"]
  ]]
];

let game = {
  categories: starter.map(([name, clues]) => ({
    name, clues: clues.map(([question, answer]) => ({ question, answer }))
  })),
  final: {
    name: "Inventors",
    question: "This inventor and artist drew plans for a flying machine centuries before powered flight.",
    answer: "Leonardo da Vinci"
  },
  mode: "Player",
  entrants: [{ name: "Player 1", score: 0 }, { name: "Player 2", score: 0 }],
  used: [],
  turnIndex: 0,
  finished: false
};
let draft;
let currentClue;
let wagers;
let mediaUrls = [];

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function labeledInput(label, input) {
  const wrapper = element("label", label);
  wrapper.append(input);
  return wrapper;
}

function render() {
  $("turn-status").textContent = game.finished ? "" : `Turn: ${game.entrants[game.turnIndex].name}`;
  $("scores").replaceChildren(...game.entrants.map((entrant, index) => {
    const score = element("div");
    score.className = "trivia-score";
    if (!game.finished && index === game.turnIndex) score.setAttribute("aria-current", "true");
    score.append(element("span", entrant.name), element("strong", money(entrant.score)));
    return score;
  }));
  $("board").replaceChildren(...game.categories.map((category, columnIndex) => {
    const column = element("div");
    column.className = "trivia-column";
    column.append(element("h3", category.name));
    values.forEach((value, row) => {
      const id = columnIndex * values.length + row;
      const used = game.used.includes(id);
      const button = element("button", money(value));
      button.type = "button";
      button.setAttribute("aria-label", [category.name, money(value), used ? "Used" : ""].filter(Boolean).join(", "));
      button.disabled = used || game.finished;
      button.toggleAttribute("data-used", used);
      button.addEventListener("click", () => playClue({ ...category.clues[row], name: category.name, id, value }));
      column.append(button);
    });
    return column;
  }));
  $("progress").textContent = `${game.used.length} of ${game.categories.length * values.length} clues played`;
  $("final-button").disabled = game.finished;
  showWinner();
}

function showWinner() {
  $("winner").hidden = !game.finished;
  if (!game.finished) return;
  const highScore = Math.max(...game.entrants.map(entrant => entrant.score));
  const winners = game.entrants.filter(entrant => entrant.score === highScore).map(entrant => entrant.name);
  $("winner").textContent = winners.length === 1
    ? `${winners[0]} wins with ${money(highScore)}.`
    : `${winners.join(", ")} tie with ${money(highScore)}.`;
}

const defaultName = (mode, index) => `${mode} ${index + 1}`;

function renderNameFields(container, mode, names) {
  container.replaceChildren(...names.map((name, index) => {
    const input = element("input");
    const label = defaultName(mode, index);
    input.maxLength = 35;
    input.placeholder = label;
    input.value = name;
    return labeledInput(label, input);
  }));
}

function renderNames(names) {
  const fields = Array.from({ length: Number($("count").value) }, (_, index) => names[index] ?? "");
  renderNameFields($("names"), $("mode").value, fields);
}

const enteredNames = container => Array.from(container.querySelectorAll("input"), input => input.value);
$("setup-button").addEventListener("click", () => {
  $("mode").value = game.mode;
  $("count").value = game.entrants.length;
  renderNames(game.entrants.map((entrant, index) =>
    entrant.name === `${game.mode} ${index + 1}` ? "" : entrant.name
  ));
  $("setup").showModal();
});
for (const id of ["mode", "count"]) {
  $(id).addEventListener("change", () => renderNames(enteredNames($("names"))));
}
$("setup-form").addEventListener("submit", event => {
  event.preventDefault();
  game.mode = $("mode").value;
  game.entrants = enteredNames($("names")).map((name, index) => ({
    name: name.trim() || defaultName(game.mode, index),
    score: 0
  }));
  game.used = [];
  game.turnIndex = 0;
  game.finished = false;
  $("setup").close();
  render();
  $("status").textContent = "New game started.";
});

$("rename-button").addEventListener("click", () => {
  renderNameFields($("rename-fields"), game.mode, game.entrants.map(entrant => entrant.name));
  $("rename").showModal();
});
$("rename-form").addEventListener("submit", event => {
  event.preventDefault();
  enteredNames($("rename-fields")).forEach((name, index) => {
    game.entrants[index].name = name.trim() || defaultName(game.mode, index);
  });
  $("rename").close();
  render();
  $("status").textContent = "Names updated.";
});

const editingFinal = () => $("category").value === "final";
const draftCategory = () => editingFinal() ? draft.final : draft.categories[Number($("category").value)];
const draftClue = () => editingFinal() ? draft.final : draftCategory().clues[Number($("edit-value").value)];

function updateMediaLabels() {
  const clue = draftClue();
  $("remove-image").hidden = !clue.image;
  $("remove-audio").hidden = !clue.audio;
  $("media-status").textContent = [clue.image?.name, clue.audio?.name].filter(Boolean).join(" · ");
}

function renderClueEditor() {
  const clue = draftClue();
  $("edit-question").value = clue.question;
  $("edit-answer").value = clue.answer;
  $("edit-image").value = "";
  $("edit-audio").value = "";
  updateMediaLabels();
}

function renderCategoryEditor() {
  $("category-name").value = draftCategory().name;
  $("edit-value").disabled = editingFinal();
  $("edit-value").replaceChildren(...(editingFinal()
    ? [new Option("Final clue", "")]
    : values.map((value, index) => new Option(money(value), index))));
  renderClueEditor();
}

$("edit-button").addEventListener("click", () => {
  draft = structuredClone({ categories: game.categories, final: game.final });
  $("category").replaceChildren(
    ...draft.categories.map((category, index) => new Option(category.name, index)),
    new Option("Final round", "final")
  );
  renderCategoryEditor();
  $("editor").showModal();
});
$("category").addEventListener("change", renderCategoryEditor);
$("edit-value").addEventListener("change", renderClueEditor);
$("category-name").addEventListener("input", event => {
  draftCategory().name = event.target.value;
  if (!editingFinal()) {
    $("category").selectedOptions[0].textContent = event.target.value.trim() || "Untitled category";
  }
});
for (const [id, field] of [["edit-question", "question"], ["edit-answer", "answer"]]) {
  $(id).addEventListener("input", event => { draftClue()[field] = event.target.value; });
}
for (const kind of ["image", "audio"]) {
  $(`edit-${kind}`).addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith(`${kind}/`) || file.size > 15 * 1024 * 1024) {
      event.target.value = "";
      $("media-status").textContent = `Choose a valid ${kind} file up to 15 MB.`;
      return;
    }
    draftClue()[kind] = file;
    updateMediaLabels();
  });
  $(`remove-${kind}`).addEventListener("click", () => {
    delete draftClue()[kind];
    $(`edit-${kind}`).value = "";
    updateMediaLabels();
  });
}

$("edit-form").addEventListener("submit", event => {
  event.preventDefault();
  draft.categories.forEach((category, index) => {
    category.name = category.name.trim() || `Category ${index + 1}`;
  });
  draft.final.name = draft.final.name.trim() || "Final round";
  Object.assign(game, draft);
  $("editor").close();
  render();
  $("status").textContent = "Board updated. Save the game to keep your changes in this browser.";
});
$("editor").addEventListener("close", () => {
  if (!$("editor").open) draft = undefined;
});

function displayClue() {
  $("wager-form").hidden = true;
  $("clue-content").hidden = false;
  $("clue-turn").textContent = currentClue.id === undefined ? "" : `Turn: ${game.entrants[game.turnIndex].name}`;
  $("question").textContent = currentClue.question.trim() || (currentClue.image || currentClue.audio ? "" : "This clue is blank.");
  $("answer").textContent = currentClue.answer.trim() || "No answer has been entered.";
  $("answer").hidden = true;
  $("reveal").hidden = false;
  $("score-form").hidden = true;
  $("final-form").hidden = true;
  $("media").replaceChildren();
  for (const kind of ["image", "audio"]) {
    const file = currentClue[kind];
    if (!file) continue;
    const url = URL.createObjectURL(file);
    mediaUrls.push(url);
    const node = element(kind === "image" ? "img" : "audio");
    if (kind === "image") node.alt = currentClue.question.trim() ? "Image for this clue" : "Clue image";
    else {
      node.controls = true;
      node.preload = "metadata";
    }
    node.src = url;
    $("media").append(node);
  }
}

function playClue(clue) {
  currentClue = clue;
  $("play-title").textContent = `${clue.name} · ${money(clue.value)}`;
  displayClue();
  $("play").showModal();
}

$("final-button").addEventListener("click", () => {
  currentClue = game.final;
  $("play-title").textContent = `Final round · ${currentClue.name}`;
  $("clue-content").hidden = true;
  $("wager-form").hidden = false;
  $("wagers").replaceChildren(...game.entrants.map(entrant => {
    const input = element("input");
    input.type = "number";
    input.min = 0;
    input.max = Math.max(0, entrant.score);
    input.value = 0;
    input.required = true;
    return labeledInput(`${entrant.name} (up to ${money(Number(input.max))})`, input);
  }));
  $("play").showModal();
});

$("wager-form").addEventListener("submit", event => {
  event.preventDefault();
  wagers = Array.from($("wagers").querySelectorAll("input"), input => input.valueAsNumber);
  displayClue();
  $("reveal").focus();
});

$("reveal").addEventListener("click", () => {
  $("answer").hidden = false;
  $("reveal").hidden = true;
  if (currentClue.id !== undefined) {
    $("score-form").hidden = false;
    $("score-form").querySelector("button").focus();
    return;
  }
  $("results").replaceChildren(...game.entrants.map((entrant, index) => {
    const input = element("input");
    input.type = "checkbox";
    return labeledInput(`${entrant.name} (${money(wagers[index])})`, input);
  }));
  $("final-form").hidden = false;
  $("results").querySelector("input").focus();
});

function finishClue() {
  game.used.push(currentClue.id);
  game.turnIndex = (game.turnIndex + 1) % game.entrants.length;
  const nextClue = currentClue.id;
  $("play").close();
  render();
  const buttons = [...$("board").querySelectorAll("button")];
  const next = buttons.slice(nextClue + 1).find(button => !button.disabled) || buttons.find(button => !button.disabled);
  (next || $("final-button")).focus();
}

$("score-form").addEventListener("submit", event => {
  event.preventDefault();
  const result = Number(event.submitter?.value);
  if (![-1, 0, 1].includes(result)) return;
  game.entrants[game.turnIndex].score += currentClue.value * result;
  finishClue();
});

$("final-form").addEventListener("submit", event => {
  event.preventDefault();
  const results = $("results").querySelectorAll("input");
  game.entrants.forEach((entrant, index) => {
    entrant.score += wagers[index] * (results[index].checked ? 1 : -1);
  });
  game.finished = true;
  $("play").close();
  render();
  $("setup-button").focus();
});

for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => button.closest("dialog").close());
}
$("play").addEventListener("close", () => {
  if ($("play").open) return;
  $("media").replaceChildren();
  mediaUrls.forEach(url => URL.revokeObjectURL(url));
  mediaUrls = [];
});

async function savedGame(mode) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open("nexus-trivia", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("saves");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("The saved game is open in another tab."));
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("saves", mode);
      const store = transaction.objectStore("saves");
      const request = mode === "readwrite" ? store.put(game, "latest") : store.get("latest");
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

for (const [id, mode] of [["save-button", "readwrite"], ["load-button", "readonly"]]) {
  $(id).addEventListener("click", async () => {
    const controls = ["setup-button", "rename-button", "edit-button", "save-button", "load-button", "final-button"];
    controls.forEach(control => { $(control).disabled = true; });
    $("board").inert = true;
    const saving = mode === "readwrite";
    try {
      const saved = await savedGame(mode);
      if (saving) $("status").textContent = "Game saved in this browser.";
      else if (!saved) $("status").textContent = "There is no saved game in this browser yet.";
      else {
        game = saved;
        game.turnIndex ??= game.used.length % game.entrants.length;
        $("status").textContent = "Saved game loaded.";
      }
    } catch {
      $("status").textContent = saving
        ? "Could not save this game. Check your browser storage or try smaller media files."
        : "Could not load the saved game. Check whether browser storage is available.";
    } finally {
      controls.forEach(control => { $(control).disabled = false; });
      $("board").inert = false;
      render();
      $(id).focus();
    }
  });
}

render();
