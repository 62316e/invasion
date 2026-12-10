# Invasion

A fast, multi-server **TrackMania 2 / ShootMania (ManiaPlanet 4)** server controller and plugin SDK written in TypeScript on **Bun** + **SQLite**.

## Why Invasion?

Legacy ManiaPlanet controllers (PHP + MySQL) spawn one PHP process per server, fork external processes for HTTP calls, require a dedicated MySQL/MariaDB server, and couple plugins directly to global state.

Invasion solves this from day one:
- **Multi-server in a single process:** Run 1 to 30+ dedicated servers in one lightweight process (~48 MB RAM), leaving almost all host memory free for the game servers.
- **Zero external database:** Embedded `bun:sqlite` in WAL mode with automated online backups and strict per-module/plugin table ownership.
- **Non-blocking async I/O:** Native async GBX XML-RPC framing, Dedimania deflate/multicall with circuit breaker and crash-safe SQLite outbox, and ManiaExchange API v2.
- **True Plugin SDK:** Every feature is a self-contained folder under `src/plugins/`. Third-party plugins drop in via `servers.json` using the exact same SDK and Brand UI kit.
- **Modern Brand UI:** Dark rounded cards, Lucide single-color PNG icons (with automatic built-in ManiaPlanet fallback), client-side `AnimMgr` animations, per-player drag-and-save widget positions in SQLite, TAB scorestable panels, and a deterministic `MatchStateMachine` (`disconnected` ⇄ `race` ⇄ `podium`).

## Built-in Plugins (17)

| Plugin | Features & Commands |
| --- | --- |
| `server-info` | Server Info + live client clock widget, `/ping`, `/help`, `/players`, `/servers`, `/server`, `/serverlogin`, `/pm`, `/r`, `/laston`, `/wins` |
| `maps` | Map Info (`AT` + live `MX` WR), TAB `Now Playing` / `Next Map`, Maps window, persistent SQLite Jukebox & Map History, `/list`, `/jb`, `/drop`, `/nextmap`, `/mapinfo`, `/history`, `/best`, `/worst`, `/mx search\|info\|add`, `//add`, `//rmx` (`short\|med\|long\|nodedi\|new`), `//addpack`, `//mxupdate`, `//removethis`, `//erasethis`, `//replaymap`, `//previous`, `//clearjukebox`, `//shuffle` |
| `local-records` | SQLite window-function rankings, Local Records & Personal Best widgets, Podium `Server Ranks`, `/recs`, `/pb`, `/topranks`, `/rank`, `/nextrank`, `/topsums`, `/cps`, `/seccps` |
| `dedimania` | Real Dedimania XML-RPC + crash-safe outbox + `Top1GReplay`, Dedimania widget & window, server Dedi #1 cache, `/dedirecs`, `/deditop`, `/dedistats`, `/dedicps`, `/dediseccps`, `//savededi` |
| `karma` | Map karma widget + Podium `Rate Map`, `/++`, `/--`, `+++`/`---`, `/karma` |
| `splits` | Sequential `Best Checkpoints` pills, client-side live `Splits` ManiaScript, `/cpt <rank> <dedi\|local>` |
| `live-rankings` | Live session standings widget during race + `/live` |
| `hunt` | Private per-player hunt map bookmark list (SQLite + modal window), `/hunt [add\|del\|jb\|list]` |
| `votes` | Ratio-based votes with early fail & cooldown: `/skip`, `/res`, `/extend` (`/ext`), `/endround` (`/er`), `/balance`, `/kick`, `/ban`, `/y`, `/n` |
| `donations` | Planets `SendBill` / `BillUpdated` ledger, Podium `Top Donators`, `/donate`, `/donators` |
| `playtime` | Session playtime tracking, Podium `Top Playtime`, `/playtime`, `/played` |
| `menu` | Left-rail quick menu (`Maps`, `Hunt`, `Players`, `Stats`, admin-only `Admin`), Players moderation (`SPEC`/`MUTE`/`WARN`/`KICK`/`BAN`), Admins & Roles UI, Ban/Black/Mute lists UI, `/playerswin`, `/stats`, `/adminpanel` |
| `chatlog` | Persistent SQLite chat history (500/server) + `/chatlog` window |
| `idle-kick` | Configurable AFK auto-spec / auto-kick (`/idle spec\|kick\|off\|status`) |
| `map-suggestion` | Player MX map wishes queue (`/wish <mxId>`, `/wishes`) with 1-click admin approve/drop |
| `ghosts` | Auto-saves best local `.Replay.Gbx` runs, serves `/replays/*` and `/api/ghost` for Openplanet MP4 live ghosts, `/ghost` (`/gh`) `[mx\|dedi\|local [rank]\|off]` |
| `admin` | `//` shorthand + RBAC admin groups (`//group`), moderation (`//kick\|ban\|unban\|black\|unblack\|guest\|unguest\|warn\|mute\|unmute\|spec\|play\|getbanlist\|getblacklist\|getguestlist\|getignorelist\|cleanbanlist\|cleanblacklist`), server & mode control (`//skip\|res\|rskip\|rres\|ext [±min\|set\|reset]\|timelimit\|endround\|endwu\|pause\|resume\|ta\|rounds\|laps\|cup\|team\|mode [reload]\|script\|name\|comment\|password\|specpassword\|maxplayers\|maxspectators\|chattime\|planets\|pay\|delrec\|channel`), Autotime, Join/Leave, InfoMessages, `/hud`, `/theme` |

