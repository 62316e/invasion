import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";
import type { JukeboxEntry, MapRecord, MapStore } from "../../sdk/index.ts";
import { parseGbxHeader } from "./gbx-header.ts";

export const OWNED_TABLES = ["maps"] as const;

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
];

interface MapRow extends Record<string, unknown> {
  uid: string;
  name: string;
  name_stripped: string;
  file_name: string;
  author: string;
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

function toRecord(row: MapRow): MapRecord {
  return {
    uid: row.uid,
    name: row.name,
    nameStripped: row.name_stripped,
    fileName: row.file_name,
    author: row.author,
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

export function createMapStore(db: DatabaseHandle): MapStore {
  db.runMigrations("maps", MAPS_MIGRATIONS);

  const poolsByServer = new Map<string, string[]>();
  const jukeboxByServer = new Map<string, JukeboxEntry[]>();

  const getQueue = (serverId: string): JukeboxEntry[] => {
    let queue = jukeboxByServer.get(serverId);
    if (!queue) {
      queue = [];
      jukeboxByServer.set(serverId, queue);
    }
    return queue;
  };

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
              uid, name, name_stripped, file_name, author, environment, mood,
              bronze_time, silver_time, gold_time, author_time, copper_price,
              lap_race, nb_laps, nb_checkpoints, added_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (uid) DO UPDATE SET
              name = excluded.name,
              name_stripped = excluded.name_stripped,
              file_name = excluded.file_name,
              author = excluded.author,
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
         WHERE name_stripped LIKE ? COLLATE NOCASE OR author LIKE ? COLLATE NOCASE
         ORDER BY name_stripped COLLATE NOCASE ASC
         LIMIT ?`,
        [needle, needle, Math.max(1, limit)]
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
      const queue = getQueue(serverId);
      if (queue.some((item) => item.mapUid === entry.mapUid)) {
        return false;
      }
      queue.push({
        ...entry,
        queuedAt: now ?? Math.floor(Date.now() / 1000),
      });
      return true;
    },

    dequeueJukebox(serverId): JukeboxEntry | null {
      const queue = getQueue(serverId);
      return queue.shift() ?? null;
    },

    peekJukebox(serverId): JukeboxEntry | null {
      const queue = getQueue(serverId);
      return queue[0] ?? null;
    },

    removeFromJukebox(serverId, requestedBy): JukeboxEntry | null {
      const queue = getQueue(serverId);
      const idx = queue.findIndex((item) => item.requestedBy === requestedBy);
      if (idx === -1) {
        return null;
      }
      const removed = queue.splice(idx, 1);
      return removed[0] ?? null;
    },

    clearJukebox(serverId): void {
      getQueue(serverId).length = 0;
    },

    getJukebox(serverId): JukeboxEntry[] {
      return [...getQueue(serverId)];
    },

    parseGbxHeader,
  };
}
