import { readFileSync } from "node:fs";
import type {
  BackupConfig,
  DedimaniaServerConfig,
  InvasionConfig,
  ServerConfig,
  StatusHttpConfig,
} from "../contracts/index.ts";

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Invalid ${label}: expected object`);
  }
  return value as Record<string, unknown>;
}

function assertString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Invalid ${label}: expected non-empty string`);
  }
  return value;
}

function assertPort(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid ${label}: expected TCP port 1..65535`);
  }
  return value;
}

function parseDedimaniaConfig(raw: unknown, label: string): DedimaniaServerConfig | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const obj = assertRecord(raw, label);
  const enabled = Boolean(obj.enabled);
  const login = typeof obj.login === "string" ? obj.login : "";
  const code = typeof obj.code === "string" ? obj.code : "";
  const url = typeof obj.url === "string" && obj.url.length > 0 ? obj.url : undefined;
  if (enabled && (!login || !code)) {
    throw new Error(`Invalid ${label}: login and code are required when enabled`);
  }
  return { enabled, login, code, url };
}

function parseStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const values = raw
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  return values.length > 0 ? [...new Set(values)] : [];
}

function parseServerConfig(raw: unknown, index: number): ServerConfig {
  const obj = assertRecord(raw, `servers[${index}]`);
  const reconnectDelayMs = obj.reconnectDelayMs;
  const maxReconnectDelayMs = obj.maxReconnectDelayMs;
  const apiVersion = obj.apiVersion;

  return {
    id: assertString(obj.id, `servers[${index}].id`),
    host: assertString(obj.host, `servers[${index}].host`),
    port: assertPort(obj.port, `servers[${index}].port`),
    login: assertString(obj.login, `servers[${index}].login`),
    password: assertString(obj.password, `servers[${index}].password`),
    apiVersion: typeof apiVersion === "string" && apiVersion.length > 0 ? apiVersion : undefined,
    reconnectDelayMs: typeof reconnectDelayMs === "number" && reconnectDelayMs > 0 ? reconnectDelayMs : undefined,
    maxReconnectDelayMs:
      typeof maxReconnectDelayMs === "number" && maxReconnectDelayMs > 0 ? maxReconnectDelayMs : undefined,
    dedimania: parseDedimaniaConfig(obj.dedimania, `servers[${index}].dedimania`),
    superAdmins: parseStringArray(obj.superAdmins),
    chatPrefix: typeof obj.chatPrefix === "string" ? obj.chatPrefix : undefined,
  };
}

function parseStatusHttpConfig(raw: unknown): StatusHttpConfig | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const obj = assertRecord(raw, "statusHttp");
  const enabled = Boolean(obj.enabled);
  const host = typeof obj.host === "string" && obj.host.length > 0 ? obj.host : undefined;
  const port = typeof obj.port === "number" ? assertPort(obj.port, "statusHttp.port") : undefined;
  const publicUrl =
    typeof obj.publicUrl === "string" && obj.publicUrl.trim().length > 0
      ? obj.publicUrl.trim().replace(/\/+$/, "")
      : undefined;
  const shutdownToken =
    typeof obj.shutdownToken === "string" && obj.shutdownToken.trim().length > 0
      ? obj.shutdownToken.trim()
      : undefined;
  return { enabled, host, port, publicUrl, shutdownToken };
}

function parseBackupConfig(raw: unknown): BackupConfig | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const obj = assertRecord(raw, "backup");
  const enabled = Boolean(obj.enabled);
  const dir = typeof obj.dir === "string" && obj.dir.trim().length > 0 ? obj.dir.trim() : undefined;
  const intervalHours =
    typeof obj.intervalHours === "number" && obj.intervalHours > 0 ? obj.intervalHours : undefined;
  const retain = typeof obj.retain === "number" && obj.retain >= 1 ? Math.floor(obj.retain) : undefined;
  return { enabled, dir, intervalHours, retain };
}

export function loadConfigFromJson(jsonText: string): InvasionConfig {
  const root = assertRecord(JSON.parse(jsonText), "config");
  const databasePath = assertString(root.databasePath, "databasePath");
  if (!Array.isArray(root.servers) || root.servers.length === 0) {
    throw new Error("Invalid servers: expected non-empty array");
  }

  const seenIds = new Set<string>();
  const servers = root.servers.map((entry, idx) => {
    const parsed = parseServerConfig(entry, idx);
    if (seenIds.has(parsed.id)) {
      throw new Error(`Duplicate server id: ${parsed.id}`);
    }
    seenIds.add(parsed.id);
    return parsed;
  });

  const statusHttp = parseStatusHttpConfig(root.statusHttp);
  const backup = parseBackupConfig(root.backup);
  const plugins = parseStringArray(root.plugins);
  const disabledPlugins = parseStringArray(root.disabledPlugins);
  const superAdmins = parseStringArray(root.superAdmins);
  const chatPrefix = typeof root.chatPrefix === "string" ? root.chatPrefix : undefined;
  return { databasePath, servers, statusHttp, backup, plugins, disabledPlugins, superAdmins, chatPrefix };
}

export function loadConfigFile(filePath: string): InvasionConfig {
  return loadConfigFromJson(readFileSync(filePath, "utf8"));
}
