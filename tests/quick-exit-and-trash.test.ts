import { describe, expect, test } from "bun:test";
import { PERMISSIONS } from "../src/modules/admin-groups/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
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

describe("quick-exit plugin and admin trash buttons", () => {
  test("/rq kicks, /afk forces spectator, and admin panel trash / trash+skip erase the current map", async () => {
    const server = new MockDedicatedServer({
      serverLogin: "tm_qe",
      initialPlayers: [
        { Login: "admin1", NickName: "$0f0Admin", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 },
        { Login: "racer", NickName: "$f00Racer", PlayerId: 2, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    const port = await server.start();
    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: [{ id: "main", host: "127.0.0.1", port, login: "SuperAdmin", password: "SuperAdmin", reconnectDelayMs: 30 }],
      },
      { logger: silentLogger }
    );
    orchestrator.adminGroups.createGroup("Admins", "global");
    orchestrator.adminGroups.grantPermission("Admins", PERMISSIONS.MAP_REMOVE, "global");
    orchestrator.adminGroups.grantPermission("Admins", PERMISSIONS.MAP_SKIP, "global");
    orchestrator.adminGroups.addMember("Admins", "admin1", "global");

    try {
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("main")?.snapshot().onlineCount === 2);

      server.emitCallback("ManiaPlanet.PlayerChat", [2, "racer", "/afk brb coffee", true]);
      await waitFor(() => server.calls.some((c) => c.method === "ForceSpectator" && c.params[0] === "racer"));
      expect(server.calls.find((c) => c.method === "ForceSpectator")?.params[1]).toBe(3);

      server.emitCallback("ManiaPlanet.PlayerChat", [2, "racer", "/rq", true]);
      await waitFor(() => server.calls.some((c) => c.method === "Kick" && c.params[0] === "racer"));
      expect(server.calls.find((c) => c.method === "Kick")?.params[1]).toBe("thanks for playing");

      server.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [2, "racer", "inv:menu:act:trash", []]);
      await Bun.sleep(150);
      expect(server.calls.some((c) => c.method === "RemoveMap")).toBe(false);

      server.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [1, "admin1", "inv:menu:act:trash", []]);
      await waitFor(() => server.calls.some((c) => c.method === "RemoveMap"));
      expect(server.calls.some((c) => c.method === "NextMap")).toBe(false);

      server.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [1, "admin1", "inv:menu:act:trashskip", []]);
      await waitFor(() => server.calls.some((c) => c.method === "NextMap"));
      expect(server.calls.filter((c) => c.method === "RemoveMap").length).toBe(2);

      server.emitCallback("ManiaPlanet.PlayerChat", [1, "admin1", "//ts", true]);
      await waitFor(() => server.calls.filter((c) => c.method === "NextMap").length === 2);
      expect(server.calls.filter((c) => c.method === "RemoveMap").length).toBe(3);
    } finally {
      await orchestrator.stop();
      await server.stop();
    }
  });
});
