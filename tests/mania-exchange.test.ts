import { describe, expect, test } from "bun:test";
import { createLogger } from "../src/modules/logger/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { createManiaExchangeClient } from "../src/plugins/maps/index.ts";
import type { MapStore } from "../src/sdk/index.ts";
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

describe("mania-exchange module", () => {
  test("searches maps, downloads valid GBX, rejects invalid/forbidden maps, and wires /mx add", async () => {
    const fakeGbx = Buffer.from(
      `GBX\x06\x00\x00\x00<header type="challenge"><ident uid="mx_uid_42" name="$0afValley Run" author="mxauthor"/><desc envir="Valley" mood="Day" nblaps="1" nbcheckpoints="6" price="1200"/><times bronze="40000" silver="35000" gold="30000" authortime="28000"/></header>`
    );

    const mxServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/maps") {
          return Response.json({
            Results: [
              {
                MapId: 42,
                MapUid: "mx_uid_42",
                GbxMapName: "$0afValley Run",
                Uploader: { Name: "mxauthor" },
                Environment: "Valley",
                MoodFull: "Day",
                TitlePack: "TMValley",
                AwardCount: 12,
                Length: 28000,
              },
            ],
          });
        }
        if (url.pathname === "/api/replays") {
          return Response.json({
            More: false,
            Results: [{ ReplayId: 99, ReplayTime: 27456, User: { Name: "WrDriver" } }],
          });
        }
        if (url.pathname === "/mapgbx/42") {
          return new Response(fakeGbx, { status: 200 });
        }
        if (url.pathname === "/mapgbx/403") {
          return new Response("Forbidden", { status: 403 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const baseUrl = `http://127.0.0.1:${mxServer.port}`;
    const mxClient = createManiaExchangeClient({
      logger: silentLogger,
      baseUrls: { tm: baseUrl, sm: baseUrl },
    });

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_mx",
      initialPlayers: [{ Login: "alice", NickName: "Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        superAdmins: ["alice"],
        servers: [
          {
            id: "mx_srv",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
          },
        ],
      },
      { logger: silentLogger, maniaExchange: mxClient }
    );

    try {
      const search = await mxClient.searchMaps("tm", "valley");
      expect(search).toHaveLength(1);
      expect(search[0]?.mapId).toBe(42);

      const wr = await mxClient.getWorldRecord("tm", 42);
      expect(wr?.timeMs).toBe(27456);
      expect(wr?.holder).toBe("WrDriver");

      const forbidden = await mxClient.downloadMap("tm", 403);
      expect(forbidden.ok).toBe(false);

      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("mx_srv")?.snapshot().onlineCount === 1);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/mx add 42", true]);

      await waitFor(() => tmServer.calls.some((c) => c.method === "AddMap"));
      expect(tmServer.calls.some((c) => c.method === "CheckMapForCurrentServerParams")).toBe(true);
      expect(orchestrator.sdk.services.get<MapStore>("maps")?.getJukebox("mx_srv")).toHaveLength(1);
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      mxServer.stop(true);
    }
  });
});
