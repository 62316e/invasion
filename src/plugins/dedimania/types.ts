import type { DedimaniaRecord } from "../../sdk/index.ts";

export interface DedimaniaPlayerInfo {
  readonly login: string;
  readonly maxRank: number;
  readonly banned: boolean;
}

export interface DedimaniaSessionInfo {
  readonly sessionId: string;
  readonly maxRank: number;
}

export interface DedimaniaMapPayload {
  readonly uid: string;
  readonly name: string;
  readonly environment: string;
  readonly author: string;
  readonly nbCheckpoints: number;
  readonly nbLaps: number;
  readonly authorTime: number;
}

export interface DedimaniaServerPayload {
  readonly srvName: string;
  readonly comment: string;
  readonly isPrivate: boolean;
  readonly numPlayers: number;
  readonly maxPlayers: number;
  readonly numSpecs: number;
  readonly maxSpecs: number;
}

export interface DedimaniaTimeEntry {
  readonly login: string;
  readonly best: number;
  readonly checkpoints: readonly number[];
}

export interface DedimaniaSubmitResult {
  readonly submitted: boolean;
  readonly reason?: string;
  readonly records: readonly DedimaniaRecord[];
}

export interface DedimaniaClient {
  readonly isOpen: boolean;
  readonly circuitOpen: boolean;
  readonly lastError: string | null;
  readonly serverMaxRank: number;
  readonly currentMapUid: string | null;
  openSession(input: {
    readonly serverVersion: string;
    readonly serverBuild: string;
    readonly packmask: string;
    readonly path: string;
    readonly game?: string;
  }): Promise<DedimaniaSessionInfo | null>;
  checkSession(): Promise<boolean>;
  fetchMapRecords(input: {
    readonly map: DedimaniaMapPayload;
    readonly gameMode: "TA" | "Rounds";
    readonly server: DedimaniaServerPayload;
    readonly players: readonly { readonly login: string; readonly isSpec: boolean }[];
  }): Promise<readonly DedimaniaRecord[]>;
  playerConnect(input: {
    readonly login: string;
    readonly nickName: string;
    readonly path: string;
    readonly isSpec: boolean;
  }): Promise<DedimaniaPlayerInfo | null>;
  playerDisconnect(login: string): Promise<void>;
  updateServerPlayers(input: {
    readonly server: DedimaniaServerPayload;
    readonly mapUid: string;
    readonly gameMode: "TA" | "Rounds";
    readonly players: readonly { readonly login: string; readonly isSpec: boolean }[];
  }): Promise<void>;
  submitTimes(input: {
    readonly map: DedimaniaMapPayload;
    readonly gameMode: "TA" | "Rounds";
    readonly times: readonly DedimaniaTimeEntry[];
    readonly vReplay: Uint8Array;
    readonly vReplayChecks?: string;
    readonly top1GReplay?: Uint8Array;
  }): Promise<DedimaniaSubmitResult>;
  stagePendingTimes(input: {
    readonly map: DedimaniaMapPayload;
    readonly gameMode: "TA" | "Rounds";
    readonly times: readonly DedimaniaTimeEntry[];
    readonly vReplay: Uint8Array;
    readonly vReplayChecks?: string;
    readonly top1GReplay?: Uint8Array;
  }): void;
  flushPending(mapUid?: string): Promise<number>;
  getPendingCount(): number;
  recordLocalRun(input: {
    readonly login: string;
    readonly nickName: string;
    readonly time: number;
    readonly checkpoints: readonly number[];
  }): { readonly rank: number; readonly previousBest: number | null } | null;
  clearMapRecords(): void;
  getCachedRecords(): readonly DedimaniaRecord[];
  getPlayerMaxRank(login: string): number;
}
