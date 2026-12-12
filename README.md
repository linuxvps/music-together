# Ba Ham (با هم)

Play music files from your phone; the people you invite hear it live from a link. No install, no account, and the server never touches the audio.

Planning docs (BMAD): [`_bmad-output/planning-artifacts/`](_bmad-output/planning-artifacts/) (market research → brief → PRD → architecture → epics).

## Run locally
```sh
npm install
npm start            # http://localhost:8080
npm test             # 21 unit + integration tests
```
On the same Wi-Fi, a phone can open `http://<pc-ip>:8080`. Some features (installing the PWA, keep-screen-on, copy link) need HTTPS, so use the deploy below for real use.

## Deploy (one VPS)
1. Point a domain's DNS at the VPS.
2. `cp .env.example .env` and set `DOMAIN` and `TURN_SECRET` (`openssl rand -hex 32`).
3. Open ports 80, 443, 3478 tcp+udp, and 49160–49200 udp.
4. `docker compose up -d`

This gives you HTTPS (Caddy), the app, and a TURN relay (coturn), so listeners on mobile data or behind office firewalls still connect.

## Features
- **Host player:** add files or drag & drop, ID3 title/artist/album/cover, queue (search, drag reorder, remove, clear, kept across reloads), play/pause/next/prev/seek, shuffle, repeat all/one, local volume and mute, 5-band EQ with presets, sleep timer, keep-screen-on, lock-screen controls, keyboard shortcuts (Space ←/→ N P M), visualizer.
- **Listener:** now playing with cover and live progress, own volume, visualizer, lock-screen info, tap-to-start if autoplay is blocked.
- **Room:** link invite / native share, up to 10 listeners, live list of listeners, chat, emoji reactions, auto-reconnect, the host can reload without losing the room.
- **Audio:** WebRTC Opus, stereo, up to 256 kbps, P2P with TURN fallback.

## Layout
`server/` Node (http + ws) · `public/` PWA, plain ES modules, no build step · `test/` node:test
