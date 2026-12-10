import type { DedicatedMapInfo } from "../contracts/index.ts";

export type MxSite = "tm" | "sm";

export interface MxMapSummary {
  readonly mapId: number;
  readonly mapUid: string;
  readonly name: string;
  readonly author: string;
  readonly environment: string;
  readonly mood: string;
  readonly titlePack: string;
  readonly awards: number;
  readonly lengthMs: number;
}

export interface MxDownloadResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly bytes?: Uint8Array;
}

export interface MxWorldRecord {
  readonly mapId: number;
  readonly timeMs: number;
  readonly holder: string;
  readonly replayId?: number;
  readonly replayUrl?: string;
}

export interface MxRandomOptions {
  readonly environment?: string;
  readonly minLengthMs?: number;
  readonly maxLengthMs?: number;
  readonly author?: string;
  readonly minAwards?: number;
  readonly count?: number;
}

export interface ManiaExchangeClient {
  readonly lastError?: string | null;
  getMapById(site: MxSite, mapId: number): Promise<MxMapSummary | null>;
  getMapByUid(site: MxSite, uid: string): Promise<MxMapSummary | null>;
  getWorldRecord(site: MxSite, mapId: number): Promise<MxWorldRecord | null>;
  getReplays?(site: MxSite, mapId: number, limit?: number): Promise<MxWorldRecord[]>;
  searchMaps(site: MxSite, query: string, limit?: number): Promise<MxMapSummary[]>;
  getRandomMaps?(site: MxSite, options?: MxRandomOptions): Promise<MxMapSummary[]>;
  getMapPackMaps?(site: MxSite, packId: number): Promise<MxMapSummary[]>;
  downloadMap(site: MxSite, mapId: number): Promise<MxDownloadResult>;
}

export interface MapRecord extends DedicatedMapInfo {
  readonly nameStripped: string;
  readonly copperPrice: number;
  readonly addedAt: number;
}

export interface GbxMapHeader {
  readonly uid: string;
  readonly name: string;
  readonly author: string;
  readonly authorNick?: string;
  readonly environment: string;
  readonly mood: string;
  readonly bronzeTime: number;
  readonly silverTime: number;
  readonly goldTime: number;
  readonly authorTime: number;
  readonly copperPrice: number;
  readonly lapRace: boolean;
  readonly nbLaps: number;
  readonly nbCheckpoints: number;
  readonly validated: boolean;
}

export interface JukeboxEntry {
  readonly mapUid: string;
  readonly fileName: string;
  readonly mapName: string;
  readonly requestedBy: string;
  readonly queuedAt: number;
}

export interface MapHistoryEntry {
  readonly id: number;
  readonly serverId: string;
  readonly mapUid: string;
  readonly mapName: string;
  readonly fileName: string;
  readonly playedAt: number;
}

export interface MapStore {
  upsertMaps(
    maps: readonly (DedicatedMapInfo & { readonly nameStripped: string; readonly copperPrice?: number })[],
    now?: number
  ): void;
  updateLapInfo(uid: string, nbLaps: number, nbCheckpoints: number): void;
  getByUid(uid: string): MapRecord | null;
  getByUids(uids: readonly string[]): Map<string, MapRecord>;
  search(query: string, limit?: number): MapRecord[];
  listAll(limit?: number, offset?: number): MapRecord[];
  syncServerPool(serverId: string, uids: readonly string[]): void;
  removeFromServerPool(serverId: string, uid: string): void;
  getServerPool(serverId: string): MapRecord[];
  enqueueJukebox(serverId: string, entry: Omit<JukeboxEntry, "queuedAt">, now?: number): boolean;
  prependJukebox(serverId: string, entry: Omit<JukeboxEntry, "queuedAt">, now?: number): boolean;
  dequeueJukebox(serverId: string): JukeboxEntry | null;
  peekJukebox(serverId: string): JukeboxEntry | null;
  removeFromJukebox(serverId: string, requestedBy: string): JukeboxEntry | null;
  clearJukebox(serverId: string): void;
  getJukebox(serverId: string): JukeboxEntry[];
  getPlayerJukeboxCount(serverId: string, requestedBy: string): number;
  recordHistory(serverId: string, entry: { readonly mapUid: string; readonly mapName: string; readonly fileName: string }, now?: number): void;
  getHistory(serverId: string, limit?: number): MapHistoryEntry[];
  parseGbxHeader(data: Uint8Array): GbxMapHeader | null;
}

export type RecordScoreType = "time" | "score";

export interface LocalRecord {
  readonly id: number;
  readonly mapUid: string;
  readonly playerLogin: string;
  readonly nbLaps: number;
  readonly scoreType: RecordScoreType;
  readonly score: number;
  readonly nbFinish: number;
  readonly avgScore: number;
  readonly checkpoints: readonly number[];
  readonly updatedAt: number;
  readonly rank: number;
}

export interface RecordSubmitInput {
  readonly mapUid: string;
  readonly playerLogin: string;
  readonly nbLaps: number;
  readonly score: number;
  readonly checkpoints: readonly number[];
  readonly scoreType?: RecordScoreType;
  readonly now?: number;
}

export type RecordSubmitOutcome = "new" | "improved" | "equal" | "worse";

