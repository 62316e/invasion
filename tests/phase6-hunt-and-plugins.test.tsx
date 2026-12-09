import { describe, expect, test } from "bun:test";
import { createLogger } from "../src/modules/logger/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { createHuntStore, type HuntStore } from "../src/plugins/hunt/index.ts";
import { createMapSuggestionStore, type MapSuggestionStore } from "../src/plugins/map-suggestion/index.ts";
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

describe("phase 6 plugins: hunt, live-rankings, chatlog, idle-kick, map-suggestion, and menu", () => {
  test("hunt store isolates private hunt lists per player in SQLite", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const store = createHuntStore(db);
      expect(
        store.add({
          playerLogin: "alice",
          mapUid: "uid_1",
          mapName: "Soap",
          fileName: "Soap.Map.Gbx",
          author: "mariomarco",
          authorTime: 29055,
        })
      ).toBe(true);
      expect(
        store.add({
          playerLogin: "alice",
          mapUid: "uid_1",
          mapName: "Soap",
          fileName: "Soap.Map.Gbx",
          author: "mariomarco",
          authorTime: 29055,
        })
      ).toBe(false);
      expect(store.list("alice")).toHaveLength(1);
      expect(store.list("bob")).toHaveLength(0);
      expect(store.remove("alice", "uid_1")).toBe(true);
      expect(store.list("alice")).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  test("map suggestion store deduplicates pending wishes and updates status", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const store = createMapSuggestionStore(db);
      const first = store.create({
        serverId: "s1",
        mxId: 47388,
        mapName: "Soap",
        author: "mariomarco",
        requestedBy: "alice",
      });
      expect(first?.id).toBeGreaterThan(0);
      expect(
        store.create({
          serverId: "s1",
          mxId: 47388,
          mapName: "Soap",
          author: "mariomarco",
          requestedBy: "bob",
        })
      ).toBeNull();
      expect(store.listPending("s1")).toHaveLength(1);
      expect(store.setStatus(first!.id, "approved")).toBe(true);
      expect(store.listPending("s1")).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  test("wires /hunt, live rankings, /chatlog, /idle, /wish, and menu windows end-to-end", async () => {
    const fakeGbx = Buffer.from(
      `GBX\x06\x00\x00\x00<header type="challenge"><ident uid="wish_uid_77" name="Wished Track" author="mapper"/><desc envir="Valley" mood="Day" nblaps="1" nbcheckpoints="5" price="1000"/><times bronze="40000" silver="35000" gold="30000" authortime="28000"/></header>`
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
                MapId: 77,
                MapUid: "wish_uid_77",
                GbxMapName: "Wished Track",
                Uploader: { Name: "mapper" },
                Environment: "Valley",
                MoodFull: "Day",
                TitlePack: "TMValley",
                AwardCount: 5,
                Length: 28000,
              },
            ],
          });
        }
        if (url.pathname === "/api/replays") {
          return Response.json({ More: false, Results: [] });
        }
        if (url.pathname === "/mapgbx/77") {
          return new Response(fakeGbx, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const mxBase = `http://127.0.0.1:${mxServer.port}`;
    const mxClient = createManiaExchangeClient({
      logger: silentLogger,
      baseUrls: { tm: mxBase, sm: mxBase },
    });

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_p6",
      initialPlayers: [
        { Login: "alice", NickName: "$0f0Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 },
        { Login: "bob", NickName: "$09fBob", PlayerId: 2, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        superAdmins: ["alice"],
        servers: [
          {
            id: "srv_p6",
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
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("srv_p6")?.snapshot().onlineCount === 2);

      expect(orchestrator.loadedPlugins).toContain("hunt");
      expect(orchestrator.loadedPlugins).toContain("live-rankings");
      expect(orchestrator.loadedPlugins).toContain("chatlog");
      expect(orchestrator.loadedPlugins).toContain("idle-kick");
      expect(orchestrator.loadedPlugins).toContain("map-suggestion");
      expect(orchestrator.loadedPlugins).toContain("menu");

      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" &&
            c.params[0] === "bob" &&
            String(c.params[1]).includes("inv_widget_menu_bar") &&
            !String(c.params[1]).includes("inv:menu:admin")
        )
      );

      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" &&
            c.params[0] === "alice" &&
            String(c.params[1]).includes("inv:menu:admin")
        )
      );

      const huntSvc = orchestrator.sdk.services.get<HuntStore>("hunt");
      const mapsSvc = orchestrator.sdk.services.get<MapStore>("maps");
      const wishSvc = orchestrator.sdk.services.get<MapSuggestionStore>("map-suggestion");

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/hunt add", true]);
      await waitFor(() => (huntSvc?.list("alice").length ?? 0) === 1);
      expect(huntSvc?.list("bob").length).toBe(0);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/hunt", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) => c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("HuntWindow")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/hunt jb", true]);
      await waitFor(() => (mapsSvc?.getJukebox("srv_p6").length ?? 0) === 1);

      tmServer.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "alice",
            racetime: 31234,
            isendrace: true,
            curracecheckpoints: [10000, 20000, 31234],
          }),
        ],
      ]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" &&
            String(c.params[1]).includes("inv_widget_live_rankings") &&
            String(c.params[1]).includes("0:31.234")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "hello chatlog world", false]);
      await Bun.sleep(30);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/chatlog", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" &&
            String(c.params[1]).includes("ChatLogWindow") &&
            String(c.params[1]).includes("hello chatlog world")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/idle spec 120", true]);
      await waitFor(() => orchestrator.settings.get<number>("srv_p6", "idle", "specSec", 0) === 120);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "bob", "/wish 77", true]);
      await waitFor(() => (wishSvc?.listPending("srv_p6").length ?? 0) === 1);

      const wishId = wishSvc!.listPending("srv_p6")[0]!.id;
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", `/wish approve ${wishId}`, true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "AddMap"));
      expect(wishSvc?.listPending("srv_p6")).toHaveLength(0);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/adminpanel", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("AdminPanelWindow")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/stats", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) => c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("StatsWindow")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/playerswin", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) => c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("PlayersWindow")
        )
      );
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      mxServer.stop(true);
    }
  });
});
