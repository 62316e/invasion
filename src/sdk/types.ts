import type {
  AdminGroupStore,
  ChatRouter,
  DatabaseHandle,
  DedicatedMapInfo,
  GifConfig,
  HudStore,
  Logger,
  ManiaLinkEngine,
  ManiaLinkNode,
  MatchEvent,
  MatchPhase,
  PlayerStore,
  PluginWidgetDescriptor,
  ResolvedTheme,
  RpcClient,
  RpcClientState,
  ServerConfig,
  SettingsStore,
  ThemeProvider,
  WidgetDefaultLayout,
  XmlRpcCodec,
} from "../contracts/index.ts";
import type { MxSite } from "./services.ts";

export interface ServerSnapshot {
  readonly id: string;
  readonly serverLogin: string;
  readonly serverName: string;
  readonly serverComment: string;
  readonly serverPrivate: boolean;
  readonly serverVersion: string;
  readonly serverBuild: string;
  readonly serverPath: string;
  readonly titleId: string;
  readonly scriptName?: string;
  readonly hasGravity?: boolean;
  readonly mxSite: MxSite;
  readonly state: RpcClientState;
  readonly phase: MatchPhase;
  readonly currentMap: DedicatedMapInfo | null;
  readonly nextMap: DedicatedMapInfo | null;
  readonly nextMapIsJukeboxed: boolean;
  readonly onlineCount: number;
  readonly spectatorCount: number;
  readonly maxPlayers: number;
  readonly maxSpectators: number;
}

export type ExtendLimitResult =
  | { readonly ok: true; readonly kind: "time"; readonly addedSeconds: number; readonly newLimit: number }
  | { readonly ok: true; readonly kind: "points"; readonly addedPoints: number; readonly newLimit: number }
  | { readonly ok: false; readonly reason: string };

export interface ServerHandle {
  readonly id: string;
  readonly config: ServerConfig;
  readonly rpc: RpcClient;
  snapshot(): ServerSnapshot;
  setNextMapOverride(map: DedicatedMapInfo | null, isJukeboxed: boolean): void;
  sendChat(message: string): Promise<void>;
  sendChatToLogin(login: string, message: string): Promise<void>;
  sendNoticeToLogin(login: string, message: string, avatarLogin?: string, variant?: number): Promise<void>;
  sendManiaLinkAll(xml: string, timeout?: number, hideClick?: boolean): Promise<void>;
  sendManiaLinkToLogin(login: string, xml: string, timeout?: number, hideClick?: boolean): Promise<void>;
  hideAllManiaLinks(): Promise<void>;
  skipMap(): Promise<void>;
  restartMap(): Promise<void>;
  extendLimit(amount?: number): Promise<ExtendLimitResult>;
  setTempLimit(amount: number): Promise<ExtendLimitResult>;
  resetLimit(): Promise<ExtendLimitResult>;
  setBaseLimit(amount: number): Promise<ExtendLimitResult>;
  chooseNextMap(fileName: string): Promise<void>;
  addMapFromBytes(relativePath: string, bytes: Uint8Array): Promise<(DedicatedMapInfo & { copperPrice: number }) | null>;
  removeMap(fileName: string, eraseFile?: boolean): Promise<boolean>;
  saveMatchSettings(): Promise<boolean>;
  kickPlayer(login: string, reason?: string): Promise<void>;
  banPlayer(login: string, reason?: string): Promise<void>;
  unbanPlayer(login: string): Promise<void>;
  blacklistPlayer(login: string): Promise<void>;
  unblacklistPlayer(login: string): Promise<void>;
  addGuest(login: string): Promise<void>;
  removeGuest(login: string): Promise<void>;
  saveBlackList(): Promise<boolean>;
  saveGuestList(): Promise<boolean>;
  getBanList(): Promise<string[]>;
  getBlackList(): Promise<string[]>;
  getGuestList(): Promise<string[]>;
  getIgnoreList(): Promise<string[]>;
  cleanBanList(): Promise<void>;
  cleanBlackList(): Promise<void>;
  mutePlayer(login: string): Promise<void>;
  unmutePlayer(login: string): Promise<void>;
  forceSpectator(login: string, mode?: 0 | 1 | 2 | 3): Promise<void>;
  endRound(): Promise<void>;
  endWarmUp(): Promise<void>;
  setPause(paused: boolean): Promise<void>;
  getServerPlanets(): Promise<number>;
  payPlanets(login: string, amount: number, label: string): Promise<number>;
  sendBill(fromLogin: string, amount: number, label: string, destinationLogin?: string): Promise<number>;
  getValidationReplay(login: string): Promise<Uint8Array>;
  getBestGhostReplay(login: string): Promise<Uint8Array>;
  getCurrentRankings?(): Promise<
    readonly {
      readonly login: string;
      readonly bestTime: number;
      readonly bestCheckpoints: readonly number[];
    }[]
  >;
  triggerModeScriptEvent(method: string, params?: readonly string[]): Promise<void>;
}

