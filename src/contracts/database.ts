export type SqlParam = string | number | bigint | boolean | Uint8Array | null;

export interface ModuleMigration {
  readonly version: number;
  readonly sql: readonly string[];
}

export interface ExecuteResult {
  readonly changes: number;
  readonly lastInsertRowid: number | bigint;
}

export interface DatabaseHandle {
  query<T extends Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T[];
  queryOne<T extends Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T | null;
  execute(sql: string, params?: readonly SqlParam[]): ExecuteResult;
  transaction<T>(fn: () => T): T;
  runMigrations(moduleName: string, migrations: readonly ModuleMigration[]): void;
  backupTo(targetPath: string): void;
  close(): void;
}
