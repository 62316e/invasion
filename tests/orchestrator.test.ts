import { describe, expect, test } from "bun:test";
import { stripFormatting } from "../src/modules/chat/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { createInvasionOrchestrator, loadConfigFromJson } from "../src/orchestrator/index.ts";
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

describe("config loader", () => {
  test("parses valid servers.json and rejects duplicate server ids", () => {
    const valid = loadConfigFromJson(
      JSON.stringify({
        databasePath: "data/invasion.sqlite",
        servers: [
          { id: "s1", host: "127.0.0.1", port: 5000, login: "SuperAdmin", password: "pw" },
          { id: "s2", host: "127.0.0.1", port: 5001, login: "SuperAdmin", password: "pw" },
        ],
      })
    );
    expect(valid.servers).toHaveLength(2);

    expect(() =>
      loadConfigFromJson(
        JSON.stringify({
          databasePath: "data/invasion.sqlite",
          servers: [
            { id: "dup", host: "127.0.0.1", port: 5000, login: "SuperAdmin", password: "pw" },
            { id: "dup", host: "127.0.0.1", port: 5001, login: "SuperAdmin", password: "pw" },
          ],
        })
      )
    ).toThrow("Duplicate server id: dup");
  });
});

describe("multi-server orchestrator", () => {
  test("handles player lifecycle, chat commands, and DB persistence end-to-end", async () => {
    const server = new MockDedicatedServer({
      serverLogin: "tm_main",
      serverName: "Main TM Server",
      initialPlayers: [
        { Login: "pilot1", NickName: "$0f0PilotOne", PlayerId: 10, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    const port = await server.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: [
          {
            id: "main",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
            reconnectDelayMs: 30,
          },
        ],
      },
      { logger: silentLogger }
    );

    try {
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("main")?.snapshot().onlineCount === 1);

      server.emitCallback("ManiaPlanet.PlayerConnect", ["pilot2", false]);
      await waitFor(() => orchestrator.players.getOnline("main").length === 2);

      server.emitCallback("ManiaPlanet.PlayerChat", [10, "pilot1", "/ping", true]);
      server.emitCallback("ManiaPlanet.PlayerChat", [10, "pilot1", "/players", true]);
      server.emitCallback("ManiaPlanet.PlayerChat", [10, "pilot1", "/servers", true]);

      await waitFor(
        () => server.calls.filter((c) => c.method === "ChatSendServerMessageToLogin").length >= 3
      );

      const sent = server.calls
        .filter((c) => c.method === "ChatSendServerMessageToLogin")
        .map((c) => stripFormatting(String(c.params[0])));

      expect(sent.some((m) => m.includes("pong (main"))).toBe(true);
      expect(sent.some((m) => m.includes("Online (2): PilotOne, pilot2"))).toBe(true);
      expect(sent.some((m) => m.includes("Servers (1): main[connected:2]"))).toBe(true);

      server.emitCallback("ManiaPlanet.PlayerDisconnect", ["pilot2", ""]);
      await waitFor(() => orchestrator.players.getOnline("main").length === 1);

      expect(orchestrator.players.getByLogin("pilot1")?.nickname).toBe("$0f0PilotOne");
      expect(orchestrator.players.getByLogin("pilot2")).not.toBeNull();
    } finally {
      await orchestrator.stop();
      await server.stop();
    }
  });

  test("handles host player with playerId 0 on in-game listen servers", async () => {
    const server = new MockDedicatedServer({
      serverLogin: "host_login",
      serverName: "Invasion Listen Server",
      initialPlayers: [
        { Login: "host_login", NickName: "$fffHostPlayer", PlayerId: 0, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    server.onMethod("GetSystemInfo", () => ({
      PublishedIp: "127.0.0.1",
      Port: 2351,
      P2PPort: 0,
      TitleId: "TMValley@nadeo",
      ServerLogin: "host_login",
      ServerPlayerId: 0,
      IsServer: true,
      IsDedicated: false,
    }));
    const port = await server.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: [
          {
            id: "listen",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
            reconnectDelayMs: 30,
          },
        ],
      },
      { logger: silentLogger }
    );

    try {
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("listen")?.snapshot().onlineCount === 1);

      server.emitCallback("ManiaPlanet.PlayerChat", [0, "host_login", "/ping", true]);
      await waitFor(
        () => server.calls.filter((c) => c.method === "ChatSendServerMessageToLogin").length >= 1
      );

      const reply = stripFormatting(
        String(server.calls.find((c) => c.method === "ChatSendServerMessageToLogin")?.params[0] ?? "")
      );
      expect(reply).toContain("pong (listen");
    } finally {
      await orchestrator.stop();
      await server.stop();
    }
  });

  test("manages 30 concurrent dedicated servers in a single orchestrator process", async () => {
    const serverCount = 30;
    const mockServers: MockDedicatedServer[] = [];
    const serverConfigs = [];

    for (let i = 0; i < serverCount; i++) {
      const id = `srv_${String(i + 1).padStart(2, "0")}`;
      const mock = new MockDedicatedServer({
        serverLogin: id,
        serverName: `Server ${i + 1}`,
        initialPlayers: [
          { Login: `player_${i + 1}`, NickName: `Player ${i + 1}`, PlayerId: i + 1, TeamId: -1, SpectatorStatus: 0 },
        ],
      });
      const port = await mock.start();
      mockServers.push(mock);
      serverConfigs.push({
        id,
        host: "127.0.0.1",
        port,
        login: "SuperAdmin",
        password: "SuperAdmin",
        reconnectDelayMs: 50,
      });
    }

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: serverConfigs,
      },
      { logger: silentLogger }
    );

    try {
      await orchestrator.start();
      await waitFor(() =>
        orchestrator.getSnapshots().every((snap) => snap.state === "connected" && snap.onlineCount === 1)
      );

      expect(orchestrator.getSnapshots()).toHaveLength(30);

      mockServers[14]?.emitCallback("ManiaPlanet.PlayerChat", [15, "player_15", "/servers", true]);
      await waitFor(
        () => (mockServers[14]?.calls.filter((c) => c.method === "ChatSendServerMessageToLogin").length ?? 0) >= 1
      );

      const reply = stripFormatting(
        String(mockServers[14]?.calls.find((c) => c.method === "ChatSendServerMessageToLogin")?.params[0] ?? "")
      );
      expect(reply).toContain("Servers (30):");
      expect(reply).toContain("srv_01[connected:1]");
      expect(reply).toContain("srv_30[connected:1]");
    } finally {
      await orchestrator.stop();
      await Promise.all(mockServers.map((s) => s.stop()));
    }
  });
});
