import { describe, expect, test } from "bun:test";
import { createLogger } from "../src/modules/logger/index.ts";
import { createManiaLinkEngine } from "../src/modules/manialink/index.ts";
import { createMatchStateMachine } from "../src/modules/match-state/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createThemeProvider } from "../src/modules/theme/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { createDonationStore } from "../src/plugins/donations/index.ts";
import { renderServerInfoWidget } from "../src/plugins/server-info/index.ts";
import type { DonationStore } from "../src/sdk/index.ts";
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

describe("donations module and server info / podium widgets", () => {
  test("tracks donation bills in SQLite and aggregates top donators", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const store = createDonationStore(db);
      store.createPendingBill({
        serverId: "s1",
        playerLogin: "alice",
        destinationLogin: "srv",
        amount: 250,
        billId: 10,
      });
      store.createPendingBill({
        serverId: "s1",
        playerLogin: "bob",
        destinationLogin: "srv",
        amount: 500,
        billId: 11,
      });
      store.createPendingBill({
        serverId: "s1",
        playerLogin: "alice",
        destinationLogin: "srv",
        amount: 100,
        billId: 12,
      });

      expect(store.resolveBill("s1", 10, "paid")?.status).toBe("paid");
      expect(store.resolveBill("s1", 11, "refused")?.status).toBe("refused");
      expect(store.resolveBill("s1", 12, "paid")?.status).toBe("paid");

      const top = store.getTopDonators("s1", 10);
      expect(top).toHaveLength(1);
      expect(top[0]?.playerLogin).toBe("alice");
      expect(top[0]?.totalAmount).toBe(350);
      expect(store.getPlayerTotal("s1", "alice")).toBe(350);
      expect(store.getPlayerTotal("s1", "bob")).toBe(0);
    } finally {
      db.close();
    }
  });

  test("renders server info + live clock widget and podium ranking panels", () => {
    const resolvedTheme = createThemeProvider().resolve();
    const ml = createManiaLinkEngine();

    const serverInfoXml = ml.renderPage({
      id: "inv_widget_server_info",
      node: renderServerInfoWidget({
        serverName: "Invasion",
        playerCount: 5,
        maxPlayers: 32,
        spectatorCount: 1,
        maxSpectators: 16,
        initialClock: "17:05:00",
        placement: {
          posX: -158,
          posY: 88,
          width: 46,
          height: 11.5,
          moveMode: false,
          savePositionAction: "inv:hud:save:server_info",
          theme: resolvedTheme,
          assetsBaseUrl: "http://127.0.0.1:8080/assets",
        },
      }),
    });
    expect(serverInfoXml).toContain("CurrentLocalDateText");
    expect(serverInfoXml).toContain("inv_clock");
    expect(serverInfoXml).toContain("http://127.0.0.1:8080/assets/icons/clock.png");
    expect(serverInfoXml).toContain("http://127.0.0.1:8080/assets/icons/server.png");
  });

  test("match state machine enforces deterministic lifecycle transitions", () => {
    const fsm = createMatchStateMachine("disconnected");
    const history: string[] = [];
    fsm.onTransition((tr) => history.push(`${tr.from}->${tr.to}:${tr.event}`));

    expect(fsm.phase).toBe("disconnected");
    expect(fsm.dispatch("end_match").changed).toBe(false);
    expect(fsm.dispatch("server_synced")).toEqual({
      from: "disconnected",
      to: "race",
      event: "server_synced",
      changed: true,
    });
    expect(fsm.isActiveIn(["race"])).toBe(true);
    expect(fsm.isActiveIn(["podium"])).toBe(false);

    expect(fsm.dispatch("end_match")).toEqual({
      from: "race",
      to: "podium",
      event: "end_match",
      changed: true,
    });
    expect(fsm.dispatch("podium_start").changed).toBe(false);
    expect(fsm.dispatch("end_map").changed).toBe(false);

    expect(fsm.dispatch("begin_map")).toEqual({
      from: "podium",
      to: "race",
      event: "begin_map",
      changed: true,
    });
    expect(fsm.dispatch("disconnected")).toEqual({
      from: "race",
      to: "disconnected",
      event: "disconnected",
      changed: true,
    });
    expect(history).toEqual([
      "disconnected->race:server_synced",
      "race->podium:end_match",
      "podium->race:begin_map",
      "race->disconnected:disconnected",
    ]);
  });

  test("swaps to podium panels on EndMatch (skip/timer end), restores race HUD on BeginMap, and handles donate, pm, admin groups, autotime", async () => {
    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_podium",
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
        statusHttp: { enabled: true, host: "127.0.0.1", port: 0 },
        servers: [
          {
            id: "srv_podium",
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
      await waitFor(() => orchestrator.getServer("srv_podium")?.snapshot().onlineCount === 2);

      expect(
        tmServer.calls.some(
          (c) =>
            c.method === "TriggerModeScriptEventArray" &&
            c.params[0] === "Trackmania.UI.SetProperties" &&
            String(Array.isArray(c.params[1]) ? c.params[1][0] : "").includes(`<map_info visible="false"`)
        )
      ).toBe(true);

      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" &&
            String(c.params[1]).includes(`layer="scorestable"`) &&
            String(c.params[1]).includes("inv_scorestable_now_playing") &&
            String(c.params[1]).includes("inv_scorestable_next_map") &&
            String(c.params[1]).includes(`pos="-76 70" z-index="20"`) &&
            String(c.params[1]).includes(`pos="4 70" z-index="20"`)
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/donate 250", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "SendBill"));

      const donationsSvc = orchestrator.sdk.services.get<DonationStore>("donations");
      tmServer.emitCallback("ManiaPlanet.BillUpdated", [101, 4, "Paid", 999]);
      await waitFor(() => donationsSvc?.getPlayerTotal("srv_podium", "alice") === 250);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/pm bob hi there", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "bob" &&
            String(c.params[0]).includes("hi there")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [2, "bob", "/admin group create Hackers", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            c.params[1] === "bob" &&
            String(c.params[0]).includes("Permission denied")
        )
      );
      expect(orchestrator.adminGroups.listGroups().some((g) => g.name === "Hackers")).toBe(false);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/admin group create Owners", true]);
      await waitFor(() => orchestrator.adminGroups.listGroups().some((g) => g.name === "Owners"));
      expect(orchestrator.adminGroups.hasPermission("srv_podium", "alice", "*")).toBe(true);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/admin mute bob", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "Ignore" && c.params[0] === "bob"));

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/admin forcespec bob", true]);
      await waitFor(() => tmServer.calls.some((c) => c.method === "ForceSpectator" && c.params[0] === "bob"));

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/admin autotime on 10 120 600", true]);
      await waitFor(() => orchestrator.settings.get<boolean>("srv_podium", "autotime", "enabled", false) === true);

      const callsBeforeEndMatch = tmServer.calls.length;
      tmServer.emitCallback("ManiaPlanet.EndMatch", [[], 0]);
      await waitFor(() => orchestrator.getServer("srv_podium")?.snapshot().phase === "podium");
      await waitFor(() =>
        tmServer.calls
          .slice(callsBeforeEndMatch)
          .some(
            (c) =>
              c.method === "SendDisplayManialinkPageToLogin" &&
              String(c.params[1]).includes("inv_podium_ranks") &&
              String(c.params[1]).includes("inv_podium_playtime") &&
              String(c.params[1]).includes("inv_podium_donators") &&
              String(c.params[1]).includes("inv_podium_karma")
          )
      );
      await waitFor(() =>
        tmServer.calls
          .slice(callsBeforeEndMatch)
          .some(
            (c) =>
              c.method === "SendDisplayManialinkPageToLogin" &&
              String(c.params[1]).includes(`<manialink id="inv_widget_local_records"></manialink>`) &&
              String(c.params[1]).includes(`<manialink id="inv_widget_personal_best"></manialink>`)
          )
      );

      tmServer.emitCallback("ManiaPlanet.EndMap", [{ UId: "mock_map_uid_001" }]);
      expect(orchestrator.getServer("srv_podium")?.snapshot().phase).toBe("podium");

      const callsBeforeBeginMap = tmServer.calls.length;
      tmServer.emitCallback("ManiaPlanet.BeginMap", [
        {
          UId: "mock_map_uid_002",
          Name: "Next Track",
          FileName: "NextTrack.Map.Gbx",
          Author: "tester",
          Environnement: "Valley",
          Mood: "Day",
          BronzeTime: 40000,
          SilverTime: 35000,
          GoldTime: 32000,
          AuthorTime: 25000,
          LapRace: false,
          NbLaps: 1,
          NbCheckpoints: 5,
        },
      ]);
      await waitFor(() =>
        tmServer.calls
          .slice(callsBeforeBeginMap)
          .some(
            (c) =>
              c.method === "SetModeScriptSettings" &&
              typeof c.params[0] === "object" &&
              c.params[0] !== null &&
              (c.params[0] as Record<string, unknown>).S_TimeLimit === 250
          )
      );
      await waitFor(() =>
        tmServer.calls
          .slice(callsBeforeBeginMap)
          .some(
            (c) =>
              c.method === "SendDisplayManialinkPageToLogin" &&
              String(c.params[1]).includes("inv_widget_local_records")
          )
      );
      await waitFor(() =>
        tmServer.calls
          .slice(callsBeforeBeginMap)
          .some(
            (c) =>
              c.method === "SendDisplayManialinkPageToLogin" &&
              String(c.params[1]).includes(`<manialink id="inv_podium_ranks"></manialink>`)
          )
      );
      expect(orchestrator.getServer("srv_podium")?.snapshot().phase).toBe("race");
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
    }
  });
});