export interface PluginEventMap {
  serverSync: {
    readonly server: ServerHandle;
    readonly currentMap: (DedicatedMapInfo & { copperPrice: number }) | null;
    readonly mapList: readonly (DedicatedMapInfo & { copperPrice: number })[];
  };
  mapBegin: {
    readonly server: ServerHandle;
    readonly map: (DedicatedMapInfo & { copperPrice: number }) | null;
  };
  mapEnd: {
    readonly server: ServerHandle;
    readonly finishedMap: DedicatedMapInfo | null;
  };
  phaseChange: {
    readonly server: ServerHandle;
    readonly from: MatchPhase;
    readonly to: MatchPhase;
    readonly event: MatchEvent;
  };
  playerConnect: {
    readonly server: ServerHandle;
    readonly login: string;
    readonly nickname: string;
    readonly nation: string;
    readonly isSpectator: boolean;
  };
  playerDisconnect: {
    readonly server: ServerHandle;
    readonly login: string;
    readonly nickname: string;
  };
  checkpoint: {
    readonly server: ServerHandle;
    readonly login: string;
    readonly timeMs: number;
    readonly checkpointIndex: number;
    readonly isFinish: boolean;
  };
  finish: {
    readonly server: ServerHandle;
    readonly login: string;
    readonly nickname: string;
    readonly timeMs: number;
    readonly checkpoints: readonly number[];
    readonly map: DedicatedMapInfo;
  };
  billUpdated: {
    readonly server: ServerHandle;
    readonly billId: number;
    readonly state: number;
    readonly stateName: string;
  };
  rawCallback: {
    readonly server: ServerHandle;
    readonly method: string;
    readonly params: readonly unknown[];
  };
  modeScriptCallback: {
    readonly server: ServerHandle;
    readonly name: string;
    readonly args: readonly string[];
  };
  serverStop: {
    readonly server: ServerHandle;
  };
}

export type PluginEventName = keyof PluginEventMap;
export type PluginEventHandler<K extends PluginEventName> = (payload: PluginEventMap[K]) => Promise<void> | void;

export interface PluginEventBus {
  on<K extends PluginEventName>(event: K, handler: PluginEventHandler<K>): () => void;
  emit<K extends PluginEventName>(event: K, payload: PluginEventMap[K]): Promise<void>;
}

export interface SdkHudApi {
  readonly store: HudStore;
  registerWidget(descriptor: PluginWidgetDescriptor<ServerHandle>): void;
  registerDefaultLayout(layout: WidgetDefaultLayout): void;
  renderPlayer(server: ServerHandle, login: string, force?: boolean): Promise<void>;
  renderServer(server: ServerHandle, force?: boolean): Promise<void>;
  openWindow(server: ServerHandle, login: string, name: string, node: ManiaLinkNode): Promise<void>;
  closeWindow(server: ServerHandle, login: string): Promise<void>;
  getAssetsBaseUrl(serverId?: string): string | undefined;
}

export interface SdkServicesRegistry {
  provide<T>(name: string, service: T): void;
  get<T>(name: string): T | undefined;
}

export interface ServerStatusExtension {
  readonly dedimaniaOpen?: boolean;
  readonly dedimaniaPending?: number;
}

export interface PluginErrorNotifyOptions {
  readonly level?: "warn" | "error";
  readonly adminsOnly?: boolean;
  readonly cooldownMs?: number;
  readonly error?: unknown;
}

export type PluginHttpHandler = (req: Request, url: URL) => Promise<Response | null> | Response | null;

export interface PluginSdk {
  readonly version: string;
  readonly replaysDir?: string;
  readonly gifConfig?: GifConfig;
  readonly db: DatabaseHandle;
  readonly logger: Logger;
  readonly settings: SettingsStore;
  readonly players: PlayerStore;
  readonly adminGroups: AdminGroupStore;
  readonly chat: ChatRouter;
  readonly manialink: ManiaLinkEngine;
  readonly theme: ThemeProvider;
  readonly xmlRpcCodec: XmlRpcCodec;
  readonly events: PluginEventBus;
  readonly hud: SdkHudApi;
  readonly services: SdkServicesRegistry;
  readonly servers: {
    get(id: string): ServerHandle | undefined;
    list(): readonly ServerHandle[];
  };
  getTheme(serverId: string): ResolvedTheme;
  getReplaysBaseUrl(serverId?: string): string | undefined;
  formatPlayer(serverId: string, login: string, resetColor?: string): string;
  formatMap(name: string, resetColor?: string): string;
  hasPermission(serverId: string, login: string, permission: string): boolean;
  reportPluginError(
    serverId: string,
    pluginName: string,
    message: string,
    options?: PluginErrorNotifyOptions
  ): Promise<void>;
  registerStatusContributor(fn: (serverId: string) => ServerStatusExtension): void;
  registerHttpRoute(prefix: string, handler: PluginHttpHandler): () => void;
}

export interface SdkPlugin {
  readonly name: string;
  setup(sdk: PluginSdk): void | Promise<void>;
}

export function definePlugin(plugin: SdkPlugin): SdkPlugin {
  return plugin;
}
