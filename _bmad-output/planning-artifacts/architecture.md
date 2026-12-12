# Architecture: Ba Ham

Date: 2026-12-12 · BMAD Phase 3 · Input: [prd.md](prd.md)

## Overview
```
 Host browser ──WebRTC audio (P2P or via TURN)──▶ Listener browser(s)
      │                                                 │
      └──────── WebSocket (signaling, chat, state) ─────┘
                          │
                 Node server (server/)  +  coturn (optional)
```
- **Mesh:** the host holds one `RTCPeerConnection` per listener (≤ 10). At 128–256 kbps per listener, a phone can upload this. SFU is deferred (v2) until rooms need more than 10 listeners.
- **Audio graph (host):** `<audio>` → MediaElementSource → EQ (5 × BiquadFilter) → analyser → { MediaStreamDestination (to listeners), localGain → speakers }.
- **Signaling:** trickle ICE relayed by the server (`signal` messages addressed by peer id).
- **Room state:** the server caches the host's last `track` and `pos` broadcasts, so late joiners get them at once.

## Repo layout
```
server/index.js     HTTP static server, /api/ice, WebSocket wiring, heartbeat
server/rooms.js     pure room logic (create/join/leave/relay/broadcast), unit-tested
public/             PWA: index.html, css, js modules, sw.js, manifest
  js/app.js         routing (landing / host / listener), WS client with reconnect
  js/host.js        player + queue + peers
  js/listener.js    receive + now playing
  js/rtc.js         ICE config, SDP tuning
  js/id3.js         minimal ID3v2 parser (title/artist/album/cover)
  js/store.js       IndexedDB queue persistence
  js/social.js      chat + reactions
test/               node:test unit tests
Dockerfile, docker-compose.yml, turnserver.conf
```

## WebSocket protocol (JSON, `t` = type)
| From | Message | Effect |
|---|---|---|
| host | `create {name, room?, hostKey?}` | → `created {room, hostKey, peerId}`. Passing `room`+`hostKey` reclaims the room. |
| listener | `join {room, name}` | → `joined {peerId, host, snapshot, peers}`. Host gets `peer-joined`. |
| any | `signal {to, data}` | relayed as `signal {from, data}` (only host↔listener) |
| host | `broadcast {kind, data}` | → listeners `state {kind, data}`. `track`/`pos` are cached. |
| any | `chat {text}` / `react {emoji}` | → everyone `chat {...}` / `react {...}` |
| server | `peer-left`, `host-away`, `host-back`, `closed`, `error {code}` | lifecycle |

## ICE / TURN
`GET /api/ice` returns STUN, plus TURN when `TURN_URLS` and `TURN_SECRET` are set. TURN uses coturn's `use-auth-secret` time-limited credentials (`username = expiry:baham`, `credential = base64(HMAC-SHA1(secret, username))`, TTL 12 h).

## Security
- Room ids: 6 chars from a 31-char unambiguous alphabet (~887M combinations). The host key is a 128-bit random value.
- Only the host can broadcast. Signals are only relayed between host and listener.
- `maxPayload` 512 KB, chat ≤ 500 chars, ≤ 5 chat/react messages per second per socket.
- Static server: path traversal guarded, security headers (CSP, nosniff).
