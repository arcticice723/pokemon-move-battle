const characters = [
 {name:"Pikachu",genre:"Anime",franchise:"Pokémon"},{name:"Ash Ketchum",genre:"Anime",franchise:"Pokémon"},{name:"Mewtwo",genre:"Anime",franchise:"Pokémon"},
 {name:"Mario",genre:"Video Games",franchise:"Nintendo"},{name:"Link",genre:"Video Games",franchise:"Nintendo"},{name:"Kirby",genre:"Video Games",franchise:"Nintendo"},{name:"Samus Aran",genre:"Video Games",franchise:"Nintendo"},
 {name:"Sonic",genre:"Video Games",franchise:"Sonic"},{name:"Tails",genre:"Video Games",franchise:"Sonic"},{name:"Knuckles",genre:"Video Games",franchise:"Sonic"},
 {name:"Steve",genre:"Video Games",franchise:"Minecraft"},{name:"Alex",genre:"Video Games",franchise:"Minecraft"},
 {name:"Spider-Man",genre:"Comics",franchise:"Marvel"},{name:"Iron Man",genre:"Movies",franchise:"Marvel"},{name:"Black Panther",genre:"Movies",franchise:"Marvel"},{name:"Thor",genre:"Comics",franchise:"Marvel"},
 {name:"Batman",genre:"Comics",franchise:"DC"},{name:"Superman",genre:"Comics",franchise:"DC"},{name:"Wonder Woman",genre:"Comics",franchise:"DC"},{name:"The Flash",genre:"TV",franchise:"DC"},
 {name:"Darth Vader",genre:"Movies",franchise:"Star Wars"},{name:"Luke Skywalker",genre:"Movies",franchise:"Star Wars"},{name:"Yoda",genre:"Movies",franchise:"Star Wars"},
 {name:"SpongeBob SquarePants",genre:"Cartoons",franchise:"Nickelodeon"},{name:"Patrick Star",genre:"Cartoons",franchise:"Nickelodeon"},
 {name:"Shrek",genre:"Movies",franchise:"DreamWorks"},{name:"Po",genre:"Movies",franchise:"DreamWorks"},
 {name:"Elsa",genre:"Movies",franchise:"Disney"},{name:"Mickey Mouse",genre:"Cartoons",franchise:"Disney"},
 {name:"Naruto Uzumaki",genre:"Anime",franchise:"Anime"},{name:"Goku",genre:"Anime",franchise:"Anime"},{name:"Sailor Moon",genre:"Anime",franchise:"Anime"},
 {name:"Wednesday Addams",genre:"TV",franchise:"Wednesday"},{name:"Eleven",genre:"TV",franchise:"Stranger Things"}
];

const RECONNECT_MS = 60_000;
const DEFAULT_SETTINGS = { genre: "all", franchise: "all", maxPlayers: 2, askSeconds: 45, answerSeconds: 30 };

function wholeNumber(value, min, max) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : null;
}

function characterPool({ genre, franchise }) {
  return characters.filter(character =>
    (genre === "all" || character.genre === genre) &&
    (franchise === "all" || character.franchise === franchise));
}

