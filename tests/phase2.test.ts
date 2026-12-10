import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdminGroupStore, PERMISSIONS } from "../src/modules/admin-groups/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { createLocalRecordStore } from "../src/plugins/local-records/index.ts";
import { createMapStore } from "../src/plugins/maps/index.ts";
import { createVoteManager } from "../src/plugins/votes/index.ts";
import {
  extractGbxAuthorNick,
  formatRaceTime,
  formatTimeDelta,
  type LocalRecordStore,
  type MapStore,
} from "../src/sdk/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

function buildGbxWithAuthorChunk(opts: {
  uid: string;
  name: string;
  authorLogin: string;
  authorNick: string;
  nbCheckpoints?: number;
}): Uint8Array {
  const xml = `<header type="challenge"><ident uid="${opts.uid}" name="${opts.name}" author="${opts.authorLogin}"/><desc envir="Valley" mood="Day" nblaps="1" nbcheckpoints="4" price="500"/><times bronze="65000" silver="60000" gold="58000" authortime="57304"/></header>`;
  const xmlBytes = Buffer.from(xml, "utf8");
  const xmlChunk = Buffer.alloc(4 + xmlBytes.length);
  xmlChunk.writeUInt32LE(xmlBytes.length, 0);
  xmlBytes.copy(xmlChunk, 4);

  const loginBytes = Buffer.from(opts.authorLogin, "utf8");
  const nickBytes = Buffer.from(`\ufeff${opts.authorNick}`, "utf8");
  const authorChunk = Buffer.alloc(8 + 4 + loginBytes.length + 4 + nickBytes.length + 8);
  let o = 0;
  authorChunk.writeUInt32LE(3, o);
  o += 4;
  authorChunk.writeUInt32LE(1, o);
  o += 4;
  authorChunk.writeUInt32LE(loginBytes.length, o);
  o += 4;
  loginBytes.copy(authorChunk, o);
  o += loginBytes.length;
  authorChunk.writeUInt32LE(nickBytes.length, o);
  o += 4;
  nickBytes.copy(authorChunk, o);
  o += nickBytes.length;
  authorChunk.writeUInt32LE(0, o);
  o += 4;
  authorChunk.writeUInt32LE(0, o);

  const chunks: { id: number; body: Buffer }[] = [];
  if (opts.nbCheckpoints !== undefined) {
    const infoChunk = Buffer.alloc(57);
    infoChunk.writeUInt8(13, 0);
    infoChunk.writeInt32LE(65000, 5);
    infoChunk.writeInt32LE(60000, 9);
    infoChunk.writeInt32LE(58000, 13);
    infoChunk.writeInt32LE(57304, 17);
    infoChunk.writeInt32LE(opts.nbCheckpoints, 49);
    infoChunk.writeInt32LE(1, 53);
    chunks.push({ id: 0x03043002, body: infoChunk });
  }
  chunks.push({ id: 0x03043005, body: xmlChunk });
  chunks.push({ id: 0x03043008, body: authorChunk });

  const numChunks = chunks.length;
  const chunkTableSize = numChunks * 8;
  const bodiesSize = chunks.reduce((sum, c) => sum + c.body.length, 0);
  const headerSize = 4 + chunkTableSize + bodiesSize;
  const out = Buffer.alloc(17 + headerSize);
  out.write("GBX", 0, "ascii");
  out.writeUInt16LE(6, 3);
  out.write("BUCR", 5, "ascii");
  out.writeUInt32LE(0x03043000, 9);
  out.writeUInt32LE(headerSize, 13);
  out.writeUInt32LE(numChunks, 17);
  let bodyOffset = 21 + chunkTableSize;
  chunks.forEach((c, idx) => {
    out.writeUInt32LE(c.id, 21 + idx * 8);
    out.writeUInt32LE(c.body.length, 25 + idx * 8);
    c.body.copy(out, bodyOffset);
    bodyOffset += c.body.length;
  });
  return new Uint8Array(out);
}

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

      const gbxWithAuthor = buildGbxWithAuthorChunk({
        uid: "uid_author_1",
        name: "$f00Destroyed",
        authorLogin: "cartoonlink",
        authorNick: "$fa0Cartoon$fffLink",
      });
      expect(extractGbxAuthorNick(gbxWithAuthor)).toBe("$fa0Cartoon$fffLink");
      const parsedAuthor = store.parseGbxHeader(gbxWithAuthor);
      expect(parsedAuthor?.author).toBe("cartoonlink");
      expect(parsedAuthor?.authorNick).toBe("$fa0Cartoon$fffLink");

      const finishOnly = store.parseGbxHeader(
        buildGbxWithAuthorChunk({ uid: "uid_nocp", name: "Funny", authorLogin: "a", authorNick: "A", nbCheckpoints: 1 })
      );
      expect(finishOnly?.nbCheckpoints).toBe(1);
      expect(finishOnly?.authorNick).toBe("A");
      const withCps = store.parseGbxHeader(
        buildGbxWithAuthorChunk({ uid: "uid_cp", name: "Soap", authorLogin: "a", authorNick: "A", nbCheckpoints: 6 })
      );
      expect(withCps?.nbCheckpoints).toBe(6);

      store.upsertMaps([
        {
          uid: "uid_author_1",
          name: "$f00Destroyed",
          nameStripped: "Destroyed",
          fileName: "Downloaded/destroyed.Map.Gbx",
          author: "cartoonlink",
          authorNick: "$fa0Cartoon$fffLink",
          environment: "Valley",
          mood: "Day",
          bronzeTime: 65000,
          silverTime: 60000,
          goldTime: 58000,
          authorTime: 57304,
          lapRace: false,
          nbLaps: 1,
          nbCheckpoints: 4,
        },
      ]);
      expect(store.getByUid("uid_author_1")?.authorNick).toBe("$fa0Cartoon$fffLink");
      expect(store.search("Cartoon")[0]?.uid).toBe("uid_author_1");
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
      await waitFor(() => (mapsSvc?.getJukebox("main").length ?? 1) === 0);
      expect(server.calls.some((c) => c.method === "ChooseNextMap")).toBe(true);
    } finally {
      await orchestrator.stop();
      await server.stop();
    }
  });

  test("resolves map author nickname from GBX file and deduplicates slow paired finish callbacks", async () => {
    const tempMapsDir = mkdtempSync(join(tmpdir(), "inv-gbx-test-"));
    const mapFile = "Destroyed.Map.Gbx";
    writeFileSync(
      join(tempMapsDir, mapFile),
      buildGbxWithAuthorChunk({
        uid: "mock_map_uid_001",
        name: "$i$f33Destroyed",
        authorLogin: "cartoonlink",
        authorNick: "$fa0Cartoon$fffLink",
      })
    );

    const server = new MockDedicatedServer({
      serverLogin: "tm_dedup",
      initialPlayers: [
        { Login: "leo1904", NickName: "$0afLeo1904", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    server.onMethod("GetMapsDirectory", () => tempMapsDir);
    const mapStruct = {
      UId: "mock_map_uid_001",
      Name: "$i$f33Destroyed",
      FileName: mapFile,
      Author: "cartoonlink",
      Environnement: "Valley",
      Mood: "Day",
      BronzeTime: 65000,
      SilverTime: 60000,
      GoldTime: 58000,
      AuthorTime: 57304,
      CopperPrice: 500,
      LapRace: false,
      NbLaps: 1,
      NbCheckpoints: 4,
    };
    server.onMethod("GetCurrentMapInfo", () => mapStruct);
    server.onMethod("GetNextMapInfo", () => mapStruct);
    server.onMethod("GetMapList", () => [mapStruct]);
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

    orchestrator.sdk.events.on("finish", async () => {
      await Bun.sleep(650);
    });

    try {
      const localRecsSvc = orchestrator.sdk.services.get<LocalRecordStore>("local-records");
      await orchestrator.start();
      await waitFor(() => orchestrator.getServer("main")?.snapshot().currentMap?.authorNick === "$fa0Cartoon$fffLink");

      const sentPages = server.calls
        .filter((c) => c.method === "SendDisplayManialinkPageToLogin" || c.method === "SendDisplayManialinkPage")
        .map((c) => String(c.params[c.method === "SendDisplayManialinkPageToLogin" ? 1 : 0] ?? ""));
      const nowPlayingPage = sentPages.find((xml) => xml.includes("inv_scorestable_now_playing"));
      expect(nowPlayingPage).toBeDefined();
      expect(nowPlayingPage).toContain("$fa0Cartoon$fffLink");
      expect(nowPlayingPage).not.toContain("cartoonlink");

      server.emitCallback("ManiaPlanet.ModeScriptCallbackArray", [
        "Trackmania.Event.WayPoint",
        [
          JSON.stringify({
            login: "leo1904",
            racetime: 52001,
            isendrace: true,
            curracecheckpoints: [15000, 30000, 42000, 52001],
          }),
        ],
      ]);
      server.emitCallback("TrackMania.PlayerFinish", [1, "leo1904", 52001]);

      await waitFor(() => (localRecsSvc?.getPlayerRecord("mock_map_uid_001", "leo1904", 0)?.score ?? 0) === 52001);
      await Bun.sleep(800);

      const rec = localRecsSvc?.getPlayerRecord("mock_map_uid_001", "leo1904", 0);
      expect(rec?.nbFinish).toBe(1);

      const chatMessages = server.calls
        .filter((c) => c.method === "ChatSendServerMessage")
        .map((c) => String(c.params[0] ?? ""));
      expect(chatMessages.some((m) => m.includes("claimed #1 local record"))).toBe(true);
      expect(chatMessages.some((m) => m.includes("equaled"))).toBe(false);
    } finally {
      await orchestrator.stop();
      await server.stop();
      rmSync(tempMapsDir, { recursive: true, force: true });
    }
  });
});
