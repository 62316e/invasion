import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = ["player_hunts"] as const;

const HUNT_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS player_hunts (
        player_login TEXT NOT NULL,
        map_uid TEXT NOT NULL,
        map_name TEXT NOT NULL,
        file_name TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        author_time INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (player_login, map_uid)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_player_hunts_login ON player_hunts (player_login, added_at DESC)`,
    ],
  },
];

export interface HuntMapEntry {
  readonly playerLogin: string;
  readonly mapUid: string;
  readonly mapName: string;
  readonly fileName: string;
  readonly author: string;
  readonly authorTime: number;
  readonly addedAt: number;
}

export interface HuntStore {
  add(entry: Omit<HuntMapEntry, "addedAt">, now?: number): boolean;
  remove(playerLogin: string, mapUid: string): boolean;
  list(playerLogin: string): HuntMapEntry[];
  has(playerLogin: string, mapUid: string): boolean;
}

interface HuntRow extends Record<string, unknown> {
  player_login: string;
  map_uid: string;
  map_name: string;
  file_name: string;
  author: string;
  author_time: number;
  added_at: number;
}

function toEntry(row: HuntRow): HuntMapEntry {
  return {
    playerLogin: row.player_login,
    mapUid: row.map_uid,
    mapName: row.map_name,
    fileName: row.file_name,
    author: row.author,
    authorTime: row.author_time,
    addedAt: row.added_at,
  };
}

export function createHuntStore(db: DatabaseHandle): HuntStore {
  db.runMigrations("hunt", HUNT_MIGRATIONS);

  return {
    add(entry, now): boolean {
      const existing = db.queryOne<{ map_uid: string }>(
        "SELECT map_uid FROM player_hunts WHERE player_login = ? AND map_uid = ?",
        [entry.playerLogin, entry.mapUid]
      );
      if (existing) {
        return false;
      }
      const ts = now ?? Math.floor(Date.now() / 1000);
      db.execute(
        `INSERT INTO player_hunts (player_login, map_uid, map_name, file_name, author, author_time, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [entry.playerLogin, entry.mapUid, entry.mapName, entry.fileName, entry.author, entry.authorTime, ts]
      );
      return true;
    },

    remove(playerLogin, mapUid): boolean {
      const res = db.execute("DELETE FROM player_hunts WHERE player_login = ? AND map_uid = ?", [
        playerLogin,
        mapUid,
      ]);
      return res.changes > 0;
    },

    list(playerLogin): HuntMapEntry[] {
      const rows = db.query<HuntRow>(
        "SELECT * FROM player_hunts WHERE player_login = ? ORDER BY added_at DESC, map_name COLLATE NOCASE ASC",
        [playerLogin]
      );
      return rows.map(toEntry);
    },

    has(playerLogin, mapUid): boolean {
      const row = db.queryOne<{ map_uid: string }>(
        "SELECT map_uid FROM player_hunts WHERE player_login = ? AND map_uid = ?",
        [playerLogin, mapUid]
      );
      return row !== null;
    },
  };
}
