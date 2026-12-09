# Changelog

All notable changes to **Invasion** are documented in this file.

## [0.1.36] - 2026-12-10

### Fixed
- **Dedimania oversized replay / closed-socket handling** (credit: Skorlok): Stopped retrying `dedimania.SetChallengeTimes` when Dedimania drops/closes the socket without a response (and immediately drop the rejected batch from the SQLite outbox instead of retrying 10 times); skip attaching `Top1GReplay` above 256 KB.
- **Dedimania protocol hardening**: Parse and log `dedimania.WarningsAndTTR2` service warnings (clearing `sessionId` if Dedimania reports an expired session), omit `Vote` from `GetChallengeRecords` player payloads (keep `Vote: -1` strictly on `UpdateServerPlayers`), and exclude `serverLogin` from player lists sent to Dedimania.

## [0.1.35] - 2026-12-10

### Fixed
- **Dedimania strict FIFO request queue** (credit: Skorlok): Serialized all per-server Dedimania XML-RPC calls through a 1-in-flight FIFO queue with `1000ms` pacing between requests, preventing overlapping calls (keepalive, player join/leave, record submit/fetch) from cancelling the Dedimania session token or returning stale records on map restart.
- Deduplicated simultaneous `openSession` calls inside the FIFO queue and made `playerConnect` / `playerDisconnect` Dedimania notifications non-blocking to other plugin listeners.
