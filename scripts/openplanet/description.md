# Invasion Replays

Race live ManiaExchange World Record and local server record ghosts directly on track while playing on an [Invasion](https://github.com/62316e/invasion) server in ManiaPlanet 4.

## Features

- Race live MX World Record and server local record ghosts directly in online multiplayer.
- Continuous auto-tracking mode that always picks the fastest available replay and updates automatically on new records and map changes.
- Optional compact overlay (`F3 → Plugins → Invasion Replays`) to manually load/clear ghosts or toggle auto-load.
- Automatically cleans up loaded ghosts on map change, `/ghost off`, or plugin unload.
- Zero memory patching; stays completely idle on non-Invasion servers.

## Commands

- `/ghost auto` — automatically track the fastest available replay (MX WR or Local #1)
- `/ghost mx` — load the ManiaExchange World Record ghost
- `/ghost local [rank|login]` — load a saved local server record ghost
- `/ghost off` — clear the active ghost and disable auto-tracking

## Setup

1. Install the plugin and join any Invasion server — the server's API URL is detected automatically.
2. *(Optional)* Set a custom **Invasion API Base URL** override in **Openplanet Settings → Invasion Replays**.
3. Run `/ghost auto`, `/ghost mx`, or `/ghost local` in chat, or use the `F3` overlay.

## Network Usage

While connected to an Invasion server, this plugin reads the server's API URL from the Invasion HUD (or uses your configured override), polls `/api/ghost`, downloads public `.Replay.Gbx` files from ManiaExchange (`tm.mania.exchange`) or the server's `/replays/` endpoint when requested, and posts load status confirmations to `/api/ghost/status` for chat feedback. No HTTP requests are made on non-Invasion servers.
