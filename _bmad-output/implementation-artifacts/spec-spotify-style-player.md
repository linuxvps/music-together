---
title: 'Spotify-style player: vivid cover-driven look, cards under the player, robust layout on real phones'
type: 'feature'
created: '2026-12-12'
status: 'ready-for-dev'
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '{project-root}/_bmad-output/implementation-artifacts/spec-ux-v2-mobile-english.md'
  - '{project-root}/_bmad-output/implementation-artifacts/spec-shared-queue-co-dj.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** On the owner's real phone the UI still looks plain or ugly (a grey placeholder box and an empty dark page), the layout breaks, and it is confusing to use (queue and chat are hidden behind small tabs). The owner wants it to look and feel **like Spotify**.

**Approach:** Rebuild the room screens in the Spotify mobile "Now Playing" pattern:
- a vivid cover-colour gradient background;
- a big cover;
- left-aligned title and artist;
- a white circular play button;
- scrollable **cards under the player**: Up next (queue), Chat, People.

Generate attractive cover art when a file has none. Make the layout robust across real phone conditions, and prove it with a multi-viewport e2e layout audit.

## Boundaries & Constraints

**Always:**
- Keep the Spotify *pattern* only.
  - Use our own name, icon and accent.
  - No Spotify logo, green `#1DB954`/`#1ED760`, wording or assets.
  - Colours: `--bg #121212`, cards `#1A1A1A`/`#242424`, text `#FFFFFF`, muted `#B3B3B3`.
  - Keep the coral accent `#FF8A65` (dark text on it) for active states only.
  - Play button: white with a black icon.
- Keep every feature and behaviour from the two context specs, including all e2e checks (update selectors where the markup changes). Also keep CSP (no inline style attributes or inline scripts; `el.style` from JS is OK), English, accessibility (44px targets, labels, `aria-pressed`, live regions, reduced motion), and `dir=auto` on metadata.
- Room layout below 1000px:
  - The page scrolls.
  - The first screen (top bar, cover, meta, progress, transport) fits within `100svh` on 360×640 without anything overlapping.
  - The cards follow below.
  - A slim sticky mini-bar is optional.
- At 1000px and wider, keep a sensible desktop layout: player left, cards right.

**Never:**
- No new runtime dependencies, external fonts or CDNs.
- No server protocol changes.
- No fixed-position element covering content: the bottom tab bar is removed in favour of cards.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| No embedded cover | mp3 without APIC, title "Shab" | Generated art: a 2-colour gradient seeded by a hash of title+artist, with the title's first letter large. The page gradient uses the same colour | Same output for the same title, deterministic |
| Embedded cover | APIC jpeg | Cover shown. Page gradient = vivid dominant colour (saturation ≥40 %, lightness 30–45 %) fading to `#121212` | Unreadable image → generated art |
| Small phone | 360×640 | First screen fully visible: transport visible, no overlaps, no horizontal scroll | — |
| Phone + URL bar | 390×664 (844 minus browser chrome) | Same as above | — |
| Large text | 360×640 with root font-size 125 % | No overlaps or horizontal scroll. Text wraps or ellipsizes | — |
| Landscape phone | 740×360 | Usable: cover beside the controls or shrunk; transport reachable without overlap | — |
| Tablet / desktop | 1280×800 | Two-pane layout, no overlaps | — |
| Up next card | 5 tracks, 1 played | Card shows the next 3 upcoming tracks, "See queue" opens the full queue sheet, header shows the played/up-next count | Empty queue → "Add songs" call to action (host and listener) |
| Chat card | 2 messages | Card shows the latest 2 messages and an input. Tapping expands the full chat sheet | Empty → prompt text |

</intent-contract>

## Code Map

