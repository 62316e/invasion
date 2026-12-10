import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";
import type { JukeboxEntry, MapHistoryEntry, MapRecord, MapStore } from "../../sdk/index.ts";
import { parseGbxHeader } from "./gbx-header.ts";

export const OWNED_TABLES = ["maps", "map_history", "jukebox_queue"] as const;

const MAPS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS maps (
        uid TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_stripped TEXT NOT NULL,
        file_name TEXT NOT NULL,
        author TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT '',
        mood TEXT NOT NULL DEFAULT '',
        bronze_time INTEGER NOT NULL DEFAULT 0,
        silver_time INTEGER NOT NULL DEFAULT 0,
        gold_time INTEGER NOT NULL DEFAULT 0,
        author_time INTEGER NOT NULL DEFAULT 0,
        copper_price INTEGER NOT NULL DEFAULT 0,
        lap_race INTEGER NOT NULL DEFAULT 0,
        nb_laps INTEGER NOT NULL DEFAULT 0,
        nb_checkpoints INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_maps_name_stripped ON maps (name_stripped)`,
      `CREATE INDEX IF NOT EXISTS idx_maps_author ON maps (author)`,
      `CREATE INDEX IF NOT EXISTS idx_maps_added_at ON maps (added_at DESC)`,
    ],
  },
  {
    version: 2,
    sql: [
      `CREATE TABLE IF NOT EXISTS map_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        map_uid TEXT NOT NULL,
        map_name TEXT NOT NULL,
        file_name TEXT NOT NULL,
        played_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_map_history_server ON map_history (server_id, id DESC)`,
      `CREATE TABLE IF NOT EXISTS jukebox_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        map_uid TEXT NOT NULL,
        file_name TEXT NOT NULL,
        map_name TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        queued_at INTEGER NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        UNIQUE (server_id, map_uid)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_jukebox_queue_server ON jukebox_queue (server_id, priority DESC, id ASC)`,
    ],
  },
  {
    version: 3,
    sql: [`ALTER TABLE maps ADD COLUMN author_nick TEXT NOT NULL DEFAULT ''`],
  },
];

interface MapRow extends Record<string, unknown> {
  uid: string;
  name: string;
  name_stripped: string;
  file_name: string;
  author: string;
  author_nick: string;
  environment: string;
  mood: string;
  bronze_time: number;
  silver_time: number;
  gold_time: number;
  author_time: number;
  copper_price: number;
  lap_race: number;
  nb_laps: number;
  nb_checkpoints: number;
  added_at: number;
}

interface JukeboxRow extends Record<string, unknown> {
  id: number;
  server_id: string;
  map_uid: string;
  file_name: string;
  map_name: string;
  requested_by: string;
  queued_at: number;
  priority: number;
}

interface HistoryRow extends Record<string, unknown> {
  id: number;
  server_id: string;
  map_uid: string;
  map_name: string;
  file_name: string;
  played_at: number;
}

function toRecord(row: MapRow): MapRecord {
  return {
    uid: row.uid,
    name: row.name,
    nameStripped: row.name_stripped,
    fileName: row.file_name,
    author: row.author,
    authorNick: row.author_nick || undefined,
    environment: row.environment,
    mood: row.mood,
    bronzeTime: row.bronze_time,
    silverTime: row.silver_time,
    goldTime: row.gold_time,
    authorTime: row.author_time,
    copperPrice: row.copper_price,
    lapRace: row.lap_race !== 0,
    nbLaps: row.nb_laps,
    nbCheckpoints: row.nb_checkpoints,
    addedAt: row.added_at,
  };
}

function toJukebox(row: JukeboxRow): JukeboxEntry {
  return {
    mapUid: row.map_uid,
    fileName: row.file_name,
    mapName: row.map_name,
    requestedBy: row.requested_by,
    queuedAt: row.queued_at,
  };
}

function toHistory(row: HistoryRow): MapHistoryEntry {
  return {
    id: row.id,
    serverId: row.server_id,
    mapUid: row.map_uid,
    mapName: row.map_name,
    fileName: row.file_name,
    playedAt: row.played_at,
  };
}

export function createMapStore(db: DatabaseHandle): MapStore {
  db.runMigrations("maps", MAPS_MIGRATIONS);

  const poolsByServer = new Map<string, string[]>();

  const getByUidsInternal = (uids: readonly string[]): Map<string, MapRecord> => {
    const result = new Map<string, MapRecord>();
    if (uids.length === 0) {
      return result;
    }
    const chunkSize = 500;
    for (let i = 0; i < uids.length; i += chunkSize) {
      const chunk = uids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = db.query<MapRow>(`SELECT * FROM maps WHERE uid IN (${placeholders})`, chunk);
      for (const row of rows) {
        result.set(row.uid, toRecord(row));
      }
    }
    return result;
  };

  return {
    upsertMaps(maps, now): void {
      if (maps.length === 0) {
        return;
      }
      const ts = now ?? Math.floor(Date.now() / 1000);
      db.transaction(() => {
        for (const map of maps) {
          db.execute(
            `INSERT INTO maps (
              uid, name, name_stripped, file_name, author, author_nick, environment, mood,
              bronze_time, silver_time, gold_time, author_time, copper_price,
              lap_race, nb_laps, nb_checkpoints, added_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (uid) DO UPDATE SET
              name = excluded.name,
              name_stripped = excluded.name_stripped,
              file_name = excluded.file_name,
              author = excluded.author,
              author_nick = CASE WHEN excluded.author_nick != '' THEN excluded.author_nick ELSE maps.author_nick END,
              environment = excluded.environment,
              mood = excluded.mood,
              bronze_time = excluded.bronze_time,
              silver_time = excluded.silver_time,
              gold_time = excluded.gold_time,
              author_time = excluded.author_time,
              copper_price = excluded.copper_price,
              lap_race = excluded.lap_race,
              nb_laps = CASE WHEN excluded.nb_laps > 0 THEN excluded.nb_laps ELSE maps.nb_laps END,
              nb_checkpoints = CASE WHEN excluded.nb_checkpoints > 0 THEN excluded.nb_checkpoints ELSE maps.nb_checkpoints END`,
            [
              map.uid,
              map.name,
              map.nameStripped,
              map.fileName,
              map.author,
              map.authorNick ?? "",
              map.environment,
              map.mood,
              map.bronzeTime,
              map.silverTime,
              map.goldTime,
              map.authorTime,
              map.copperPrice ?? 0,
              map.lapRace ? 1 : 0,
              map.nbLaps,
              map.nbCheckpoints,
              ts,
            ]
          );
        }
      });
    },

    updateLapInfo(uid, nbLaps, nbCheckpoints): void {
      db.execute("UPDATE maps SET nb_laps = ?, nb_checkpoints = ? WHERE uid = ?", [nbLaps, nbCheckpoints, uid]);
    },

    getByUid(uid): MapRecord | null {
      const row = db.queryOne<MapRow>("SELECT * FROM maps WHERE uid = ?", [uid]);
      return row ? toRecord(row) : null;
    },

    getByUids: getByUidsInternal,

    search(query, limit = 25): MapRecord[] {
      const needle = `%${query.trim()}%`;
      const rows = db.query<MapRow>(
        `SELECT * FROM maps
         WHERE name_stripped LIKE ? COLLATE NOCASE OR author LIKE ? COLLATE NOCASE OR author_nick LIKE ? COLLATE NOCASE
         ORDER BY name_stripped COLLATE NOCASE ASC
         LIMIT ?`,
        [needle, needle, needle, Math.max(1, limit)]
      );
      return rows.map(toRecord);
    },

    listAll(limit = 50, offset = 0): MapRecord[] {
      const rows = db.query<MapRow>(
        "SELECT * FROM maps ORDER BY name_stripped COLLATE NOCASE ASC LIMIT ? OFFSET ?",
        [Math.max(1, limit), Math.max(0, offset)]
      );
      return rows.map(toRecord);
    },

    syncServerPool(serverId, uids): void {
      poolsByServer.set(serverId, [...uids]);
    },

    removeFromServerPool(serverId, uid): void {
      const existing = poolsByServer.get(serverId);
      if (existing) {
        poolsByServer.set(
          serverId,
          existing.filter((item) => item !== uid)
        );
      }
      db.execute("DELETE FROM jukebox_queue WHERE server_id = ? AND map_uid = ?", [serverId, uid]);
    },

    getServerPool(serverId): MapRecord[] {
      const uids = poolsByServer.get(serverId) ?? [];
      if (uids.length === 0) {
        return [];
      }
      const byUid = getByUidsInternal(uids);
      const ordered: MapRecord[] = [];
      for (const uid of uids) {
        const rec = byUid.get(uid);
        if (rec) {
          ordered.push(rec);
        }
      }
      return ordered;
    },

    enqueueJukebox(serverId, entry, now): boolean {
      const existing = db.queryOne<{ id: number }>(
        "SELECT id FROM jukebox_queue WHERE server_id = ? AND map_uid = ?",
        [serverId, entry.mapUid]
      );
      if (existing) {
        return false;
      }
      db.execute(
        `INSERT INTO jukebox_queue (server_id, map_uid, file_name, map_name, requested_by, queued_at, priority)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
        [serverId, entry.mapUid, entry.fileName, entry.mapName, entry.requestedBy, now ?? Math.floor(Date.now() / 1000)]
      );
      return true;
    },

    prependJukebox(serverId, entry, now): boolean {
      const maxRow = db.queryOne<{ max_p: number | null }>(
        "SELECT MAX(priority) AS max_p FROM jukebox_queue WHERE server_id = ?",
        [serverId]
      );
      const nextPriority = (maxRow?.max_p ?? 0) + 1;
      db.execute("DELETE FROM jukebox_queue WHERE server_id = ? AND map_uid = ?", [serverId, entry.mapUid]);
      db.execute(
        `INSERT INTO jukebox_queue (server_id, map_uid, file_name, map_name, requested_by, queued_at, priority)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          serverId,
          entry.mapUid,
          entry.fileName,
          entry.mapName,
          entry.requestedBy,
          now ?? Math.floor(Date.now() / 1000),
          nextPriority,
        ]
      );
      return true;
    },

    dequeueJukebox(serverId): JukeboxEntry | null {
      const row = db.queryOne<JukeboxRow>(
        "SELECT * FROM jukebox_queue WHERE server_id = ? ORDER BY priority DESC, id ASC LIMIT 1",
        [serverId]
      );
      if (!row) {
        return null;
      }
      db.execute("DELETE FROM jukebox_queue WHERE id = ?", [row.id]);
      return toJukebox(row);
    },

    peekJukebox(serverId): JukeboxEntry | null {
      const row = db.queryOne<JukeboxRow>(
        "SELECT * FROM jukebox_queue WHERE server_id = ? ORDER BY priority DESC, id ASC LIMIT 1",
        [serverId]
      );
      return row ? toJukebox(row) : null;
    },

    removeFromJukebox(serverId, requestedBy): JukeboxEntry | null {
      const row = db.queryOne<JukeboxRow>(
        "SELECT * FROM jukebox_queue WHERE server_id = ? AND requested_by = ? ORDER BY id DESC LIMIT 1",
        [serverId, requestedBy]
      );
      if (!row) {
        return null;
      }
      db.execute("DELETE FROM jukebox_queue WHERE id = ?", [row.id]);
      return toJukebox(row);
    },

    clearJukebox(serverId): void {
      db.execute("DELETE FROM jukebox_queue WHERE server_id = ?", [serverId]);
    },

    getJukebox(serverId): JukeboxEntry[] {
      const rows = db.query<JukeboxRow>(
        "SELECT * FROM jukebox_queue WHERE server_id = ? ORDER BY priority DESC, id ASC",
        [serverId]
      );
      return rows.map(toJukebox);
    },

    getPlayerJukeboxCount(serverId, requestedBy): number {
      const row = db.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM jukebox_queue WHERE server_id = ? AND requested_by = ?",
        [serverId, requestedBy]
      );
      return row?.cnt ?? 0;
    },

    recordHistory(serverId, entry, now): void {
      const latest = db.queryOne<HistoryRow>(
        "SELECT * FROM map_history WHERE server_id = ? ORDER BY id DESC LIMIT 1",
        [serverId]
      );
      if (latest && latest.map_uid === entry.mapUid) {
        return;
      }
      db.execute(
        "INSERT INTO map_history (server_id, map_uid, map_name, file_name, played_at) VALUES (?, ?, ?, ?, ?)",
        [serverId, entry.mapUid, entry.mapName, entry.fileName, now ?? Math.floor(Date.now() / 1000)]
      );
      db.execute(
        `DELETE FROM map_history WHERE server_id = ? AND id NOT IN (
           SELECT id FROM map_history WHERE server_id = ? ORDER BY id DESC LIMIT 100
         )`,
        [serverId, serverId]
      );
    },

    getHistory(serverId, limit = 15): MapHistoryEntry[] {
      const rows = db.query<HistoryRow>(
        "SELECT * FROM map_history WHERE server_id = ? ORDER BY id DESC LIMIT ?",
        [serverId, Math.max(1, Math.floor(limit))]
      );
      return rows.map(toHistory);
    },

    parseGbxHeader,
  };
}
