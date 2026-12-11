import { describe, expect, test } from "bun:test";
import { stripFormatting } from "../src/modules/chat/index.ts";
import { xmlRpcCodec } from "../src/modules/gbx-rpc/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import {
  createDedimaniaClient,
  createDedimaniaWrStore,
  parseDedimaniaStatsHtml,
} from "../src/plugins/dedimania/index.ts";
import type { DedimaniaRecord } from "../src/sdk/index.ts";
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

describe("dedimania module", () => {
  test("opens session, fetches records, tracks local runs, submits times, and trips circuit breaker on outage", async () => {
    const dediServer = new MockDedimaniaServer();
    dediServer.seedRecords("map_uid_1", [
      { Login: "pro1", NickName: "$f00Pro1", Best: 30000, Rank: 1, MaxRank: 30, Checks: "10000,20000,30000" },
    ]);
    const url = dediServer.start();

    try {
      const client = createDedimaniaClient({
        config: { enabled: true, login: "tm_srv", code: "secret_code", url },
        codec: xmlRpcCodec,
        logger: silentLogger,
        maxRetries: 0,
        circuitCooldownMs: 5000,
      });

      const session = await client.openSession({
        serverVersion: "3.3.0",
        serverBuild: "2020-01-01",
        packmask: "Stadium",
        path: "World|France",
      });
      expect(session?.sessionId).toBe("dedi_session_001");
      expect(client.isOpen).toBe(true);

      const records = await client.fetchMapRecords({
        map: {
          uid: "map_uid_1",
          name: "Track 1",
          environment: "Stadium",
          author: "author",
          nbCheckpoints: 3,
          nbLaps: 1,
          authorTime: 32000,
        },
        gameMode: "TA",
        server: {
          srvName: "Test",
          comment: "",
          isPrivate: false,
          numPlayers: 1,
          maxPlayers: 32,
          numSpecs: 0,
          maxSpecs: 32,
        },
        players: [{ login: "alice", isSpec: false }],
      });

      expect(records).toHaveLength(1);
      expect(records[0]?.login).toBe("pro1");

      const live = client.recordLocalRun({
        login: "alice",
        nickName: "Alice",
        time: 29500,
        checkpoints: [9500, 19500, 29500],
      });
      expect(live?.rank).toBe(1);

      const submitted = await client.submitTimes({
        map: {
          uid: "map_uid_1",
          name: "Track 1",
          environment: "Stadium",
          author: "author",
          nbCheckpoints: 3,
          nbLaps: 1,
          authorTime: 32000,
        },
        gameMode: "TA",
        times: [{ login: "alice", best: 29500, checkpoints: [9500, 19500, 29500] }],
        vReplay: new Uint8Array([71, 66, 88, 1]),
      });

      expect(submitted.submitted).toBe(true);
      expect(submitted.records[0]?.login).toBe("alice");

      const localShortMapRecords = await client.fetchMapRecords({
        map: {
          uid: "local_short_uid",
          name: "drift",
          environment: "Valley",
          author: "local_author",
          nbCheckpoints: 2,
          nbLaps: 1,
          authorTime: 4884,
        },
        gameMode: "TA",
        server: {
          srvName: "Test",
          comment: "",
          isPrivate: false,
          numPlayers: 1,
          maxPlayers: 32,
          numSpecs: 0,
          maxSpecs: 32,
        },
        players: [{ login: "alice", isSpec: false }],
      });
      expect(localShortMapRecords).toEqual([]);
      expect(client.getCachedRecords()).toEqual([]);

      dediServer.failMode = true;
      await client.checkSession();
      await client.openSession({ serverVersion: "3.3.0", serverBuild: "2020", packmask: "Stadium", path: "World" });
      await client.openSession({ serverVersion: "3.3.0", serverBuild: "2020", packmask: "Stadium", path: "World" });
      expect(client.circuitOpen).toBe(true);
    } finally {
      dediServer.stop();
    }
  });

  test("orchestrator wires Dedimania session, /dedirecs, finish capture, and EndMap submission", async () => {
    const dediServer = new MockDedimaniaServer();
    dediServer.seedRecords("mock_map_uid_001", [
      { Login: "wr_holder", NickName: "WR", Best: 34000, Rank: 1, MaxRank: 30, Checks: "11000,22000,34000" },
    ]);
    const dediUrl = dediServer.start();

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_dedi",
      initialPlayers: [{ Login: "alice", NickName: "Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: [
          {
            id: "dedi_srv",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
            dedimania: {
              enabled: true,
              login: "tm_dedi",
              code: "dedi_code",
              url: dediUrl,
            },
          },
        ],
      },
      { logger: silentLogger }
    );

    try {
      const dediSvc = orchestrator.sdk.services.get<{
        getCachedRecords(serverId: string): readonly DedimaniaRecord[];
      }>("dedimania");
      await orchestrator.start();
      await waitFor(() => (dediSvc?.getCachedRecords("dedi_srv").length ?? 0) === 1);

      tmServer.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "alice",
            racetime: 31000,
            isendrace: true,
            curracecheckpoints: [10000, 20000, 31000],
          }),
        ],
      ]);

      await waitFor(() => dediSvc?.getCachedRecords("dedi_srv")[0]?.login === "alice");
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessage" &&
            stripFormatting(String(c.params[0])).includes("claimed #1 Dedimania record: 0:31.000")
        )
      );

      tmServer.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "alice",
            racetime: 30500,
            isendrace: true,
            curracecheckpoints: [9800, 19700, 30500],
          }),
        ],
      ]);

      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessage" &&
            stripFormatting(String(c.params[0])).includes("improved #1 Dedimania record: 0:30.500 (-0.500)")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/dedirecs", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            stripFormatting(String(c.params[0])).includes("Dedimania:")
        )
      );

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/deditop", true]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "ChatSendServerMessageToLogin" &&
            stripFormatting(String(c.params[0])).includes("Server Dedi #1 Leaders:") &&
            stripFormatting(String(c.params[0])).includes("1 WR")
        )
      );

      tmServer.emitCallback("ManiaPlanet.EndMap", [{ UId: "mock_map_uid_001", Name: "$fffTest Track" }]);
      await waitFor(() => dediServer.calls.some((c) => c.method === "dedimania.SetChallengeTimes"));
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
      dediServer.stop();
    }
  });

  test("tracks Dedi #1 leaders in SQLite and parses Dedimania web stats HTML", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const wrStore = createDedimaniaWrStore(db);
      wrStore.recordWr("m1", "alice", "Alice", 28000);
      wrStore.recordWr("m2", "alice", "Alice", 31000);
      wrStore.recordWr("m3", "bob", "Bob", 25000);
      const top = wrStore.getTopHolders(["m1", "m2", "m3"], 5);
      expect(top[0]?.login).toBe("alice");
      expect(top[0]?.count).toBe(2);
      expect(wrStore.getPlayerWrCount("bob", ["m1", "m2", "m3"])).toBe(1);
    } finally {
      db.close();
    }

    const html = `<table>
      <tr class="tabl1"><td><a href="?do=stat&Uid=uid_alpha_1234567890">Map A</a></td><td class="c">1</td><td>0:28.000</td></tr>
      <tr class="tabl2"><td>Map B</td><td class="c">3</td><td>0:31.000</td></tr>
      <tr class="tabl1"><td>Map C</td><td class="c">9</td><td>0:45.000</td></tr>
      <tr class="tabl2"><td>Map D</td><td class="c">15</td><td>0:50.000</td></tr>
    </table>`;
    const parsed = parseDedimaniaStatsHtml("alice", html);
    expect(parsed).toEqual({
      login: "alice",
      totalRecords: 4,
      wrCount: 1,
      top3Count: 2,
      top10Count: 3,
      mapUids: ["uid_alpha_1234567890"],
    });
  });

  test("serializes concurrent Dedimania requests strictly 1-at-a-time in FIFO order", async () => {
    const dediServer = new MockDedimaniaServer();
    dediServer.seedRecords("map_restart_1", [
      { Login: "pro1", NickName: "Pro1", Best: 30000, Rank: 1, MaxRank: 30, Checks: "10000,20000,30000" },
    ]);
    const url = dediServer.start();

    try {
      const client = createDedimaniaClient({
        config: { enabled: true, login: "tm_fifo", code: "secret", url },
        codec: xmlRpcCodec,
        logger: silentLogger,
        maxRetries: 0,
        minRequestSpacingMs: 35,
      });

      const [s1, s2] = await Promise.all([
        client.openSession({ serverVersion: "3.3.0", serverBuild: "2020-01-01", packmask: "Valley", path: "World" }),
        client.openSession({ serverVersion: "3.3.0", serverBuild: "2020-01-01", packmask: "Valley", path: "World" }),
      ]);
      expect(s1?.sessionId).toBe("dedi_session_001");
      expect(s2?.sessionId).toBe("dedi_session_001");
      expect(dediServer.calls.filter((c) => c.method === "dedimania.OpenSession")).toHaveLength(1);

      const mapPayload = {
        uid: "map_restart_1",
        name: "Restart Track",
        environment: "Valley",
        author: "author",
        nbCheckpoints: 3,
        nbLaps: 1,
        authorTime: 32000,
      };
      const srvPayload = {
        srvName: "Test",
        comment: "",
        isPrivate: false,
        numPlayers: 1,
        maxPlayers: 32,
        numSpecs: 0,
        maxSpecs: 32,
      };

      await client.fetchMapRecords({
        map: mapPayload,
        gameMode: "TA",
        server: srvPayload,
        players: [{ login: "alice", isSpec: false }],
      });

      const startMs = Date.now();
      const [submitRes, refetchRes] = await Promise.all([
        client.submitTimes({
          map: mapPayload,
          gameMode: "TA",
          times: [{ login: "alice", best: 29100, checkpoints: [9000, 19000, 29100] }],
          vReplay: new Uint8Array([71, 66, 88, 1]),
        }),
        client.fetchMapRecords({
          map: mapPayload,
          gameMode: "TA",
          server: srvPayload,
          players: [{ login: "alice", isSpec: false }],
        }),
      ]);
      const elapsedMs = Date.now() - startMs;

      expect(submitRes.submitted).toBe(true);
      expect(refetchRes[0]?.login).toBe("alice");
      expect(refetchRes[0]?.best).toBe(29100);
      expect(elapsedMs).toBeGreaterThanOrEqual(30);

      const tailMethods = dediServer.calls
        .map((c) => c.method)
        .filter((m) => m !== "dedimania.WarningsAndTTR2")
        .slice(-2);
      expect(tailMethods).toEqual(["dedimania.SetChallengeTimes", "dedimania.GetChallengeRecords"]);
    } finally {
      dediServer.stop();
    }
  });

  test("does not retry SetChallengeTimes when Dedimania closes the socket without response", async () => {
    let setTimesAttempts = 0;
    const rawServer = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, chunk) {
          const text = Buffer.from(chunk).toString("utf8");
          if (text.includes("POST")) {
            setTimesAttempts++;
            if (setTimesAttempts === 1) {
              const body = xmlRpcCodec.encodeMethodResponse([
                [{ SessionId: "sid_drop_test", MaxRank: 15 }],
                [{ methods: [] }],
              ]);
              socket.write(
                `HTTP/1.1 200 OK\r\nContent-Type: text/xml\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
              );
              socket.end();
              return;
            }
            socket.end();
          }
        },
      },
    });
    const db = openSqliteDatabase(":memory:");
    try {
      const client = createDedimaniaClient({
        serverId: "drop_srv",
        db,
        config: { enabled: true, login: "tm_drop", code: "secret", url: `http://127.0.0.1:${rawServer.port}/Dedimania` },
        codec: xmlRpcCodec,
        logger: silentLogger,
        maxRetries: 3,
        minRequestSpacingMs: 0,
      });

      const session = await client.openSession({
        serverVersion: "3.3.0",
        serverBuild: "2020-01-01",
        packmask: "Valley",
        path: "World",
      });
      expect(session?.sessionId).toBe("sid_drop_test");

      client.stagePendingTimes({
        map: {
          uid: "big_replay_map",
          name: "Long Map",
          environment: "Valley",
          author: "author",
          nbCheckpoints: 10,
          nbLaps: 1,
          authorTime: 60000,
        },
        gameMode: "TA",
        times: [{ login: "alice", best: 55000, checkpoints: [10000, 55000] }],
        vReplay: new Uint8Array(1024),
      });
      expect(client.getPendingCount()).toBe(1);

      const flushed = await client.flushPending("big_replay_map");
      expect(flushed).toBe(0);
      expect(setTimesAttempts).toBe(2);
      expect(client.getPendingCount()).toBe(0);
    } finally {
      rawServer.stop(true);
      db.close();
    }
  });
});
