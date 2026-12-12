# PRD: Ba Ham (با هم)

Date: 2026-12-12 · BMAD Phase 2 · Input: [product-brief.md](product-brief.md), [market-research.md](market-research.md)
Default decisions (owner can change): name "Ba Ham", free, solo build, VPS-agnostic Docker deploy.

## 1. Goal
The host plays music files from their own phone or PC. Up to 10 people in a private room hear it live from a link, with no install and no account. The host gets a complete music player.

## 2. Personas
- **Host (Nima):** has songs on the phone, wants to share them live and fully control playback.
- **Listener (partner/friend):** opens a link at work and wants it to "just play", with volume, the song info, and a way to react.

## 3. Functional requirements

### Room & connection
- FR1 The host creates a private room and gets a shareable link (copy + native share sheet).
- FR2 A listener joins from the link in any modern browser and enters a display name (remembered).
- FR3 Up to 10 listeners per room. An 11th gets a clear "room full" message.
- FR4 Audio flows host→listener over WebRTC (Opus stereo, up to 256 kbps). TURN fallback when it is configured.
- FR5 Both sides reconnect automatically after a network drop. A host who reloads keeps the room (host key).
- FR6 The host sees who is listening. Everyone sees the listener count and connection status.
- FR7 The room closes when the host leaves for more than 60 s. Listeners are told.

### Host music player
- FR8 Add songs from a file picker (multi-select) or drag & drop.
- FR9 Read ID3 tags: title, artist, album, cover art. Fall back to the file name.
- FR10 Queue: play any item, remove, reorder (drag), clear, search/filter.
- FR11 Transport: play/pause, next, previous (restarts if > 3 s in), seek bar, elapsed/total time.
- FR12 Shuffle. Repeat: off / all / one.
- FR13 Local volume and mute (does not change what listeners hear).
- FR14 Equalizer: 5 bands + presets (Flat, Bass, Vocal, Treble). Applies to the shared stream.
- FR15 Sleep timer: 15/30/60 min or end of track.
- FR16 Lock-screen / media key controls (Media Session API).
- FR17 Keyboard shortcuts: Space, ←/→ seek, N/P next/prev, M mute.
- FR18 The queue survives a page reload (stored on the device, IndexedDB).
- FR19 Keep-screen-on toggle (Wake Lock), so the phone does not kill playback.
- FR20 Visualizer.

### Listener player
- FR21 Now-playing card: cover, title, artist, live progress, playing/paused.
- FR22 Own volume and mute. A "tap to start" prompt if the browser blocks autoplay.
- FR23 Visualizer.

### Social
- FR24 Room chat (text ≤ 500 chars) for host and listeners.
- FR25 Emoji reactions (❤️ 🔥 😍 🎶 😂) shown as floating animations to everyone.

### App
- FR26 Persian RTL UI, dark theme, mobile-first.
- FR27 Installable PWA (manifest + service worker, app shell offline).

## 4. Non-functional requirements
- NFR1 Host→listener audio latency < 500 ms on a normal network.
- NFR2 The server never receives or stores audio, only signaling, chat and metadata (privacy + copyright).
- NFR3 Server message size ≤ 512 KB, chat rate limit, rooms in memory only.
- NFR4 Works on current Chrome/Edge/Firefox desktop and Android, and on iOS Safari 16.4+.
- NFR5 No build step: plain ES modules. One runtime dependency (`ws`).
- NFR6 Deploys with one `docker compose up` (app + coturn).

## 5. Out of scope (v1)
Accounts, public rooms, listener-added queue, voice chat, lyrics, native apps, payments.
