# Invasion Plugin SDK

Every feature in Invasion is a self-contained plugin. Third-party plugins use the exact same SDK and Brand UI kit as built-in plugins.

## Minimal Plugin Example

Create `my-plugin/index.tsx`:

```tsx
import { definePlugin, MovableFrame, RoundedCard, RoundedHeader } from "../src/sdk/index.ts";

export default definePlugin({
  name: "my-plugin",
  setup(sdk) {
    sdk.db.runMigrations("my-plugin", [
      {
        version: 1,
        sql: ["CREATE TABLE IF NOT EXISTS my_plugin_hits (login TEXT PRIMARY KEY, count INTEGER NOT NULL)"],
      },
    ]);

    sdk.hud.registerDefaultLayout({
      widgetId: "my_widget",
      title: "My Widget",
      posX: -23,
      posY: -70,
      width: 46,
      height: 12,
    });

    sdk.hud.registerWidget({
      id: "my_widget",
      pageId: "inv_ext_my_widget",
      title: "My Widget",
      phases: ["race"],
      managedByHudStore: true,
      render({ placement, theme, assetsBaseUrl }) {
        return (
          <MovableFrame placement={placement}>
            <RoundedCard width={placement.width} height={placement.height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
              <RoundedHeader width={placement.width} title="MY PLUGIN" theme={theme} assetsBaseUrl={assetsBaseUrl} />
            </RoundedCard>
          </MovableFrame>
        );
      },
    });

    sdk.events.on("finish", async ({ server, login }) => {
      sdk.db.execute(
        "INSERT INTO my_plugin_hits (login, count) VALUES (?, 1) ON CONFLICT (login) DO UPDATE SET count = count + 1",
        [login]
      );
      await sdk.hud.renderPlayer(server, login);
    });

    sdk.chat.register({
      name: "mycmd",
      summary: "Show your finish counter",
      async execute(cmd) {
        const row = sdk.db.queryOne<{ count: number }>("SELECT count FROM my_plugin_hits WHERE login = ?", [cmd.login]);
        await cmd.reply(`Finishes recorded: ${row?.count ?? 0}`);
      },
    });
  },
});
```

## Installing a Plugin

Add its path to `servers.json`:

```json
{
  "plugins": ["./my-plugin/index.tsx"],
  "disabledPlugins": ["donations"]
}
```

## SDK Capabilities (`sdk`)

- `sdk.db` — SQLite handle (`runMigrations`, `query`, `queryOne`, `execute`, `transaction`)
- `sdk.events.on(event, handler)` — Typed lifecycle events: `serverSync`, `mapBegin`, `mapEnd`, `phaseChange`, `playerConnect`, `playerDisconnect`, `checkpoint`, `finish`, `billUpdated`, `rawCallback`, `serverStop`
- `sdk.hud` — `registerDefaultLayout`, `registerWidget`, `renderPlayer`, `renderServer`, `openWindow`, `closeWindow`, `store`
- `sdk.chat.register({ name, aliases, summary, execute })` — Chat command registration
- `sdk.manialink` — `registerAction`, `registerActionPrefix` for ManiaLink clicks
- `sdk.settings` — Global & per-server persisted JSON settings
- `sdk.players` / `sdk.adminGroups` / `sdk.hasPermission` — Player tracking & RBAC permissions
- `sdk.services` — Optional cross-plugin capability lookup (`maps`, `local-records`, `dedimania`, `karma`, `donations`, `votes`, `hunt`, `mania-exchange`)
- `sdk.servers` — `get(id)` / `list()` for multi-server RPC actions (`sendChat`, `skipMap`, `restartMap`, `extendLimit`, `chooseNextMap`, `sendBill`, etc.)
- **Brand UI Kit:** `RoundedCard`, `RoundedHeader`, `ActionButton`, `BrandIcon`, `MovableFrame`, `renderRecordsCard`, `renderRankingCard`, `renderRecordsWindow`, `BRAND_UI`

## Rules

- Plugins must not import other plugins or touch another plugin's SQLite tables.
- Keep widget URLs ending in `.png` (no query strings) for ManiaPlanet 4 compatibility.
- Declare widget visibility declaratively via `phases: ["race"]`, `["podium"]`, or `["race", "podium"]`.
