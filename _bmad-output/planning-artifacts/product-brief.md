# Product Brief: "Ba Ham" (working name)

Date: 2026-12-12 · BMAD Phase 1 · Status: draft, waiting for owner decisions (§8)
Input: [market-research.md](market-research.md) · Prototype: [../../prototype/p2p-no-server.html](../../prototype/p2p-no-server.html)

## 1. Problem
People who are apart (couples at different jobs, friends in different cities or abroad) want to share a song live. Their music is files on their phone (Telegram, downloads). Spotify Jam and SharePlay don't work in Iran, need paid subscriptions, and can't play your own files. Iranian music apps have no "together" mode.

## 2. Solution
A Persian-first PWA. The host picks songs from their phone. Everyone in the private room hears the same moment live, in a browser, with nothing to install. Play, pause, skip and the current title are shared, plus reactions and chat.

## 3. Users
- **Primary: couples apart.** Two people, daily use, an emotional product.
- **Secondary: small friend groups.** A listening party of 3–10 people.
- Not targeted: public rooms or DJ communities (copyright risk, see the research).

## 4. Key differentiators
1. **Your own files.** No catalog, no subscription.
2. **Join from a link.** The listener opens the link and hears it. No app, no signup.
3. **Built for Iranian internet.** Signaling and TURN relay hosted inside Iran, so it works on mobile data.
4. **Couples UX.** Shared history ("our songs"), reactions, "listening together for 42 min".

## 5. MVP scope (v1)
| In | Out (later) |
|---|---|
| Create a room → share a link / QR | Native iOS/Android apps (Capacitor, v2) |
| Host streams local files (WebRTC, Opus stereo, high bitrate) | Voice talk-over |
| Listener joins from the browser, no account | Accounts, friends list |
| Playlist, play/pause/next, current title shared | Shared queue (listener adds songs) |
| Reactions ❤️🔥 + simple chat | Lyrics, visualizer |
| Automatic TURN fallback when P2P fails | Paid tier |
| Persian RTL UI, dark theme, installable PWA | Public rooms |
| Room cap: 10 listeners | |

## 6. Success metrics (first 3 months after launch)
- Connection success ≥ 95% (P2P + TURN), measured per join.
- Median audio latency host→listener < 500 ms.
- Weekly returning rooms ≥ 30% (couples come back).
- At least 1,000 rooms created.

## 7. Recommended technical direction (input to the Architecture phase)
- **Frontend:** a Svelte or React PWA, Web Audio + WebRTC (the prototype already proves the audio path).
- **Backend:** a small signaling service (WebSocket, Node or Go) plus **coturn** on an Iranian VPS.
- **Topology:** P2P mesh for ≤3 listeners. Above that, an SFU (e.g. LiveKit or mediasoup), so the host's phone uploads only one stream.
- **Cost:** one small Iranian VPS is enough for the MVP. TURN bandwidth is the main cost driver: about 128 kbps × listeners relayed.

## 8. Open decisions for the owner
1. **Product name and domain.**
2. **Server:** which provider (ArvanCloud / ParsPack / Hetzner abroad). A serious version needs one server, mainly for TURN.
3. **Business model:** free only / free + premium (more listeners, higher quality, history) / donation.
4. **Who builds:** a solo side project (you + Claude) or a team. This sets how big v1 is.

## 9. Next BMAD steps
PRD → UX design → Architecture → Epics & Stories → implementation, story by story.
