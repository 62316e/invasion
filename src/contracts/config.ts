export interface DedimaniaServerConfig {
  readonly enabled: boolean;
  readonly login: string;
  readonly code: string;
  readonly url?: string;
}

export interface ServerConfig {
  readonly id: string;
  readonly host: string;
  readonly port: number;
  readonly login: string;
  readonly password: string;
  readonly apiVersion?: string;
  readonly reconnectDelayMs?: number;
  readonly maxReconnectDelayMs?: number;
  readonly dedimania?: DedimaniaServerConfig;
  readonly superAdmins?: readonly string[];
  readonly chatPrefix?: string;
}

export interface StatusHttpConfig {
  readonly enabled: boolean;
  readonly host?: string;
  readonly port?: number;
  readonly publicUrl?: string;
  readonly shutdownToken?: string;
}

export interface BackupConfig {
  readonly enabled: boolean;
  readonly dir?: string;
  readonly intervalHours?: number;
  readonly retain?: number;
}

export interface GifConfig {
  readonly apiKey: string;
  readonly cooldownSec?: number;
}

export interface InvasionConfig {
  readonly databasePath: string;
  readonly servers: readonly ServerConfig[];
  readonly statusHttp?: StatusHttpConfig;
  readonly backup?: BackupConfig;
  readonly gif?: GifConfig;
  readonly plugins?: readonly string[];
  readonly disabledPlugins?: readonly string[];
  readonly superAdmins?: readonly string[];
  readonly chatPrefix?: string;
}
