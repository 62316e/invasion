import type { ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = ["settings"] as const;

export const SETTINGS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS settings (
        scope TEXT NOT NULL,
        module TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (scope, module, key)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_settings_scope_module ON settings (scope, module)`,
    ],
  },
];