## Quickstart

Requires **Bun >= 1.3**.

```bash
bun install
```

Create `servers.json` in the project root:

```json
{
  "databasePath": "data/invasion.sqlite",
  "statusHttp": {
    "enabled": true,
    "host": "127.0.0.1",
    "port": 8080,
    "publicUrl": "http://YOUR_PUBLIC_HOST:8080"
  },
  "backup": {
    "enabled": true,
    "dir": "data/backups",
    "intervalHours": 24,
    "retain": 7
  },
  "superAdmins": ["your_login"],
  "disabledPlugins": [],
  "plugins": [],
  "servers": [
    {
      "id": "valley1",
      "host": "127.0.0.1",
      "port": 5000,
      "login": "SuperAdmin",
      "password": "SuperAdminPassword",
      "dedimania": {
        "enabled": true,
        "login": "your_server_login",
        "code": "your_dedimania_code"
      }
    }
  ]
}
```

> `statusHttp.publicUrl` is optional for local servers (`127.0.0.1`), and recommended for public servers so remote game clients download the PNG icons and other assets (otherwise Invasion automatically falls back to built-in ManiaPlanet assets). `POST /shutdown` only accepts loopback requests unless `statusHttp.shutdownToken` is set.

### Becoming SuperAdmin

Add your ManiaPlanet login to `"superAdmins": ["your_login"]` in `servers.json` (top-level for all servers, or inside a specific server object). Invasion automatically grants full (`*`) permissions on boot and shows the Admin menu button only to authorized admins. Once you are SuperAdmin, you can manage additional groups and members in-game with `/admin group <list|create|add|remove|grant|revoke>`.

## Commands

```bash
bun run start      # Start Invasion
bun run stop       # Graceful shutdown (notifies chat, restores CustomUI, hides HUD)
bun run status     # Print live JSON status (version, uptime, RAM, servers, Dedimania)
bun run health     # Health check endpoint
bun test           # Run full test suite (unit, integration, 30-server stress, architecture boundaries)
bun run typecheck  # Strict TypeScript check
```

## Architecture & Docs

- [docs/plugin-sdk.md](./docs/plugin-sdk.md) — Writing and installing 3rd-party plugins
- [docs/brand.md](./docs/brand.md) — Visual design system and ManiaLink v3 conventions
- [docs/openplanet-ghosts.md](./docs/openplanet-ghosts.md) — Live on-track ghosts via Openplanet for ManiaPlanet 4
- **Strict Boundaries:** `src/contracts/` (pure core types) → `src/modules/` (isolated core infrastructure) → `src/sdk/` (public SDK + Brand UI kit) → `src/plugins/<name>/` (self-contained plugins). Enforced automatically by `tests/architecture.test.ts`.

## License

MIT
