# Changelog

All notable changes to **Invasion** are documented in this file.

## [0.1.46] - 2026-12-11

### Added
- **One-time Author Time & MX World Record beaten chat announcements:** Announced `<player> beat Author Time` and `<player> beat MX World Record` with time delta the first time a player beats AT or the current MX WR on a map (suppressed on subsequent runs once beaten).

### Fixed
- **Consistent `claimed` vs `improved` wording for Dedimania records:** Used `improved #N Dedimania record` when improving an existing Dedimania time and `claimed #N Dedimania record` only for a new record, matching local records.

## [0.1.45] - 2026-12-11

### Fixed
- **Always-clickable MX link on Map Info widget:** Extracted MX map IDs directly from `mx_<id>.Map.Gbx` filenames, rendered the MX URL before awaiting WR lookup so a missing/timed-out WR never disables clicking `MX -`, and fell back to ManiaExchange map search when no MX ID is available.
- **Multi-round `//rmx` retries on rejected maps:** Updated `//rmx` to retry up to 10 candidate downloads/validations across up to 6 fresh random MX draw rounds (skipping 0-CP maps, disabled downloads, and invalid GBX files automatically) and detached the search loop with a per-server in-flight guard so chat and finishes stay responsive.

## [0.1.44] - 2026-12-10

### Changed
- **Keep 0-CP filtering strictly to `//rmx` / `//addpack`:** Removed automatic `mapBegin` skipping of finish-only maps already on the server and removed the 0-CP block on explicit `/mx add <id>` commands.

## [0.1.43] - 2026-12-10

### Fixed
- **Preserve next map when removing/trashing the active map (`//ts`, `TRASH + SKIP`, `//trashthis`, `//removethis`):** Captured the intended next map before `RemoveMap` and explicitly called `ChooseNextMap` afterward in `server-runtime.ts` so the dedicated server's playlist index shift never skips over the announced next map.
- **Malformed HTTP scanner requests in `status-http`:** Guarded `new URL(req.url, "http://localhost")` in `src/modules/status-http/server.ts` so requests missing a `Host` header return `400 Bad Request` cleanly instead of logging unhandled `TypeError` stack traces.

## [0.1.42] - 2026-12-10

### Added
- **Interactive `/gif` plugin (`gifs`):** Added optional GIPHY picker window (`/gif [query|off|on]`) and bottom-center `4×4` (`512×512` RGBA PNG, 8 FPS) animated sprite overlay built with `ffmpeg` (hard 6s timeout, detached from RPC callback queue, and separate preview/sprite cache pruning), plus `Dockerfile` with `ffmpeg` included.
- **Quick-exit plugin (`quick-exit`):** Added standalone plugin with `/rq` (rage quit announce + kick) and `/afk [msg]` (AFK announce + move to spectator).
- **Map trash shortcuts & Admin Panel quick actions:** Added `TRASH THIS MAP` and `TRASH + SKIP` buttons to the Admin Control Panel, `//ts` (`//trashskip`, `//eraseskip`) chat command, and `//trashthis` alias for `//erasethis`.
- **`\o` Wave Flash overlay:** Added a subtle, zero-panel center text flash (`\o`, `o/`, `\o/`) with per-player 3s cooldown and 1.5s display.
- **Rich join/leave chat messages & map announcements:** Expanded player join/leave messages with role/admin group, country, spectator status, server rank + local record count, total playtime, and session duration; added next-map announcements on round/map end and current-record announcements on map start.
- **Equal local record chat message & CP counter:** Added `"Oops! <player> equaled #N local record"` chat notices and a small `CP X/Y` / `FIN` counter below the Splits bar.

### Changed
- **Consistent UI rank style & button hover polish:** Unified all HUD widgets and windows (Local Records, Dedimania, Server Ranks, Personal Best, Maps, Hunt, Suggestions, Players/Stats, Splits) to use dot rank notation (`1.`, `2.`, `12.`) in muted silver/gray (`theme.muted`) for clear separation from white times, replaced confusing `"avg"` server-rank values with record counts (`N recs`) and finish counts, numbered Jukebox view entries `1, 2, 3...` in play order, and added visible accent-tinted hover highlights to UI buttons and headers.

