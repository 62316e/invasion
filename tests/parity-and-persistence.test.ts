import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../src/modules/logger/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import type { ChatLogStore } from "../src/plugins/chatlog/index.ts";
import { createManiaExchangeClient } from "../src/plugins/maps/index.ts";
import type { MapStore } from "../src/sdk/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

const silentLogger = createLogger({ sink: () => {} });

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await Bun.sleep(15);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe("core command parity, persistence, and security", () => {
  test("supports // shorthand, /rmx filters, //addpack, moderation persistence, server control, records/CPs, PM reply, and SQLite persistence across restarts", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "inv-parity-"));
    const dbPath = join(tmpDir, "parity.sqlite");

    const gbxShort = Buffer.from(
      `GBX\x06\x00\x00\x00<header type="challenge"><ident uid="rmx_short_uid" name="$0f0Short Valley" author="mapper"/><desc envir="Valley" mood="Day" nblaps="1" nbcheckpoints="3" price="500"/><times bronze="35000" silver="30000" gold="26000" authortime="22000"/></header>`
    );
    const gbxPack = Buffer.from(
      `GBX\x06\x00\x00\x00<header type="challenge"><ident uid="pack_uid_1" name="$09fPack Track" author="packer"/><desc envir="Valley" mood="Day" nblaps="1" nbcheckpoints="4" price="500"/><times bronze="45000" silver="40000" gold="36000" authortime="32000"/></header>`
    );

    const mxServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/maps" && url.searchParams.get("random") === "1") {
          if (url.searchParams.get("count") !== "1") {
            return Response.json(
              { status: 400, detail: "A random map request can only have a count of 1." },
              { status: 400 }
            );
          }
          if (url.searchParams.get("lengthmax") === "30000") {
            return Response.json({
              Results: [
                {
                  MapId: 502,
                  MapUid: "rmx_short_uid",
                  GbxMapName: "$0f0Short Valley",
                  Uploader: { Name: "mapper" },
                  Environment: 3,
                  MoodFull: "Day",
                  TitlePack: "TMValley",
                  AwardCount: 5,
                  Length: 22000,
                },
              ],
            });
          }
          return Response.json({
            Results: [
              {
                MapId: 501,
                MapUid: "rmx_long_uid",
                GbxMapName: "Too Long",
                Uploader: { Name: "mapper" },
                Environment: 3,
                MoodFull: "Day",
                TitlePack: "TMValley",
                AwardCount: 2,
                Length: 90000,
              },
            ],
          });
        }
        if (url.pathname === "/api/maps" && url.searchParams.get("mappackid") === "88") {
          return Response.json({
            Results: [
              {
                MapId: 601,
                MapUid: "pack_uid_1",
                GbxMapName: "$09fPack Track",
                Uploader: { Name: "packer" },
                Environment: "Valley",
                MoodFull: "Day",
                TitlePack: "TMValley",
                AwardCount: 3,
                Length: 32000,
              },
            ],
          });
        }
        if (url.pathname === "/api/replays") {
          return Response.json({ More: false, Results: [] });
        }
        if (url.pathname === "/mapgbx/502") {
          return new Response(gbxShort, { status: 200 });
        }
        if (url.pathname === "/mapgbx/601") {
          return new Response(gbxPack, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const mxBase = `http://127.0.0.1:${mxServer.port}`;
    const mxClient = createManiaExchangeClient({ logger: silentLogger, baseUrls: { tm: mxBase, sm: mxBase } });

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_parity",
      initialPlayers: [
        { Login: "admin1", NickName: "$0f0Admin", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 },
        { Login: "guest1", NickName: "$09fGuest", PlayerId: 2, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    const port = await tmServer.start();

    const makeOrchestrator = () =>
      createInvasionOrchestrator(
        {
          databasePath: dbPath,
          superAdmins: ["admin1"],
          servers: [
            {
              id: "srv_parity",
              host: "127.0.0.1",
              port,
              login: "SuperAdmin",
              password: "SuperAdmin",
            },
          ],
        },
        { logger: silentLogger, maniaExchange: mxClient }
      );

    const orch1 = makeOrchestrator();
    try {
      await orch1.start();
      await waitFor(() => orch1.getServer("srv_parity")?.snapshot().onlineCount === 2);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "//rmx short", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "//black admin1", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "//channel leak", true]);
      await waitFor(
        () =>
          tmServer.calls.filter(
            (c) =>
              c.method === "ChatSendServerMessageToLogin" &&
              c.params[1] === "guest1" &&
              String(c.params[0]).includes("Permission denied")
          ).length >= 3
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//rmx short new", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "AddMap" && c.params[0] === "Downloaded/mx_502.Map.Gbx"));
      expect(tmServer.calls.some((c) => c.method === "SaveMatchSettings")).toBe(true);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//addpack 88", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "AddMap" && c.params[0] === "Downloaded/mx_601.Map.Gbx"));

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//black baduser", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "SaveBlackList"));
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//guest vipuser", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "SaveGuestList"));

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//name Invasion Pro", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//ta", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//planets", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//channel secret ops", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "SetServerName" && c.params[0] === "Invasion Pro"));
      await waitFor(() => tmServer.calls.some((c) => c.method === "SetScriptName" && c.params[0] === "TimeAttack.Script.txt"));
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "admin1" &&
            String(c.params[0]).includes("[Admin]") &&
            String(c.params[0]).includes("secret ops")
        )
      );
      expect(
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "guest1" &&
            String(c.params[0]).includes("secret ops")
        )
      ).toBe(false);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/pm guest1 hello buddy", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "guest1" &&
            String(c.params[0]).includes("hello buddy")
        )
      );
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "/r back at you", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "admin1" &&
            String(c.params[0]).includes("back at you")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "/kick admin1", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "guest1" &&
            String(c.params[0]).includes("Cannot call a kick vote")
        )
      );

      tmServer.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "admin1",
            racetime: 25100,
            isendrace: true,
            curracecheckpoints: [8000, 16500, 25100],
          }),
        ],
      ]);
      await waitFor(() =>
        tmServer.calls.some((c) => c.method === "ChatSendServerMessage" && String(c.params[0]).includes("0:25.100"))
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/rank", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/topsums", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/cps 1", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/seccps 1", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/history", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/mapinfo", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "/server", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "admin1" &&
            String(c.params[0]).includes("Local #1 Sectors")
        )
      );

      tmServer.emitCallback("ManiaPlanet.EndMatch", [[{ Login: "admin1", Rank: 1, BestTime: 25100, Score: 1 }], 0]);
      await waitFor(() => (orch1.players.getByLogin("admin1")?.wins ?? 0) === 1);

      orch1.settings.set("srv_parity", "chat", "rateLimitMax", 2);
      orch1.settings.set("srv_parity", "chat", "rateLimitWindowMs", 60000);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "/ping", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "/ping", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "/ping", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "guest1" &&
            String(c.params[0]).includes("rate limit")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "guest1", "persistent chat message", false]);
      await waitFor(() => {
        const clog = orch1.sdk.services.get<ChatLogStore>("chatlog");
        return (clog?.listRecent("srv_parity", 10).some((e) => e.message === "persistent chat message") ?? false);
      });

      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [
        1,
        "admin1",
        "inv:menu:grp:create",
        [{ Name: "group_name", Value: "Moderators" }],
      ]);
      await waitFor(() => orch1.adminGroups.listGroups().some((g) => g.name === "Moderators"));
      const modGroup = orch1.adminGroups.listGroups().find((g) => g.name === "Moderators")!;
      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [
        1,
        "admin1",
        `inv:menu:grp:perm:${modGroup.id}:player.kick`,
        [],
      ]);
      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [
        1,
        "admin1",
        `inv:menu:grp:add:${modGroup.id}`,
        [{ Name: "member_login", Value: "guest1" }],
      ]);
      await waitFor(() => orch1.sdk.hasPermission("srv_parity", "guest1", "player.kick"));

      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [1, "admin1", "inv:menu:modlists", []]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) => c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("ModListsWindow")
        )
      );

      await orch1.stop();

      const orch2 = makeOrchestrator();
      try {
        await orch2.start();
        await waitFor(() => orch2.getServer("srv_parity")?.snapshot().onlineCount === 2);
        const maps2 = orch2.sdk.services.get<MapStore>("maps");
        const chatlog2 = orch2.sdk.services.get<ChatLogStore>("chatlog");
        expect(maps2?.getJukebox("srv_parity").length).toBeGreaterThanOrEqual(1);
        expect(maps2?.getHistory("srv_parity").length).toBeGreaterThanOrEqual(1);
        expect(orch2.players.getByLogin("admin1")?.wins).toBe(1);
        expect(chatlog2?.listRecent("srv_parity", 10).some((e) => e.message === "persistent chat message")).toBe(true);
        expect(orch2.sdk.hasPermission("srv_parity", "guest1", "player.kick")).toBe(true);
      } finally {
        await orch2.stop();
      }
    } finally {
      await orch1.stop();
      await tmServer.stop();
      mxServer.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
