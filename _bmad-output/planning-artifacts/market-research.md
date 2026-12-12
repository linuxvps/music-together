# Market Research: Listen-Together Music App

Date: 2026-12-12 · BMAD Phase 1 (Analysis) · Status: draft

## 1. Question

Can a "listen to the same music together, live, from anywhere" app become a real product, and where is the gap?

## 2. Competitor map

| Product | Music source | Remote? | Platform | Cost | Notes |
|---|---|---|---|---|---|
| Spotify Jam | Spotify catalog | Yes (Premium only) | iOS/Android/desktop | Premium | Shared queue, about 100M monthly listening hours. Not available in Iran. |
| Apple Music SharePlay | Apple catalog | Yes, over FaceTime | Apple only | Every listener pays | Locked to the Apple ecosystem. |
| JQBX (Turntable.fm successor) | Spotify | Yes, rooms + DJ turns | Web/iOS/Android/Mac | Spotify Premium | Public DJ rooms, voting. |
| Rave | YouTube, Vimeo, cloud drives | Yes | iOS/Android | Free + ads | Mostly a watch-party app. |
| AmpMe | Local files, YouTube, Spotify | Mainly the same room | iOS/Android | Free + subscription | Built to make several speakers play in sync. |
| SoundSeeder | Local files | No (Wi-Fi/hotspot only) | Android | About $4 once | 16 devices, no internet. |
| LekSync | Local files | Yes (P2P room) + browser join | Android + web | Free | **Closest to our idea.** Small, unverified claims. |
| SMusic / SyncMusic / LiveMusic | Varies | Yes | Android | Free | Small Play Store apps aimed at couples. |
| Jukebox Duo | Catalog | Yes, browser | Web | Free / paid | Couples-focused, nothing to install. |
| Delisa (Iran) | Own catalog | Yes (by username) | Android (Cafe Bazaar), v3.2.9 | ? | Couples app: love letters + shared playlist. Live sync is not clearly documented. |
| Radio Javan / Navaak / Ahang (Iran) | Own catalog | No | All | Free / subscription | Large Iranian audience, **no listen-together feature**. |

## 3. Findings

1. **The big players are all catalog-locked and paid.** Spotify Jam and SharePlay only work inside their own catalogs and need a subscription, and neither is usable in Iran.
2. **Playing your own files remotely is a niche that nobody serves well.** The candidates are small, Android-only apps (LekSync, SMusic). AmpMe and SoundSeeder do sync in the same room, not across a distance.
3. **Couples are a proven segment.** Delisa in Iran, and SyncMusic and Jukebox Duo abroad, all market to long-distance couples.
4. **In Iran, the gap is clear.** People's music lives in Telegram channels and downloads, as files on the phone. Iranian music apps have no "together" mode, and the global ones are not reachable.
5. **Having nothing to install (a browser join) matters.** LekSync and Jukebox Duo both lead with it, because the second person usually does not want to install an app.

## 4. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **Network:** P2P fails on Iranian mobile data (CGNAT) and some office firewalls | Core feature breaks | A TURN relay hosted inside Iran (e.g. ArvanCloud/ParsPack) as a fallback. "No server at all" cannot be a serious product. |
| **Copyright:** streaming files to the public counts as distribution | Store takedown, legal exposure | Private rooms only, invite link, small listener cap (e.g. 2–10). No public rooms and no file hosting. |
| **iOS background audio:** a web page stops when the screen locks | The host's music cuts out | v1 is a PWA. A Capacitor native wrapper comes later for background playback. |
| **Low switching cost / a big player copies it** | Low moat | Focus on Iran, couples UX, and files people already have. |
| **Filtering/sanctions on hosting and STUN** | Connection setup fails | Host signaling and STUN/TURN on Iranian infrastructure. Don't depend on Google STUN. |

## 5. Opportunity

> **"Play the music already on your phone, and the people you love hear it live, wherever they are. Built for Iranian internet, Persian, nothing for them to install."**

Primary segment: Iranian couples and close friends who are apart (at work, in different cities, abroad).
Secondary segment: small friend groups (a listening party of up to about 10).

## Sources
- [LekSync – Play Store](https://play.google.com/store/apps/details?id=com.leksync.lekuzapp) · [LekSync blog (vendor, biased)](https://leksync.in/blogs/free-music-sharing-apps-2026)
- [SMusic](https://play.google.com/store/apps/details?id=com.smusic.sync&hl=en_US) · [SyncMusic](https://play.google.com/store/apps/details?id=com.krishgupta.syncmusic&hl=en-US) · [LiveMusic](https://play.google.com/store/apps/details?id=com.kaps.livemusic&hl=en)
- [Jukebox Duo – long-distance comparison](https://jukeboxduo.com/blog/best-music-apps-long-distance-couples)
- [Spotify Jam support](https://support.spotify.com/ke-en/article/jam/) · [Spotify newsroom – Jam](https://newsroom.spotify.com/tag/jam/)
- [JQBX alternatives](https://alternativeto.net/software/jqbx/) · [TechHive – Rave/JQBX](https://www.techhive.com/article/578562/want-to-listen-to-spotify-remotely-with-your-friends-theres-an-app-for-that.html)
- [AmpMe – App Store](https://apps.apple.com/us/app/ampme-speaker-volume-booster/id986905979) · [SoundSeeder – AlternativeTo](https://alternativeto.net/software/soundseeder/about) · [fixthephoto – sync apps 2026](https://fixthephoto.com/best-music-sync-apps.html)
- [Delisa – Cafe Bazaar](https://cafebazaar.ir/app/app.delisa.android) · [Virgool – Iranian music apps](https://virgool.io/@mekhore05/%D9%85%D8%B9%D8%B1%D9%81%DB%8C-%D8%A7%D9%BE%D9%84%DB%8C%DA%A9%DB%8C%D8%B4%D9%86-%D9%85%D9%88%D8%B2%DB%8C%DA%A9-%D8%A2%D9%86%D9%84%D8%A7%DB%8C%D9%86-%D8%A7%DB%8C%D8%B1%D8%A7%D9%86%DB%8C-%D8%AF%D8%A7%D9%86%D9%84%D9%88%D8%AF-%D9%85%D8%B3%D8%AA%D9%82%DB%8C%D9%85-lrkia2gkscky)

Caveat: most competitor data comes from store listings and listicles. Download numbers and pricing were not verified.