### Fixed
- **Dedimania podium/mode replay safety & clean save notices (thanks Skorlok):** Stopped calling `GetValidationReplay` on podium / `EndMatch` / `EndMap` (only capturing on live `finish` events during race phase), gated Dedimania to standard supported modes (`TimeAttack`, `Rounds`, `Cup`, `Team`, `Laps`, skipping custom modes like `Doppler` and `S_Gravity`), added `<map uid>` + checkpoint integrity checks, and stopped pulling stale pre-restart `GetCurrentRanking` runs so Dedimania only announces saved records when a real record was set.
- **Consistent map author display names everywhere (thanks Skorlok):** Added a binary GBX v6 Author chunk (`0x03043008`) & Info chunk (`0x03043002`) reader in `src/sdk/gbx.ts`, persisted `author_nick` in SQLite, resolved author display names consistently across Map Info, TAB Now Playing / Next Map, `/list`, `/mapinfo`, `/nextmap`, and `/hunt`, and added `$z$s` resets after map names to prevent italic/color bleed.
- **Chat formatting sanitization & manual routing (thanks Skorlok):** Enabled `ChatEnableManualRouting` on connect (restored on stop) and sanitized nicknames and chat text across chat, widgets, windows, and records to strip unclosed `$l`/`$h`/`$p` links and `$<`/`$>` scopes, balance trailing `$`, and complete partial hex color codes.
- **Duplicate finish false `"equaled"` notices:** Deduplicated paired `Trackmania.Event.WayPoint` + legacy `TrackMania.PlayerFinish` callbacks using socket packet arrival timestamps (`receivedAt`) before the serialized callback queue.
- **Jukebox sync before `//skip`:** Synced `ChooseNextMap` immediately whenever the jukebox head changes (`//rmx`, `/mx add`, `/jb`, `/prev`, `//prev`, `/drop`, `mapBegin`, `phaseChange(podium)`) while still dequeuing cleanly on `EndMap`.
- **ValleyCar-only `//rmx` & no-checkpoint map filtering:** Restricted `//rmx` to match the environment's native vehicle (`vehicle=3` / `ValleyCar` on Valley), rejected finish-only (`nbCheckpoints === 1`) maps on `//rmx`, `/mx add`, and `//addpack`, and auto-skipped finish-only maps on `mapBegin`.
- **Global chat & Manialink RPC error handling:** Wrapped command and Manialink dispatch in `try/catch` so dedicated server RPC faults reply cleanly to the caller in chat.
- **Openplanet `Invasion Replays` (`0.1.1`) timeout crash:** Fixed `Main.as` calling `req.ResponseCode()` on timed-out HTTP requests before checking `req.Finished()`, preventing script exceptions during transient server hiccups, and rebuilt `scripts/openplanet/invasion-replays.op`.

## [0.1.41] - 2026-12-10

### Added
- **Dedimania web page link button:** Added a clickable `DEDIMANIA` button in the Dedimania Records window header opening the current map's Dedimania records page sorted by rank (`RecOrder3=REC-ASC`), along with `ActionButton` external URL support.
- **Zero-config Openplanet API URL auto-detection:** Embedded the server's API base URL in a hidden `inv_api_url` label inside the Server Info widget and updated `Invasion Replays` (`Main.as` + `invasion-replays.op`) to default `S_ApiBaseUrl` to blank and auto-detect the server URL from the ManiaPlanet UI tree.
- **Visible chat error reporting across Dedimania, ManiaExchange, and Jukebox:** Surfaced Dedimania submission failures, `WarningsAndTTR2` warnings, `GetValidationReplay` failures, Dedimania save confirmations, ManiaExchange API timeouts/HTTP errors (stopping transient `null` caching), Dedimania web-stats errors, and jukebox `ChooseNextMap` failures directly in chat.

