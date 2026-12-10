# Changelog

All notable changes to **Invasion** are documented in this file.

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
