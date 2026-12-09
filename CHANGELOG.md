# Changelog

All notable changes to **Invasion** are documented in this file.

## [0.1.35] - 2026-12-10

### Fixed
- **Dedimania strict FIFO request queue** (credit: Skorlok): Serialized all per-server Dedimania XML-RPC calls through a 1-in-flight FIFO queue with `1000ms` pacing between requests, preventing overlapping calls (keepalive, player join/leave, record submit/fetch) from cancelling the Dedimania session token or returning stale records on map restart.
- Deduplicated simultaneous `openSession` calls inside the FIFO queue and made `playerConnect` / `playerDisconnect` Dedimania notifications non-blocking to other plugin listeners.
