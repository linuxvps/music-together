---
title: 'UX v2: English LTR, phone-first player that fits one screen, calmer palette, guided journey'
type: 'feature'
created: '2026-12-12'
status: 'done'
baseline_revision: 'cbf6eeae33cb03f2f5d1d6ff63e4a5013ebc07e5'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '{project-root}/_bmad-output/planning-artifacts/ux-design.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** On a real phone the owner finds the UI "very bad". At 360×740 the transport controls (play/prev/next) sit under the fixed bottom bar and can't be reached. The cover eats the screen, toasts cover the controls, and the hot-pink/purple colouring looks off. The owner also wants the UI **not in Persian**, and a better user journey.

**Approach:** Switch the whole UI to English, LTR, Latin digits. Make the player a one-screen layout whose cover shrinks with the viewport height, so every primary control is visible without scrolling on small phones. Replace the palette with a calm neutral dark theme that has a single warm accent. Guide the host step by step: invite → pick songs → play.

## Boundaries & Constraints

**Always:**
- Vanilla HTML/CSS/JS, no build step. CSP stays: no inline `style=""` attributes and no inline `<script>`. Setting `element.style.x` from JS is allowed.
- Keep every existing feature and behaviour: rooms, WebRTC, TURN, queue (search, reorder, Alt+arrow, remove+undo), EQ, sleep timer, media session, reactions, chat with unread badge, listener states, diag reports, IndexedDB persistence.
- Accessibility: 44px minimum targets, visible focus, `aria-pressed`/`aria-expanded`, a status `role=status`, a chat `role=log`, reduced motion, `dir="auto"` on song titles, artists, names and chat text (songs may be in Persian).
- Contrast: text ≥4.5:1, UI borders and icons ≥3:1. Text on the accent colour must be dark.
- Song metadata stays as-is (Persian titles must still render correctly via `dir=auto`).

**Never:**
- No Persian UI strings left anywhere (index.html, JS toasts/status/system chat lines, manifest, `<title>`, aria-labels).
- No new runtime dependencies and no external CSS/fonts/CDNs.
- No server protocol changes (`server/rooms.js` must stay compatible with the unit tests).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Small phone | Host playing, viewport 360×640 | Cover, title, seek bar, all 5 transport buttons and the reactions are fully visible above the bottom bar with no page scroll | — |
| Tall phone | 390×844 | Same, with a larger cover (capped at 340px) | — |
| Toast while playing | Any toast at 360×640 | Toast sits at the top under the top bar and never overlaps the transport controls | — |
| Host first run | Room just created, no tracks | The invite sheet opens automatically once. Closing it shows the empty state with "Pick songs" as the primary action | Sheet does not auto-open again after a host reload |
| Host alone with songs | Tracks queued, no listener | The status pill says the host is waiting and is a button that opens the invite sheet. No large banner | — |
| Listener joins | Link with `&n=Nima` | The join page says "Nima invited you" | Missing `n` → "You're invited" |
| Persian song title | Title "گل سنگم" | Renders right-to-left inside the LTR UI | — |

</intent-contract>

## Code Map

