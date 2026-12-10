import { describe, expect, test } from "bun:test";
import { createLogger } from "../src/modules/logger/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import type { ManiaExchangeClient } from "../src/sdk/index.ts";
import { MockDedimaniaServer } from "../src/testing/mock-dedimania-server.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

describe("ghosts Openplanet HTTP API", () => {
  test("serves /api/ghost with MX WR, Dedimania record page, /ghost request sequencing, and /ghost off", async () => {
    const dedi = new MockDedimaniaServer();
    dedi.seedRecords("mock_map_uid_001", [
      { Login: "wr_driver", NickName: "$f80WRDriver", Best: 61112, Checks: "20000,40000,61112" },
    ]);
    const dediUrl = dedi.start();

    const mockMx: ManiaExchangeClient = {
      async getMapByUid(_site, uid) {
        return {
          mapId: 185915,
          mapUid: uid,
          name: "Mock Map",
          author: "Author",
          environment: "Valley",
          mood: "Day",
          titlePack: "TMValley",
          awards: 5,
          lengthMs: 45000,
        };
      },
      async getMapById() {
        return null;
      },
      async getWorldRecord() {
        return {
          mapId: 185915,
          timeMs: 43040,
          holder: "PIAAxMiki",
          replayId: 411524,
          replayUrl: "https://tm.mania.exchange/recordgbx/411524",
        };
      },
      async searchMaps() {
        return [];
      },
      async getRandomMaps() {
        return [];
      },
      async getMapPackMaps() {
        return [];
      },
      async downloadMap() {
        return { ok: false, reason: "not implemented" };
      },
    };

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_ghost",
      initialPlayers: [{ Login: "alice", NickName: "$0f0Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        statusHttp: { enabled: true, host: "127.0.0.1", port: 0 },
        servers: [
          {
            id: "srv_ghost",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
            dedimania: {
              enabled: true,
              login: "tm_ghost",
              code: "dedi_code",
              url: dediUrl,
            },
          },
        ],
      },
      { logger: createLogger({ minLevel: "error" }), maniaExchange: mockMx }
    );

    try {
      await orchestrator.start();
      const baseUrl = orchestrator.statusHttp!.url;

      interface GhostApiPayload {
        ok: boolean;
        serverLogin: string;
        mapUid: string | null;
        request: null | { seq: number; mode: string; url: string | null; label?: string | null };
        available: {
          dedi1: null | { url: string; login: string; timeMs: number };
          dedi1PageUrl: string | null;
          mxWr: null | { url: string; login: string; timeMs: number };
        };
      }

      let initial: GhostApiPayload | null = null;
      for (let i = 0; i < 40; i++) {
        const res = await fetch(`${baseUrl}/api/ghost?login=alice&server=tm_ghost`);
        expect(res.status).toBe(200);
        initial = (await res.json()) as GhostApiPayload;
        if (initial.serverLogin === "tm_ghost" && initial.available.dedi1PageUrl && initial.available.mxWr) {
          break;
        }
        await Bun.sleep(25);
      }
      expect(initial).not.toBeNull();
      expect(initial!.ok).toBe(true);
      expect(initial!.serverLogin).toBe("tm_ghost");
      expect(initial!.mapUid).toBe("mock_map_uid_001");
      expect(initial!.request).toBeNull();
      expect(initial!.available.dedi1).toBeNull();
      expect(initial!.available.dedi1PageUrl).toContain("dedimania.net/tm2stats/?do=stat");
      expect(initial!.available.mxWr?.url).toBe("https://tm.mania.exchange/recordgbx/411524");
      expect(initial!.available.mxWr?.timeMs).toBe(43040);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/ghost mx", true]);
      await Bun.sleep(40);

      const activeRes = await fetch(`${baseUrl}/api/ghost/alice`);
      expect(activeRes.status).toBe(200);
      const active = (await activeRes.json()) as {
        request: { seq: number; mode: string; url: string | null; label: string | null } | null;
      };
      expect(active.request?.seq).toBe(1);
      expect(active.request?.mode).toBe("mx");
      expect(active.request?.url).toBe("https://tm.mania.exchange/recordgbx/411524");
      expect(active.request?.label).toContain("PIAAxMiki");

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/ghost off", true]);
      await Bun.sleep(40);

      const clearedRes = await fetch(`${baseUrl}/api/ghost/alice`);
      const cleared = (await clearedRes.json()) as {
        request: { seq: number; mode: string; url: string | null } | null;
      };
      expect(cleared.request?.seq).toBe(2);
      expect(cleared.request?.mode).toBe("off");
      expect(cleared.request?.url).toBeNull();

      const badMethod = await fetch(`${baseUrl}/api/ghost/alice`, { method: "POST" });
      expect(badMethod.status).toBe(405);
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      dedi.stop();
    }
  });
});
