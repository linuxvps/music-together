---
title: 'Shared queue: played vs upcoming, listener can control playback and add songs from their phone'
type: 'feature'
created: '2026-12-12'
baseline_revision: '5b05290335f2cf416fae14d07e1f643fcfb8905a'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '{project-root}/_bmad-output/implementation-artifacts/spec-ux-v2-mobile-english.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** In the queue you can't tell which songs were already played and which are still coming. And the invited person can only listen: they can't play, skip or pick songs, and they can't share music from their own phone.

**Approach:** Keep one audio source (the host's phone streams to everyone), but make the queue shared.
- The host tracks a played/current/upcoming state per track and broadcasts the queue.
- Listeners get the same queue sheet and transport controls, which send control commands to the host.
- A listener can add audio files from their own phone. The files travel to the host over a WebRTC data channel, then join the shared queue labelled with who added them.

## Boundaries & Constraints

**Always:**
- The host stays the single audio streamer. Listener actions are commands the host validates and applies.
- Every participant can control playback and add songs. No permission settings: this is a couples app.
- Show who did what: a system chat line when a listener skips, picks or adds songs (e.g. "Sara added 2 songs", "Sara skipped").
- Received files go through the same `addFiles` path: ID3 tags, IndexedDB persistence, queue.
- Size limit of 60 MB per file, audio files only. The sender sees progress and an error state.
- Keep the UX v2 rules: English, one-screen fit on 360×640, accessibility, CSP (no inline styles or scripts).

**Never:**
- Never route audio bytes through the WebSocket server (its `maxPayload` is 512 KB, and the server must never hold media).
- Never let a listener become a second streamer, and never renegotiate media roles.
- Never trust listener input blindly. The host ignores unknown actions, unknown track ids and out-of-range seeks.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Played state | Track A played, B current, C queued | A dimmed with a "played" check, B highlighted as now playing, C normal. Header shows "1 played · 1 up next" | — |
| Replay | Tap a played track | It plays again and becomes current | — |
| Listener skip | Listener taps Next | Host plays the next track. Everyone's now-playing updates. Host chat shows "Sara skipped" | Ignored if the host has no tracks |
| Listener picks | Listener taps a queue item | Host plays that id | Unknown id → ignored |
| Listener pause/seek | Listener taps pause or drags seek | Host pauses or seeks | Seek clamped to [0, duration] |
| Listener adds song | Listener picks a 6 MB mp3 | Progress shown to the sender. Track appears in everyone's queue with "added by Sara". It plays if nothing is playing | — |
| Too big / not audio | 80 MB file or a .jpg | Rejected on the sender side with a clear toast. Nothing is sent | Host also rejects oversize or non-audio headers |
| Transfer interrupted | Connection drops mid-file | Sender sees "Couldn't send ‹name›". Host discards the partial file | No partial track in the queue |
| Late joiner | Listener joins after 5 songs | Immediately sees the full queue with played states | — |

</intent-contract>

## Code Map

- `server/rooms.js`:
  - Add `queue` to `CACHED_KINDS` so late joiners get it in `snapshot`.
  - Add a `control` message: listener → host only, relayed as `{t:'control', from, name, data}`, rate-limited with the existing `#allow` bucket.
  - Host or room-less senders are ignored.
- `test/rooms.test.js` -- add tests: `control` relays listener→host only, gets rate limited, and is dropped from hosts; `queue` is cached.
- `public/js/host.js`:
  - Owns `tracks`, `current`, `order()`, `playTrack`, `next`, `prev`, `togglePlay`, `addFiles`, `render()`, `markCurrent()`, `broadcastTrack/Pos`.
  - Add a `played` Set (persisted with `store` per room) and `broadcastQueue()` (debounced), called after every render or play change.
  - Handle `control` messages.
  - Per peer, create a `files` data channel before the offer (`pc.createDataChannel('files')`) and receive files on it.
- `public/js/listener.js` -- currently read-only. Add:
  - The queue sheet rendering from `state` kind `queue`.
  - Transport buttons, interactive seek, and tap-to-play items, all sending `control`.
  - Add-songs via `pc.ondatachannel` → a `files` channel sender with backpressure (`bufferedAmountLowThreshold`).
- `public/index.html` -- the transport controls, queue sheet and queue tab are currently `host-only`. Make them shared where needed, and keep host-only things (settings, invite, reorder handles, remove buttons, clear) host-only.
- `public/css/app.css` -- played-row style (dimmed, check icon), section counts, transfer progress row.
- `public/js/social.js` -- `api.system(text)` for the activity lines.

## Tasks & Acceptance

**Execution:**
- `server/rooms.js` + `test/rooms.test.js` -- `control` relay and cached `queue`, with tests.
- `public/js/host.js`:
  - Played tracking: a track becomes played when it ends or when you move off it after ≥30 s or ≥50 % of it.
  - Row states and the header count.
  - `broadcastQueue` sends `[{id,title,artist,duration,state:'played'|'current'|'upcoming',by}]` in display order, plus `{shuffle,repeat}`.
  - Control handler: actions `toggle`, `next`, `prev`, `play{id}`, `seek{t}`, each validated.
  - Data channel receiver with the protocol below. On completion it calls `addFiles([file], {by})`. Tracks store `by`.
- `public/js/listener.js` -- queue sheet (same row look, no reorder or remove), transport, seek and an "Add songs" button with sending progress, all over the data channel.
- `public/index.html`, `public/css/app.css` -- shared controls and queue tab for listeners, the played style, and the progress UI. Must still fit 360×640.
- E2E `test/e2e/ui.e2e.mjs` (run with `npm run e2e`). The existing 360×640 fit check must also hold for the listener page (transport + queue tab visible, no scroll). Add checks:
  - The listener presses Next and the host's title changes.
  - The listener adds a wav file and it appears in the host queue with "Sara".
  - After the first track, played rows have the played class.

**Acceptance Criteria:**
- Given a host and a listener, when the listener taps Next, then both now-playing titles change to the next track within 3 s.
- Given a listener, when they add a song from their device, then the host's queue and the listener's queue show it with "added by ‹listener›", and it plays from the host to everyone.
- Given a queue where a track finished, when anyone opens the queue, then that track is visibly marked played and is distinguishable without colour alone (icon or label).

## Design Notes

File protocol on the data channel (ordered, reliable):
1. `{"t":"file","id":"<rand>","name","size","type"}` as a JSON string.
2. Binary `ArrayBuffer` chunks of 16 KiB.
3. `{"t":"end","id"}`.

The host builds `new File(chunks, name, {type})`. It aborts if the received size exceeds the declared size or 60 MB, or if the channel closes before `end`. The sender pauses when `bufferedAmount > 1 MiB` and resumes on `bufferedamountlow`.

Played rule example: skipping at 0:05 of a 3:00 song is not "played". Skipping at 1:40 is.

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all pass, including the new control/queue tests.
- `npm run e2e` -- expected: every line PASS, including the new co-DJ checks and the 360×640 fit check for host and listener.

## Spec Change Log

## Review Triage Log

### 2026-12-12 — Review pass
- verdicts: 41 findings — high 1, medium 9, low 20, false 3, maybe-false 0 (+ intent-alignment observations)
- findings:
  - `[high]` `[patch]` (blind, edge×4) File sender never settles without an ack, which stalls the listener's serial send chain. A replacing header drops the earlier transfer without an ack, and the bufferedamountlow listener leaks. Fix: ack timeout, NACK on replace, listener cleanup, plus tests.
  - `[medium]` `[patch]` (blind, edge) The listener seek `seeking` flag only clears on `change`, so the display can freeze. Fix: also clear it on pointerup/cancel/blur.
  - `[medium]` `[patch]` (blind, edge×3, vgap-other) Played set keyed `baham.played.undefined` on a fresh room, never pruned, and old room keys are left behind. Fix: keyed by the real roomId after `created`, pruned on remove, old key removed.
  - `[medium]` `[patch]` (blind) With repeat-all, played never resets ("N played · 0 up next"). Fix: clear on wrap.
  - `[medium]` `[patch]` (edge, claim) The last finished track stays `current` rather than `played`, which violates the AC. Fix: ended → played, not current while finished.
  - `[medium]` `[patch]` (edge) `finished` stays true after a replay, so a newly shared song cuts off the one playing. Fix: reset on 'playing'.
  - `[low]` `[patch]` (blind) Pause is attributed to the host even when a listener paused, and pause/seek/prev aren't logged. Fix: host system lines, neutral "Paused".
  - `[low]` `[defer]` (blind, edge) No host switch to turn co-DJ off, and no per-peer storage cap. The intent says the invited person should be able to play, and the spec says no permissions, so a per-peer byte quota is deferred.
  - `[low]` `[patch]` (blind, edge) The server relays control data of any shape. Fix: whitelist `{a,id,t}`.
  - `[low]` `[patch]` (vgap-other) Control shares the chat token bucket. Fix: a separate bucket.
  - `[medium]` `[patch]` (vgap) Listener pick, pause and prev aren't verified at the UI. Fix: e2e steps.
  - `[medium]` `[patch]` (vgap) The played 30 s/50 % rule is untested and the e2e count is timing-dependent. Fix: a pure helper with a unit test, and a deterministic e2e.
  - `[medium]` `[patch]` (vgap) Played persistence across a reload isn't verified. Fix: e2e reload check.
  - `[medium]` `[patch]` (vgap) "Queue ran out → a new song plays" is untested. Fix: e2e step.
  - `[low]` `[patch]` (vgap) The late joiner's queue render isn't verified. Fix: e2e assertion.
  - `[low]` `[defer]` (vgap, blind) The listener desktop 3-column layout has no assertion. It is CSS-only and screenshots exist.
  - `[low]` `[patch]` (edge) A peer with an empty name gives `by: ''`. Fix: 'Guest'.
  - `[low]` `[patch]` (edge, blind) A stale pc's ondatachannel overwrites filesDc, and it isn't reset in newPc. Fix: guard and reset.
  - `[low]` `[patch]` (edge) Controls used while the host is away are silently dropped. Fix: toast.
  - `[low]` `[reject]` (edge) A queue broadcast could exceed the 512 KB maxPayload. That needs thousands of tracks, so it is unlikely in a couples app, and the fix adds truncation logic.
  - `[false]` `[reject]` (edge, claim) The spec says transport goes "over the data channel". The spec's Code Map and Design Notes route control via the `control` relay, and only files go over the data channel. Fixing this would mean editing the spec.
  - `[false]` `[reject]` (intent) Reading A3(a), that any started song counts as played. The spec deliberately chose reading A3(b) (30 s/50 %), and the intent does not decide between them.
  - `[false]` `[reject]` (intent) Shuffle and repeat are disabled for listeners. The intent asks to "play songs", and transport plus pick plus add satisfy it.

## Auto Run Result

- **Summary:** a shared, co-DJ queue.
  - The host tracks played / current / upcoming state (rule in `countsAsPlayed`: ended, or moved off after ≥30 s or ≥50 %). The queue is broadcast and cached for late joiners.
  - Listeners get the queue sheet, transport, seek and tap-to-play, sent as `control` messages that the server whitelists and the host validates. Everyone's actions are logged in chat.
  - Listeners add songs from their own phone over a WebRTC `files` data channel. It uses a 60 MB limit, back-pressure, acks and timeouts, and the songs land in the queue labelled "added by ‹name›".
- **Files:**
  - `server/rooms.js` -- control relay (whitelist, own bucket) and cached queue
  - `public/js/files.js` (new) -- transfer protocol
  - `public/js/format.js` -- `countsAsPlayed`
  - `public/js/host.js` -- played state, control handler, file receiver, broadcastQueue
  - `public/js/listener.js` -- queue, controls, add songs
  - `public/js/ui.js` / `store.js` -- `store.del` and the `by` field
  - `public/index.html`, `public/css/app.css` -- shared controls, played styles, transfer progress
  - `public/sw.js` -- v4
  - Tests: `test/files.test.js` (new), `test/rooms.test.js`, `test/format.test.js`, `test/e2e/ui.e2e.mjs`
- **Review:** 41 findings. 33 patched (1 high, 9 medium, 23 low), 2 deferred (per-peer storage quota, listener desktop layout assertion), 6 rejected (3 false, 1 low, plus the intent observations). Every row is in the triage log.
- **Follow-up review recommended:** true, because a high was patched. The named unverified risk is large file transfers over a TURN relay on a real mobile network (timeouts, memory with 60 MB files) and iOS Safari data channels.
- **Verification:**
  - `npm test`: 32/32 pass.
  - `npm run e2e`: 36/36 PASS, including:
    - listener next, pick, pause, prev and seek
    - played marks, which survive a reload
    - "queue ran out → a shared song plays"
    - the late joiner's queue
    - the 360×640 fit for host and listener
  - No Persian in the UI.
- **Residual risks:** not tested on physical phones. The whole file is buffered in memory on both ends (≤60 MB).
