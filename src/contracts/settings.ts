export interface SettingsStore {
  get<T>(scope: string, moduleName: string, key: string, defaultValue: T): T;
  getEffective<T>(serverId: string, moduleName: string, key: string, defaultValue: T): T;
  set(scope: string, moduleName: string, key: string, value: unknown): void;
  remove(scope: string, moduleName: string, key: string): boolean;
  list(scope: string, moduleName?: string): Record<string, unknown>;
}
