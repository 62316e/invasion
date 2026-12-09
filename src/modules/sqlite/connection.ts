import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseHandle, ExecuteResult, ModuleMigration, SqlParam } from "../../contracts/index.ts";
import { INIT_MIGRATIONS_TABLE_SQL } from "./schema.ts";

export function openSqliteDatabase(path: string): DatabaseHandle {
  const isMemory = path === ":memory:";
  if (!isMemory) {
    mkdirSync(dirname(path), { recursive: true });
  }

  const db = new Database(path, { create: true, strict: true });

  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA busy_timeout = 5000");
  db.run("PRAGMA temp_store = MEMORY");
  db.run("PRAGMA cache_size = -64000");
  if (!isMemory) {
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
  }

  db.run(INIT_MIGRATIONS_TABLE_SQL);

  const runInTransaction = <T>(fn: () => T): T => {
    const tx = db.transaction(fn);
    return tx();
  };

  return {
    query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T[] {
      return db.query(sql).all(...params) as T[];
    },

    queryOne<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T | null {
      const row = db.query(sql).get(...params) as T | null | undefined;
      return row ?? null;
    },

    execute(sql: string, params: readonly SqlParam[] = []): ExecuteResult {
      const result = db.query(sql).run(...params);
      return {
        changes: result.changes,
        lastInsertRowid: result.lastInsertRowid,
      };
    },

    transaction: runInTransaction,

    runMigrations(moduleName: string, migrations: readonly ModuleMigration[]): void {
      const sorted = [...migrations].sort((a, b) => a.version - b.version);
      const appliedRows = db
        .query("SELECT version FROM schema_migrations WHERE module_name = ?")
        .all(moduleName) as { version: number }[];
      const applied = new Set(appliedRows.map((row) => row.version));

      runInTransaction(() => {
        for (const migration of sorted) {
          if (applied.has(migration.version)) {
            continue;
          }
          for (const statement of migration.sql) {
            db.run(statement);
          }
          db.query(
            "INSERT INTO schema_migrations (module_name, version, applied_at) VALUES (?, ?, ?)"
          ).run(moduleName, migration.version, Math.floor(Date.now() / 1000));
        }
      });
    },

    backupTo(targetPath: string): void {
      mkdirSync(dirname(targetPath), { recursive: true });
      db.query("VACUUM INTO ?").run(targetPath);
    },

    close(): void {
      db.close(false);
    },
  };
}
