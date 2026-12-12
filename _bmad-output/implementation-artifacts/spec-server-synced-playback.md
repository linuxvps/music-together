---
title: 'Server-synced playback: songs uploaded temporarily, every phone plays them itself, in sync, so locked phones never stop the music'
type: 'feature'
created: '2026-12-12'
baseline_revision: 'b1d7b6f84e22e0e6bb5a131d2510ecf85189f438'
status: 'built'
review: quick
review_source: pinned
lenses_ran: ['quick']
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '{project-root}/_bmad-output/implementation-artifacts/spec-shared-queue-co-dj.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-spotify-style-player.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-keep-playing-when-locked.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** Audio is streamed over WebRTC from the host's phone. When the host's phone locks, iOS (and often Android) suspends the page, and the music stops for everyone. A listener's WebRTC audio also stops when their own phone locks on iOS.

The owner chose to move songs to the server, with these words: "if it goes to the server, then when someone presses next song, it should go to the next one for the others too — synced — and everything should be temporary."

**Approach:** Make playback server-authoritative and play every song locally on each phone.
- Songs are uploaded temporarily to our own server.
- The server holds the room's queue and playback clock: current track, start time on the server clock, paused/position, shuffle and repeat.
- Each device plays the track itself with a normal `<audio>` element streaming from the server (HTTP Range), aligned to the server clock. That kind of media playback keeps going on the lock screen.
- Any member's control (play/pause/next/prev/pick/seek/shuffle/repeat) changes the server state, and everyone follows.
- Everything is temporary: files are deleted when the room ends, and nothing is kept on devices.

## Boundaries & Constraints