module.exports = function createGuessRooms(io, { generateRoomCode, cleanName }) {
  const rooms = Object.create(null);
  const topics = [...new Map(characters.map(({ genre, franchise }) =>
    [genre + "/" + franchise, { genre, franchise }])).values()];
  const players = room => room.members.filter(member => member.playing);
  const channel = code => "guess:" + code;
  const isLive = room => room.round && !room.round.finished;

  function enoughPlayers(room, seated) {
    return room.mode === "local" ? seated.length >= 2 : seated.length === room.settings.maxPlayers;
  }

  function sendState(room) {
    const round = room.round;
    const pending = round?.pending;
    const roster = room.members.map(({ id, username, avatarData, playing, disconnectTimer }) =>
      ({ id, username, avatarData, playing, away: Boolean(disconnectTimer) }));
    const seated = players(room);
    for (const member of room.members) {
      io.to(member.id).emit("guessState", {
        roster,
        mode: room.mode,
        hostId: room.members[0].id,
        settings: room.settings,
        started: Boolean(round),
        finished: Boolean(round?.finished),
        endMessage: round?.endMessage,
        playing: member.playing,
        solved: member.solved,
        canStart: !round && enoughPlayers(room, seated) && seated.every(player => !player.disconnectTimer),
        currentTurnId: isLive(room) ? round.current.id : null,
        remainingMs: isLive(room) && room.mode !== "local" ? Math.max(0, round.deadline - Date.now()) : null,
        characters: round ? seated.map(player => ({
          id: player.id,
          username: player.username,
          character: player !== member || player.solved ? player.character : null,
          solved: player.solved
        })) : [],
        pending: pending ? {
          askerId: pending.asker.id,
          askerUsername: pending.asker.username,
          question: pending.question,
          answered: pending.answers.size,
          required: seated.length - 1,
          myAnswer: pending.answers.get(member)
        } : null,
        result: round?.result
      });
    }
  }

  function announce(room, username, message) {
    const entry = { username, message };
    room.chat.push(entry);
    if (room.chat.length > 50) room.chat.shift();
    io.to(channel(room.code)).emit("guessChat", entry);
  }

  function setClock(room, seconds, onTimeout) {
    const round = room.round;
    clearTimeout(round.timer);
    round.deadline = Date.now() + seconds * 1000;
    round.timer = setTimeout(onTimeout, seconds * 1000);
  }

  function finishRound(room, message) {
    clearTimeout(room.round.timer);
    room.round.finished = true;
    room.round.pending = null;
    room.round.endMessage = message;
    sendState(room);
  }

  function beginTurn(room) {
    if (room.mode === "local") return sendState(room);
    setClock(room, room.settings.askSeconds, () => {
      announce(room, "Nexus", room.round.current.username + " ran out of turn time.");
      advanceTurn(room);
    });
    sendState(room);
  }

  function advanceTurn(room, after = players(room).indexOf(room.round.current)) {
    const seated = players(room);
    for (let offset = 1; offset <= seated.length; offset++) {
      const candidate = seated[(after + offset + seated.length) % seated.length];
      if (!candidate.solved) {
        room.round.current = candidate;
        beginTurn(room);
        return;
      }
    }
    finishRound(room, "Everyone guessed their character!");
  }

  function finishQuestion(room, timedOut = false) {
    const pending = room.round.pending;
    const eligible = players(room).filter(player => player !== pending.asker);
    if (!timedOut && eligible.some(player => !pending.answers.has(player))) return false;
    room.round.result = {
      number: pending.number,
      question: pending.question,
      askerUsername: pending.asker.username,
      answers: eligible.filter(player => pending.answers.has(player)).map(player => ({
        username: player.username,
        avatarData: player.avatarData,
        answer: pending.answers.get(player)
      })),
      timedOut
    };
    room.round.pending = null;
    advanceTurn(room);
    return true;
  }

  function removeMember(room, member) {
    clearTimeout(member.disconnectTimer);
    const seatIndex = players(room).indexOf(member);
    room.members.splice(room.members.indexOf(member), 1);
    if (!room.members.length) {
      clearTimeout(room.round?.timer);
      delete rooms[room.code];
      return;
    }
    if (isLive(room) && member.playing) {
      if (players(room).length < 2) {
        finishRound(room, "The round ended because too few players remained.");
        return;
      }
      if (room.round.current === member) {
        room.round.pending = null;
        advanceTurn(room, seatIndex - 1);
        return;
      }
      if (room.round.pending) {
        room.round.pending.answers.delete(member);
        if (finishQuestion(room)) return;
      }
    }
    sendState(room);
  }

  return function attachGuessEvents(socket) {
    const error = message => socket.emit("guessRoomError", message);
    const activeRoom = () => rooms[socket.data.guessRoomCode];
    const tokenFrom = data => String(data?.resumeToken || "").slice(0, 128);

    function newMember(data, username, playing) {
      return {
        id: socket.id, username, playing,
        resumeToken: tokenFrom(data), avatarData: socket.data.avatarData || null
      };
    }

    function enter(room, member) {
      socket.data.guessRoomCode = room.code;
      socket.join(channel(room.code));
      socket.emit("guessRoomEntered", { roomCode: room.code, username: member.username, chat: room.chat, topics });
      sendState(room);
    }

    function inRoom(event, handler) {
      socket.on(event, (data = {}) => {
        const room = activeRoom();
        const member = room?.members.find(person => person.id === socket.id);
        if (member) handler(room, member, data ?? {});
      });
    }

    socket.on("createGuessRoom", data => {
      if (activeRoom()) return;
      const username = cleanName(socket.data.accountUsername || data?.username);
      if (!username || !tokenFrom(data)) return error("Enter your name to create a room.");
      const code = generateRoomCode(rooms);
      const member = newMember(data, username, true);
      const room = { code, mode: data.mode === "local" ? "local" : "online", members: [member], settings: { ...DEFAULT_SETTINGS }, chat: [], round: null };
      rooms[code] = room;
      enter(room, member);
    });

    socket.on("joinGuessRoom", data => {
      if (activeRoom()) return;
      const code = String(data?.roomCode || "").trim();
      if (!/^\d{5}$/.test(code)) return error("Enter the 5-digit room code.");
      const room = rooms[code];
      if (!room) return error("Room not found. Check the code with the host.");
      const username = cleanName(socket.data.accountUsername || data.username);
      if (!username || !tokenFrom(data)) return error("Enter your name to join the room.");
      if (room.members.some(member => member.username.toLowerCase() === username.toLowerCase())) {
        return error("That name is already in the room.");
      }
      const member = newMember(data, username, room.mode === "local" && !room.round && players(room).length < room.settings.maxPlayers);
      room.members.push(member);
      enter(room, member);
    });

    socket.on("resumeRoom", data => {
      if (data?.game !== "character" || activeRoom()) return;
      const room = rooms[data.roomCode];
      const token = tokenFrom(data);
      const member = token && room?.members.find(person => person.resumeToken === token);
      if (!member) return socket.emit("guessResumeFailed");
      const previousSocket = io.sockets.sockets.get(member.id);
      if (previousSocket) {
        previousSocket.leave(channel(room.code));
        delete previousSocket.data.guessRoomCode;
        previousSocket.emit("guessSessionMoved");
      }
      clearTimeout(member.disconnectTimer);
      member.disconnectTimer = null;
      member.id = socket.id;
      enter(room, member);
    });

    inRoom("leaveGuessRoom", (room, member) => {
      socket.leave(channel(room.code));
      delete socket.data.guessRoomCode;
      removeMember(room, member);
    });

    inRoom("setGuessRole", (room, member, { playing }) => {
      if (room.round || typeof playing !== "boolean" || playing === member.playing) return;
      if (playing && players(room).length >= room.settings.maxPlayers) return error("All player seats are filled.");
      member.playing = playing;
      sendState(room);
    });

    inRoom("updateGuessSettings", (room, member, data) => {
      if (room.members[0] !== member || room.round) return;
      const settings = {
        genre: data.genre,
        franchise: data.franchise,
        maxPlayers: wholeNumber(data.maxPlayers, 2, 8),
        askSeconds: wholeNumber(data.askSeconds, 5, 300),
        answerSeconds: wholeNumber(data.answerSeconds, 5, 300)
      };
      if (!settings.maxPlayers || !settings.askSeconds || !settings.answerSeconds) {
        return error("Choose 2–8 players and whole timer values from 5–300 seconds.");
      }
      if (settings.maxPlayers < players(room).length) return error("A player must give up their seat before you lower the player count.");
      if (!characterPool(settings).length) return error("Choose a topic and franchise with matching characters.");
      room.settings = settings;
      sendState(room);
    });

    inRoom("startGuessRound", (room, member) => {
      if (room.members[0] !== member || room.round) return;
      const seated = players(room);
      if (!enoughPlayers(room, seated) || seated.some(player => player.disconnectTimer)) {
        return error("Fill every player seat and wait for all players to connect.");
      }
      const pool = characterPool(room.settings);
      for (const player of seated) {
        player.character = pool[Math.floor(Math.random() * pool.length)].name;
        player.solved = false;
      }
      room.round = { current: seated[0], pending: null, result: null, finished: false, questionNumber: 0 };
      beginTurn(room);
    });

    inRoom("resetGuessRound", (room, member) => {
      if (room.members[0] !== member || !room.round?.finished) return;
      room.round = null;
      sendState(room);
    });

    inRoom("passLocalGuessTurn", (room, member) => {
      if (room.mode === "local" && isLive(room) && room.round.current === member) advanceTurn(room);
    });

    inRoom("askGuessQuestion", (room, member, data) => {
      if (room.mode === "local") return;
      const round = room.round;
      if (!isLive(room) || round.current !== member || round.pending || Date.now() >= round.deadline) return;
      const question = String(data.question || "").trim().slice(0, 180);
      if (question.length < 3) return error("Type a question first.");
      round.pending = { asker: member, question, number: ++round.questionNumber, answers: new Map() };
      setClock(room, room.settings.answerSeconds, () => finishQuestion(room, true));
      if (!finishQuestion(room)) sendState(room);
    });

    inRoom("answerGuessQuestion", (room, member, { answer }) => {
      const round = room.round;
      const pending = round?.pending;
      if (!isLive(room) || !pending || Date.now() >= round.deadline ||
          !member.playing || member === pending.asker || pending.answers.has(member)) return;
      if (!["Yes", "No", "Not sure"].includes(answer)) return;
      pending.answers.set(member, answer);
      if (!finishQuestion(room)) sendState(room);
    });

    inRoom("guessCharacter", (room, member, data) => {
      const round = room.round;
      if (!isLive(room) || round.current !== member || round.pending || Date.now() >= round.deadline) return;
      const guess = String(data.guess || "").trim();
      if (!guess) return;
      const correct = member.character.toLowerCase() === guess.toLowerCase();
      socket.emit("guessResult", { correct, character: correct ? member.character : undefined });
      if (correct) {
        member.solved = true;
        announce(room, "Nexus", member.username + " guessed " + member.character + "!");
      } else {
        announce(room, "Nexus", member.username + " made an incorrect guess.");
      }
      advanceTurn(room);
    });

    inRoom("guessChat", (room, member, data) => {
      if (room.mode === "local" || (isLive(room) && !member.playing)) return;
      const message = String(data.message || "").trim().slice(0, 180);
      if (message) announce(room, member.username, message);
    });

    socket.on("disconnect", () => {
      const room = activeRoom();
      const member = room?.members.find(person => person.id === socket.id);
      if (!member) return;
      member.disconnectTimer = setTimeout(() => removeMember(room, member), RECONNECT_MS);
      sendState(room);
    });
  };
};
