import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = ["map_suggestions"] as const;

const SUGGESTION_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS map_suggestions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        mx_id INTEGER NOT NULL,
        map_name TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        requested_by TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_map_suggestions_pending ON map_suggestions (server_id, status, created_at DESC)`,
    ],
  },
];

export type SuggestionStatus = "pending" | "approved" | "rejected";

export interface MapSuggestionRecord {
  readonly id: number;
  readonly serverId: string;
  readonly mxId: number;
  readonly mapName: string;
  readonly author: string;
  readonly requestedBy: string;
  readonly status: SuggestionStatus;
  readonly createdAt: number;
}

export interface MapSuggestionStore {
  create(input: {
    readonly serverId: string;
    readonly mxId: number;
    readonly mapName: string;
    readonly author: string;
    readonly requestedBy: string;
    readonly now?: number;
  }): MapSuggestionRecord | null;
  listPending(serverId: string): MapSuggestionRecord[];
  getById(id: number): MapSuggestionRecord | null;
  setStatus(id: number, status: SuggestionStatus): boolean;
}

interface SuggestionRow extends Record<string, unknown> {
  id: number;
  server_id: string;
  mx_id: number;
  map_name: string;
  author: string;
  requested_by: string;
  status: string;
  created_at: number;
}

function toRecord(row: SuggestionRow): MapSuggestionRecord {
  const status: SuggestionStatus =
    row.status === "approved" || row.status === "rejected" ? row.status : "pending";
  return {
    id: row.id,
    serverId: row.server_id,
    mxId: row.mx_id,
    mapName: row.map_name,
    author: row.author,
    requestedBy: row.requested_by,
    status,
    createdAt: row.created_at,
  };
}

export function createMapSuggestionStore(db: DatabaseHandle): MapSuggestionStore {
  db.runMigrations("map-suggestion", SUGGESTION_MIGRATIONS);

  return {
    create(input): MapSuggestionRecord | null {
      const dup = db.queryOne<{ id: number }>(
        "SELECT id FROM map_suggestions WHERE server_id = ? AND mx_id = ? AND status = 'pending'",
        [input.serverId, Math.floor(input.mxId)]
      );
      if (dup) {
        return null;
      }
      const ts = input.now ?? Math.floor(Date.now() / 1000);
      const res = db.execute(
        `INSERT INTO map_suggestions (server_id, mx_id, map_name, author, requested_by, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        [input.serverId, Math.floor(input.mxId), input.mapName, input.author, input.requestedBy, ts]
      );
      return {
        id: Number(res.lastInsertRowid),
        serverId: input.serverId,
        mxId: Math.floor(input.mxId),
        mapName: input.mapName,
        author: input.author,
        requestedBy: input.requestedBy,
        status: "pending",
        createdAt: ts,
      };
    },

    listPending(serverId): MapSuggestionRecord[] {
      const rows = db.query<SuggestionRow>(
        "SELECT * FROM map_suggestions WHERE server_id = ? AND status = 'pending' ORDER BY created_at DESC",
        [serverId]
      );
      return rows.map(toRecord);
    },

    getById(id): MapSuggestionRecord | null {
      const row = db.queryOne<SuggestionRow>("SELECT * FROM map_suggestions WHERE id = ?", [id]);
      return row ? toRecord(row) : null;
    },

    setStatus(id, status): boolean {
      const res = db.execute("UPDATE map_suggestions SET status = ? WHERE id = ?", [status, id]);
      return res.changes > 0;
    },
  };
}
