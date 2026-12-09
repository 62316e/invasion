import { describe, expect, test } from "bun:test";
import { createAdminGroupStore, PERMISSIONS } from "../src/modules/admin-groups/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { createLocalRecordStore } from "../src/plugins/local-records/index.ts";
import { createMapStore } from "../src/plugins/maps/index.ts";
import { createVoteManager } from "../src/plugins/votes/index.ts";
import { formatRaceTime, formatTimeDelta, type LocalRecordStore, type MapStore } from "../src/sdk/index.ts";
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

describe("admin-groups module", () => {
  test("manages global and per-server permissions with wildcard support", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const store = createAdminGroupStore(db);
      store.createGroup("MasterAdmin", "global");
      store.grantPermission("MasterAdmin", PERMISSIONS.ALL, "global");
      store.addMember("MasterAdmin", "boss", "global");

      store.createGroup("Mod", "srv1");
      store.grantPermission("Mod", PERMISSIONS.MAP_SKIP, "srv1");
      store.addMember("Mod", "alice", "srv1");

      expect(store.hasPermission("srv1", "boss", PERMISSIONS.PLAYER_BAN)).toBe(true);
      expect(store.hasPermission("srv2", "boss", PERMISSIONS.MAP_SKIP)).toBe(true);
      expect(store.hasPermission("srv1", "alice", PERMISSIONS.MAP_SKIP)).toBe(true);
      expect(store.hasPermission("srv2", "alice", PERMISSIONS.MAP_SKIP)).toBe(false);
      expect(store.hasPermission("srv1", "alice", PERMISSIONS.PLAYER_BAN)).toBe(false);

      expect(store.deleteGroup("Mod", "srv1")).toBe(true);
      expect(store.hasPermission("srv1", "alice", PERMISSIONS.MAP_SKIP)).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe("maps module", () => {
  test("upserts maps, manages per-server pool and jukebox, and parses GBX XML header", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const store = createMapStore(db);
      store.upsertMaps([
        {
          uid: "uid_1",
          name: "$0afFast Track",
          nameStripped: "Fast Track",
          fileName: "FastTrack.Map.Gbx",
          author: "mapper1",
          environment: "Stadium",
          mood: "Day",
          bronzeTime: 40000,
          silverTime: 35000,
          goldTime: 32000,
          authorTime: 30000,
          lapRace: false,
          nbLaps: 1,
          nbCheckpoints: 5,
        },
      ]);

      store.syncServerPool("srv1", ["uid_1"]);
      expect(store.getServerPool("srv1")).toHaveLength(1);
      expect(store.search("fast")[0]?.uid).toBe("uid_1");

      expect(
        store.enqueueJukebox("srv1", {
          mapUid: "uid_1",
          fileName: "FastTrack.Map.Gbx",
          mapName: "$0afFast Track",
          requestedBy: "alice",
        })
      ).toBe(true);
      expect(
        store.enqueueJukebox("srv1", {
          mapUid: "uid_1",
          fileName: "FastTrack.Map.Gbx",
          mapName: "$0afFast Track",
          requestedBy: "bob",
        })
      ).toBe(false);
      expect(store.dequeueJukebox("srv1")?.requestedBy).toBe("alice");

      const fakeGbx = Buffer.from(
        `GBX\x06\x00\x00\x00<header type="challenge"><ident uid="gbx_uid_9" name="Demo" author="auth"/><desc envir="Valley" mood="Sunset" nblaps="3" nbcheckpoints="12" price="2500"/><times bronze="50000" silver="45000" gold="40000" authortime="38000"/></header>`
      );
      const parsed = store.parseGbxHeader(fakeGbx);
      expect(parsed?.uid).toBe("gbx_uid_9");
      expect(parsed?.nbLaps).toBe(3);
      expect(parsed?.nbCheckpoints).toBe(12);
      expect(parsed?.validated).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe("local-records module", () => {
  test("submits, ranks with window functions, computes server rankings, and formats times", () => {
    expect(formatRaceTime(65123)).toBe("1:05.123");
    expect(formatTimeDelta(-1234)).toBe("-1.234");

    const db = openSqliteDatabase(":memory:");
    try {
      const store = createLocalRecordStore(db);

      const r1 = store.submit({ mapUid: "m1", playerLogin: "alice", nbLaps: 0, score: 35000, checkpoints: [15000, 35000] });
      expect(r1.outcome).toBe("new");
      expect(r1.record.rank).toBe(1);

      const r2 = store.submit({ mapUid: "m1", playerLogin: "bob", nbLaps: 0, score: 33000, checkpoints: [14000, 33000] });
      expect(r2.outcome).toBe("new");
      expect(r2.record.rank).toBe(1);

      const r3 = store.submit({ mapUid: "m1", playerLogin: "alice", nbLaps: 0, score: 32000, checkpoints: [13000, 32000] });
      expect(r3.outcome).toBe("improved");
      expect(r3.record.rank).toBe(1);
      expect(r3.previousScore).toBe(35000);
      expect(r3.record.nbFinish).toBe(2);

      const r4 = store.submit({ mapUid: "m1", playerLogin: "alice", nbLaps: 0, score: 38000, checkpoints: [16000, 38000] });
      expect(r4.outcome).toBe("worse");
      expect(r4.record.score).toBe(32000);
      expect(r4.record.nbFinish).toBe(3);

      store.submit({ mapUid: "m2", playerLogin: "alice", nbLaps: 0, score: 25000, checkpoints: [10000, 25000] });

      const rankings = store.getServerRankings(
        new Map([
          ["m1", 0],
          ["m2", 0],
        ])
      );
      expect(rankings[0]?.playerLogin).toBe("alice");
      expect(rankings[0]?.rank).toBe(1);
      expect(rankings[1]?.playerLogin).toBe("bob");
      expect(store.getPlayerRecordCount("alice")).toBe(2);
    } finally {
      db.close();
    }
  });
});

describe("votes module", () => {
  test("passes when ratio reached and fails early when impossible to pass", () => {
    const votes = createVoteManager();
    const start = votes.startVote({
      serverId: "srv1",
      kind: "skip",
      label: "skip map",
      startedBy: "p1",
      eligibleVoters: 3,
      ratio: 0.6,
    });
    expect(start.started).toBe(true);
    expect(start.resolution).toBeUndefined();

    const second = votes.castVote("srv1", "p2", "yes", 3);
    expect(second.resolution).toBe("passed");
    expect(votes.getActiveVote("srv1")).toBeNull();

    votes.startVote({
      serverId: "srv1",
      kind: "restart",
      label: "restart map",
      startedBy: "p1",
      eligibleVoters: 3,
      ratio: 0.6,
    });
    const no1 = votes.castVote("srv1", "p2", "no", 3);
    expect(no1.resolution).toBeUndefined();
    const no2 = votes.castVote("srv1", "p3", "no", 3);
    expect(no2.resolution).toBe("failed");
  });
});

describe("phase 2 orchestrator integration", () => {
  test("drives finish events, local records, jukebox on EndMap, votes, and admin permissions", async () => {
    const server = new MockDedicatedServer({
      serverLogin: "tm_p2",
      initialPlayers: [
        { Login: "alice", NickName: "$0f0Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 },
        { Login: "bob", NickName: "$f00Bob", PlayerId: 2, TeamId: -1, SpectatorStatus: 0 },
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

    orchestrator.adminGroups.createGroup("Admins", "global");
    orchestrator.adminGroups.grantPermission("Admins", PERMISSIONS.MAP_SKIP, "global");
    orchestrator.adminGroups.addMember("Admins", "alice", "global");

    try {
      const mapsSvc = orchestrator.sdk.services.get<MapStore>("maps");
      const localRecsSvc = orchestrator.sdk.services.get<LocalRecordStore>("local-records");
      await orchestrator.start();
      await waitFor(() => (mapsSvc?.getServerPool("main").length ?? 0) === 1);

      server.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "alice",
            racetime: 31500,
            isendrace: true,
            curracecheckpoints: [10000, 20000, 31500],
          }),
        ],
      ]);

      await waitFor(() => (localRecsSvc?.getMapRecords("mock_map_uid_001", 0).length ?? 0) === 1);

      server.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/recs", true]);
      server.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/jb test", true]);
      server.emitCallback("ManiaPlanet.PlayerChat", [2, "bob", "/admin skip", true]);
      server.emitCallback("ManiaPlanet.PlayerChat", [1, "alice", "/admin skip", true]);

      await waitFor(() => server.calls.some((c) => c.method === "NextMap"));
      expect(mapsSvc?.getJukebox("main")).toHaveLength(1);

      server.emitCallback("ManiaPlanet.EndMap", [{ UId: "mock_map_uid_001", Name: "$fffTest Track" }]);
      await waitFor(() => server.calls.some((c) => c.method === "ChooseNextMap"));
      expect(mapsSvc?.getJukebox("main")).toHaveLength(0);
    } finally {
      await orchestrator.stop();
      await server.stop();
    }
  });
});