- `public/index.html` -- all markup: landing, join, room shell, sheets (queue, chat, settings, invite, people), overlays, SVG icon sprite. Strings and `lang/dir` live here.
- `public/css/app.css` -- tokens in `:root`, layout. Mobile fit is broken because `.stage` is a normal flow column and `.cover` is `min(72vw,300px)` regardless of height. The toast sits at the bottom (`.toast`). Contains leftover `.listener .host-only` rules plus `.room.host/.room.listener` scoping, so keep both.
- `public/js/ui.js` -- `toast`, `setStatus`, sheets (`openSheetById`, `closeSheet`, `sheetHooks`, Back/Esc), `setAmbient`, `fmtTime`/`faNum` (Persian digits: switch to Latin), `iso()` bidi isolation (keep).
- `public/js/host.js` -- host UI and logic. Persian strings: `PRESET_NAMES`, `SLEEP`, `REPEAT_LABEL`, `renderPeople`, `showEmpty`, toasts, system chat lines, `aria-label`s. `renderPeople()` toggles `#banner`. `updateInvite()` builds the Telegram/WhatsApp links.
- `public/js/listener.js` -- `stage(kind)` state panels with Persian copy, `status()`, `setPos()` listen-state text, `renderPeople`.
- `public/js/social.js` -- system lines, the unread badge (`faNum`), floaters.
- `public/js/app.js` -- routing (landing / join with `n` hint / host reload).
- `public/manifest.webmanifest` -- name, `lang`, `dir`.
- `public/sw.js` -- bump `CACHE` so phones drop the old shell.
- `test/*.test.js` -- server/id3 unit tests. `server.test.js` asserts `/با هم/` in the page body: update it to the new English title.
- E2E (outside the repo): `C:\Users\nima\AppData\Local\Temp\claude\C--MyProject\7797de43-c517-4cc9-9051-23825e3ff0ad\scratchpad\e2e2.mjs` asserts the Persian strings and selectors. Update its text matchers to the new English copy. Phone screenshots: `phone.mjs` in the same folder (arguments: `<outdir> <prefix>`). Its listener step must use `#listenerName`, not `input`.

## Tasks & Acceptance

**Execution:**
- `public/css/app.css` -- New tokens:
  - Colours: `--bg #0B0D12`, `--surface #141821`, `--elevated #1C212C`, `--line #262C38`, `--border #566074`, `--text #F2F4F8`, `--muted #A3ABBA`, `--accent #FF8A65` (warm coral), `--on-accent #1B0D07`, `--accent-soft rgb(255 138 101/.14)`. Success, warn and danger stay.
  - Remove the pink/purple gradients: progress fill, sliders and EQ bars use solid `--accent`. The visualizer uses `--accent` too.
  - Logo: a solid accent square.
  - Font stack: `Vazirmatn, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
  - Room layout on screens <1000px: `#room` is a `100dvh` flex column (top bar, `.stage` flex:1 with `min-height:0`, bottom bar in flow rather than fixed, or with padding compensated), so nothing hides behind the bottom bar.
  - Cover size `min(78vw, 40dvh, 340px)`. Hide `#viz` when `max-height:700px`. Tighten vertical gaps.
  - Toast at the top: `top: calc(var(--topbar) + env(safe-area-inset-top) + 8px)`.
  - Remove the banner styles if the banner is removed.
- `public/index.html` -- `lang="en" dir="ltr"`, English copy everywhere, title "Ba Ham".
  - Landing: headline "Listen together, live", subline "Play songs from your phone — the person you love hears them at the same moment.", name field "Your name", CTA "Create our room", and 3 steps: send the link / they open it, no app needed / pick a song and listen together.
  - Join page: "You're invited" plus the subline, field "Your name", CTA "Join".
  - Remove `#banner`. The send icon no longer needs `.flip`.
  - All aria-labels in English.
- `public/js/ui.js` -- `fmtTime` with Latin digits. Keep `faNum` only if still used, otherwise delete it and its imports.
- `public/js/host.js` -- English strings.
  - Status texts: "Waiting for someone · Invite" when alone (the pill opens the invite sheet in that state), "Listening with ‹name›" when connected, "Connecting to ‹name›…" while connecting, "N people listening" for several.
  - Auto-open the invite sheet once on the first `created` of a fresh room. Store the room id in sessionStorage so a reload doesn't reopen it.
  - The empty state reads "Pick your first song" with primary "Pick songs" and secondary "Invite".
  - Remove `#banner` usage.
