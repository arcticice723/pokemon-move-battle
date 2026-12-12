# Nexus

Nexus is a multiplayer game hub built with Node.js, Express, and Socket.IO.

## Games
- Pokémon Move Battle: take turns entering unique Pokémon moves.
- Music Guessing: identify short clips in timed solo rounds or private rooms for 2–8 signed-in players.
- Who Am I?: multiplayer fictional-character guessing with genre and franchise filters.

## Run locally
```bash
npm install
npm start
```
The server listens on `PORT` or port 3000 by default.

## Music Guessing
Guests can play solo practice. Set the existing `DATABASE_URL` and `SESSION_SECRET` on Render to enable persistent solo leaderboards with Nexus accounts. The server creates the score table after the account tables are ready. Friends rankings use accepted Nexus friendships. Private rooms use live scores and expire after one hour. Active rounds and rooms are held by the running web process, so keep this service on one instance while using private rooms.

The built-in packs include Nexus originals, Kevin MacLeod tracks, and SuperTux soundtrack excerpts. See the [Music credits](music-credits.html) for sources and licenses. To add clips Nexus has permission to use in the quiz, point `NEXUS_MUSIC_MANIFEST` to a JSON file present at runtime. It must contain an array of tracks. Each track has a unique title within a pack, a credit, a clip file relative to the manifest (or an absolute path), and one or more category labels.

```json
[
  {
    "title": "Track title",
    "credit": "Artist and required license attribution",
    "file": "clips/track-01.mp3",
    "artist": "Artist name",
    "album": "Album name",
    "genre": "Genre name"
  }
]
```

For soundtrack clips, use the `game` and/or `series` fields. A pack appears once it has four distinct titles, and every run uses four questions so scores are comparable across packs. Provide short, pre-trimmed WAV, MP3, Ogg, or M4A files. Remove title tags and embedded cover art from the clip files so the media player does not reveal answers. Set the manifest path and make the files available on the Render instance before deploying an expanded catalog.

## Deploy on Vercel

Deploy tested Nexus updates to the [Nexus project on Vercel](https://vercel.com/ice-4a0e/nexus). Verify the homepage and a multiplayer room with at least two separate connections before releasing to production.

## Deploy on Render
Create a Web Service connected to this repository. The included `render.yaml` uses `npm install` and `npm start`.
