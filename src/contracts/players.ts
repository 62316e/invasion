export interface PlayerRecord {
  readonly login: string;
  readonly nickname: string;
  readonly nation: string;
  readonly ip: string;
  readonly wins: number;
  readonly timePlayed: number;
  readonly updatedAt: number;
}

export interface OnlinePlayer {
  readonly login: string;
  readonly nickname: string;
  readonly playerId: number;
  readonly teamId: number;
  readonly isSpectator: boolean;
  readonly connectedAt: number;
}

export interface PlayerStore {
  upsertConnection(input: {
    readonly login: string;
    readonly nickname: string;
    readonly nation?: string;
    readonly ip?: string;
    readonly now?: number;
  }): PlayerRecord;
  addPlayTime(login: string, seconds: number, now?: number): void;
  incrementWins(login: string, now?: number): void;
  getByLogin(login: string): PlayerRecord | null;
  getByLogins(logins: readonly string[]): Map<string, PlayerRecord>;
  getTopPlaytime(limit?: number): PlayerRecord[];
  getTopWinners(limit?: number): PlayerRecord[];
  searchByQuery(query: string, limit?: number): PlayerRecord[];
  trackOnline(serverId: string, player: Omit<OnlinePlayer, "connectedAt">, now?: number): OnlinePlayer;
  trackOffline(serverId: string, login: string, now?: number): number;
  syncOnline(serverId: string, players: readonly Omit<OnlinePlayer, "connectedAt">[], now?: number): void;
  getOnline(serverId: string): OnlinePlayer[];
  getOnlinePlayer(serverId: string, login: string): OnlinePlayer | null;
  flushAllPlayTime(serverId: string, now?: number): void;
}
