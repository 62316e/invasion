import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createLogger } from "../src/modules/logger/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { definePlugin, MovableFrame, RoundedCard, RoundedHeader } from "../src/sdk/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

const silentLogger = createLogger({ sink: () => {} });

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await Bun.sleep(15);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe("Invasion SDK and external 3rd-party plugins", () => {
  test("loads inline and external file plugins via SDK, isolates SQLite tables, renders Brand UI widgets, and respects disabledPlugins", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "invasion-ext-plugin-"));
    const sdkImport = resolve(import.meta.dir, "../src/sdk/index.ts").replaceAll("\\", "/");
    const externalPluginFile = join(tmpDir, "welcome-plugin.ts");
    writeFileSync(
      externalPluginFile,
      `import { definePlugin } from "${sdkImport}";
export default definePlugin({
  name: "welcome-ext",
  setup(sdk) {
    sdk.chat.register({
      name: "hello",
      summary: "External greeting",
      async execute(cmd) {
        await cmd.reply("Hello from external plugin!");
      },
    });
  },
});
`,
      "utf8"
    );

    const finishesSeen: string[] = [];
    const customBadgePlugin = definePlugin({
      name: "custom-badge",
      setup(sdk) {
        sdk.db.runMigrations("custom-badge", [
          {
            version: 1,
            sql: ["CREATE TABLE IF NOT EXISTS custom_badge_hits (login TEXT PRIMARY KEY, hits INTEGER NOT NULL)"],
          },
        ]);

        sdk.hud.registerWidget({
          id: "custom_badge",
          pageId: "inv_ext_custom_badge",
          title: "Custom Badge",
          phases: ["race"],
          managedByHudStore: false,
          fixedLayout: { posX: -20, posY: -65, width: 40, height: 10 },
          render({ placement, theme, assetsBaseUrl }) {
            return (
              <MovableFrame placement={placement}>
                <RoundedCard width={placement.width} height={placement.height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
                  <RoundedHeader width={placement.width} title="3RD PARTY" theme={theme} assetsBaseUrl={assetsBaseUrl} />
                </RoundedCard>
              </MovableFrame>
            );
          },
        });

        sdk.events.on("finish", ({ login }) => {
          finishesSeen.push(login);
          sdk.db.execute(
            "INSERT INTO custom_badge_hits (login, hits) VALUES (?, 1) ON CONFLICT (login) DO UPDATE SET hits = hits + 1",
            [login]
          );
        });
      },
    });

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_sdk",
      initialPlayers: [{ Login: "alice", NickName: "$0f0Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        plugins: ["./welcome-plugin.ts"],
        disabledPlugins: ["donations"],
        servers: [
          {
            id: "sdk_srv",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
          },
        ],
      },
      {
        logger: silentLogger,
        plugins: [customBadgePlugin],
        pluginsBaseDir: tmpDir,
      }
    );

    try {
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("sdk_srv")?.snapshot().onlineCount === 1);

      expect(orchestrator.loadedPlugins).toContain("custom-badge");
      expect(orchestrator.loadedPlugins).toContain("welcome-ext");
      expect(orchestrator.loadedPlugins).not.toContain("donations");
      expect(orchestrator.sdk.services.get("donations")).toBeUndefined();

      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" &&
            String(c.params[1]).includes("inv_ext_custom_badge") &&
            String(c.params[1]).includes("3RD PARTY")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/hello", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            String(c.params[0]).includes("Hello from external plugin!")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/donate 100", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" && String(c.params[0]).includes("Unknown command")
        )
      );

      tmServer.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "alice",
            racetime: 29000,
            isendrace: true,
            curracecheckpoints: [9000, 19000, 29000],
          }),
        ],
      ]);

      await waitFor(() => finishesSeen.length === 1);
      const row = orchestrator.db.queryOne<{ hits: number }>("SELECT hits FROM custom_badge_hits WHERE login = ?", ["alice"]);
      expect(row?.hits).toBe(1);
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