### Fixed
- **Dedimania large-replay submissions & `//res` saving:** Added XML-RPC newline formatting (`\n`) and `Keep-Alive` headers in `xmlrpc.ts` / `dedimania/client.ts` so payloads above 500 KB submit cleanly (verified up to 2 MB), raised `Top1GReplay` limit to 2 MB, flushed Dedimania times on `EndMatch` (so `//res` saves records), synced `GetCurrentRanking` on connect and before flush, and verified `VReplay` `<times best="..."/>` against the fastest run to prevent mid-map restart mismatches.
- **HUD disappearing after `//res`:** Serialized dedicated server RPC callbacks strictly in FIFO order in `server-runtime.ts` so `EndMatch` hide XMLs never race after `BeginMap`, and forced CustomUI + HUD refresh on `BeginMatch`.
- **Auto-ghost false updates on slower finishes:** Restricted finish-triggered `/ghost auto` updates to only fire when the newly finished run actually becomes the new overall fastest target.
- **Openplanet submission description:** Cleaned up `scripts/openplanet/description.md` with `# Invasion Replays` H1 and `##` section headers ready for direct paste.

## [0.1.40] - 2026-12-10

### Added
- **Universal command help & Help window:** `<cmd> help` and `<cmd> ?` now work on every `/` and `//` command (reporting `No parameters.` when none exist), `/help <cmd>` prints detailed usage in chat, and `/help` opens a paged **Commands Help** window with `ALL / PLAYER / ADMIN` tabs.
- **Configurable `chatPrefix` in JSON:** Added optional `chatPrefix` on global and per-server config (`servers.json` / `servers.example.json`), changed the default prefix to bold `>` (without colon), and added support for ManiaPlanet codes and `{primary}` / `{accent}` / `{text}` theme placeholders.
- **Continuous `/ghost auto` mode & load confirmation:** `/ghost auto` persists auto-tracking per player, picks the fastest available ghost (comparing MX WR vs saved local replay by true recorded time), auto-loads on map change, and live-updates whenever a faster local replay is captured; added `POST /api/ghost/status` for chat load/failure/clear confirmations (including from the Openplanet overlay).
- **`/prev` and `//prev` commands:** Any player can jukebox the previously played map with `/prev` (alias `/previous`), while admins can prepend it next with `//prev` (alias `//previous`).
- **Openplanet submission assets:** Packaged `scripts/openplanet/invasion-replays.op`, `scripts/openplanet/description.md`, and the `960 × 540` `scripts/openplanet/main-image.png` banner for **Invasion Replays**.

### Changed
- **UI polish & feedback:** Made widget/window header titles crisp narrow-bold (`$o$n`), expanded the Active Vote widget (`92 × 27.5`) into separate caller/timer and tally rows, fixed `ActionButton` icon+label centering to eliminate overlaps, and added non-spammy chat confirmations across Vote, Admin Panel, Mod Lists, Admin Groups, Map Suggestions, and Openplanet Ghost overlay actions.
- **Openplanet `Invasion Replays` (`Main.as`) polish:** Added `OnDestroyed()` / `OnDisabled()` ghost cleanup, duplicate ghost prevention, `ghost.Duration == 0` guard against validation-only replays, server-login match guard, and 3s default poll interval.

### Fixed
- **Preserve extended map time limit across controller restarts:** Stopped `server-runtime.ts` `stop()` from resetting `S_TimeLimit` mid-map and persisted `tempLimitRestore` in SQLite so active extensions survive controller redeploys and still restore the base limit once the map finishes or is skipped.
- **`//rmx nodedi` Dedimania filtering:** Sent a browser `User-Agent` to `dedimania.net/tm2stats/`, fixed case-sensitive `UId=` parsing, and added direct per-map `UId` + `Login` checks so `//rmx nodedi` accurately excludes maps across a player's full Dedimania history.
- **True local replay times:** Read `<times best="..."/>` directly from saved `SaveBestGhostsReplay` `.Replay.Gbx` headers so faster local runs always overwrite older slower replays and display accurate ghost times.

## [0.1.39] - 2026-12-10

### Added
- **Clickable MX link on Map Info card:** Clicking the `MX` block on the top-right Map Info widget opens the current map's ManiaExchange page directly in the browser (works even on MX maps without a WR replay yet).
- **ManiaExchange multi-replay lookup:** Added `getReplays(site, mapId, limit)` to the ManiaExchange client.

