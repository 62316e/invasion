# Invasion Ghosts (Openplanet for ManiaPlanet 4)

Client-side Openplanet plugin for ManiaPlanet 4 (TrackMania 2 Valley / Stadium / Canyon / Lagoon) that spawns live Dedimania #1, ManiaExchange WR, and local server record ghosts on track while playing on an Invasion server.

## Install

1. Install **Openplanet for ManiaPlanet 4** from https://openplanet.dev/download.
2. Copy the `scripts/openplanet/InvasionGhosts` folder (`info.toml` and `Main.as`) into your Openplanet plugins directory:
   - `%UserProfile%\Openplanet4\Plugins\InvasionGhosts\`
3. Launch ManiaPlanet 4, press `F3` to open Openplanet, and open **Settings → Invasion Ghosts** to verify **Invasion API Base URL** (default: `http://srv4.skorlok.com:8080`).

## Usage

- **In-game commands:**
  - `/ghost` (or `/gh`) — load best available ghost (MX WR → Local #1)
  - `/ghost mx` (or `/gh mx`) — load ManiaExchange WR ghost (`recordgbx`)
  - `/ghost local [rank|login]` — load a saved local record ghost
  - `/ghost off` — clear active ghost
- **F3 overlay:** `F3 → Plugins → Invasion Ghosts` opens a compact status & manual control panel (auto-load on map change is disabled by default and can be toggled there).

## Invasion API Endpoint

The plugin polls `GET <ApiBaseUrl>/api/ghost?login=<login>&server=<serverLogin>`, which returns:

```json
{
  "ok": true,
  "serverId": "srv4",
  "serverLogin": "skvalley",
  "mapUid": "CnJpNaaXEGN5ly3PCGRSHI12im7",
  "mapName": "lavalle #6",
  "environment": "Valley",
  "request": {
    "seq": 1,
    "mode": "mx",
    "url": "https://tm.mania.exchange/recordgbx/411524",
    "label": "MX WR PIAAxMiki (0:43.040)",
    "updatedAt": 1796859999000
  },
  "available": {
    "mxWr": { "url": "https://tm.mania.exchange/recordgbx/411524", "label": "MX WR PIAAxMiki (0:43.040)", "login": "PIAAxMiki", "timeMs": 43040, "rank": 1 },
    "local1": null,
    "locals": []
  }
}
```