export interface RecordSubmitResult {
  readonly outcome: RecordSubmitOutcome;
  readonly record: LocalRecord;
  readonly previousScore: number | null;
  readonly previousRank: number | null;
}

export interface ServerRankEntry {
  readonly playerLogin: string;
  readonly rank: number;
  readonly recordCount: number;
  readonly averageRank: number;
  readonly rankSum: number;
}

export interface TopSumEntry {
  readonly rank: number;
  readonly playerLogin: string;
  readonly firsts: number;
  readonly seconds: number;
  readonly thirds: number;
  readonly total: number;
}

export interface LocalRecordStore {
  submit(input: RecordSubmitInput): RecordSubmitResult;
  getMapRecords(mapUid: string, nbLaps: number, limit?: number, scoreType?: RecordScoreType): LocalRecord[];
  getPlayerRecord(mapUid: string, playerLogin: string, nbLaps: number, scoreType?: RecordScoreType): LocalRecord | null;
  deleteRecord(mapUid: string, playerLogin: string, nbLaps: number, scoreType?: RecordScoreType): boolean;
  getPlayerRecordCount(playerLogin: string, scoreType?: RecordScoreType): number;
  getServerRankings(mapLaps: ReadonlyMap<string, number>, limit?: number, scoreType?: RecordScoreType): ServerRankEntry[];
  getTopSums?(mapLaps: ReadonlyMap<string, number>, limit?: number, scoreType?: RecordScoreType): TopSumEntry[];
  hasAnyRecord?(mapUid: string, playerLogin: string): boolean;
}

export interface DedimaniaService {
  getRecords(serverId: string): readonly DedimaniaRecord[];
  getPlayerRecord(serverId: string, login: string): DedimaniaRecord | null;
  flushOutbox(serverId: string): Promise<number>;
  getPlayerKnownUids?(login: string): Promise<ReadonlySet<string>>;
  hasPlayerRecordOnMap?(login: string, mapUid: string): Promise<boolean | null>;
  getPlayerMapRanks?(login: string): ReadonlyMap<string, number>;
}

export interface DedimaniaRecord {
  readonly login: string;
  readonly nickName: string;
  readonly best: number;
  readonly rank: number;
  readonly maxRank: number;
  readonly checkpoints: readonly number[];
}

export type DonationStatus = "pending" | "paid" | "refused" | "error";

export interface DonationRecord {
  readonly id: number;
  readonly serverId: string;
  readonly playerLogin: string;
  readonly destinationLogin: string;
  readonly amount: number;
  readonly billId: number;
  readonly status: DonationStatus;
  readonly createdAt: number;
}

export interface TopDonatorEntry {
  readonly rank: number;
  readonly playerLogin: string;
  readonly totalAmount: number;
  readonly count: number;
}

export interface DonationStore {
  createPendingBill(input: {
    readonly serverId: string;
    readonly playerLogin: string;
    readonly destinationLogin: string;
    readonly amount: number;
    readonly billId: number;
    readonly now?: number;
  }): DonationRecord;
  resolveBill(serverId: string, billId: number, status: Exclude<DonationStatus, "pending">): DonationRecord | null;
  getTopDonators(serverId: string, limit?: number): TopDonatorEntry[];
  getPlayerTotal(serverId: string, playerLogin: string): number;
}

export interface MapKarmaSummary {
  readonly mapUid: string;
  readonly positive: number;
  readonly negative: number;
  readonly total: number;
  readonly percentage: number;
}

export interface MapRatingStore {
  vote(mapUid: string, playerLogin: string, rating: 1 | -1, now?: number): MapKarmaSummary;
  getSummary(mapUid: string): MapKarmaSummary;
  getPlayerVote(mapUid: string, playerLogin: string): 1 | -1 | null;
}

export type VoteKind = "skip" | "restart" | "extend" | "custom";

export interface ActiveVote {
  readonly id: string;
  readonly serverId: string;
  readonly kind: VoteKind;
  readonly label: string;
  readonly startedBy: string;
  readonly ratio: number;
  readonly startedAt: number;
  readonly expiresAt: number;
  readonly yesLogins: readonly string[];
  readonly noLogins: readonly string[];
}

export type VoteResolution = "passed" | "failed" | "cancelled" | "expired";

export interface VoteCastResult {
  readonly accepted: boolean;
  readonly reason?: string;
  readonly vote: ActiveVote | null;
  readonly resolution?: VoteResolution;
}

export interface VoteManager {
  startVote(input: {
    readonly serverId: string;
    readonly kind: VoteKind;
    readonly label: string;
    readonly startedBy: string;
    readonly eligibleVoters: number;
    readonly ratio?: number;
    readonly durationMs?: number;
    readonly now?: number;
  }): {
    readonly started: boolean;
    readonly reason?: string;
    readonly vote: ActiveVote | null;
    readonly resolution?: VoteResolution;
  };
  castVote(serverId: string, login: string, choice: "yes" | "no", eligibleVoters: number, now?: number): VoteCastResult;
  cancelVote(serverId: string): ActiveVote | null;
  passVote(serverId: string): ActiveVote | null;
  getActiveVote(serverId: string): ActiveVote | null;
  expireIfNeeded(serverId: string, now?: number): ActiveVote | null;
}
