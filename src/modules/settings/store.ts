import type { DatabaseHandle, Logger, SettingsStore } from "../../contracts/index.ts";
import { SETTINGS_MIGRATIONS } from "./schema.ts";

interface SettingRow extends Record<string, unknown> {
  scope: string;
  module: string;
  key: string;
  value_json: string;
}

const GLOBAL_SCOPE = "global";

function cacheKey(scope: string, moduleName: string, key: string): string {
  return `${scope}\0${moduleName}\0${key}`;
}

export function createSettingsStore(db: DatabaseHandle, logger?: Logger): SettingsStore {
  db.runMigrations("settings", SETTINGS_MIGRATIONS);

  const cache = new Map<string, unknown>();
  const rows = db.query<SettingRow>("SELECT scope, module, key, value_json FROM settings");
  for (const row of rows) {
    try {
      cache.set(cacheKey(row.scope, row.module, row.key), JSON.parse(row.value_json));
    } catch (error) {
      logger?.warn("Invalid JSON in settings table row, falling back to raw string", {
        scope: row.scope,
        module: row.module,
        key: row.key,
        error: String(error),
      });
      cache.set(cacheKey(row.scope, row.module, row.key), row.value_json);
    }
  }

  return {
    get<T>(scope: string, moduleName: string, key: string, defaultValue: T): T {
      const k = cacheKey(scope, moduleName, key);
      if (cache.has(k)) {
        return cache.get(k) as T;
      }
      return defaultValue;
    },

    getEffective<T>(serverId: string, moduleName: string, key: string, defaultValue: T): T {
      const serverKey = cacheKey(serverId, moduleName, key);
      if (cache.has(serverKey)) {
        return cache.get(serverKey) as T;
      }
      const globalKey = cacheKey(GLOBAL_SCOPE, moduleName, key);
      if (cache.has(globalKey)) {
        return cache.get(globalKey) as T;
      }
      return defaultValue;
    },

    set(scope: string, moduleName: string, key: string, value: unknown): void {
      const serialized = JSON.stringify(value);
      const now = Math.floor(Date.now() / 1000);
      db.execute(
        `INSERT INTO settings (scope, module, key, value_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (scope, module, key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
        [scope, moduleName, key, serialized, now]
      );
      cache.set(cacheKey(scope, moduleName, key), value);
    },

    remove(scope: string, moduleName: string, key: string): boolean {
      const result = db.execute("DELETE FROM settings WHERE scope = ? AND module = ? AND key = ?", [
        scope,
        moduleName,
        key,
      ]);
      cache.delete(cacheKey(scope, moduleName, key));
      return result.changes > 0;
    },

    list(scope: string, moduleName?: string): Record<string, unknown> {
      const prefix = moduleName !== undefined ? `${scope}\0${moduleName}\0` : `${scope}\0`;
      const result: Record<string, unknown> = {};
      for (const [k, value] of cache) {
        if (!k.startsWith(prefix)) {
          continue;
        }
        const remainder = k.slice(prefix.length);
        const label = moduleName !== undefined ? remainder : remainder.replace("\0", ".");
        result[label] = value;
      }
      return result;
    },
  };
}
