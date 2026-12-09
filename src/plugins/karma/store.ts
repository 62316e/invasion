import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";
import type { MapKarmaSummary, MapRatingStore } from "../../sdk/index.ts";

export const OWNED_TABLES = ["map_ratings"] as const;

const MAP_RATINGS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS map_ratings (
        map_uid TEXT NOT NULL,
        player_login TEXT NOT NULL,
        rating INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (map_uid, player_login)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_map_ratings_uid ON map_ratings (map_uid, rating)`,
    ],
  },
];

interface KarmaRow extends Record<string, unknown> {
  positive: number | null;
  negative: number | null;
  total: number;
}

export function createMapRatingStore(db: DatabaseHandle): MapRatingStore {
  db.runMigrations("map-ratings", MAP_RATINGS_MIGRATIONS);

  const getSummaryInternal = (mapUid: string): MapKarmaSummary => {
    const row = db.queryOne<KarmaRow>(
      `SELECT
        SUM(CASE WHEN rating > 0 THEN 1 ELSE 0 END) AS positive,
        SUM(CASE WHEN rating < 0 THEN 1 ELSE 0 END) AS negative,
        COUNT(*) AS total
       FROM map_ratings
       WHERE map_uid = ?`,
      [mapUid]
    );
    const positive = row?.positive ?? 0;
    const negative = row?.negative ?? 0;
    const total = row?.total ?? 0;
    const percentage = total > 0 ? Math.round((positive / total) * 100) : 0;
    return { mapUid, positive, negative, total, percentage };
  };

  return {
    vote(mapUid, playerLogin, rating, now): MapKarmaSummary {
      const ts = now ?? Math.floor(Date.now() / 1000);
      db.execute(
        `INSERT INTO map_ratings (map_uid, player_login, rating, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (map_uid, player_login) DO UPDATE SET
           rating = excluded.rating,
           updated_at = excluded.updated_at`,
        [mapUid, playerLogin, rating, ts]
      );
      return getSummaryInternal(mapUid);
    },

    getSummary: getSummaryInternal,

    getPlayerVote(mapUid, playerLogin): 1 | -1 | null {
      const row = db.queryOne<{ rating: number }>(
        "SELECT rating FROM map_ratings WHERE map_uid = ? AND player_login = ?",
        [mapUid, playerLogin]
      );
      if (!row) {
        return null;
      }
      return row.rating > 0 ? 1 : -1;
    },
  };
}
