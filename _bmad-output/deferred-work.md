- source_plan: `implementation-artifacts/spec-rejoin-and-room-history.md`
  summary: A direct rejoin on page load calls keepAwake.enable() outside a user gesture, so keep-awake may silently not start.
  evidence: app.js runs rejoin(known) at module load; host.js comment assumes "still inside the create click".
- source_plan: `implementation-artifacts/spec-remove-member-lock-room.md`
  summary: A removed member's Recent entry is kept as a hidden marker with its token instead of being deleted.
  evidence: history.js recent.removed writes {...entry, removed:true}; live() keeps it for 12 h.
- source_plan: `implementation-artifacts/spec-remove-member-lock-room.md`
  summary: e2e (a) does not assert that the host's People count drops; the lock toggle announces its state twice (label + aria-pressed).
  evidence: test/e2e/ui.e2e.mjs removal block checks only #peopleList text; player.js setLocked swaps the label.
- source_plan: `implementation-artifacts/spec-server-synced-playback.md`
  summary: The largest reported duration wins, so one bad or VBR-skewed report blocks real `ended` reports. Decide whose duration counts.
  evidence: rooms.js #reportDuration keeps the max; #ended rejects pos < durationMs/1000 - 2.
- source_plan: `implementation-artifacts/spec-server-synced-playback.md`
  summary: The iOS no-WebAudio path and the natural 1-minute "host page closed" advance are not covered by e2e.
  evidence: ui.e2e.mjs has no iPhone UA context; the host-closed check seeks to 98.5%.
