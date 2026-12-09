import type { ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = ["players"] as const;

export const PLAYERS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS players (
        login TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        nation TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        wins INTEGER NOT NULL DEFAULT 0,
        time_played INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_players_updated ON players (updated_at)`,
      `CREATE INDEX IF NOT EXISTS idx_players_wins ON players (wins DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_players_time_played ON players (time_played DESC)`,
    ],
  },
];
