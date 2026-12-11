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

  test("map_info widget keeps MX link clickable even when MX WR lookup fails or has no WR", async () => {
    const mxServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("Unavailable", { status: 503 });
      },
    });

    const baseUrl = `http://127.0.0.1:${mxServer.port}`;
    const mxClient = createManiaExchangeClient({
      logger: silentLogger,
      baseUrls: { tm: baseUrl, sm: baseUrl },
      timeoutMs: 500,
    });

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_mx_link",
      initialPlayers: [{ Login: "alice", NickName: "Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
      currentMap: {
        UId: "uid_mx_65665",
        Name: "$fff[M30S]RoadBlck",
        FileName: "Downloaded/mx_65665.Map.Gbx",
        Author: "wesleeh",
        Environnement: "Valley",
        Mood: "Day",
        BronzeTime: 30000,
        SilverTime: 25000,
        GoldTime: 22000,
        AuthorTime: 20018,
        LapRace: false,
        NbLaps: 1,
        NbCheckpoints: 5,
      },
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        superAdmins: ["alice"],
        servers: [
          {
            id: "mx_link_srv",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
          },
        ],
      },
      { logger: silentLogger, maniaExchange: mxClient }
    );

    const getLastMapInfoXml = (): string => {
      const mlCalls = tmServer.calls
        .filter((c) => c.method === "SendDisplayManialinkPage" || c.method === "SendDisplayManialinkPageToLogin")
        .map((c) => String(c.method === "SendDisplayManialinkPageToLogin" ? c.params[1] : c.params[0]))
        .filter((xml) => xml.includes('id="inv_widget_map_info"'));
      return mlCalls[mlCalls.length - 1] ?? "";
    };

    try {
      await orchestrator.start();
      await waitFor(() => getLastMapInfoXml().includes("https://tm.mania.exchange/maps/65665"));
      expect(getLastMapInfoXml()).toContain('url="https://tm.mania.exchange/maps/65665"');

      tmServer.emitCallback("ManiaPlanet.BeginMap", [
        {
          UId: "uid_local_map",
          Name: "$0f0Custom Track",
          FileName: "Custom/CustomTrack.Map.Gbx",
          Author: "mapper",
          Environnement: "Valley",
          Mood: "Day",
          BronzeTime: 30000,
          SilverTime: 25000,
          GoldTime: 22000,
          AuthorTime: 20000,
          LapRace: false,
          NbLaps: 1,
          NbCheckpoints: 5,
        },
      ]);

      await waitFor(() => getLastMapInfoXml().includes("https://tm.mania.exchange/mapsearch?name=Custom%20Track"));
      expect(getLastMapInfoXml()).toContain('url="https://tm.mania.exchange/mapsearch?name=Custom%20Track"');
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      mxServer.stop(true);
    }
  });

  test("//rmx retries across multiple draw rounds when initial random maps have no checkpoints", async () => {
    let drawCounter = 0;
    const makeGbx = (uid: string, name: string, nbCheckpoints: number) =>
      Buffer.from(
        `GBX\x06\x00\x00\x00<header type="challenge"><ident uid="${uid}" name="${name}" author="mapper"/><desc envir="Valley" mood="Day" nblaps="1" nbcheckpoints="${nbCheckpoints}" price="1200"/><times bronze="25000" silver="22000" gold="20000" authortime="18000"/></header>`
      );

    const mxServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/maps" && url.searchParams.get("random") === "1") {
          drawCounter++;
          const mapId = 700 + drawCounter;
          return Response.json({
            Results: [
              {
                MapId: mapId,
                MapUid: `rmx_uid_${mapId}`,
                GbxMapName: `RMX Track ${mapId}`,
                Uploader: { Name: "mapper" },
                Environment: 3,
                Vehicle: 3,
                MoodFull: "Day",
                TitlePack: "TMValley",
                AwardCount: 2,
                Length: 18000,
              },
            ],
          });
        }
        if (url.pathname.startsWith("/mapgbx/")) {
          const id = Number.parseInt(url.pathname.slice("/mapgbx/".length), 10);
          const cps = id <= 706 ? 1 : 5;
          return new Response(makeGbx(`rmx_uid_${id}`, `RMX Track ${id}`, cps), { status: 200 });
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
      serverLogin: "tm_rmx_retry",
      initialPlayers: [{ Login: "alice", NickName: "Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
      currentMap: {
        UId: "uid_valley_cur",
        Name: "Valley Base",
        FileName: "ValleyBase.Map.Gbx",
        Author: "mapper",
        Environnement: "Valley",
        Mood: "Day",
        BronzeTime: 30000,
        SilverTime: 25000,
        GoldTime: 22000,
        AuthorTime: 20000,
        LapRace: false,
        NbLaps: 1,
        NbCheckpoints: 5,
      },
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        superAdmins: ["alice"],
        servers: [
          {
            id: "rmx_retry_srv",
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
      await waitFor(() => orchestrator.getServer("rmx_retry_srv")?.snapshot().onlineCount === 1);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "//rmx short", true]);

      await waitFor(() => tmServer.calls.some((c) => c.method === "AddMap"));
      const addedFile = String(tmServer.calls.find((c) => c.method === "AddMap")?.params[0] ?? "");
      expect(addedFile).toBe("Downloaded/mx_707.Map.Gbx");
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      mxServer.stop(true);
    }
  });

  test("announces Author Time and MX World Record beaten only once per player per map", async () => {
    const mxServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/maps") {
          return Response.json({
            Results: [
              {
                MapId: 901,
                MapUid: "uid_at_mx_test",
                GbxMapName: "Target Test",
                Uploader: { Name: "mapper" },
                Environment: 3,
                Vehicle: 3,
                MoodFull: "Day",
                TitlePack: "TMValley",
                AwardCount: 2,
                Length: 20000,
              },
            ],
          });
        }
        if (url.pathname === "/api/replays") {
          return Response.json({
            More: false,
            Results: [{ ReplayId: 500, ReplayTime: 28500, User: { Name: "WrHolder" } }],
          });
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
      serverLogin: "tm_at_mx",
      initialPlayers: [{ Login: "alice", NickName: "Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
      currentMap: {
        UId: "uid_at_mx_test",
        Name: "Target Test",
        FileName: "Downloaded/mx_901.Map.Gbx",
        Author: "mapper",
        Environnement: "Valley",
        Mood: "Day",
        BronzeTime: 35000,
        SilverTime: 32000,
        GoldTime: 30000,
        AuthorTime: 29000,
        LapRace: false,
        NbLaps: 1,
        NbCheckpoints: 5,
      },
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        superAdmins: ["alice"],
        servers: [
          {
            id: "at_mx_srv",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
          },
        ],
      },
      { logger: silentLogger, maniaExchange: mxClient }
    );

    const chatBroadcasts = () =>
      tmServer.calls
        .filter((c) => c.method === "ChatSendServerMessage")
        .map((c) => String(c.params[0]).replace(/\$([0-9a-fA-F]{1,3}|[a-zA-Z<>]|l\[[^\]]*\])/g, ""));

    const emitFinish = (timeMs: number) => {
      tmServer.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "alice",
            racetime: timeMs,
            isendrace: true,
            curracecheckpoints: [10000, 20000, timeMs],
          }),
        ],
      ]);
    };

    try {
      await orchestrator.start();
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            (c.method === "SendDisplayManialinkPage" || c.method === "SendDisplayManialinkPageToLogin") &&
            String(c.method === "SendDisplayManialinkPageToLogin" ? c.params[1] : c.params[0]).includes("0:28.500")
        )
      );

      emitFinish(28800);
      await waitFor(() => chatBroadcasts().some((m) => m.includes("beat Author Time: 0:28.800 (-0.200)")));
      expect(chatBroadcasts().filter((m) => m.includes("beat Author Time"))).toHaveLength(1);
      expect(chatBroadcasts().filter((m) => m.includes("beat MX World Record"))).toHaveLength(0);

      emitFinish(28300);
      await waitFor(() => chatBroadcasts().some((m) => m.includes("beat MX World Record: 0:28.300 (-0.200)")));
      expect(chatBroadcasts().filter((m) => m.includes("beat Author Time"))).toHaveLength(1);
      expect(chatBroadcasts().filter((m) => m.includes("beat MX World Record"))).toHaveLength(1);

      emitFinish(28100);
      await waitFor(() => chatBroadcasts().some((m) => m.includes("improved #1 local record: 0:28.100 (-0.200)")));
      expect(chatBroadcasts().filter((m) => m.includes("beat Author Time"))).toHaveLength(1);
      expect(chatBroadcasts().filter((m) => m.includes("beat MX World Record"))).toHaveLength(1);
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      mxServer.stop(true);
    }
  });
});
