import type { DatabaseHandle, ModuleMigration, SqlParam } from "../../contracts/index.ts";

export const OWNED_TABLES = ["dedimania_wr_cache"] as const;

const WR_CACHE_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS dedimania_wr_cache (
        map_uid TEXT PRIMARY KEY,
        holder_login TEXT NOT NULL,
        holder_nick TEXT NOT NULL,
        best_time INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_dedimania_wr_holder ON dedimania_wr_cache (holder_login)`,
    ],
  },
];

export interface DedimaniaWrLeader {
  readonly rank: number;
  readonly login: string;
  readonly nickname: string;
  readonly count: number;
}

export interface DedimaniaWrStore {
  recordWr(mapUid: string, holderLogin: string, holderNick: string, bestTime: number, now?: number): void;
  getTopHolders(mapUids?: readonly string[], limit?: number): DedimaniaWrLeader[];
  getPlayerWrCount(login: string, mapUids?: readonly string[]): number;
}

interface LeaderRow extends Record<string, unknown> {
  holder_login: string;
  holder_nick: string;
  wr_count: number;
}

export function createDedimaniaWrStore(db: DatabaseHandle): DedimaniaWrStore {
  db.runMigrations("dedimania-wr-cache", WR_CACHE_MIGRATIONS);

  return {
    recordWr(mapUid, holderLogin, holderNick, bestTime, now): void {
      if (!mapUid || !holderLogin || bestTime <= 0) {
        return;
      }
      const ts = now ?? Math.floor(Date.now() / 1000);
      db.execute(
        `INSERT INTO dedimania_wr_cache (map_uid, holder_login, holder_nick, best_time, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (map_uid) DO UPDATE SET
           holder_login = excluded.holder_login,
           holder_nick = excluded.holder_nick,
           best_time = excluded.best_time,
           updated_at = excluded.updated_at`,
        [mapUid, holderLogin, holderNick || holderLogin, Math.floor(bestTime), ts]
      );
    },

    getTopHolders(mapUids, limit = 10): DedimaniaWrLeader[] {
      const cap = Math.max(1, Math.floor(limit));
      let rows: LeaderRow[];
      if (mapUids && mapUids.length > 0) {
        const placeholders = mapUids.map(() => "?").join(", ");
        const params: SqlParam[] = [...mapUids, cap];
        rows = db.query<LeaderRow>(
          `SELECT holder_login, MAX(holder_nick) AS holder_nick, COUNT(*) AS wr_count
           FROM dedimania_wr_cache
           WHERE map_uid IN (${placeholders})
           GROUP BY holder_login
           ORDER BY wr_count DESC, holder_login ASC
           LIMIT ?`,
          params
        );
      } else {
        rows = db.query<LeaderRow>(
          `SELECT holder_login, MAX(holder_nick) AS holder_nick, COUNT(*) AS wr_count
           FROM dedimania_wr_cache
           GROUP BY holder_login
           ORDER BY wr_count DESC, holder_login ASC
           LIMIT ?`,
          [cap]
        );
      }
      return rows.map((r, idx) => ({
        rank: idx + 1,
        login: r.holder_login,
        nickname: r.holder_nick,
        count: Number(r.wr_count),
      }));
    },

    getPlayerWrCount(login, mapUids): number {
      if (mapUids && mapUids.length > 0) {
        const placeholders = mapUids.map(() => "?").join(", ");
        const params: SqlParam[] = [login, ...mapUids];
        const row = db.queryOne<{ total: number }>(
          `SELECT COUNT(*) AS total FROM dedimania_wr_cache WHERE holder_login = ? AND map_uid IN (${placeholders})`,
          params
        );
        return Number(row?.total ?? 0);
      }
      const row = db.queryOne<{ total: number }>(
        "SELECT COUNT(*) AS total FROM dedimania_wr_cache WHERE holder_login = ?",
        [login]
      );
      return Number(row?.total ?? 0);
    },
  };
}
