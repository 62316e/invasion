import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = ["chat_logs"] as const;

const CHATLOG_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS chat_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        player_login TEXT NOT NULL,
        nickname TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_chat_logs_server ON chat_logs (server_id, id DESC)`,
    ],
  },
];

export interface StoredChatLog {
  readonly id: number;
  readonly serverId: string;
  readonly playerLogin: string;
  readonly nickname: string;
  readonly message: string;
  readonly createdAt: number;
}

export interface ChatLogStore {
  append(input: {
    readonly serverId: string;
    readonly playerLogin: string;
    readonly nickname: string;
    readonly message: string;
    readonly now?: number;
  }): void;
  listRecent(serverId: string, limit?: number): StoredChatLog[];
}

interface ChatLogRow extends Record<string, unknown> {
  id: number;
  server_id: string;
  player_login: string;
  nickname: string;
  message: string;
  created_at: number;
}

const MAX_RETAINED_PER_SERVER = 500;

export function createChatLogStore(db: DatabaseHandle): ChatLogStore {
  db.runMigrations("chatlog", CHATLOG_MIGRATIONS);

  return {
    append(input): void {
      const ts = input.now ?? Math.floor(Date.now() / 1000);
      db.execute(
        "INSERT INTO chat_logs (server_id, player_login, nickname, message, created_at) VALUES (?, ?, ?, ?, ?)",
        [input.serverId, input.playerLogin, input.nickname, input.message, ts]
      );
      db.execute(
        `DELETE FROM chat_logs WHERE server_id = ? AND id NOT IN (
           SELECT id FROM chat_logs WHERE server_id = ? ORDER BY id DESC LIMIT ?
         )`,
        [input.serverId, input.serverId, MAX_RETAINED_PER_SERVER]
      );
    },

    listRecent(serverId, limit = 100): StoredChatLog[] {
      const rows = db.query<ChatLogRow>(
        "SELECT id, server_id, player_login, nickname, message, created_at FROM chat_logs WHERE server_id = ? ORDER BY id DESC LIMIT ?",
        [serverId, Math.max(1, Math.floor(limit))]
      );
      return rows.map((row) => ({
        id: row.id,
        serverId: row.server_id,
        playerLogin: row.player_login,
        nickname: row.nickname,
        message: row.message,
        createdAt: row.created_at,
      }));
    },
  };
}
