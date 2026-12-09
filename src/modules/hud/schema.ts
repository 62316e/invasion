import type { ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = ["widget_positions"] as const;

export const HUD_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS widget_positions (
        player_login TEXT NOT NULL,
        game_mode TEXT NOT NULL,
        widget_id TEXT NOT NULL,
        pos_x REAL NOT NULL,
        pos_y REAL NOT NULL,
        visible INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (player_login, game_mode, widget_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_widget_positions_player ON widget_positions (player_login, game_mode)`,
    ],
  },
];