- `public/index.html` -- room shell: top bar, `#stage` (np, panel), `#queueSheet`, `#chatSheet`, the bottom bar (`nav.bottombar`, to be removed), settings/invite/people sheets, and the icon sprite (add `chevron-down`, `heart`/`more` if needed).
- `public/css/app.css` -- tokens, phone layout block (`@media (max-width:999.98px)`, which fixes `#room` at 100dvh with no page scroll: replace it), desktop grid, sheets, queue rows, chat, toast.
- `public/js/ui.js` -- `setAmbient(src)`: currently clamps to a dark ~30 % lightness. Change it to vivid (sat ≥40 %, L 30–45 %) and add generated-art support. Sheets: `openSheetById`.
- `public/js/host.js` / `public/js/listener.js` -- `showNowPlaying`/`showTrack` set `#cover`, `setAmbient`. Queue render (`render`, `renderQueue`) and its row markup. `renderPeople`. These must also feed the new cards (an Up next preview built from the same state).
- `public/js/social.js` -- chat log, unread badge (`[data-unread]`), peek text: adapt to the Chat card preview.
- `public/js/format.js` -- pure helpers. Put the deterministic art colour function here (e.g. `artColors(seed)` → two hex colours) so it can be unit-tested.
- `test/e2e/ui.e2e.mjs` -- the e2e. The old fit check asserts the bottom bar and no page scroll: replace it with the layout audit below.

## Tasks & Acceptance

**Execution:**
- `public/js/format.js` + `test/format.test.js` -- `artColors(seed)`: deterministic, the two colours differ, the gradient contrasts with white text (each colour's L ≤ 55 %). Unit-test it for determinism and range.
- `public/js/ui.js` -- generated art (a canvas → data URL, or a CSS gradient on the cover element via `el.style`), and a vivid ambient colour. Export a `coverFor(track)` helper used by both host and listener. The listener gets the host's `thumb` or generates art from title and artist.
- `public/index.html`, `public/css/app.css`:
  - Spotify-style now-playing: a top bar with a room label ("Listening together" / the people) plus invite and settings icons; a big cover; a left-aligned title and artist; the progress bar; a transport row with the white play button; a secondary row with reactions.
  - Cards below: **Up next**, **Chat**, **People / Invite**.
  - Remove the bottom bar. Restyle the queue and chat sheets to Spotify look: flat rows, no boxed backgrounds, current row in accent with eq bars, played rows dimmed with ✓.
  - Landing and join screens: Spotify-like hero (big bold headline, gradient art tile, white pill CTA).
- `public/js/host.js`, `public/js/listener.js`, `public/js/social.js` -- feed the cards (Up next preview of 3, counts, chat preview of the last 2, people list with an Invite CTA). Keep the existing sheets as the "see all" views.
- `test/e2e/ui.e2e.mjs`:
  - Replace the fit check with a **layout audit** run for host and listener at 360×640, 390×664, 360×640 with `html{font-size:125%}`, 740×360 and 1280×800.
  - The audit asserts:
    - no horizontal scroll;
    - all visible interactive elements of the first screen are within the viewport width;
    - no two visible controls among `#prevBtn,#playBtn,#nextBtn,#shuffleBtn,#repeatBtn`, the title and the seek bar overlap by more than 2px;
    - at the phone sizes, `#playBtn` is fully inside the first `innerHeight`.
  - Save a screenshot per viewport.
  - Keep all existing behavioural checks (updated selectors).

**Acceptance Criteria:**
- Given a track without embedded art, when it plays, then the cover shows generated gradient art (not the grey placeholder) and the page background shows a matching vivid gradient.
- Given the host or listener room at each audited viewport, when the layout audit runs, then it reports no overlap, no horizontal scroll, and the play button is in the first screen on phones.
- Given the room on a phone, when the user scrolls below the player, then Up next, Chat and People cards are visible without opening any tab, and each "See all" opens its sheet.

## Design Notes

Spotify mobile pattern (structure only):

```
[⌄]  Listening together  [⋯]
[      big square art       ]
Title (22/700, left)      [♡]
Artist (14, #B3B3B3)
━━━━●──────────  0:42  3:10
 ⤮    ⏮    (⏯ white)   ⏭   ↻
 ❤️ 🔥 😍 🎶 😂
┌ Up next ─────── See queue ┐
│ ▸ Khalij · Ebi            │
└───────────────────────────┘
┌ Chat ──────────── Open ───┐
```

The page gradient is `linear-gradient(180deg, rgb(var(--amb)) 0, #121212 60svh)`.

## Verification

**Commands:**
- `cd C:\Users\nima\music-together && npm test` -- expected: all pass, including the new `artColors` tests.
- `npm run e2e` -- expected: every line PASS, including the layout audit for all 5 viewports × host/listener.

**Manual checks:**
- Look at the audit screenshots for each viewport. Expect no overlaps, generated art visible, and a vivid gradient.

## Spec Change Log

## Review Triage Log
