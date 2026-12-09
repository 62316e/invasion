import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqliteDatabase, runSqliteBackupWithRetention } from "../src/modules/sqlite/index.ts";

describe("sqlite module", () => {
  test("runs module migrations idempotently and supports transactions", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const migrations = [
        {
          version: 1,
          sql: ["CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)"],
        },
        {
          version: 2,
          sql: ["ALTER TABLE items ADD COLUMN weight INTEGER NOT NULL DEFAULT 0"],
        },
      ];

      db.runMigrations("test_mod", migrations);
      db.runMigrations("test_mod", migrations);

      db.transaction(() => {
        db.execute("INSERT INTO items (label, weight) VALUES (?, ?)", ["alpha", 10]);
        db.execute("INSERT INTO items (label, weight) VALUES (?, ?)", ["beta", 20]);
      });

      const rows = db.query<{ label: string; weight: number }>("SELECT label, weight FROM items ORDER BY id");
      expect(rows).toEqual([
        { label: "alpha", weight: 10 },
        { label: "beta", weight: 20 },
      ]);
    } finally {
      db.close();
    }
  });

  test("enables WAL on file database and creates valid online backup", () => {
    const dir = mkdtempSync(join(tmpdir(), "invasion-sqlite-"));
    const mainPath = join(dir, "main.sqlite");
    const backupPath = join(dir, "backup.sqlite");

    const db = openSqliteDatabase(mainPath);
    try {
      const modeRow = db.queryOne<{ journal_mode: string }>("PRAGMA journal_mode");
      expect(modeRow?.journal_mode.toLowerCase()).toBe("wal");

      db.runMigrations("demo", [{ version: 1, sql: ["CREATE TABLE demo (k TEXT PRIMARY KEY)"] }]);
      db.execute("INSERT INTO demo (k) VALUES (?)", ["saved"]);
      db.backupTo(backupPath);
    } finally {
      db.close();
    }

    const restored = openSqliteDatabase(backupPath);
    try {
      const row = restored.queryOne<{ k: string }>("SELECT k FROM demo WHERE k = ?", ["saved"]);
      expect(row).toEqual({ k: "saved" });
    } finally {
      restored.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("prunes older scheduled backups beyond retain limit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "invasion-backup-retain-"));
    const mainPath = join(dir, "main.sqlite");
    const backupsDir = join(dir, "backups");
    const db = openSqliteDatabase(mainPath);
    try {
      runSqliteBackupWithRetention(db, backupsDir, 2);
      await Bun.sleep(10);
      runSqliteBackupWithRetention(db, backupsDir, 2);
      await Bun.sleep(10);
      runSqliteBackupWithRetention(db, backupsDir, 2);
      const files = readdirSync(backupsDir).filter((f) => f.endsWith(".sqlite"));
      expect(files).toHaveLength(2);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
