const { randomBytes, randomInt, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { bundledTracks, renderClip } = require("./catalog");

const MODES = ["artist", "album", "genre", "game", "series"];
const ROUNDS_PER_GAME = 4;
const ROUND_MS = 20_000;
const REVEAL_MS = 4_000;
const ROOM_ROUND_MS = ROUND_MS + REVEAL_MS;
const TTL_MS = 3_600_000;

function loadTracks() {
  const manifest = process.env.NEXUS_MUSIC_MANIFEST;
  if (!manifest) return bundledTracks;
  const entries = JSON.parse(fs.readFileSync(manifest, "utf8"));
  if (!Array.isArray(entries)) throw new Error("Expected a music catalog array.");
  const tracks = entries.map(entry => {
    if (typeof entry.title !== "string" || !entry.title.trim() ||
        typeof entry.credit !== "string" || !entry.credit.trim() ||
        typeof entry.file !== "string" || !/\.(wav|mp3|ogg|m4a)$/i.test(entry.file) ||
        !MODES.every(mode => entry[mode] === undefined || (
          typeof entry[mode] === "string" && entry[mode].trim()
        )) || !MODES.some(mode => entry[mode])) {
      throw new Error("Invalid track in the music catalog.");
    }
    const file = path.resolve(path.dirname(manifest), entry.file);
    if (!fs.statSync(file).isFile()) throw new Error("Expected a music clip file.");
    return Object.fromEntries([
      ...MODES.filter(mode => entry[mode]).map(mode => [mode, entry[mode].trim()]),
      ["title", entry.title.trim()], ["credit", entry.credit.trim()], ["file", file]
    ]);
  });
  return [...bundledTracks, ...tracks];
}

function shuffle(items) {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function questionsFor(tracks) {
  return shuffle(tracks).slice(0, ROUNDS_PER_GAME).map(track => {
    const distractors = shuffle(tracks.filter(other => other !== track)).slice(0, 3);
    const options = shuffle([track, ...distractors]);
    return {
      clip: randomUUID(),
      track,
      correct: options.indexOf(track),
      options: options.map(option => option.title)
    };
  });
}

function buildCatalog(tracks) {
  const catalog = new Map();
  for (const mode of MODES) {
    for (const track of tracks) {
      const label = track[mode];
      if (!label) continue;
      const key = mode + ":" + label;
      if (!catalog.has(key)) catalog.set(key, { key, mode, label, tracks: new Map() });
      catalog.get(key).tracks.set(track.title.toLowerCase(), track);
    }
  }
  return new Map([...catalog].filter(([, pack]) => pack.tracks.size >= ROUNDS_PER_GAME));
}

function addAnswer(player, question, round, choice, remainingMs) {
  if (player.answers.has(round)) return;
  const correct = remainingMs > 0 && choice === question.correct;
  const previousStreak = player.streak;
  player.streak = correct ? player.streak + 1 : 0;
  if (correct) player.correct++;
  const points = correct ? 100 + Math.floor(remainingMs / 200) + (player.streak - 1) * 25 : 0;
  player.score += points;
  player.answers.set(round, { choice: remainingMs > 0 ? choice : null, points, previousStreak });
}

function newPlayer(username) {
  return { username, answers: new Map(), score: 0, streak: 0, correct: 0 };
}

function createMusicGame({ pool, accountsReady, accountFromRequest, rateLimit }) {
  const router = express.Router();
  const catalog = buildCatalog(loadTracks());
  const soloRuns = new Map();
  const rooms = new Map();
  const ready = pool ? accountsReady.then(async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS nexus_music_scores (
        run_id UUID PRIMARY KEY,
        account_id BIGINT NOT NULL REFERENCES nexus_accounts(id) ON DELETE CASCADE,
        pack_key TEXT NOT NULL,
        score INT NOT NULL CHECK (score >= 0),
        correct INT NOT NULL CHECK (correct BETWEEN 0 AND 4),
        played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS nexus_music_scores_account_idx
        ON nexus_music_scores (account_id, score DESC);
      CREATE INDEX IF NOT EXISTS nexus_music_scores_pack_idx
        ON nexus_music_scores (pack_key, account_id, score DESC);
    `);
  }) : Promise.resolve();
  ready.catch(error => console.error("Music score storage failed to initialize:", error));

  setInterval(() => {
    const cutoff = Date.now() - TTL_MS;
    for (const [id, run] of soloRuns) if (run.created < cutoff) soloRuns.delete(id);
    for (const [code, room] of rooms) if (room.created < cutoff) rooms.delete(code);
  }, 60_000).unref();

  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  async function identify(req, res, next) {
    req.musicAccount = await accountFromRequest(req);
    next();
  }

  function requireAccount(req, res, next) {
    if (!req.musicAccount) return res.status(401).json({ error: "Sign in to use this feature." });
    next();
  }

  function readPack(req, res, next) {
    req.musicPack = catalog.get(req.body?.pack);
    if (!req.musicPack) return res.status(400).json({ error: "Choose an available pack." });
    next();
  }

  function getRun(req, res, next) {
    const run = soloRuns.get(req.params.id);
    if (!run || Date.now() - run.created >= TTL_MS ||
        (run.accountId && String(req.musicAccount?.id) !== run.accountId)) {
      return res.status(404).json({ error: "This solo run is no longer available." });
    }
    req.musicRun = run;
    next();
  }

  function readRoom(req, res, next) {
    const room = rooms.get(req.params.code.toUpperCase());
    if (!room || Date.now() - room.created >= TTL_MS) {
      return res.status(404).json({ error: "Room not found. Check the code with your host." });
    }
    req.musicRoom = room;
    next();
  }

  function requireMembership(req, res, next) {
    req.musicPlayer = req.musicRoom.players.get(String(req.musicAccount.id));
    if (!req.musicPlayer) return res.status(403).json({ error: "Join this room first." });
    next();
  }

  function publicRound(question, player, round, deadline, reveal) {
    const answer = player.answers.get(round);
    return {
      number: round + 1,
      deadline,
      options: question.options,
      clip: !reveal && !answer ? question.clip : null,
      answered: Boolean(answer),
      result: reveal ? { ...answer, correct: question.correct, credit: question.track.credit } : null
    };
  }

  async function saveScore(run) {
    if (!pool || !run.accountId || run.saved || !run.player.answers.has(run.questions.length - 1)) return;
    await ready;
    await pool.query(`
      INSERT INTO nexus_music_scores (run_id, account_id, pack_key, score, correct)
      VALUES ($1, $2, $3, $4, $5) ON CONFLICT (run_id) DO NOTHING
    `, [run.id, run.accountId, run.pack, run.player.score, run.player.correct]);
    run.saved = true;
  }

  function soloView(run) {
    const player = run.player;
    const question = run.questions[run.round];
    return {
      id: run.id, label: run.label, total: run.questions.length,
      score: player.score, streak: player.streak, correct: player.correct,
      finished: run.finished, saved: run.saved, ranked: Boolean(run.accountId && pool),
      round: run.finished ? null : publicRound(question, player, run.round, run.deadline, player.answers.has(run.round)),
      now: Date.now()
    };
  }

  function settleSolo(run, now) {
    if (!run.finished && now >= run.deadline) {
      addAnswer(run.player, run.questions[run.round], run.round, null, 0);
    }
  }

  function roomTime(room, now) {
    const elapsed = now - room.startsAt;
    const round = Math.min(room.questions.length - 1, Math.max(0, Math.floor(elapsed / ROOM_ROUND_MS)));
    const deadline = room.startsAt + round * ROOM_ROUND_MS + ROUND_MS;
    const phase = elapsed < 0 ? "countdown"
      : now >= room.startsAt + room.questions.length * ROOM_ROUND_MS ? "finished"
      : now >= deadline ? "reveal" : "playing";
    return { round, deadline, phase };
  }

  function settleRoom(room, now) {
    if (room.startsAt === null) return;
    for (let i = 0; i < room.questions.length; i++) {
      if (now < room.startsAt + i * ROOM_ROUND_MS + ROUND_MS) break;
      for (const player of room.players.values()) addAnswer(player, room.questions[i], i, null, 0);
    }
  }

  function roomView(room, accountId, now) {
    settleRoom(room, now);
    const player = room.players.get(accountId);
    const clock = room.startsAt === null ? { phase: "lobby" } : roomTime(room, now);
    const inProgress = clock.phase === "playing";
    const visibleScore = member => member.score - (inProgress ? member.answers.get(clock.round)?.points ?? 0 : 0);
    return {
      code: room.code, label: room.label, total: room.questions.length, phase: clock.phase,
      host: room.host === accountId, startsAt: room.startsAt, now,
      score: visibleScore(player), streak: inProgress ? player.answers.get(clock.round)?.previousStreak ?? player.streak : player.streak,
      correct: clock.phase === "finished" ? player.correct : undefined,
      players: [...room.players.values()].map(member => ({ username: member.username, score: visibleScore(member) }))
        .sort((a, b) => b.score - a.score || a.username.localeCompare(b.username)),
      round: ["playing", "reveal"].includes(clock.phase)
        ? publicRound(room.questions[clock.round], player, clock.round, clock.deadline, clock.phase === "reveal")
        : null
    };
  }

  router.get("/catalog", identify, (req, res) => {
    res.json({
      signedIn: Boolean(req.musicAccount),
      ranked: Boolean(pool),
      packs: [...catalog.values()].map(({ key, mode, label }) => ({
        key, mode, label, rounds: ROUNDS_PER_GAME
      })).sort((a, b) => a.label.localeCompare(b.label))
    });
  });

  router.post("/solo", rateLimit({ limit: 20, windowMs: 60_000 }), identify, readPack, (req, res) => {
    if (soloRuns.size >= 5000) return res.status(503).json({ error: "Too many active games. Try again shortly." });
    const pack = req.musicPack;
    const now = Date.now();
    const run = {
      id: randomUUID(), accountId: req.musicAccount ? String(req.musicAccount.id) : null,
      label: pack.label, pack: pack.key, questions: questionsFor([...pack.tracks.values()]),
      player: newPlayer(), created: now, round: 0, deadline: now + ROUND_MS, finished: false, saved: false
    };
    soloRuns.set(run.id, run);
    res.status(201).json(soloView(run));
  });

  router.post("/solo/:id/answer", identify, getRun, async (req, res) => {
    const run = req.musicRun;
    const now = Date.now();
    settleSolo(run, now);
    const { round, choice } = req.body || {};
    if (!run.finished && round === run.round + 1 && Number.isInteger(choice) && choice >= 0 && choice < 4) {
      addAnswer(run.player, run.questions[run.round], run.round, choice, run.deadline - now);
    }
    try {
      await saveScore(run);
    } catch (error) {
      console.error("Could not save the final music score before results:", error);
    }
    res.json(soloView(run));
  });

  router.post("/solo/:id/next", identify, getRun, async (req, res) => {
    const run = req.musicRun;
    const now = Date.now();
    settleSolo(run, now);
    if (!run.finished && req.body?.round === run.round + 1 && run.player.answers.has(run.round)) {
      if (run.round + 1 === run.questions.length) run.finished = true;
      else {
        run.round++;
        run.deadline = now + ROUND_MS;
      }
    }
    if (run.finished) await saveScore(run);
    res.json(soloView(run));
  });

  router.post("/rooms", rateLimit({ limit: 10, windowMs: 60_000 }), identify, requireAccount, readPack, (req, res) => {
    if (rooms.size >= 1000) return res.status(503).json({ error: "Too many active rooms. Try again shortly." });
    let code;
    do { code = randomBytes(5).toString("hex").toUpperCase(); } while (rooms.has(code));
    const pack = req.musicPack;
    const host = String(req.musicAccount.id);
    const now = Date.now();
    const room = {
      code, label: pack.label, host, created: now, startsAt: null,
      questions: questionsFor([...pack.tracks.values()]),
      players: new Map([[host, newPlayer(req.musicAccount.username)]])
    };
    rooms.set(code, room);
    res.status(201).json(roomView(room, host, now));
  });

  router.post("/rooms/join", rateLimit({ limit: 25, windowMs: 60_000 }), identify, requireAccount, (req, res) => {
    const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
    const room = rooms.get(code);
    const now = Date.now();
    if (!room || now - room.created >= TTL_MS) return res.status(404).json({ error: "Room not found. Check the code with your host." });
    const id = String(req.musicAccount.id);
    if (!room.players.has(id)) {
      if (room.startsAt !== null || room.players.size >= 8) {
        return res.status(409).json({ error: "This room has started or is full." });
      }
      room.players.set(id, newPlayer(req.musicAccount.username));
    }
    res.json(roomView(room, id, now));
  });

  router.get("/rooms/:code", identify, requireAccount, readRoom, requireMembership, (req, res) => {
    res.json(roomView(req.musicRoom, String(req.musicAccount.id), Date.now()));
  });

  router.post("/rooms/:code/start", identify, requireAccount, readRoom, requireMembership, (req, res) => {
    const room = req.musicRoom;
    const id = String(req.musicAccount.id);
    if (room.host !== id) return res.status(403).json({ error: "Only the host can start the game." });
    if (room.players.size < 2) return res.status(409).json({ error: "Invite at least one friend first." });
    const now = Date.now();
    if (room.startsAt === null) room.startsAt = now + 5_000;
    res.json(roomView(room, id, now));
  });

  router.post("/rooms/:code/answer", identify, requireAccount, readRoom, requireMembership, (req, res) => {
    const room = req.musicRoom;
    const now = Date.now();
    if (room.startsAt !== null) {
      settleRoom(room, now);
      const clock = roomTime(room, now);
      const { round, choice } = req.body || {};
      if (clock.phase === "playing" && round === clock.round + 1 && Number.isInteger(choice) && choice >= 0 && choice < 4) {
        addAnswer(req.musicPlayer, room.questions[clock.round], clock.round, choice, clock.deadline - now);
      }
    }
    res.json(roomView(room, String(req.musicAccount.id), now));
  });

  function sendClip(res, question, clip) {
    if (question.clip !== clip) return res.sendStatus(404);
    if (question.track.file) return res.sendFile(question.track.file, { cacheControl: false });
    res.type("audio/wav").send(renderClip(question.track));
  }

  router.get("/solo/:id/clip/:clip", identify, getRun, (req, res) => {
    const run = req.musicRun;
    if (run.finished || Date.now() >= run.deadline || run.player.answers.has(run.round)) return res.sendStatus(404);
    sendClip(res, run.questions[run.round], req.params.clip);
  });

  router.get("/rooms/:code/clip/:clip", identify, requireAccount, readRoom, requireMembership, (req, res) => {
    const room = req.musicRoom;
    if (room.startsAt === null) return res.sendStatus(404);
    const clock = roomTime(room, Date.now());
    if (clock.phase !== "playing" || req.musicPlayer.answers.has(clock.round)) return res.sendStatus(404);
    sendClip(res, room.questions[clock.round], req.params.clip);
  });

  router.get("/leaderboard", identify, async (req, res) => {
    const scope = req.query.scope ?? "global";
    const pack = req.query.pack ?? "";
    if (!["global", "friends", "personal"].includes(scope) || (pack !== "" && !catalog.has(pack))) {
      return res.status(400).json({ error: "Choose a valid leaderboard." });
    }
    if (scope !== "global" && !req.musicAccount) {
      return res.status(401).json({ error: "Sign in to view this leaderboard." });
    }
    if (!pool) return res.json({ available: false, scores: [] });
    await ready;
    const result = await pool.query(`
      WITH best AS (
        SELECT DISTINCT ON (s.account_id) s.account_id, a.username, s.score, s.correct, s.played_at, s.pack_key
        FROM nexus_music_scores s JOIN nexus_accounts a ON a.id = s.account_id
        WHERE ($1::text = '' OR s.pack_key = $1)
          AND (
            $3::text = 'global' OR s.account_id = $2::bigint OR (
              $3 = 'friends' AND EXISTS (
                SELECT 1 FROM nexus_friendships f
                WHERE f.status = 'accepted' AND (
                  (f.requester_id = $2 AND f.addressee_id = s.account_id) OR
                  (f.addressee_id = $2 AND f.requester_id = s.account_id)
                )
              )
            )
          )
        ORDER BY s.account_id, s.score DESC, s.correct DESC, s.played_at, s.run_id
      )
      SELECT username, score, correct, pack_key, (account_id = $2::bigint) AS yours
      FROM best ORDER BY score DESC, correct DESC, played_at, account_id LIMIT 50
    `, [pack, req.musicAccount?.id ?? null, scope]);
    res.json({
      available: true,
      scores: result.rows.map(({ pack_key, ...score }) => ({ ...score, pack: catalog.get(pack_key)?.label || pack_key }))
    });
  });

  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 404) return res.sendStatus(404);
    console.error("Music Guessing request failed:", error);
    res.status(503).json({ error: "Music Guessing is temporarily unavailable. Try again." });
  });
  return router;
}

module.exports = { createMusicGame };
