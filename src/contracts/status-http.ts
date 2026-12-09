export interface StatusServerEntry {
  readonly id: string;
  readonly serverLogin: string;
  readonly serverName: string;
  readonly state: string;
  readonly onlineCount: number;
  readonly mapUid: string | null;
  readonly mapName: string | null;
  readonly dedimaniaOpen: boolean;
  readonly dedimaniaPending: number;
}

export interface StatusSnapshot {
  readonly name: string;
  readonly version: string;
  readonly uptimeSec: number;
  readonly rssMb: number;
  readonly servers: readonly StatusServerEntry[];
}

export interface StatusHttpServer {
  readonly port: number;
  readonly url: string;
  stop(): void;
}
