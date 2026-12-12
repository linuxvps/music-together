# UX Design: Ba Ham v1.1 redesign

Date: 2026-12-12 · BMAD Phase 2b (UX) · Inputs: three parallel reviews (product UX, visual, accessibility/mobile), the ui-ux-pro-max design system and its pro-rules checklist, and [prd.md](prd.md).

## Problems fixed (merged ranking)
1. The host's first action (add songs, invite) was buried under a dead player.
2. The other person was invisible: a count behind a toggle.
3. Listener waiting and failure states were grey status text next to dead controls.
4. Emoji were used as icons: cheap-looking, inconsistent, and read aloud by screen readers.
5. The Now Playing area had no hero. The cover was 96px, with no atmosphere.
6. Settings (EQ, sleep timer, wake) crowded the main view. The chat sat at the bottom of a long scroll.
7. The listener got a draggable seek bar that did nothing.
8. Accessibility: keyboard shortcuts hijacked focused controls, the queue and file picker weren't keyboard reachable, toggles had no state, white on the accent colour failed AA, and targets were under 44px.

## Structure (mobile first)
| Screen | Content | Primary action |
|---|---|---|
| Landing | Logo, promise, name field, 3 steps | "اتاقمون رو بساز" (create our room) |
| Join | "‹Name› invited you" (name from `&n=` in the link, display only), name field | "بریم" (let's go) |
| Host, empty | Panel: "pick the first song" + secondary "invite" | Pick songs |
| Host, alone | Invite banner above the player | Send the link |
| Host, live | Big cover, title, transport, reactions. Bottom bar: Queue · Chat (unread badge) | Play / react |
| Listener | Big cover, read-only progress, play state, volume, reactions. Bottom peek bar shows the last chat message | React / chat |
| Listener states | Connecting · host not here yet · host choosing a song · host away · audio failed (retry) · room gone · full · closed. Each one **replaces the cover area** with an icon, a line and an action | Per state |

- **Sheets:** Queue, Chat, Settings (volume, EQ, sleep timer), Invite (link + Copy / Telegram / WhatsApp / native share), People.
  - Back and Esc close a sheet. Focus moves into the sheet and comes back to the button that opened it.
  - At 1000px and wider, Queue and Chat become fixed side columns.
- **Keep-awake:** automatic while playing. The toggle is removed.

## Visual system
- **Font:** Vazirmatn, self-hosted variable font. Persian digits everywhere. Times are LTR with tabular figures.
- **Tokens:** `--bg #0F0C14`, `--surface #1A1522`, `--elevated #251E30`, `--accent #FF5C93` with dark text `#1A0710` (6.4:1), `--accent-2 #A78BFA`, `--muted #B3A8C4` (≥6:1), input border `#6A5F7D` (≥3:1). Radius 8/12/20/28. Motion 120/240/480 ms on ease-out.
- **Ambient colour:** the cover's average colour (sampled on a 1×1 canvas, saturation and lightness clamped) tints the page gradient and the cover glow.
- **Icons:** Lucide-style inline SVG sprite, 24px, stroke 2. Emoji appear only as reaction content.
- **Now Playing:** a 300px cover that shrinks to .94 when paused. 24px/750 title, two lines max. A 32px visualizer, hidden when idle. A 4px gradient progress bar. Controls 44/56/72/56/44.

## Accessibility (must pass)
- Targets ≥44px. Every control has a Persian accessible name. Toggles use `aria-pressed`. Sheets use `aria-expanded`.
- Status is `role=status`. Chat is `role=log`. The toast is polite and hidden while empty.
- `dir=auto` on song titles, artists and chat. Names are bidi-isolated inside sentences.
- Keyboard shortcuts are ignored while a control has focus. The queue is keyboard operable: Enter plays, and Alt+↑/↓ on the handle reorders.
- Reduced motion turns off the floaters and the visualizer.
- Safe areas on all sides. `interactive-widget=resizes-content` keeps the chat input above the keyboard.
- iOS: the volume control is hidden where it can't work. The host sets `audioSession.type='playback'`.
