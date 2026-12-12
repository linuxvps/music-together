---
title: 'Seamless rejoin after being offline + recent rooms history'
type: 'feature'
created: '2026-12-12'
baseline_revision: '423b7d12d610b05a7289bd6c8d1244caba1150c8'
status: 'built'
review: quick
review_source: pinned
lenses_ran: ['quick']
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '{project-root}/_bmad-output/implementation-artifacts/spec-server-synced-playback.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** People keep having to "re-join". When someone goes offline for a few minutes (network drop, phone locked, browser closed or reloaded), coming back shows the join screen again or loses the room. Nobody can find the rooms they were in. The owner said: "keep a history of everyone's links, so they don't have to keep re-joining if they're offline for a few minutes."

**Approach:**
- Remember each room membership on the device: room id, member token or host key, display name, role, host name, last seen.
- Opening the app or the link again within the room's lifetime reconnects **directly**: no join screen, same name, same member identity where the server supports it.
- The landing page shows a **Recent rooms** list. Each row rejoins with one tap, as host for rooms you created.

## Boundaries & Constraints

**Always:**
- Store it on the device only (localStorage) under one key. Keep at most 10 entries, newest first. Drop entries older than 12 h, the room max lifetime, on read.
- The server must let a returning member reclaim their seat: rejoining with their previous member token gives the same member id and name, and keeps the room's member count correct. It must not show "X left / X joined" spam for a reconnect within the grace period. A 2-minute reconnect grace per member before "left" is announced is fine.
- An invalid or unknown room on rejoin shows the existing "room closed" state, and the entry is removed from history.
- The host's entry keeps the host key, so the host reclaims the same room id and link.
- Accessibility: the Recent rooms list is a list of buttons with clear names ("Rejoin Nima's room, 5 min ago"). Each row has a remove (×) button.
- English UI, the existing Spotify-style look.

**Never:**
- No server-side accounts or user database. History never leaves the device.
- Never store song data in history.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Reload / reopen link | Listener joined room X 3 min ago, reopens `/?r=X` | Goes straight into the room, already synced. No join form | Room gone → closed state, entry removed |
| Network drop | Offline for 4 min, page stays open | WS reconnects with the stored token, the seat is reclaimed, playback re-syncs. Others see no "left/joined" lines | After the 2 min grace the others see "Sara left", and on return "Sara is back" |
| Landing with history | 2 recent rooms | A "Recent rooms" section lists them: host name, your role, "5 min ago". A tap rejoins directly | Expired entries are hidden |
| Host returns | Host reopens the app later | The Recent row "Your room" reclaims as host with the same link | — |
| New invite link | Link to a room not in history | Normal join screen with the name prefilled | — |
| Remove entry | Tap × | The entry disappears from the list and storage | — |

</intent-contract>

## Code Map

- `server/rooms.js` -- member tokens (added by the server-synced story). Add a reclaim-by-token path on `join`, plus a per-member disconnect grace before `left` is broadcast and the seat count drops.
- `public/js/app.js` -- routing for landing, join and host reload. It decides when to skip the join form.
- `public/js/listener.js`, `public/js/host.js` (or the shared `player.js`) -- save and update history on created/joined, and remove the entry on closed or no-room.
- `public/js/ui.js` -- the `store` helper. Add a small `history` helper (pure functions on a list are easy to unit-test: add/update, cap at 10, expiry, remove).
- `public/index.html`, `public/css/app.css` -- the Recent rooms section on the landing page.
- `test/rooms.test.js`, `test/format.test.js` (or a new `test/history.test.js`), `test/e2e/ui.e2e.mjs`.

## Tasks & Acceptance

**Execution:**
- `server/rooms.js` + tests -- reclaim a seat by token, and a 2-minute grace without left/joined spam. Count stays correct. A wrong token is treated as a new member.
- History helper + unit tests -- cap, expiry, dedupe by room id, newest first.
- `app.js` / player code -- direct rejoin when history has a live entry for the room, and save/remove on lifecycle events.
- Landing UI -- the Recent rooms list with rejoin and remove.
- `test/e2e/ui.e2e.mjs`:
  - (a) A listener reloads the page and lands in the room with no join form, in sync.
  - (b) A listener's WS is cut for 5 s: there is no left/joined chat line on the host and the seat is reclaimed.
  - (c) The landing page shows the recent room, and a tap rejoins.
  - (d) An expired or closed room entry is removed.

**Acceptance Criteria:**
- Given a listener who joined a room, when they reopen the invite link within the room's lifetime, then they are back in the room without seeing the join form.
- Given someone who has been in rooms, when they open the app's landing page, then they see their recent rooms and can rejoin with one tap.

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all pass.
- `npm run e2e <existing-dir>` -- expected: every line PASS.

## Spec Change Log

## Review Triage Log

Review 2026-12-12 (quick, after the interrupted run was resumed):
- `[medium]` `[patch]` `#join`: a token whose seat was dropped after the grace skips MAX_LISTENERS, so the room can hold 11. Confirmed at rooms.js:155-159 and 87.
- `[medium]` `[patch]` host.js `closed` keeps roomId, so `seen()` on pagehide saves the closed room back into Recent rooms. Confirmed at host.js:45-55.
- `[low]` `[patch]` The removed-panel text says "can't rejoin", which contradicts the spec and the kick dialog.
- `[false]` The host's entry recreates a room that is gone: this is deliberate, so the link survives a restart (rooms.js:128 comment).
- `[low]` `[defer]` A direct rejoin on load calls keepAwake.enable() outside a user gesture.
- `[low]` `[reject]` Expired entries are filtered on read and not rewritten. They are invisible and pruned on the next save.
- `[low]` `[reject]` Removed markers count toward the 10-entry cap. This is rare, and the fix adds branches.
- `[false]` Out-of-scope features in the diff: they belong to the synced-playback review fixes and remove-member, which are reviewed under their own specs.