**Always:**
- The server is the single source of truth for queue and playback state. Clients never decide on their own to advance; they report `ended`, and the server advances once per track per play epoch.
- Sync target: playing devices stay within ±0.35 s of the server timeline. Clock offset is measured with ping/pong (median of ≥5 samples, refreshed every 30 s). Drift is corrected by seeking when it exceeds the threshold.
- Locking or closing any one phone (including the host's) never stops playback for the others, and never closes the room while any member is connected. The room is deleted, along with its files, 10 minutes after the last member disconnects, or after 12 h total, whichever comes first. On startup the server wipes leftover room data.
- Upload limits: audio content types only, ≤60 MB per file, ≤1 GB per room, uploads only by room members using a per-member random token issued on create/join. Downloads also require the token (`?t=`). Range requests are supported (iOS needs them). Files go under `DATA_DIR` (env, default `./data`), with server-generated ids. Path traversal is impossible.
- Every device uses Media Session: metadata, `playbackState`, and lock-screen play/pause/next/prev/seek that send controls to the server.
- On iOS, do NOT route playback through Web Audio: an AudioContext gets suspended on lock and would silence the audio. On iOS the EQ and visualizer are hidden. On other platforms they may stay, applied locally per device.
- Keep: English UI, the Spotify-style layout, cards, played/current/upcoming states (computed on the server with the existing `countsAsPlayed` rule), "added by", chat, reactions, invite, people, keep-awake from the previous story, accessibility and CSP.
- When a room is first created, the creator is still its "host" for invite and reclaim only. Every member has equal playback control.

**Never:**
- No WebRTC audio path anymore: remove the peer connections, `files.js` data-channel transfer and per-peer bitrate code from the client. Keep `/api/ice` or remove it; nothing may depend on TURN.
- No persistence of songs on devices (drop the IndexedDB library) and no persistence on the server beyond the room lifetime.
- No public room listing, and no access to files without the room token.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Next by anyone | 3 members, track A playing, listener taps Next | Within 1 s all three play track B from 0, the queue marks A per the played rule, and chat logs "Sara skipped" | Ignored if the queue is empty |
| Host phone locked | The host's page is closed or hidden for 2 min | The other members keep playing and the server advances tracks. When the host returns, it re-syncs to the current position | — |
| Late joiner | Joins 40 s into track B | Starts B at about 40 s, within ±0.35 s of the others | Autoplay blocked → tap-to-start overlay, then synced |
| Track end | Track B ends on all devices | The server advances once (dedupe by track + epoch). Repeat and shuffle are respected | Duration known → the server timer also advances if no client reports `ended` |
| Upload | A member picks a 6 MB mp3 | Progress shown. When done, the track appears in everyone's queue with "added by". If nothing is playing it starts for everyone | Over 60 MB, not audio, over the room quota, or a bad token → clear error, nothing added |
| Range | iOS requests `bytes=0-1` | 206 with Content-Range | Invalid range → 416 |
| Room ends | The last member leaves | After 10 min the room is deleted and its directory removed | A later upload or download gets 404 |
| Restart | The server restarts mid-room | Startup wipes data. The host reclaims the same id, so the link still works. The queue is empty and the UI explains "Room restarted — add songs again" | — |

</intent-contract>

## Code Map

- `server/rooms.js` -- `RoomHub` (pure, with an injectable clock and timers):
  - Extend it with the authoritative playback state, the queue, controls from any member, `ended` dedupe, timer-based advance, shuffle and repeat, played states (import `countsAsPlayed` from `../public/js/format.js`, which is pure), member tokens and the lifecycle (10 min empty / 12 h max).
  - Replace host-away→close-in-60s with member-based expiry.
  - Remove the WebRTC `signal` and `control` relay paths, or keep `control` as the playback command channel.
- `server/index.js` -- add `PUT /api/rooms/:room/tracks` (upload; returns the track id) and `GET /api/rooms/:room/tracks/:id?t=` (Range-capable stream). Add streaming to disk with size limits, `DATA_DIR`, cleanup on room delete and startup wipe, and WS ping/pong for clock sync.
- `public/js/host.js`, `public/js/listener.js` -- most of the playback logic moves into a new shared `public/js/player.js`: a synced `<audio>` player, clock sync, Media Session, controls, uploads, queue and cards rendering. host.js and listener.js keep only role-specific bits (invite, settings).
- `public/js/files.js`, `public/js/rtc.js`, `public/js/store.js` (IndexedDB library) -- remove, or reduce to what is still used.
- `public/js/keepawake.js` -- keep, as built in the previous story.
- `test/rooms.test.js`, `test/server.test.js`, `test/files.test.js`, `test/e2e/ui.e2e.mjs` -- update to the new model (see Tasks).
- Deployment: `/etc/baham.env` on the VPS needs `DATA_DIR=/var/lib/baham`. systemd has `DynamicUser=yes` and `ProtectSystem=strict`, so add `StateDirectory=baham` to the unit. The orchestrator does the deploy, not the implementer; note anything else needed in the report.

## Tasks & Acceptance

**Execution:**
- `server/rooms.js` + `test/rooms.test.js`:
  - Unit-test the state machine: controls from any member, the dedupe on ended, the advance timer, shuffle and repeat, played states, the token check, expiry after 10 min empty, the 12 h cap, and "the host disconnecting doesn't close the room while others are connected".
- `server/index.js` + `test/server.test.js`:
  - Upload: auth, size and type limits, the room quota.
  - Download: auth, a full 200, a Range 206 and a 416.
  - Directory removal on room expiry and the startup wipe.
  - A path-traversal attempt.
- `public/js/player.js` (new), with changes to `host.js`, `listener.js`, `ui.js`, `social.js`, `index.html` and `app.css`:
  - Synced playback, clock sync, drift correction, preloading the next track, Media Session.
  - Upload with progress.
  - The iOS no-WebAudio rule.
  - The restart message.
  - Delete the WebRTC paths.
- `test/files.test.js` -- delete it, or replace it with upload-client tests.
- `test/e2e/ui.e2e.mjs`:
  - Three members (host + 2) are in sync: every `audio.currentTime` is within 0.5 s of the others.
  - A listener's Next moves all three.
  - **Close the host page entirely** → the two listeners keep playing and the server advances to the next track. Reopening the host re-syncs.
  - A late joiner is in sync.
  - An upload from a listener works.
  - Range is used: the audio element's `seekable` covers the duration.
  - Keep the layout audit and the other UI checks.

**Acceptance Criteria:**
- Given three members in a room, when anyone presses Next, then every member's player switches to the same next track within 1 s and they stay within 0.5 s of each other.
- Given the host's page is closed while music plays, when 1 minute passes, then the remaining members are still playing and the next track starts on schedule.
- Given the last member leaves, when 10 minutes pass, then the room's files are gone from disk.

## Design Notes

- Server time: `now = Date.now()` on the server. State is `{trackId, epoch, startedAt, paused, pausedPos, durationMs}`.
- Client: `target = paused ? pausedPos : (serverNow() - startedAt) / 1000`, where `serverNow() = Date.now() + offset`. When `|audio.currentTime - target| > 0.35`, set `currentTime = target`. Apply the state on every broadcast and on a 2 s tick.
- The server learns a duration from the uploader's report. Clamp it to [1 s, 2 h].

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all pass.
- `npm run e2e <existing-dir>` -- expected: every line PASS (create the dir first).

## Spec Change Log

## Review Triage Log

### 2026-12-12 — Review pass (post-deploy; deployed early because the lock bug was live)
- verdicts: 50 findings — high 3, medium 16, low 22, false 0, maybe-false 0 (+ intent observations)
- findings (grouped by root cause; each reviewer row is folded into its group):
  - `[high]` `[patch]` (edge×2) An early client `ended` (pos ≥ 1 s) advances the whole room. Fix: when the duration is known, require pos ≥ duration − 2 s.
  - `[high]` `[patch]` (blind, edge×2) Member tokens are never revoked. Fix: revoke on disconnect after the reconnect grace, and on replace. Add a test that a former member gets 403.
  - `[high]` `[patch]` (blind, edge) The upload XHR has no timeout or abort handling, and an unsafe JSON.parse can hang the serial chain. Fix: timeout, onabort/ontimeout, a safe parse and friendly errors.
  - `[medium]` `[patch]` (blind, edge) Orphan uploads (PUT without add) keep their quota. Fix: release them after 60 s. `add` for an unknown file → an error to the uploader.
  - `[medium]` `[patch]` (edge) Covers and the track count are unbounded in memory and in welcome messages. Fix: cap of 500 tracks, covers ≤64 KB counted in the room bytes.
  - `[medium]` `[patch]` (blind) No disk budget across rooms. Fix: a global byte budget (env `DISK_BUDGET`, default 10 GB) in reserve().
  - `[medium]` `[patch]` (blind) UI/server permission mismatch: anyone can `clear` from the console. Fix: `clear` is host-only on the server; remove and move are shown to everyone (equal control).
  - `[medium]` `[patch]` (blind) `move` is a no-op under shuffle and has no `did` line. Fix: also reorder `order`, add a did line and a test.
  - `[medium]` `[patch]` (blind, vgap×2, edge×2) The sleep timer lives only in the host page; "end" never fires on repeat-one or when the queue runs out; "end" with nothing playing. Fix: the server owns the sleep timer (any member can set it, visible to all), with unit tests.
  - `[medium]` `[patch]` (blind) Listeners can't reach EQ or sleep. Fix: the settings sheet is available to all roles (EQ is per device).
  - `[medium]` `[patch]` (blind, intent) The iOS lock tip promises more than is proven. Fix: soften the wording so it is honest about next-track/lock-screen limits.
  - `[medium]` `[patch]` (edge, deletion) The old IndexedDB song library from the previous version stays on devices. Fix: deleteDatabase('baham') plus removal of the old keys at startup.
  - `[medium]` `[patch]` (blind, edge) The uploader's duration alone drives the end timer; a 0 duration means no timer at all. Fix: accept duration reports from members' loadedmetadata and use the max of the plausible values.
  - `[medium]` `[patch]` (blind) Play after the queue finished replays the last song. Fix: restart from the top of the order.
  - `[medium]` `[patch]` (vgap) audioType (iPhone, files without a type) untested. Fix: move it to format.js with a table test.
  - `[medium]` `[patch]` (vgap) Shuffle + add is untested. Fix: unit test.
  - `[medium]` `[patch]` (vgap) Removing the current track while paused is untested. Fix: unit test.
  - `[medium]` `[patch]` (vgap) The iOS no-WebAudio path is never run. Fix: an iPhone-UA e2e asserting EQ and viz are hidden and playback works.
  - `[low]` `[patch]` (blind) player.stop() leaks intervals, listeners and mediaSession. Fix: clean them up.
  - `[low]` `[patch]` (blind) The token in the URL breaks the preload match across reconnects. Fix: compare by track id.
  - `[low]` `[patch]` (edge) A drag during a sync jumps the item to the top. Fix: isConnected/indexOf guard.
  - `[low]` `[patch]` (edge, claim) The clock is applied from 1 sample. Fix: 5 quick pings before the first apply.
  - `[low]` `[patch]` (blind) MAX_FILE is duplicated. Fix: single source in format.js.
  - `[low]` `[reject]` (blind) An upload racing a room delete leaves an empty folder. Cleaned on restart; rare.
  - `[low]` `[defer]` (edge, claim) The browser HTTP cache keeps songs for 12 h. It is needed for the lock-screen next track and preload; the browser evicts it. Documented.

Review 2026-12-12 (quick, second pass over the uncommitted review fixes):
- `[high]` `[patch]` A room where every phone is locked (sockets dropped) but still streaming is deleted after IDLE_MS: `member()` never postpones idleTimer. Confirmed at rooms.js:78-97.
- `[low]` `[patch]` An upload that races a room delete subtracts its bytes from totalBytes twice (index.js:66-68 plus rooms.js:230).
- `[medium]` `[patch]` `duration`/`ended` messages bypass the rate limit, and each accepted duration broadcasts a sync.
- `[low]` `[patch]` Restarting after `finished` doesn't clear `played` (rooms.js:365-369 vs 346).
- `[medium]` `[patch]` The Media Session pause does nothing on a locked phone whose socket is down.
- `[medium]` `[intent_gap→defer, asked]` The largest reported duration wins, so one bad or VBR-skewed report blocks every real `ended` for that track. The spec does not say whose duration counts.
- `[low]` `[reject]` The 1.5 s clock fallback can start on fewer than 5 samples. This is deliberate, so a slow network still plays (player.js:56 comment).
- `[medium]` `[defer]` The iOS no-WebAudio path is still never run in e2e (the earlier triage item is not done).
- `[low]` `[defer]` The e2e "host page closed" check seeks to 98.5% instead of waiting a natural minute.
- `[false]` hostKey in localStorage: the rejoin spec takes this on, so the host keeps the same link.