- `public/js/listener.js` -- English stage copy: connecting / "‹host› isn't here yet" / "‹host› is picking a song" / "‹host› dropped for a moment" / "Can't hear anything" (with retry) / "This room is closed" / "Room is full" / "‹host› ended the room". Status pill and listen-state in English.
- `public/js/social.js`, `public/js/app.js` -- English system lines ("‹name› joined", "‹name› left") and the join title "‹name› invited you".
- `public/manifest.webmanifest` -- English name and description, `lang: en`, `dir: ltr`. `public/sw.js` -- `CACHE = 'baham-v3'`.
- `test/server.test.js` -- update the title assertion.
- The scratchpad `e2e2.mjs` and `phone.mjs`:
  - Update the English matchers and selectors as noted in the Code Map.
  - Add an e2e check: a 360×640 touch host page with songs playing has all 5 transport buttons inside the viewport and above the bottom bar's top edge, and no vertical page scroll.
  - Add an e2e check: no Arabic-script characters in `document.body.innerText`, excluding song titles and names.

**Acceptance Criteria:**
- Given the host page at 360×640 with a song playing, when the page loads, then `#playBtn`, `#prevBtn`, `#nextBtn`, `#shuffleBtn` and `#repeatBtn` are within the viewport and not covered by the bottom bar (bounding boxes above the bar's top), and `document.scrollingElement.scrollHeight <= innerHeight + 1`.
- Given any page, when its visible text and aria-labels are scanned, then no Arabic-script characters appear except in user-supplied names and song metadata.
- Given a fresh room, when it is created, then the invite sheet is open. When the host reloads, it is not reopened.
- Given the e2e script, when run, then all checks pass, including real audio arriving at the listener.

## Design Notes

The one-screen fit is the core fix: `.stage` must shrink, not the page grow. Sizing the cover with `dvh` and dropping the visualizer on short screens buys roughly 120px. Keep the desktop 3-column layout at ≥1000px unchanged apart from the colours and language.

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all tests pass.
- `node C:\Users\nima\AppData\Local\Temp\claude\C--MyProject\7797de43-c517-4cc9-9051-23825e3ff0ad\scratchpad\e2e2.mjs C:\Users\nima\AppData\Local\Temp\claude\C--MyProject\7797de43-c517-4cc9-9051-23825e3ff0ad\scratchpad` -- expected: every line PASS, including "no page errors".
- `node ...\scratchpad\phone.mjs ...\scratchpad after` -- expected: screenshots `after-*.png` with no errors. Inspect them: controls visible at 360×740.
- `grep -nP "[\x{0600}-\x{06FF}]" public/index.html public/js/*.js public/manifest.webmanifest` -- expected: no matches. The only exception is a Unicode-range regex if one is needed.

## Spec Change Log

## Review Triage Log

### 2026-12-12 — Review pass
- verdicts: 27 findings — high 0, medium 4, low 14, false 6, maybe-false 0 (+3 intent-alignment observations)
- findings:
  - `[low]` `[patch]` (blind) Join subline reuses host pitch, wrong for invitee — new invitee line.
  - `[false]` `[reject]` (blind) faNum still imported in listener/app — grep shows no `faNum` in public/js; e2e had no page errors.
  - `[false]` `[reject]` (blind) Leftover --accent-2 / .flip users — grep finds none.
  - `[false]` `[reject]` (blind) --glow is dead — still used by `.play` (app.css:109).
  - `[low]` `[reject]` (blind) Hardcoded "me" chat bubble colour — cosmetic, no named harm.
  - `[low]` `[patch]` (blind) "Invite" CTA inside role=status; pill name doesn't say what it opens — aria-label per target, short live text.
  - `[false]` `[reject]` (blind) Pill may have a second onclick opening the wrong sheet — only the `[data-sheet]` delegate handles it (grep statusPill).
  - `[low]` `[patch]` (blind) Auto-opened invite ignores existing peers — gated on `!m.peers.length`.
  - `[medium]` `[patch]` (blind) Alone pill text truncated so "Invite" is cut off on 360px (visible in after-3 screenshot) — shorter text.
  - `[false]` `[reject]` (blind) #np may not be flex — `#np{display:flex;flex-direction:column}` at app.css:246.
  - `[low]` `[patch]` (blind) Visualizer loop runs while hidden — early return on clientWidth 0.
  - `[low]` `[patch]` (blind) Sleep "1 hour" vs toast "60 minutes" — toast uses button label.
  - `[medium]` `[patch]` (blind) No tests for new behaviour — grouped with the verification-gap entry.
  - `[low]` `[reject]` (blind) Vazirmatn first for an English UI — its Latin glyphs serve the UI and it is needed for Persian song titles; not worth the change.
  - `[false]` `[reject]` (blind) Removing Persian UI is a regression — the intent explicitly asks for no Persian.
  - `[low]` `[patch]` (blind) Manifest vs meta description differ — unified.
  - `[medium]` `[patch]` (verification-gap) UI behaviour only covered by an e2e outside the repo; fmtTime untested — e2e moved to test/e2e + `npm run e2e`; pure format.js + unit test.
  - `[low]` `[patch]` (verification-gap) Pill aria-expanded stale after aria-controls swap — set from target `.open`.
  - `[low]` `[patch]` (verification-gap) aria-expanded false on first auto-open — same root as above.
  - `[low]` `[patch]` (edge) Pill aria-expanded stale — same root as above.
  - `[low]` `[patch]` (edge) Blocked sessionStorage reopens invite on every reconnect — in-memory guard.
  - `[low]` `[patch]` (edge) Auto-open replaces an already-open sheet — gated on no open sheet.
  - `[low]` `[patch]` (edge) Toast over the open sheet header on short phones — toast moves to the bottom while a sheet is open.
  - `[medium]` `[patch]` (edge) Server fallback name 'مهمان' leaks Persian — 'Guest' + test.
  - `[low]` `[patch]` (edge) icon.svg keeps the old pink/purple — recoloured.
  - `[low]` `[defer]` (intent) Listener journey only translated, not reworked — covered by the next story (spec-shared-queue-co-dj: listener controls, queue, adding songs).
  - `[low]` `[reject]` (intent) Persian brand name and font kept — reading C1 (UI language) chosen; the brand name "Ba Ham" is a proper noun.
  - `[low]` `[reject]` (intent) No phone-render evidence in the repo tests — addressed by the e2e move above (360×640 fit check).

## Auto Run Result

- **Summary:** UI switched to English/LTR with Latin digits. A one-screen phone layout: `#room` is a 100dvh column, the bottom bar is in flow, the cover is `min(78vw,40dvh,340px)`, and the visualizer is hidden at ≤700px height. A calm neutral palette with a single coral accent. The invite sheet opens once for a fresh room, and the status pill leads to the invite while the host is alone. Toasts sit at the top (at the bottom while a sheet is open).
- **Files:**
  - `public/css/app.css` -- tokens and phone layout
  - `public/index.html` -- English copy, banner removed
  - `public/js/host.js` -- journey, pill and strings
  - `public/js/listener.js`, `social.js`, `app.js` -- strings
  - `public/js/ui.js` + new `public/js/format.js` -- pure `fmtTime`
  - `public/js/visualizer.js` -- solid accent, skips work while hidden
  - `public/manifest.webmanifest`, `public/sw.js` (v3), `public/icon.svg` -- English, new colours
  - `server/rooms.js` -- 'Guest' fallback
  - `test/format.test.js`, `test/server.test.js`, `test/rooms.test.js` -- new and updated tests
  - `test/e2e/ui.e2e.mjs` + `npm run e2e` -- browser e2e, now in the repo
- **Review:** 27 findings. 18 patched (4 medium, 14 low), 1 deferred to the next story, 8 rejected (6 false, 2 low). Reasons are in the triage log.
- **Follow-up review recommended:** true. Two or more medium findings were patched. The named unverified risk is real-device rendering (iOS Safari `dvh`/safe areas, Android Chrome with the URL bar shown), since the e2e only emulates Chrome.
- **Verification:** `npm test` 22/22 pass. `npm run e2e` 22/22 PASS: audio reaches the listener, the 360×640 fit check passes, and no Persian appears in the UI. A Node scan found no Arabic-script characters in the HTML, JS, manifest or server.
- **Residual risks:** not tested on a physical phone. The e2e needs a local Chrome and a playwright-core path (env overridable).
