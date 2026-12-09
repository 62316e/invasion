import { mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseHandle, Logger } from "../../contracts/index.ts";

export interface BackupSchedulerOptions {
  readonly db: DatabaseHandle;
  readonly dir: string;
  readonly intervalMs: number;
  readonly retain: number;
  readonly logger?: Logger;
}

export interface BackupScheduler {
  runNow(): string;
  stop(): void;
}

function formatStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${y}${m}${d}-${hh}${mm}${ss}-${ms}`;
}

export function runSqliteBackupWithRetention(db: DatabaseHandle, dir: string, retain = 7): string {
  mkdirSync(dir, { recursive: true });
  const fileName = `invasion-${formatStamp(new Date())}.sqlite`;
  const destPath = join(dir, fileName);
  db.backupTo(destPath);

  const keep = Math.max(1, Math.floor(retain));
  const backups = readdirSync(dir)
    .filter((name) => name.startsWith("invasion-") && name.endsWith(".sqlite"))
    .sort()
    .reverse();

  for (const old of backups.slice(keep)) {
    unlinkSync(join(dir, old));
  }

  return destPath;
}

export function startSqliteBackupScheduler(options: BackupSchedulerOptions): BackupScheduler {
  const { db, dir, retain, logger } = options;
  const intervalMs = Math.max(60000, Math.floor(options.intervalMs));

  const runNow = (): string => {
    const dest = runSqliteBackupWithRetention(db, dir, retain);
    logger?.info("Created SQLite online backup", { path: dest, retain });
    return dest;
  };

  const timer = setInterval(() => {
    try {
      runNow();
    } catch (error) {
      logger?.error("Scheduled SQLite backup failed", { dir, error: String(error) });
    }
  }, intervalMs);

  return {
    runNow,
    stop(): void {
      clearInterval(timer);
    },
  };
}
