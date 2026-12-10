# Invasion Replays — Openplanet Submission Info

- **Name:** `Invasion Replays`
- **Identifier:** `invasion-replays`
- **Short description:** `Race live ManiaExchange WR and local record ghosts on Invasion servers.`
- **Category:** `Race`
- **Source / GitHub URL:** `https://github.com/62316e/invasion`
- **Tags:** `ghost, replay, online, multiplayer, invasion`

---

## Full Description (Markdown)

**Invasion Replays** lets you race live ManiaExchange World Record and server local record ghosts directly on track while playing on an [Invasion](https://github.com/62316e/invasion) server in ManiaPlanet 4.

### Features
- Load ghosts directly from server chat commands:
  - `/ghost auto` — automatically tracks the fastest available replay (MX WR or Local #1) and updates live on new records & map changes
  - `/ghost mx` — load the ManiaExchange World Record ghost
  - `/ghost local [rank|login]` — load a saved local server record ghost
  - `/ghost off` — clear the active ghost and disable auto-tracking
- Optional compact overlay (`F3 → Plugins → Invasion Replays`) to manually load/clear ghosts or toggle auto-load.
- Automatically cleans up ghosts on map change, plugin unload, or `/ghost off`.
- Ignores non-matching servers automatically and performs zero memory patching.

### Setup
1. Install the plugin and open **Openplanet Settings → Invasion Replays**.
2. Set **Invasion API Base URL** to your Invasion server's HTTP endpoint.
3. Join the server and use `/ghost auto`, `/ghost mx`, or `/ghost local`.

### Network Usage
While playing on an online server, this plugin polls the user-configured Invasion server API (`/api/ghost`), downloads public `.Replay.Gbx` files from ManiaExchange (`tm.mania.exchange`) or the server's `/replays/` endpoint when requested, and posts load status confirmations (`/api/ghost/status`) so the server can notify you in chat.
