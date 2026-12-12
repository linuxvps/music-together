---
title: 'Keep playing: no auto-lock while the app is open, recover after a manual lock'
type: 'bugfix'
created: '2026-12-12'
baseline_revision: 'ea2182b2c59878477850ae27aad44b5ab7e82180'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '{project-root}/_bmad-output/implementation-artifacts/spec-spotify-style-player.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** On real phones, when the screen locks, the music stops. The owner wants playback to keep working as long as the app is open. The site runs on plain HTTP, so the Wake Lock API is unavailable and the phone auto-locks after its idle timeout. The page then gets suspended: on iOS this stops both the host's stream and the listener's audio.

**Approach:**
1. Keep the screen awake while the user is in a room, on HTTP too. Use the Wake Lock API when it is available, otherwise a self-hosted NoSleep-style hidden looping muted inline video, started from a user gesture.
2. After a manual lock or backgrounding, recover automatically when the page becomes visible again: resume audio, the AudioContext and the stream, and re-establish WebRTC if it dropped.
3. Use Media Session on the listener too, so Android keeps media alive and shows lock-screen info.

## Boundaries & Constraints

**Always:**
- Keep-awake turns on automatically when the user enters a room, from the create/join click, which counts as a user gesture. Settings has a visible toggle "Keep screen on", on by default, and the choice is remembered. Keep-awake turns off when the room ends or closes.
- Self-host the media: `public/keepawake.mp4` and `public/keepawake.webm`, already extracted from nosleep.js 0.12.0 (MIT, © Rich Tibbett). Credit it in a comment. The video must be muted, `playsinline`, looped, invisible and `aria-hidden`, and must never steal audio focus.
- Recovery must not create duplicate peer connections or double playback.
- Show the user what happened: after returning from a lock where audio had stopped, show a toast like "Back — reconnecting audio…", then the normal state.
- CSP stays the same (media-src 'self' already allows it). The server must serve `.mp4` and `.webm` with the correct content types.

**Never:**
- No native app and no HTTPS work in this story.
- Don't claim background playback on iOS after a manual lock. iOS suspends pages, which is a platform limit. Show a one-time iOS-only tip in the room: "Keep Ba Ham open — iPhone pauses music when the screen is locked."

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| HTTP, idle phone | In a room, no taps for 5 min | The screen stays on (the keep-awake video is playing, or the wake lock is held) | If video play() rejects, retry on the next user tap |
| Toggle off | User turns off "Keep screen on" | Keep-awake released, choice persisted | — |
| Return from lock (listener) | Page hidden → visible, audio element paused or pc failed/disconnected | audio.play() and ctx.resume() run. If pc is not connected within 3 s, a restart is requested. A toast is shown | If autoplay is blocked, the tap-to-start overlay appears |
| Return from lock (host) | Page hidden → visible, the host was playing before it was hidden | ctx.resume(), and audio.play() if the OS paused it. Peers in failed state are re-offered | — |
| Room closed | Room closes or the user leaves | Keep-awake released | — |

</intent-contract>

## Code Map

- `public/js/host.js` -- has a `wake(on)` helper using `navigator.wakeLock`, which never works on HTTP, and a visibilitychange handler. Replace both with the shared keep-awake module. Host audio graph: `ctx`, `audio`. Peers: `peers` Map, `addPeer`.
- `public/js/listener.js` -- `audio` (srcObject), `ctx`, `pc`, `retry()`, `play()`, `#tapToStart`. MediaSession is already set in `showTrack`. Add `playbackState` and action handlers that don't send control unless they map to toggle/next/prev.
- `public/js/ui.js` -- toast, store, the iOS detection added earlier (reuse it).
- `public/index.html` -- the settings sheet is host-only today. Add a "Keep screen on" toggle reachable by both roles: a small listener settings entry, or put the toggle in the People card. Pick the simplest accessible spot. Add the iOS tip element.
- `server/index.js` -- `TYPES` map: add `.mp4: video/mp4` and `.webm: video/webm`.
- `public/sw.js` -- add both media files to SHELL and bump CACHE.
- `test/e2e/ui.e2e.mjs` and `test/server.test.js` -- see Tasks.

## Tasks & Acceptance

**Execution:**
- `public/js/keepawake.js` (new) -- `keepAwake.enable()`, `disable()`, `isOn()`. Wake Lock first, video fallback second. Re-acquire on visibilitychange. Exposes state for the UI.
- `public/js/host.js`, `public/js/listener.js`:
  - Enable keep-awake from the room start, which runs inside the click gesture.
  - Add the visibility-return recovery from the matrix.
  - Wire the toggle.
  - Disable keep-awake on closed or ended.
- `public/index.html`, `public/css/app.css` -- the toggle for both roles, and the iOS tip.
- `server/index.js` + `test/server.test.js` -- serve mp4/webm with the right types, with a test.
- `public/sw.js` -- cache.
- `test/e2e/ui.e2e.mjs`:
  - (a) After join and create, a keep-awake video element exists, is playing (`!paused`) and is muted, or a wake lock is held.
  - (b) Toggle off → it is paused or removed, and that persists across a reload.
  - (c) Simulate a lock on the listener. Override `document.visibilityState` and `hidden`, dispatch `visibilitychange`, pause the audio element and close the pc. Then make it visible again. Assert the audio plays again and the status returns to connected, with real audio bytes increasing.

**Acceptance Criteria:**
- Given a host or listener in a room over HTTP, when no one touches the phone, then keep-awake is active, so the screen doesn't auto-lock.
- Given a listener whose page was hidden and whose audio stopped, when the page becomes visible, then audio resumes within 5 s without a reload.

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all pass.
- `npm run e2e <existing-dir>` -- expected: every line PASS (create the output dir first).

## Spec Change Log

## Review Triage Log

## Auto Run Result

- Keep-awake module (Wake Lock, or a NoSleep video fallback over HTTP), a toggle in the People card, recovery when the screen comes back, iOS tip, mp4/webm served. npm test 37/37, e2e 77/77.
- Review: folded into spec-server-synced-playback. That story replaces the WebRTC recovery paths reviewed here, so a separate four-layer pass on soon-deleted code was skipped on purpose. keepawake.js is reviewed there.
