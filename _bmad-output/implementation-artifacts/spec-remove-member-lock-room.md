---
title: 'Host can remove a member from the room and lock the room; presence shown in People'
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
  - '{project-root}/_bmad-output/implementation-artifacts/spec-rejoin-and-room-history.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** The owner asked whether they can remove someone from the listening list. There is no way to drop a member. People who went offline also linger in the list during the reconnect grace, which looks confusing.

**Approach:**
- The room creator (host) can **Remove** any other member from the People sheet. The server ends that member's session and invalidates their token, so they can't auto-rejoin or reclaim their seat.
- The host can **Lock room** so no new members can join while it's locked.
- The People list shows each member's presence: "online", or "offline · 3 min" during the grace period.

## Boundaries & Constraints

**Always:**
- Only the host can remove members or lock the room. The server enforces this, and the button is hidden for others.
- The host cannot remove themselves.
- A removed member immediately stops receiving room state and chat. Their page shows "You were removed from the room" (a full panel with a "Back to start" button). Their audio stops, keep-awake is released, and their entry is deleted from Recent rooms.
- Their old token is rejected for rejoin and for file download/upload.
- Everyone else sees a chat line "‹host› removed ‹name›" and an updated People list and count.
- Lock: while the room is locked, a new `join` without a valid member token gets an error. The joiner sees "This room is locked". Existing members with valid tokens can still reconnect. The host's toggle is in the People sheet, shows its state with `aria-pressed`, and a chat line is posted when it is locked or unlocked.
- A removal confirmation on the host side: tapping Remove asks "Remove ‹name›?" with Remove/Cancel.

**Never:**
- No accounts or bans across rooms. A removed person can still join again as a NEW member through the invite link unless the room is locked. State this in the confirmation text: "They can rejoin with the link unless you lock the room."

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Host removes | Host removes Sara | Sara's page shows the removed panel and her audio stops. The others see "Nima removed Sara". The count drops | Non-host sends remove → ignored |
| Removed reuses token | Sara reloads within 2 min | Not reconnected. The removed panel shows and the history entry is gone | — |
| Remove offline member | Sara is in the grace period (offline) | Removed at once. When she comes back, she sees the removed panel | — |
| Lock | Host locks, a new person opens the link | Join fails with "This room is locked". Existing members still reconnect | Host unlocks → joins work again |
| Presence | Sara offline for 3 min (in grace) | People shows "Sara · offline · 3 min". Back online → "online" | — |

</intent-contract>

## Code Map

- `server/rooms.js` -- member records: token, name, online/offline since, grace timer. Add `remove {memberId}` (host only), `lock {on}` (host only), the token invalidation, and a `removed` message to the target. Join checks lock. Upload/download auth must reject removed tokens (check `server/index.js` auth).
- `public/js/*` (player/listener/host) -- People rendering with presence, the Remove button and confirmation, the lock toggle, the removed panel, and removing the history entry.
- `test/rooms.test.js`, `test/server.test.js`, `test/e2e/ui.e2e.mjs`.

## Tasks & Acceptance

**Execution:**
- `server/rooms.js` + tests:
  - Only the host can remove or lock.
  - A removed token can't rejoin, upload or download.
  - Lock blocks new joins but allows a token reconnect.
  - Presence is included in the members broadcast.
- Client: People sheet and card with presence text; Remove with a confirmation dialog (use a `<dialog>` or the existing sheet pattern, accessible); the lock toggle; the removed panel; the history cleanup.
- `test/e2e/ui.e2e.mjs`:
  - (a) The host removes a listener → the listener sees the removed panel, the host's People count drops, and the chat line appears.
  - (b) The removed listener reloads → still removed (not reconnected).
  - (c) With the room locked, a fresh page join → "This room is locked". After unlocking, the join works.
  - (d) A listener's WS is cut → the host's People list shows "offline".

**Acceptance Criteria:**
- Given a host and a listener, when the host removes the listener, then the listener is out of the room (no audio, removed panel) and cannot get back in with their saved link or token.
- Given a locked room, when someone new opens the invite link, then they cannot join, and existing members are unaffected.

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all pass.
- `npm run e2e <existing-dir>` -- expected: every line PASS.

## Spec Change Log

## Review Triage Log

Review 2026-12-12 (quick; implementation was found already in the working tree after the interrupted run):
- `[medium]` `[patch]` #lockBtn shows for listeners: #peopleSheet is outside `.room`, so `.room.listener .host-only` misses it. Confirmed at index.html:274-278 and app.css:274-275.
- `[low]` `[patch]` The removed-panel text says "can't rejoin", which contradicts the Never rule.
- `[medium]` `[patch]` Reclaiming a seat after the grace skips MAX_LISTENERS (shared with the rejoin review).
- `[medium]` `[patch]` The status pill opens Invite when the only other member is offline, so Remove can't be reached from the pill. Confirmed at player.js:277-284.
- `[low]` `[defer]` A removed member's Recent entry is kept as a hidden `removed` marker (with its token) instead of being deleted, as the spec says.
- `[low]` `[defer]` The e2e (a) test does not check that the host's People count drops.
- `[low]` `[defer]` The lock toggle changes both its label and aria-pressed, so the state is announced twice.
