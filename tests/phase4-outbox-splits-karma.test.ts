import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { xmlRpcCodec } from "../src/modules/gbx-rpc/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { createManiaLinkEngine } from "../src/modules/manialink/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createThemeProvider } from "../src/modules/theme/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { createDedimaniaClient } from "../src/plugins/dedimania/index.ts";
import { createMapRatingStore, renderKarmaWidget } from "../src/plugins/karma/index.ts";
import { renderSplitsWidget } from "../src/plugins/splits/index.ts";
import type { MapRatingStore } from "../src/sdk/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";
import { MockDedimaniaServer } from "../src/testing/mock-dedimania-server.ts";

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

describe("dedimania crash-safe SQLite outbox", () => {
  test("survives process crash before EndMap and flushes pending records on restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "invasion-dedi-outbox-"));
    const dbPath = join(dir, "invasion.sqlite");
    const dediServer = new MockDedimaniaServer();
    const url = dediServer.start();

    try {
      const dbBeforeCrash = openSqliteDatabase(dbPath);
      const client1 = createDedimaniaClient({
        serverId: "srv1",
        db: dbBeforeCrash,
        config: { enabled: true, login: "tm_srv", code: "secret", url },
        codec: xmlRpcCodec,
        logger: silentLogger,
      });

      client1.stagePendingTimes({
        map: {
          uid: "crash_map_uid",
          name: "Crash Test Map",
          environment: "Valley",
          author: "mapper",
          nbCheckpoints: 3,
          nbLaps: 1,
          authorTime: 32000,
        },
        gameMode: "TA",
        times: [{ login: "real_player", best: 29500, checkpoints: [10000, 20000, 29500] }],
        vReplay: new Uint8Array([71, 66, 88, 9, 8, 7]),
      });

      expect(client1.getPendingCount()).toBe(1);
      dbBeforeCrash.close();

      const dbAfterRestart = openSqliteDatabase(dbPath);
      try {
        const client2 = createDedimaniaClient({
          serverId: "srv1",
          db: dbAfterRestart,
          config: { enabled: true, login: "tm_srv", code: "secret", url },
          codec: xmlRpcCodec,
          logger: silentLogger,
        });

        expect(client2.getPendingCount()).toBe(1);
        await client2.openSession({
          serverVersion: "3.3.0",
          serverBuild: "2020-01-01",
          packmask: "Valley",
          path: "World|Europe",
        });

        const flushed = await client2.flushPending();
        expect(flushed).toBe(1);
        expect(client2.getPendingCount()).toBe(0);
        expect(dediServer.calls.some((c) => c.method === "dedimania.SetChallengeTimes")).toBe(true);
      } finally {
        dbAfterRestart.close();
      }
    } finally {
      dediServer.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("map-ratings, splits widget, and status-http", () => {
  test("computes map karma percentages and renders live client-side splits ManiaScript", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const ratings = createMapRatingStore(db);
      ratings.vote("map_1", "alice", 1);
      ratings.vote("map_1", "bob", 1);
      const summary = ratings.vote("map_1", "carol", -1);
      expect(summary.positive).toBe(2);
      expect(summary.negative).toBe(1);
      expect(summary.percentage).toBe(67);
      expect(ratings.getPlayerVote("map_1", "carol")).toBe(-1);
    } finally {
      db.close();
    }

    const resolvedTheme = createThemeProvider().resolve();
    const ml = createManiaLinkEngine();
    const xml = ml.renderPage({
      id: "splits",
      node: renderSplitsWidget({
        totalCheckpoints: 5,
        lapRace: false,
        pbCheckpoints: [5000, 10000, 15000, 20000, 25000],
        targetCheckpoints: [4800, 9600, 14500, 19400, 24300],
        targetLabel: "Dedi #1",
        placement: {
          posX: -38,
          posY: 52,
          width: 76,
          height: 9,
          moveMode: false,
          savePositionAction: "inv:hud:save:splits",
          theme: resolvedTheme,
        },
      }),
    });

    const karmaXml = ml.renderPage({
      id: "karma",
      node: renderKarmaWidget({
        positive: 3,
        negative: 1,
        total: 4,
        percentage: 75,
        playerVote: 1,
        upvoteAction: "inv:karma:up",
        downvoteAction: "inv:karma:down",
        placement: {
          posX: 127,
          posY: 75,
          width: 33,
          height: 10,
          moveMode: false,
          savePositionAction: "inv:hud:save:karma",
          theme: resolvedTheme,
        },
      }),
    });
    expect(karmaXml).not.toContain("$f2f2f7");
    expect(karmaXml).toContain("KARMA");

    expect(xml).toContain("#RequireContext CTmMlScriptIngame");
    expect(xml).toContain("Active.CurRace.Checkpoints");
    expect(xml).toContain("[4800, 9600, 14500, 19400, 24300]");
    expect(xml).toContain("OswaldMono");
  });

  test("serves /health and /status HTTP endpoints and handles karma + /cpt commands live", async () => {
    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_http",
      initialPlayers: [{ Login: "alice", NickName: "$0f0Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        statusHttp: { enabled: true, host: "127.0.0.1", port: 0 },
        servers: [
          {
            id: "srv_http",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
          },
        ],
      },
      { logger: silentLogger }
    );

    try {
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("srv_http")?.snapshot().onlineCount === 1);

      const httpUrl = orchestrator.statusHttp?.url;
      expect(httpUrl).toBeDefined();

      const healthRes = await fetch(`${httpUrl}/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { ok: boolean; connectedServers: number };
      expect(health.ok).toBe(true);
      expect(health.connectedServers).toBe(1);

      const statusRes = await fetch(`${httpUrl}/status`);
      expect(statusRes.status).toBe(200);
      const status = (await statusRes.json()) as { servers: { id: string }[] };
      expect(status.servers[0]?.id).toBe("srv_http");

      const iconRes = await fetch(`${httpUrl}/assets/icons/trophy.png`);
      expect(iconRes.status).toBe(200);
      expect(iconRes.headers.get("content-type")).toBe("image/png");
      const cornerRes = await fetch(`${httpUrl}/assets/ui/corner-tl.png`);
      expect(cornerRes.status).toBe(200);
      expect(cornerRes.headers.get("content-type")).toBe("image/png");

      const karmaSvc = orchestrator.sdk.services.get<MapRatingStore>("karma");
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "+++", false]);
      await waitFor(() => karmaSvc?.getSummary("mock_map_uid_001").positive === 1);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "---", false]);
      await waitFor(() => karmaSvc?.getSummary("mock_map_uid_001").negative === 1);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/cpt 1 local", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) => c.method === "ChatSendServerMessageToLogin" && String(c.params[0]).includes("local #1")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/test", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) => c.method === "ChatSendServerMessageToLogin" && String(c.params[0]).includes("Unknown command")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/extend 5", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SetModeScriptSettings" &&
            typeof c.params[0] === "object" &&
            c.params[0] !== null &&
            (c.params[0] as Record<string, unknown>).S_TimeLimit === 600
        )
      );

      tmServer.emitCallback("ManiaPlanet.EndMap", [{ UId: "mock_map_uid_001" }]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SetModeScriptSettings" &&
            typeof c.params[0] === "object" &&
            c.params[0] !== null &&
            (c.params[0] as Record<string, unknown>).S_TimeLimit === 300
        )
      );
    } finally {
      await orchestrator.stop();
      expect(
        tmServer.calls.some(
          (c) => c.method === "ChatSendServerMessage" && String(c.params[0]).includes("stopping.")
        )
      ).toBe(true);
      await tmServer.stop();
    }
  });
});
