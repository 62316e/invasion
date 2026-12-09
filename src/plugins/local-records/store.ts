import type { DatabaseHandle, ModuleMigration, SqlParam } from "../../contracts/index.ts";
import type {
  LocalRecord,
  LocalRecordStore,
  RecordScoreType,
  RecordSubmitInput,
  RecordSubmitResult,
  ServerRankEntry,
  TopSumEntry,
} from "../../sdk/index.ts";

export const OWNED_TABLES = ["local_records"] as const;

const LOCAL_RECORDS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS local_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        map_uid TEXT NOT NULL,
        player_login TEXT NOT NULL,
        nb_laps INTEGER NOT NULL DEFAULT 0,
        score_type TEXT NOT NULL DEFAULT 'time',
        score INTEGER NOT NULL,
        nb_finish INTEGER NOT NULL DEFAULT 1,
        avg_score INTEGER NOT NULL,
        checkpoints TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_local_records_unique ON local_records (map_uid, player_login, nb_laps, score_type)`,
      `CREATE INDEX IF NOT EXISTS idx_local_records_leaderboard ON local_records (map_uid, nb_laps, score_type, score, id)`,
      `CREATE INDEX IF NOT EXISTS idx_local_records_player ON local_records (player_login, score_type)`,
    ],
  },
];

interface RankedRecordRow extends Record<string, unknown> {
  id: number;
  map_uid: string;
  player_login: string;
  nb_laps: number;
  score_type: string;
  score: number;
  nb_finish: number;
  avg_score: number;
  checkpoints: string;
  updated_at: number;
  rank: number;
}

interface RankSummaryRow extends Record<string, unknown> {
  player_login: string;
  record_count: number;
  rank_sum: number;
}

function parseCheckpoints(raw: string): number[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((part) => Number.parseInt(part, 10))
    .filter((n) => Number.isFinite(n));
}

function toRecord(row: RankedRecordRow): LocalRecord {
  return {
    id: row.id,
    mapUid: row.map_uid,
    playerLogin: row.player_login,
    nbLaps: row.nb_laps,
    scoreType: row.score_type === "score" ? "score" : "time",
    score: row.score,
    nbFinish: row.nb_finish,
    avgScore: row.avg_score,
    checkpoints: parseCheckpoints(row.checkpoints),
    updatedAt: row.updated_at,
    rank: row.rank,
  };
}

function isBetter(candidate: number, existing: number, scoreType: RecordScoreType): boolean {
  return scoreType === "score" ? candidate > existing : candidate < existing;
}

function orderClause(scoreType: RecordScoreType): string {
  return scoreType === "score" ? "score DESC, id ASC" : "score ASC, id ASC";
}

export function createLocalRecordStore(db: DatabaseHandle): LocalRecordStore {
  db.runMigrations("local-records", LOCAL_RECORDS_MIGRATIONS);

  const getPlayerRecordInternal = (
    mapUid: string,
    playerLogin: string,
    nbLaps: number,
    scoreType: RecordScoreType
  ): LocalRecord | null => {
    const row = db.queryOne<RankedRecordRow>(
      `WITH ranked AS (
        SELECT
          id, map_uid, player_login, nb_laps, score_type, score, nb_finish, avg_score, checkpoints, updated_at,
          ROW_NUMBER() OVER (ORDER BY ${orderClause(scoreType)}) AS rank
        FROM local_records
        WHERE map_uid = ? AND nb_laps = ? AND score_type = ?
      )
      SELECT * FROM ranked WHERE player_login = ? LIMIT 1`,
      [mapUid, nbLaps, scoreType, playerLogin]
    );
    return row ? toRecord(row) : null;
  };

  return {
    submit(input: RecordSubmitInput): RecordSubmitResult {
      const scoreType: RecordScoreType = input.scoreType ?? "time";
      const now = input.now ?? Math.floor(Date.now() / 1000);
      const checkpoints = input.checkpoints.join(",");

      return db.transaction(() => {
        const existing = getPlayerRecordInternal(input.mapUid, input.playerLogin, input.nbLaps, scoreType);

        if (!existing) {
          db.execute(
            `INSERT INTO local_records (
              map_uid, player_login, nb_laps, score_type, score, nb_finish, avg_score, checkpoints, updated_at
            ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
            [input.mapUid, input.playerLogin, input.nbLaps, scoreType, input.score, input.score, checkpoints, now]
          );
          const created = getPlayerRecordInternal(input.mapUid, input.playerLogin, input.nbLaps, scoreType);
          if (!created) {
            throw new Error("Failed to read inserted local record");
          }
          return {
            outcome: "new",
            record: created,
            previousScore: null,
            previousRank: null,
          };
        }

        const nextFinish = existing.nbFinish + 1;
        const nextAvg = Math.round((existing.avgScore * existing.nbFinish + input.score) / nextFinish);

        if (isBetter(input.score, existing.score, scoreType)) {
          db.execute(
            `UPDATE local_records
             SET score = ?, nb_finish = ?, avg_score = ?, checkpoints = ?, updated_at = ?
             WHERE id = ?`,
            [input.score, nextFinish, nextAvg, checkpoints, now, existing.id]
          );
          const updated = getPlayerRecordInternal(input.mapUid, input.playerLogin, input.nbLaps, scoreType);
          if (!updated) {
            throw new Error("Failed to read updated local record");
          }
          return {
            outcome: "improved",
            record: updated,
            previousScore: existing.score,
            previousRank: existing.rank,
          };
        }

        db.execute("UPDATE local_records SET nb_finish = ?, avg_score = ? WHERE id = ?", [
          nextFinish,
          nextAvg,
          existing.id,
        ]);

        const refreshed: LocalRecord = {
          ...existing,
          nbFinish: nextFinish,
          avgScore: nextAvg,
        };

        return {
          outcome: input.score === existing.score ? "equal" : "worse",
          record: refreshed,
          previousScore: existing.score,
          previousRank: existing.rank,
        };
      });
    },

    getMapRecords(mapUid, nbLaps, limit = 100, scoreType = "time"): LocalRecord[] {
      const rows = db.query<RankedRecordRow>(
        `SELECT
          id, map_uid, player_login, nb_laps, score_type, score, nb_finish, avg_score, checkpoints, updated_at,
          ROW_NUMBER() OVER (ORDER BY ${orderClause(scoreType)}) AS rank
         FROM local_records
         WHERE map_uid = ? AND nb_laps = ? AND score_type = ?
         ORDER BY ${orderClause(scoreType)}
         LIMIT ?`,
        [mapUid, nbLaps, scoreType, Math.max(1, limit)]
      );
      return rows.map(toRecord);
    },

    getPlayerRecord(mapUid, playerLogin, nbLaps, scoreType = "time"): LocalRecord | null {
      return getPlayerRecordInternal(mapUid, playerLogin, nbLaps, scoreType);
    },

    deleteRecord(mapUid, playerLogin, nbLaps, scoreType = "time"): boolean {
      const res = db.execute(
        "DELETE FROM local_records WHERE map_uid = ? AND player_login = ? AND nb_laps = ? AND score_type = ?",
        [mapUid, playerLogin, nbLaps, scoreType]
      );
      return res.changes > 0;
    },

    getPlayerRecordCount(playerLogin, scoreType = "time"): number {
      const row = db.queryOne<{ total: number }>(
        "SELECT COUNT(*) AS total FROM local_records WHERE player_login = ? AND score_type = ?",
        [playerLogin, scoreType]
      );
      return row?.total ?? 0;
    },

    getServerRankings(mapLaps, limit = 100, scoreType = "time"): ServerRankEntry[] {
      if (mapLaps.size === 0) {
        return [];
      }

      const byLaps = new Map<number, string[]>();
      for (const [uid, laps] of mapLaps) {
        const list = byLaps.get(laps) ?? [];
        list.push(uid);
        byLaps.set(laps, list);
      }

      const params: SqlParam[] = [scoreType];
      const filters: string[] = [];
      for (const [laps, uids] of byLaps) {
        const placeholders = uids.map(() => "?").join(", ");
        filters.push(`(nb_laps = ? AND map_uid IN (${placeholders}))`);
        params.push(laps, ...uids);
      }

      const totalMaps = mapLaps.size;
      const missingPenalty = 100;

      const rows = db.query<RankSummaryRow>(
        `WITH ranked AS (
          SELECT
            map_uid,
            player_login,
            ROW_NUMBER() OVER (PARTITION BY map_uid ORDER BY ${orderClause(scoreType)}) AS pos
          FROM local_records
          WHERE score_type = ? AND (${filters.join(" OR ")})
        )
        SELECT
          player_login,
          COUNT(*) AS record_count,
          SUM(pos) AS rank_sum
        FROM ranked
        GROUP BY player_login`,
        params
      );

      const scored = rows.map((row) => {
        const effectiveScore = (row.rank_sum + (totalMaps - row.record_count) * missingPenalty) / totalMaps;
        return {
          playerLogin: row.player_login,
          recordCount: row.record_count,
          rankSum: row.rank_sum,
          averageRank: Math.round(effectiveScore * 100) / 100,
          sortKey: effectiveScore,
        };
      });

      scored.sort((a, b) => {
        if (a.sortKey !== b.sortKey) {
          return a.sortKey - b.sortKey;
        }
        return a.playerLogin.localeCompare(b.playerLogin);
      });

      return scored.slice(0, Math.max(1, limit)).map((entry, idx) => ({
        playerLogin: entry.playerLogin,
        rank: idx + 1,
        recordCount: entry.recordCount,
        averageRank: entry.averageRank,
        rankSum: entry.rankSum,
      }));
    },

    getTopSums(mapLaps, limit = 15, scoreType = "time"): TopSumEntry[] {
      if (mapLaps.size === 0) {
        return [];
      }
      const byLaps = new Map<number, string[]>();
      for (const [uid, laps] of mapLaps) {
        const list = byLaps.get(laps) ?? [];
        list.push(uid);
        byLaps.set(laps, list);
      }
      const params: SqlParam[] = [scoreType];
      const filters: string[] = [];
      for (const [laps, uids] of byLaps) {
        const placeholders = uids.map(() => "?").join(", ");
        filters.push(`(nb_laps = ? AND map_uid IN (${placeholders}))`);
        params.push(laps, ...uids);
      }
      interface TopSumRow extends Record<string, unknown> {
        player_login: string;
        firsts: number;
        seconds: number;
        thirds: number;
        total: number;
      }
      const rows = db.query<TopSumRow>(
        `WITH ranked AS (
          SELECT
            map_uid,
            player_login,
            ROW_NUMBER() OVER (PARTITION BY map_uid ORDER BY ${orderClause(scoreType)}) AS pos
          FROM local_records
          WHERE score_type = ? AND (${filters.join(" OR ")})
        )
        SELECT
          player_login,
          SUM(CASE WHEN pos = 1 THEN 1 ELSE 0 END) AS firsts,
          SUM(CASE WHEN pos = 2 THEN 1 ELSE 0 END) AS seconds,
          SUM(CASE WHEN pos = 3 THEN 1 ELSE 0 END) AS thirds,
          COUNT(*) AS total
        FROM ranked
        GROUP BY player_login
        ORDER BY firsts DESC, seconds DESC, thirds DESC, total DESC, player_login ASC
        LIMIT ?`,
        [...params, Math.max(1, Math.floor(limit))]
      );
      return rows.map((row, idx) => ({
        rank: idx + 1,
        playerLogin: row.player_login,
        firsts: row.firsts,
        seconds: row.seconds,
        thirds: row.thirds,
        total: row.total,
      }));
    },

    hasAnyRecord(mapUid, playerLogin): boolean {
      const row = db.queryOne<{ hit: number }>(
        "SELECT 1 AS hit FROM local_records WHERE map_uid = ? AND player_login = ? LIMIT 1",
        [mapUid, playerLogin]
      );
      return row !== null;
    },
  };
}