### Changed
- **Openplanet `InvasionGhosts` (`Main.as`) MP4 fixes:** Updated player login (`CTrackManiaNetwork.PlayerInfo`), server login (`CGameCtnNetServerInfo.ServerLogin`), and native ghost spawning (`Net::HttpGet` → `Fids::Preload` → `CTrackManiaRace.RaceGhosts.Add`), disabled auto-load by default (`S_AutoLoadBest = false`), added automatic temp `.Replay.Gbx` cleanup, and keyed request tracking by `seq:updatedAt` so controller restarts never skip `/ghost` requests.
- **Command-line ghost workflow:** Kept `/ghost [mx|local [rank]|off]` strictly command-line + F3 overlay (removed Dedimania ghost mode and record-row click ghost triggers) and clarified the `/ghost` chat message to confirm the ghost is loading via Openplanet.

## [0.1.37] - 2026-12-10

### Added
- **Ghosts plugin & Openplanet MP4 integration:** Auto-saves best local finish `.Replay.Gbx` files, serves `/replays/*` and `GET /api/ghost` (with ManiaExchange WR `/recordgbx/<id>`, saved local replays, and per-player `/ghost [mx|dedi|local [rank]|off]` sequencing), adds `REPLAY` buttons and click-to-target rows on Records windows, and includes the companion `scripts/openplanet/InvasionGhosts` Openplanet for ManiaPlanet 4 plugin.
- **Extensible HTTP routes & ModeScript hooks on Plugin SDK:** Added `sdk.registerHttpRoute`, `server.triggerModeScriptEvent`, and `modeScriptCallback` events.
- **Admin time/mode controls:** Added `//mode reload` to reload the active ModeScript without restarting the dedicated server (credit: Skorlok), `//timelimit <minutes>` to set and save the permanent map limit, and `//ext` / `//extend` support for negative reductions (`//ext -5`), temporary absolute targets (`//ext set <minutes>`), and instant reset (`//ext reset`).
- **Organized documentation:** Moved guides into `docs/` (`docs/brand.md`, `docs/plugin-sdk.md`, `docs/openplanet-ghosts.md`).

### Fixed
- **Dedimania 3-hour time cap** (credit: Skorlok): Rejected times above `10800000ms` before recording or submitting to Dedimania.
- **MatchSettings persistence & extended limits** (credit: Skorlok): Switched default `matchSettingsFile` to `MatchSettings/maplist.txt` so added maps persist across dedicated server restarts, restored temporary extended limits before skip/restart/map change/stop, and prevented `SaveMatchSettings` from writing temporary extensions into `maplist.txt`.
- **ManiaExchange WR replay URLs:** Fixed TM2 ManiaExchange replay download links to `/recordgbx/<ReplayId>` and checked `HasFile`.
- **UI polish:** Fixed hover glow clipping on `#inv_glow_clip` (`clipsizen` + centered `clipposn` so no corner square artifact appears), unified hover glow radius (`BRAND_UI.glowSize = 34`) across all panels, and hid native `<checkpoint_list>` / `<round_scores>` so they no longer overlap the round timer.

## [0.1.36] - 2026-12-10

### Fixed
- **Dedimania oversized replay / closed-socket handling** (credit: Skorlok): Stopped retrying `dedimania.SetChallengeTimes` when Dedimania drops/closes the socket without a response (and immediately drop the rejected batch from the SQLite outbox instead of retrying 10 times); skip attaching `Top1GReplay` above 256 KB.
- **Dedimania protocol hardening**: Parse and log `dedimania.WarningsAndTTR2` service warnings (clearing `sessionId` if Dedimania reports an expired session), omit `Vote` from `GetChallengeRecords` player payloads (keep `Vote: -1` strictly on `UpdateServerPlayers`), and exclude `serverLogin` from player lists sent to Dedimania.

## [0.1.35] - 2026-12-10

### Fixed
- **Dedimania strict FIFO request queue** (credit: Skorlok): Serialized all per-server Dedimania XML-RPC calls through a 1-in-flight FIFO queue with `1000ms` pacing between requests, preventing overlapping calls (keepalive, player join/leave, record submit/fetch) from cancelling the Dedimania session token or returning stale records on map restart.
- Deduplicated simultaneous `openSession` calls inside the FIFO queue and made `playerConnect` / `playerDisconnect` Dedimania notifications non-blocking to other plugin listeners.
