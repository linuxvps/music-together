# Ba Ham (با هم)

Play music files from your phone; the people you invite hear it live from a link. No install, no account. Songs are uploaded to the server only for the room's lifetime, and every phone plays them itself, in sync.

Planning docs (BMAD): [`_bmad-output/planning-artifacts/`](_bmad-output/planning-artifacts/) (market research → brief → PRD → architecture → epics).

## Run locally
```sh
npm install
npm start            # http://localhost:8080
npm test             # unit + integration tests
npm run e2e <dir>    # browser end-to-end (needs Chrome + playwright-core)
```
On the same Wi-Fi, a phone can open `http://<pc-ip>:8080`. Some features (installing the PWA, keep-screen-on, copy link) need HTTPS, so use the deploy below for real use.

## Deploy (one VPS)
1. Point a domain's DNS at the VPS.
2. `cp .env.example .env` and set `DOMAIN`.
3. Open ports 80 and 443.
4. `docker compose up -d`

This gives you HTTPS (Caddy) and the app. Songs go under `DATA_DIR` (default `./data`): wiped on start, deleted 10 minutes after a room empties, and every room ends after 12 hours.

## Features
- **Host player:** add files or drag & drop, ID3 title/artist/album/cover, queue (search, drag reorder, remove, clear, kept across reloads), play/pause/next/prev/seek, shuffle, repeat all/one, local volume and mute, 5-band EQ with presets, sleep timer, keep-screen-on, lock-screen controls, keyboard shortcuts (Space ←/→ N P M), visualizer.
- **Listener:** now playing with cover and live progress, own volume, visualizer, lock-screen info, tap-to-start if autoplay is blocked.
- **Room:** link invite / native share, up to 10 listeners, live list of listeners, chat, emoji reactions, auto-reconnect, the host can reload without losing the room.
- **Audio:** the server keeps the queue and the playback clock; each phone streams the song over HTTP (Range) into a plain `<audio>` element aligned to the server clock (±0.35 s), so a locked phone keeps playing and one phone locking never stops the others. Anyone in the room can play, pause, skip, seek and add songs (≤60 MB each, ≤1 GB a room).

## Layout
`server/` Node (http + ws) · `public/` PWA, plain ES modules, no build step · `test/` node:test
