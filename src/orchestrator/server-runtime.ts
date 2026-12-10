import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type {
  ChatRouter,
  DedicatedCallback,
  DedicatedMapInfo,
  Logger,
  ManiaLinkEngine,
  MatchEvent,
  PlayerStore,
  ServerConfig,
  SettingsStore,
  ThemeProvider,
  XmlRpcStruct,
} from "../contracts/index.ts";
import { createGbxRpcClient } from "../modules/gbx-rpc/index.ts";
import { createMatchStateMachine } from "../modules/match-state/index.ts";
import {
  extractGbxAuthorNick,
  extractGbxMapInfo,
  safeDisplayName,
  sanitizeManiaText,
  type ExtendLimitResult,
  type PluginEventBus,
  type ServerHandle,
  type ServerSnapshot,
} from "../sdk/index.ts";
import { INVASION_VERSION } from "../version.ts";
import { resolveServerTheme } from "./formatting.ts";

export interface ServerRuntimeDeps {
  readonly config: ServerConfig;
  readonly defaultChatPrefix?: string;
  readonly logger: Logger;
  readonly players: PlayerStore;
  readonly settings: SettingsStore;
  readonly chat: ChatRouter;
  readonly manialink: ManiaLinkEngine;
  readonly theme: ThemeProvider;
  readonly events: PluginEventBus;
  readonly onHudRefresh?: (serverId: string, login?: string, force?: boolean) => Promise<void>;
  readonly onHudShutdown?: (serverId: string) => Promise<void>;
}

export interface ServerRuntime extends ServerHandle {
  start(): Promise<void>;
  stop(): Promise<void>;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseMapInfo(raw: unknown): (DedicatedMapInfo & { copperPrice: number }) | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const s = raw as XmlRpcStruct;
  const uid = asString(s.UId);
  if (!uid) {
    return null;
  }
  return {
    uid,
    name: asString(s.Name),
    fileName: asString(s.FileName),
    author: asString(s.Author),
    environment: asString(s.Environnement),
    mood: asString(s.Mood),
    bronzeTime: asNumber(s.BronzeTime),
    silverTime: asNumber(s.SilverTime),
    goldTime: asNumber(s.GoldTime),
    authorTime: asNumber(s.AuthorTime),
    copperPrice: asNumber(s.CopperPrice),
    lapRace: Boolean(s.LapRace),
    nbLaps: asNumber(s.NbLaps),
    nbCheckpoints: asNumber(s.NbCheckpoints),
  };
}

function isSpectatorFromStruct(s: XmlRpcStruct): boolean {
  if (typeof s.SpectatorStatus === "number") {
    return s.SpectatorStatus % 10 !== 0;
  }
  if (typeof s.Flags === "number") {
    return s.Flags % 10 !== 0;
  }
  return false;
}

export function createServerRuntime(deps: ServerRuntimeDeps): ServerRuntime {
  const { config, players, settings, chat, manialink, theme, events, onHudRefresh, onHudShutdown } = deps;
  const logger = deps.logger.child({ serverId: config.id });
  const rpc = createGbxRpcClient(config, logger);

  let serverLogin = config.id;
  let serverName = config.id;
  let serverComment = "";
  let serverPrivate = false;
  let maxPlayers = 32;
  let maxSpecs = 32;
  let serverVersion = "";
  let serverBuild = "";
  let titleId = "";
  let scriptName = "";
  let hasGravity = false;
  let serverPath = "World|Europe";
  let isDedicated = true;
  let serverPlayerId = 0;
  let manualChatRouting = false;
  let currentMap: DedicatedMapInfo | null = null;
  let nextMap: DedicatedMapInfo | null = null;
  let nextMapIsJukeboxed = false;
  let mapsDir = "";
  let initialTimeLimit: number | null = null;
  let initialPointsLimit: number | null = null;
  let limitExtended = false;

  interface GbxFileInfo {
    readonly authorNick: string;
    readonly nbCheckpoints: number;
    readonly nbLaps: number;
  }
  const gbxInfoByFile = new Map<string, GbxFileInfo>();
  const checkpointsByLogin = new Map<string, number[]>();
  const lastFinishKeyByLogin = new Map<
    string,
    { mapUid: string; score: number; receivedAt: number; source: "waypoint" | "legacy" }
  >();
  const commandTimestampsByLogin = new Map<string, number[]>();

  const normalizeMapFileKey = (fileName: string): string => fileName.replaceAll("\\", "/").replace(/^\/+/, "");

  const readGbxFileInfo = (bytes: Uint8Array): GbxFileInfo => {
    const info = extractGbxMapInfo(bytes);
    return {
      authorNick: extractGbxAuthorNick(bytes),
      nbCheckpoints: info?.nbCheckpoints ?? 0,
      nbLaps: info?.nbLaps ?? 0,
    };
  };

  const resolveGbxFileInfo = (fileName: string): GbxFileInfo | undefined => {
    const key = normalizeMapFileKey(fileName);
    if (!key) {
      return undefined;
    }
    const cached = gbxInfoByFile.get(key);
    if (cached !== undefined) {
      return cached;
    }
    if (!mapsDir || key.includes("..") || key.includes("\0")) {
      return undefined;
    }
    let fd: number | null = null;
    try {
      const baseDir = existsSync(mapsDir) ? realpathSync(mapsDir) : resolve(mapsDir);
      const prefix = baseDir.endsWith(sep) ? baseDir : `${baseDir}${sep}`;
      const candidate = resolve(baseDir, key);
      if (!candidate.startsWith(prefix) || !existsSync(candidate)) {
        return undefined;
      }
      fd = openSync(candidate, "r");
      const prelude = new Uint8Array(17);
      if (readSync(fd, prelude, 0, 17, 0) < 17) {
        return undefined;
      }
      const headerSize = new DataView(prelude.buffer).getUint32(13, true);
      const toRead = Math.min(17 + headerSize, 1024 * 1024);
      const headerBuf = new Uint8Array(toRead);
      const headerRead = readSync(fd, headerBuf, 0, toRead, 0);
      const info = readGbxFileInfo(headerBuf.subarray(0, headerRead));
      gbxInfoByFile.set(key, info);
      return info;
    } catch (error) {
      logger.debug("GBX header read skipped", { fileName: key, error: String(error) });
      return undefined;
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch (closeErr) {
          logger.debug("GBX file descriptor close failed", { error: String(closeErr) });
        }
      }
    }
  };

  const enrichMapInfo = (
    raw: unknown,
    fallbackAuthorNick?: string
  ): (DedicatedMapInfo & { copperPrice: number }) | null => {
    const parsed = parseMapInfo(raw);
    if (!parsed) {
      return null;
    }
    const fileInfo = resolveGbxFileInfo(parsed.fileName);
    const authorNick = fallbackAuthorNick || fileInfo?.authorNick || undefined;
    const nbCheckpoints =
      parsed.nbCheckpoints > 0 ? parsed.nbCheckpoints : fileInfo && fileInfo.nbCheckpoints > 0 ? fileInfo.nbCheckpoints : parsed.nbCheckpoints;
    return { ...parsed, nbCheckpoints, ...(authorNick ? { authorNick } : {}) };
  };

  const matchState = createMatchStateMachine("disconnected");
  matchState.onTransition((tr) => {
    logger.info("Match phase changed", { from: tr.from, to: tr.to, event: tr.event });
  });

  const currentTheme = () => resolveServerTheme(settings, theme, config.id, deps.defaultChatPrefix);

  const resolveChatPrefix = (): string => {
    const customPrefix = settings.getEffective<string | null>(config.id, "chat", "prefix", null);
    if (typeof customPrefix === "string") {
      return theme.resolve({
        ...settings.list("global", "theme"),
        ...settings.list(config.id, "theme"),
        prefix: customPrefix,
      }).prefix;
    }
    return currentTheme().prefix;
  };

  const sendChat = async (message: string): Promise<void> => {
    await rpc.call("ChatSendServerMessage", `${resolveChatPrefix()}${message}`);
  };

  const sendChatToLogin = async (login: string, message: string): Promise<void> => {
    await rpc.call("ChatSendServerMessageToLogin", `${resolveChatPrefix()}${message}`, login);
  };

  const sendManiaLinkAll = async (xml: string, timeout = 0, hideClick = false): Promise<void> => {
    await rpc.call("SendDisplayManialinkPage", xml, timeout, hideClick);
  };

  const sendManiaLinkToLogin = async (login: string, xml: string, timeout = 0, hideClick = false): Promise<void> => {
    await rpc.call("SendDisplayManialinkPageToLogin", login, xml, timeout, hideClick);
  };

  const hideAllManiaLinks = async (): Promise<void> => {
    await rpc.call("SendHideManialinkPage");
  };

  const persistTempLimit = (): void => {
    if (limitExtended && currentMap?.uid) {
      settings.set(config.id, "server", "tempLimitRestore", {
        mapUid: currentMap.uid,
        initialTimeLimit,
        initialPointsLimit,
      });
    } else {
      settings.remove(config.id, "server", "tempLimitRestore");
    }
  };

  const syncModeScriptLimits = async (): Promise<void> => {
    const saved = settings.get<{
      mapUid?: unknown;
      initialTimeLimit?: unknown;
      initialPointsLimit?: unknown;
    } | null>(config.id, "server", "tempLimitRestore", null);
    if (saved && typeof saved === "object" && typeof saved.mapUid === "string") {
      const savedTime = typeof saved.initialTimeLimit === "number" ? saved.initialTimeLimit : null;
      const savedPoints = typeof saved.initialPointsLimit === "number" ? saved.initialPointsLimit : null;
      if (currentMap?.uid && currentMap.uid === saved.mapUid) {
        initialTimeLimit = savedTime;
        initialPointsLimit = savedPoints;
        limitExtended = true;
        return;
      }
      if (currentMap?.uid && currentMap.uid !== saved.mapUid) {
        try {
          if (savedTime !== null) {
            await rpc.call("SetModeScriptSettings", { S_TimeLimit: savedTime });
          } else if (savedPoints !== null) {
            await rpc.call("SetModeScriptSettings", { S_PointsLimit: savedPoints });
          }
        } catch (error) {
          logger.warn("Failed to restore persisted ModeScript limit on map change", { error: String(error) });
        }
        initialTimeLimit = savedTime;
        initialPointsLimit = savedPoints;
        limitExtended = false;
        settings.remove(config.id, "server", "tempLimitRestore");
        return;
      }
    }
    try {
      const rawScript = await rpc.call("GetScriptName");
      if (typeof rawScript === "object" && rawScript !== null && !Array.isArray(rawScript)) {
        const s = rawScript as XmlRpcStruct;
        scriptName = asString(s.CurrentValue) || asString(s.NextValue) || "";
      } else if (typeof rawScript === "string") {
        scriptName = rawScript;
      }
    } catch (error) {
      logger.debug("GetScriptName failed during sync", { error: String(error) });
    }
    try {
      const raw = await rpc.call("GetModeScriptSettings");
      if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
        const ms = raw as XmlRpcStruct;
        hasGravity = "S_Gravity" in ms && ms.S_Gravity !== 0 && ms.S_Gravity !== false;
        if (!limitExtended) {
          initialTimeLimit = typeof ms.S_TimeLimit === "number" ? ms.S_TimeLimit : null;
          initialPointsLimit = typeof ms.S_PointsLimit === "number" ? ms.S_PointsLimit : null;
        }
      }
    } catch (error) {
      logger.warn("GetModeScriptSettings failed during sync", { error: String(error) });
    }
  };

  const restoreExtendedLimitIfNeeded = async (): Promise<void> => {
    if (!limitExtended) {
      return;
    }
    try {
      if (initialTimeLimit !== null) {
        await rpc.call("SetModeScriptSettings", { S_TimeLimit: initialTimeLimit });
      } else if (initialPointsLimit !== null) {
        await rpc.call("SetModeScriptSettings", { S_PointsLimit: initialPointsLimit });
      }
    } catch (error) {
      logger.warn("Failed to restore initial ModeScript limit on EndMap", { error: String(error) });
    } finally {
      limitExtended = false;
      settings.remove(config.id, "server", "tempLimitRestore");
    }
  };

  const applyCustomUiProperties = async (hideNative: boolean): Promise<void> => {
    const visible = hideNative ? "false" : "true";
    const countdownPos = hideNative ? "115. -60. 10." : "153. -7. 5.";
    const isSm = titleId.toLowerCase().startsWith("sm");
    const eventName = isSm ? "Shootmania.UI.SetProperties" : "Trackmania.UI.SetProperties";
    const xml = isSm
      ? `<ui_properties><map_info visible="${visible}" /><endmap_ladder_recap visible="${visible}" /></ui_properties>`
      : `<ui_properties><map_info visible="${visible}" pos="-160. 80. 150." /><checkpoint_list visible="${visible}" pos="48. -52. 5." /><round_scores visible="${visible}" pos="-158.5 40. 150." /><countdown visible="true" pos="${countdownPos}" /><personal_best_and_rank visible="${visible}" pos="157. -24. 5." /><position visible="${visible}" pos="150.5 -53. 10." /><endmap_ladder_recap visible="${visible}" /></ui_properties>`;
    try {
      await rpc.call("TriggerModeScriptEventArray", eventName, [xml]);
    } catch (error) {
      logger.warn("CustomUI SetProperties call failed", { eventName, error: String(error) });
    }
  };

  const refreshNextMapInfo = async (): Promise<void> => {
    try {
      nextMap = enrichMapInfo(await rpc.call("GetNextMapInfo"));
      nextMapIsJukeboxed = false;
    } catch (error) {
      logger.warn("GetNextMapInfo failed", { error: String(error) });
    }
  };

  const runtime: ServerRuntime = {
    id: config.id,
    config,
    rpc,

    async start(): Promise<void> {
      await rpc.start();
    },

    async stop(): Promise<void> {
      await events.emit("serverStop", { server: runtime });
      players.flushAllPlayTime(config.id);
      if (rpc.state === "connected") {
        try {
          const t = currentTheme();
          await sendChat(`${t.chat.warning}v${INVASION_VERSION}${t.chat.text} stopping.`);
        } catch (error) {
          logger.error("Failed to send stop chat notification", { error: String(error) });
        }
        if (manualChatRouting) {
          try {
            await rpc.call("ChatEnableManualRouting", false);
          } catch (error) {
            logger.debug("ChatEnableManualRouting(false) on stop failed", { error: String(error) });
          }
          manualChatRouting = false;
        }
        await applyCustomUiProperties(false);
        if (onHudShutdown) {
          try {
            await onHudShutdown(config.id);
          } catch (error) {
            logger.error("Failed to hide HUD during stop", { error: String(error) });
          }
        }
      }
      await rpc.stop();
    },

    snapshot(): ServerSnapshot {
      const online = players.getOnline(config.id);
      const spectatorCount = online.filter((p) => p.isSpectator).length;
      return {
        id: config.id,
        serverLogin,
        serverName,
        serverComment,
        serverPrivate,
        serverVersion,
        serverBuild,
        serverPath,
        titleId,
        scriptName: scriptName || undefined,
        hasGravity,
        mxSite: titleId.toLowerCase().startsWith("sm") ? "sm" : "tm",
        state: rpc.state,
        phase: matchState.phase,
        currentMap,
        nextMap,
        nextMapIsJukeboxed,
        onlineCount: online.length,
        spectatorCount,
        maxPlayers,
        maxSpectators: maxSpecs,
      };
    },

    setNextMapOverride(map: DedicatedMapInfo | null, isJukeboxed: boolean): void {
      nextMap = map;
      nextMapIsJukeboxed = isJukeboxed;
    },

    sendChat,
    sendChatToLogin,
    sendManiaLinkAll,
    sendManiaLinkToLogin,
    hideAllManiaLinks,

    async skipMap(): Promise<void> {
      await restoreExtendedLimitIfNeeded();
      await rpc.call("NextMap");
    },

    async restartMap(): Promise<void> {
      await restoreExtendedLimitIfNeeded();
      await rpc.call("RestartMap");
    },

    async extendLimit(amount?: number): Promise<ExtendLimitResult> {
      const raw = await rpc.call("GetModeScriptSettings");
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, reason: "Unable to read ModeScript settings." };
      }
      const ms = raw as XmlRpcStruct;
      if (typeof ms.S_TimeLimit === "number") {
        const currentLimit = ms.S_TimeLimit;
        if (initialTimeLimit === null) {
          initialTimeLimit = currentLimit;
        }
        const defaultAdd = initialTimeLimit > 0 ? initialTimeLimit : 300;
        const requestedSeconds = amount !== undefined ? Math.round(amount * 60) : defaultAdd;
        if (requestedSeconds === 0) {
          return { ok: false, reason: "Extension duration cannot be zero." };
        }
        const newLimit = Math.max(1, currentLimit + requestedSeconds);
        const appliedDelta = newLimit - currentLimit;
        await rpc.call("SetModeScriptSettings", { S_TimeLimit: newLimit });
        limitExtended = initialTimeLimit !== null && newLimit !== initialTimeLimit;
        persistTempLimit();
        return { ok: true, kind: "time", addedSeconds: appliedDelta, newLimit };
      }
      if (typeof ms.S_PointsLimit === "number") {
        const currentLimit = ms.S_PointsLimit;
        if (initialPointsLimit === null) {
          initialPointsLimit = currentLimit;
        }
        const defaultAdd = initialPointsLimit > 0 ? initialPointsLimit : 50;
        const requestedPoints = amount !== undefined ? Math.round(amount) : defaultAdd;
        if (requestedPoints === 0) {
          return { ok: false, reason: "Extension points cannot be zero." };
        }
        const newLimit = Math.max(1, currentLimit + requestedPoints);
        const appliedDelta = newLimit - currentLimit;
        await rpc.call("SetModeScriptSettings", { S_PointsLimit: newLimit });
        limitExtended = initialPointsLimit !== null && newLimit !== initialPointsLimit;
        persistTempLimit();
        return { ok: true, kind: "points", addedPoints: appliedDelta, newLimit };
      }
      return { ok: false, reason: "Current game mode does not support extending time or points." };
    },

    async setTempLimit(amount: number): Promise<ExtendLimitResult> {
      const raw = await rpc.call("GetModeScriptSettings");
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, reason: "Unable to read ModeScript settings." };
      }
      const ms = raw as XmlRpcStruct;
      if (typeof ms.S_TimeLimit === "number") {
        const currentLimit = ms.S_TimeLimit;
        if (initialTimeLimit === null) {
          initialTimeLimit = currentLimit;
        }
        const target = Math.max(1, Math.round(amount * 60));
        await rpc.call("SetModeScriptSettings", { S_TimeLimit: target });
        limitExtended = target !== initialTimeLimit;
        persistTempLimit();
        return { ok: true, kind: "time", addedSeconds: target - currentLimit, newLimit: target };
      }
      if (typeof ms.S_PointsLimit === "number") {
        const currentLimit = ms.S_PointsLimit;
        if (initialPointsLimit === null) {
          initialPointsLimit = currentLimit;
        }
        const target = Math.max(1, Math.round(amount));
        await rpc.call("SetModeScriptSettings", { S_PointsLimit: target });
        limitExtended = target !== initialPointsLimit;
        persistTempLimit();
        return { ok: true, kind: "points", addedPoints: target - currentLimit, newLimit: target };
      }
      return { ok: false, reason: "Current game mode does not support setting time or points limit." };
    },

    async resetLimit(): Promise<ExtendLimitResult> {
      const raw = await rpc.call("GetModeScriptSettings");
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, reason: "Unable to read ModeScript settings." };
      }
      const ms = raw as XmlRpcStruct;
      if (typeof ms.S_TimeLimit === "number") {
        const currentLimit = ms.S_TimeLimit;
        const target = initialTimeLimit ?? currentLimit;
        await rpc.call("SetModeScriptSettings", { S_TimeLimit: target });
        limitExtended = false;
        persistTempLimit();
        return { ok: true, kind: "time", addedSeconds: target - currentLimit, newLimit: target };
      }
      if (typeof ms.S_PointsLimit === "number") {
        const currentLimit = ms.S_PointsLimit;
        const target = initialPointsLimit ?? currentLimit;
        await rpc.call("SetModeScriptSettings", { S_PointsLimit: target });
        limitExtended = false;
        persistTempLimit();
        return { ok: true, kind: "points", addedPoints: target - currentLimit, newLimit: target };
      }
      return { ok: false, reason: "Current game mode does not support resetting time or points." };
    },

    async setBaseLimit(amount: number): Promise<ExtendLimitResult> {
      const raw = await rpc.call("GetModeScriptSettings");
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, reason: "Unable to read ModeScript settings." };
      }
      const ms = raw as XmlRpcStruct;
      if (typeof ms.S_TimeLimit === "number") {
        const currentLimit = ms.S_TimeLimit;
        const target = Math.max(1, Math.round(amount * 60));
        initialTimeLimit = target;
        limitExtended = false;
        persistTempLimit();
        await rpc.call("SetModeScriptSettings", { S_TimeLimit: target });
        await runtime.saveMatchSettings();
        return { ok: true, kind: "time", addedSeconds: target - currentLimit, newLimit: target };
      }
      if (typeof ms.S_PointsLimit === "number") {
        const currentLimit = ms.S_PointsLimit;
        const target = Math.max(1, Math.round(amount));
        initialPointsLimit = target;
        limitExtended = false;
        persistTempLimit();
        await rpc.call("SetModeScriptSettings", { S_PointsLimit: target });
        await runtime.saveMatchSettings();
        return { ok: true, kind: "points", addedPoints: target - currentLimit, newLimit: target };
      }
      return { ok: false, reason: "Current game mode does not support setting time or points limit." };
    },

    async chooseNextMap(fileName: string): Promise<void> {
      await rpc.call("ChooseNextMap", fileName);
    },

    async addMapFromBytes(
      relativePath: string,
      bytes: Uint8Array
    ): Promise<(DedicatedMapInfo & { copperPrice: number }) | null> {
      if (relativePath.includes("..") || relativePath.includes("\0")) {
        throw new Error("Invalid map relative path");
      }
      let written = false;
      let writeRpcError: unknown = null;
      try {
        const res = await rpc.call("WriteFile", relativePath, bytes);
        written = res === true || res === 1;
      } catch (error) {
        writeRpcError = error;
        logger.debug("WriteFile RPC failed, checking local maps directory fallback", { error: String(error) });
      }

      if (!written) {
        try {
          const mapsDir = asString(await rpc.call("GetMapsDirectory"));
          if (mapsDir.length > 0 && existsSync(mapsDir)) {
            const baseDir = realpathSync(mapsDir);
            const fullPath = resolve(baseDir, relativePath);
            const prefix = baseDir.endsWith(sep) ? baseDir : `${baseDir}${sep}`;
            if (!fullPath.startsWith(prefix)) {
              throw new Error("Map path escapes maps directory");
            }
            mkdirSync(dirname(fullPath), { recursive: true });
            writeFileSync(fullPath, bytes);
            written = true;
          }
        } catch (error) {
          logger.debug("Local map write fallback failed", { error: String(error) });
        }
      }

      if (!written) {
        const detail = writeRpcError instanceof Error ? writeRpcError.message : String(writeRpcError ?? "WriteFile returned false");
        throw new Error(`Unable to write map file ${relativePath} to dedicated server (${detail})`);
      }

      await rpc.call("CheckMapForCurrentServerParams", relativePath);
      await rpc.call("AddMap", relativePath);
      await runtime.saveMatchSettings();

      const extractedInfo = readGbxFileInfo(bytes);
      gbxInfoByFile.set(normalizeMapFileKey(relativePath), extractedInfo);

      try {
        const info = enrichMapInfo(await rpc.call("GetMapInfo", relativePath), extractedInfo.authorNick || undefined);
        if (info) {
          gbxInfoByFile.set(normalizeMapFileKey(info.fileName), extractedInfo);
        }
        return info;
      } catch (error) {
        logger.warn("GetMapInfo failed after AddMap", { relativePath, error: String(error) });
        return null;
      }
    },

    async removeMap(fileName: string, eraseFile = false): Promise<boolean> {
      if (!fileName || fileName.includes("..") || fileName.includes("\0")) {
        return false;
      }
      const targetKey = normalizeMapFileKey(fileName);
      const removingCurrent = currentMap !== null && normalizeMapFileKey(currentMap.fileName) === targetKey;
      const intendedNextFile =
        removingCurrent && nextMap !== null && normalizeMapFileKey(nextMap.fileName) !== targetKey
          ? nextMap.fileName
          : null;
      await rpc.call("RemoveMap", fileName);
      if (intendedNextFile) {
        try {
          await rpc.call("ChooseNextMap", intendedNextFile);
        } catch (error) {
          logger.debug("ChooseNextMap after removing current map skipped", {
            intendedNextFile,
            error: String(error),
          });
        }
      }
      if (!nextMapIsJukeboxed) {
        await refreshNextMapInfo();
      }
      if (eraseFile) {
        try {
          const mapsDir = asString(await rpc.call("GetMapsDirectory"));
          if (mapsDir.length > 0) {
            const baseDir = existsSync(mapsDir) ? realpathSync(mapsDir) : resolve(mapsDir);
            const prefix = baseDir.endsWith(sep) ? baseDir : `${baseDir}${sep}`;
            const candidate = resolve(baseDir, fileName);
            if (candidate.startsWith(prefix) && existsSync(candidate)) {
              const realTarget = realpathSync(candidate);
              if (realTarget.startsWith(prefix)) {
                unlinkSync(realTarget);
              }
            }
          }
        } catch (error) {
          logger.warn("Local map file erase failed", { fileName, error: String(error) });
        }
      }
      await runtime.saveMatchSettings();
      return true;
    },

    async saveMatchSettings(): Promise<boolean> {
      const target = settings.getEffective<string>(config.id, "server", "matchSettingsFile", "MatchSettings/maplist.txt");
      let tempRestore: XmlRpcStruct | null = null;
      let tempReapply: XmlRpcStruct | null = null;
      if (limitExtended) {
        try {
          const raw = await rpc.call("GetModeScriptSettings");
          if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
            const ms = raw as XmlRpcStruct;
            if (initialTimeLimit !== null && typeof ms.S_TimeLimit === "number" && ms.S_TimeLimit !== initialTimeLimit) {
              tempRestore = { S_TimeLimit: initialTimeLimit };
              tempReapply = { S_TimeLimit: ms.S_TimeLimit };
            } else if (
              initialPointsLimit !== null &&
              typeof ms.S_PointsLimit === "number" &&
              ms.S_PointsLimit !== initialPointsLimit
            ) {
              tempRestore = { S_PointsLimit: initialPointsLimit };
              tempReapply = { S_PointsLimit: ms.S_PointsLimit };
            }
          }
        } catch (error) {
          logger.debug("GetModeScriptSettings before SaveMatchSettings failed", { error: String(error) });
        }
      }
      try {
        if (tempRestore) {
          await rpc.call("SetModeScriptSettings", tempRestore);
        }
        await rpc.call("SaveMatchSettings", target);
        return true;
      } catch (error) {
        logger.debug("SaveMatchSettings skipped", { target, error: String(error) });
        return false;
      } finally {
        if (tempReapply) {
          try {
            await rpc.call("SetModeScriptSettings", tempReapply);
          } catch (error) {
            logger.warn("Failed to re-apply extended limit after SaveMatchSettings", { error: String(error) });
          }
        }
      }
    },

    async kickPlayer(login: string, reason = ""): Promise<void> {
      await rpc.call("Kick", login, reason);
    },

    async banPlayer(login: string, reason = ""): Promise<void> {
      await rpc.call("Ban", login, reason);
    },

    async unbanPlayer(login: string): Promise<void> {
      await rpc.call("UnBan", login);
    },

    async blacklistPlayer(login: string): Promise<void> {
      await rpc.call("BlackList", login);
      await runtime.saveBlackList();
    },

    async unblacklistPlayer(login: string): Promise<void> {
      await rpc.call("UnBlackList", login);
      await runtime.saveBlackList();
    },

    async addGuest(login: string): Promise<void> {
      await rpc.call("AddGuest", login);
      await runtime.saveGuestList();
    },

    async removeGuest(login: string): Promise<void> {
      await rpc.call("RemoveGuest", login);
      await runtime.saveGuestList();
    },

    async saveBlackList(): Promise<boolean> {
      const file = settings.getEffective<string>(config.id, "server", "blackListFile", "blacklist.txt");
      try {
        await rpc.call("SaveBlackList", file);
        return true;
      } catch (error) {
        logger.debug("SaveBlackList skipped", { file, error: String(error) });
        return false;
      }
    },

    async saveGuestList(): Promise<boolean> {
      const file = settings.getEffective<string>(config.id, "server", "guestListFile", "guestlist.txt");
      try {
        await rpc.call("SaveGuestList", file);
        return true;
      } catch (error) {
        logger.debug("SaveGuestList skipped", { file, error: String(error) });
        return false;
      }
    },

    async getBanList(): Promise<string[]> {
      const raw = await rpc.call("GetBanList", 200, 0);
      return Array.isArray(raw)
        ? raw
            .map((item) => (typeof item === "object" && item !== null ? asString((item as XmlRpcStruct).Login) : ""))
            .filter((l) => l.length > 0)
        : [];
    },

    async getBlackList(): Promise<string[]> {
      const raw = await rpc.call("GetBlackList", 200, 0);
      return Array.isArray(raw)
        ? raw
            .map((item) => (typeof item === "object" && item !== null ? asString((item as XmlRpcStruct).Login) : ""))
            .filter((l) => l.length > 0)
        : [];
    },

    async getGuestList(): Promise<string[]> {
      const raw = await rpc.call("GetGuestList", 200, 0);
      return Array.isArray(raw)
        ? raw
            .map((item) => (typeof item === "object" && item !== null ? asString((item as XmlRpcStruct).Login) : ""))
            .filter((l) => l.length > 0)
        : [];
    },

    async getIgnoreList(): Promise<string[]> {
      const raw = await rpc.call("GetIgnoreList", 200, 0);
      return Array.isArray(raw)
        ? raw
            .map((item) => (typeof item === "object" && item !== null ? asString((item as XmlRpcStruct).Login) : ""))
            .filter((l) => l.length > 0)
        : [];
    },

    async cleanBanList(): Promise<void> {
      await rpc.call("CleanBanList");
    },

    async cleanBlackList(): Promise<void> {
      await rpc.call("CleanBlackList");
      await runtime.saveBlackList();
    },

    async mutePlayer(login: string): Promise<void> {
      await rpc.call("Ignore", login);
    },

    async unmutePlayer(login: string): Promise<void> {
      await rpc.call("UnIgnore", login);
    },

    async forceSpectator(login: string, mode: 0 | 1 | 2 | 3 = 1): Promise<void> {
      await rpc.call("ForceSpectator", login, mode);
    },

    async sendNoticeToLogin(login: string, message: string, avatarLogin = "", variant = 2): Promise<void> {
      try {
        await rpc.call("SendNoticeToLogin", login, message, avatarLogin, variant);
      } catch (error) {
        logger.debug("SendNoticeToLogin skipped", { login, error: String(error) });
      }
    },

    async triggerModeScriptEvent(method: string, params: readonly string[] = []): Promise<void> {
      await rpc.call("TriggerModeScriptEventArray", method, [...params]);
    },

    async endRound(): Promise<void> {
      try {
        await rpc.call("TriggerModeScriptEventArray", "Trackmania.ForceEndRound", [""]);
      } catch (error) {
        logger.debug("Trackmania.ForceEndRound mode event fallback", { error: String(error) });
        await rpc.call("ForceEndRound");
      }
    },

    async endWarmUp(): Promise<void> {
      await rpc.call("TriggerModeScriptEventArray", "Trackmania.WarmUp.ForceStop", [""]);
    },

    async setPause(paused: boolean): Promise<void> {
      await rpc.call("TriggerModeScriptEventArray", "Maniaplanet.Pause.SetActive", [paused ? "true" : "false"]);
    },

    async getServerPlanets(): Promise<number> {
      return asNumber(await rpc.call("GetServerPlanets"));
    },

    async payPlanets(login: string, amount: number, label: string): Promise<number> {
      return asNumber(await rpc.call("Pay", login, Math.floor(amount), label));
    },

    async sendBill(fromLogin: string, amount: number, label: string, destinationLogin?: string): Promise<number> {
      const target = destinationLogin && destinationLogin.length > 0 ? destinationLogin : serverLogin;
      return asNumber(await rpc.call("SendBill", fromLogin, Math.floor(amount), label, target));
    },

    async getValidationReplay(login: string): Promise<Uint8Array> {
      const rawReplay = await rpc.call("GetValidationReplay", login);
      if (rawReplay instanceof Uint8Array) {
        return rawReplay;
      }
      if (typeof rawReplay === "string" && rawReplay.length > 0) {
        return new Uint8Array(Buffer.from(rawReplay, "base64"));
      }
      return new Uint8Array(0);
    },

    async getBestGhostReplay(login: string): Promise<Uint8Array> {
      const safeLogin = login.replace(/[^a-zA-Z0-9_-]/g, "_");
      const relPath = `Invasion/top1_${safeLogin}_${Date.now()}.Replay.Gbx`;
      try {
        await rpc.call("SaveBestGhostsReplay", login, relPath);
        const mapsDir = asString(await rpc.call("GetMapsDirectory"));
        if (!mapsDir) {
          return new Uint8Array(0);
        }
        const candidates = [
          join(dirname(mapsDir.replace(/[\\/]+$/, "")), "Replays", relPath),
          join(mapsDir, "..", "Replays", relPath),
        ];
        for (const fullPath of candidates) {
          if (existsSync(fullPath)) {
            const bytes = new Uint8Array(readFileSync(fullPath));
            try {
              unlinkSync(fullPath);
            } catch (unlinkErr) {
              logger.debug("Temp ghost replay cleanup skipped", { fullPath, error: String(unlinkErr) });
            }
            return bytes;
          }
        }
      } catch (error) {
        logger.debug("SaveBestGhostsReplay skipped", { login, error: String(error) });
      }
      return new Uint8Array(0);
    },

    async getCurrentRankings(): Promise<
      readonly {
        readonly login: string;
        readonly bestTime: number;
        readonly bestCheckpoints: readonly number[];
      }[]
    > {
      try {
        const raw = await rpc.call("GetCurrentRanking", 255, 0);
        if (!Array.isArray(raw)) {
          return [];
        }
        const results: { login: string; bestTime: number; bestCheckpoints: number[] }[] = [];
        for (const entry of raw) {
          if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
          const s = entry as XmlRpcStruct;
          const login = asString(s.Login);
          const bestTime = asNumber(s.BestTime, -1);
          const rawCps = Array.isArray(s.BestCheckpoints) ? s.BestCheckpoints : [];
          const bestCheckpoints = rawCps
            .map((cp: unknown) => asNumber(cp, -1))
            .filter((cp: number) => cp > 0);
          if (login && bestTime > 0 && bestCheckpoints.length > 0) {
            results.push({ login, bestTime, bestCheckpoints });
          }
        }
        return results;
      } catch (error) {
        logger.debug("GetCurrentRanking failed", { error: String(error) });
        return [];
      }
    },
  };

  const enterPodiumPhase = async (event: MatchEvent): Promise<void> => {
    const transition = matchState.dispatch(event);
    if (!transition.changed) {
      return;
    }
    players.flushAllPlayTime(config.id);
    await refreshNextMapInfo();
    await events.emit("phaseChange", {
      server: runtime,
      from: transition.from,
      to: transition.to,
      event: transition.event,
    });
    if (onHudRefresh) {
      await onHudRefresh(config.id, undefined, true);
    }
  };

  const syncServerState = async (): Promise<void> => {
    try {
      const [sysInfo, rawName, rawOptions, rawVersion, rawMap, rawPlayers, rawMaps] = await rpc.multicall([
        { method: "GetSystemInfo" },
        { method: "GetServerName" },
        { method: "GetServerOptions" },
        { method: "GetVersion" },
        { method: "GetCurrentMapInfo" },
        { method: "GetPlayerList", params: [255, 0] },
        { method: "GetMapList", params: [500, 0] },
      ]);

      try {
        await rpc.call("TriggerModeScriptEventArray", "XmlRpc.EnableCallbacks", ["true"]);
      } catch (error) {
        logger.warn("ModeScript callback enable failed", { error: String(error) });
      }

      try {
        await rpc.call("ChatEnableManualRouting", true, false);
        manualChatRouting = true;
      } catch (error) {
        manualChatRouting = false;
        logger.debug("ChatEnableManualRouting(true) skipped", { error: String(error) });
      }

      if (typeof sysInfo === "object" && sysInfo !== null && !Array.isArray(sysInfo)) {
        const info = sysInfo as XmlRpcStruct;
        const login = asString(info.ServerLogin);
        if (login) {
          serverLogin = login;
        }
        if (typeof info.IsDedicated === "boolean") {
          isDedicated = info.IsDedicated;
        }
        if (typeof info.ServerPlayerId === "number") {
          serverPlayerId = info.ServerPlayerId;
        }
        const rawTitle = asString(info.TitleId);
        if (rawTitle) {
          titleId = rawTitle;
        }
        if (info.IsServer === false) {
          logger.warn("Connected target reports IsServer=false", { host: config.host, port: config.port });
        }
      }

      if (typeof rawName === "string" && rawName.length > 0) {
        serverName = rawName;
      }

      if (typeof rawOptions === "object" && rawOptions !== null && !Array.isArray(rawOptions)) {
        const opts = rawOptions as XmlRpcStruct;
        serverComment = asString(opts.Comment);
        serverPrivate = asString(opts.Password).length > 0;
        maxPlayers = asNumber(opts.CurrentMaxPlayers, 32);
        maxSpecs = asNumber(opts.CurrentMaxSpectators, 32);
      }

      if (typeof rawVersion === "object" && rawVersion !== null && !Array.isArray(rawVersion)) {
        const ver = rawVersion as XmlRpcStruct;
        serverVersion = asString(ver.Version);
        serverBuild = asString(ver.Build);
      }

      try {
        const srvPlayer = (await rpc.call("GetDetailedPlayerInfo", serverLogin)) as XmlRpcStruct;
        const rawPath = asString(srvPlayer.Path);
        if (rawPath.includes("|")) {
          serverPath = rawPath;
        }
      } catch (error) {
        logger.warn("Server zone path lookup failed, using fallback", {
          serverLogin,
          fallback: serverPath,
          error: String(error),
        });
      }

      try {
        const rawMapsDir = asString(await rpc.call("GetMapsDirectory"));
        if (rawMapsDir.length > 0) {
          mapsDir = rawMapsDir;
        }
      } catch (error) {
        logger.debug("GetMapsDirectory failed during sync", { error: String(error) });
      }

      await syncModeScriptLimits();

      const parsedCurrentMap = enrichMapInfo(rawMap);
      currentMap = parsedCurrentMap;
      matchState.dispatch("server_synced");
      nextMap = null;
      nextMapIsJukeboxed = false;
      await refreshNextMapInfo();
      await applyCustomUiProperties(true);

      const mapList: (DedicatedMapInfo & { copperPrice: number })[] = [];
      if (Array.isArray(rawMaps)) {
        for (const item of rawMaps) {
          const parsed = enrichMapInfo(item);
          if (parsed) {
            mapList.push(parsed);
          }
        }
      }

      const onlineList: {
        login: string;
        nickname: string;
        playerId: number;
        teamId: number;
        isSpectator: boolean;
      }[] = [];

      if (Array.isArray(rawPlayers)) {
        for (const item of rawPlayers) {
          if (typeof item !== "object" || item === null || Array.isArray(item)) {
            continue;
          }
          const struct = item as XmlRpcStruct;
          const login = asString(struct.Login);
          const playerId = asNumber(struct.PlayerId);
          if (!login || (isDedicated && playerId === serverPlayerId)) {
            continue;
          }
          const nickname = asString(struct.NickName, login);
          players.upsertConnection({ login, nickname });
          onlineList.push({
            login,
            nickname,
            playerId,
            teamId: asNumber(struct.TeamId, -1),
            isSpectator: isSpectatorFromStruct(struct),
          });
        }
      }

      players.syncOnline(config.id, onlineList);

      await events.emit("serverSync", {
        server: runtime,
        currentMap: parsedCurrentMap,
        mapList,
      });

      logger.info("Synchronized dedicated server state", {
        serverLogin,
        map: currentMap?.uid ?? null,
        maps: mapList.length,
        online: onlineList.length,
      });
      manialink.clearCache(config.id);
      try {
        await hideAllManiaLinks();
      } catch (error) {
        logger.warn("SendHideManialinkPage on startup failed", { error: String(error) });
      }
      if (onHudRefresh) {
        await onHudRefresh(config.id, undefined, true);
      }
      const t = currentTheme();
      await sendChat(`${t.chat.success}v${INVASION_VERSION}${t.chat.text} online.`);
    } catch (error) {
      logger.error("Failed to synchronize dedicated server state", { error: String(error) });
    }
  };

  const handleFinish = async (
    login: string,
    timeMs: number,
    checkpoints: readonly number[],
    receivedAt: number,
    source: "waypoint" | "legacy"
  ): Promise<void> => {
    if (!currentMap || timeMs <= 0 || timeMs >= 8388608) {
      return;
    }

    const prev = lastFinishKeyByLogin.get(login);
    const dedupWindowMs =
      prev && prev.source !== source
        ? Math.max(2000, Math.min(Math.max(0, timeMs - 200), 15000))
        : Math.max(500, Math.min(Math.max(0, timeMs - 200), 3000));
    if (
      prev &&
      prev.mapUid === currentMap.uid &&
      prev.score === timeMs &&
      Math.abs(receivedAt - prev.receivedAt) < dedupWindowMs
    ) {
      return;
    }
    lastFinishKeyByLogin.set(login, { mapUid: currentMap.uid, score: timeMs, receivedAt, source });

    const normalizedCps = checkpoints.length > 0 ? [...checkpoints] : [timeMs];
    if (normalizedCps[normalizedCps.length - 1] !== timeMs) {
      normalizedCps.push(timeMs);
    }

    const onlinePlayer = players.getOnlinePlayer(config.id, login);
    const nickname = onlinePlayer ? onlinePlayer.nickname : login;

    await events.emit("finish", {
      server: runtime,
      login,
      nickname,
      timeMs,
      checkpoints: normalizedCps,
      map: currentMap,
    });

    if (onHudRefresh) {
      await onHudRefresh(config.id);
    }
  };

  const handlePlayerConnect = async (login: string, isSpectator: boolean): Promise<void> => {
    if (!login) {
      return;
    }
    let nickname = login;
    let playerId = 0;
    let teamId = -1;
    let nation = "";
    let ip = "";

    try {
      const info = (await rpc.call("GetDetailedPlayerInfo", login)) as XmlRpcStruct;
      nickname = asString(info.NickName, login);
      playerId = asNumber(info.PlayerId);
      teamId = asNumber(info.TeamId, -1);
      nation = asString(info.Path);
      ip = asString(info.IPAddress);
    } catch (error) {
      logger.warn("GetDetailedPlayerInfo failed on connect", { login, error: String(error) });
    }

    players.upsertConnection({ login, nickname, nation, ip });
    players.trackOnline(config.id, { login, nickname, playerId, teamId, isSpectator });

    await events.emit("playerConnect", {
      server: runtime,
      login,
      nickname,
      nation,
      isSpectator,
    });

    manialink.clearCache(config.id, login);
    if (onHudRefresh) {
      await onHudRefresh(config.id, login, true);
    }
  };

  const handleModeScriptCallback = async (
    name: string,
    args: readonly unknown[],
    receivedAt: number
  ): Promise<void> => {
    const lowered = name.toLowerCase();
    if (lowered === "maniaplanet.podium_start" || lowered === "libxmlrpc_endmatch") {
      await enterPodiumPhase("podium_start");
      return;
    }
    if (lowered === "maniaplanet.startmap_start") {
      const transition = matchState.dispatch("begin_map");
      if (transition.changed && onHudRefresh) {
        await onHudRefresh(config.id, undefined, true);
      }
      return;
    }
    if (name !== "Trackmania.Event.WayPoint") {
      await events.emit("modeScriptCallback", {
        server: runtime,
        name,
        args: args.map((v) => String(v ?? "")),
      });
      return;
    }
    const rawJson = asString(args[0]);
    if (!rawJson) {
      return;
    }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawJson) as Record<string, unknown>;
    } catch (error) {
      logger.warn("Failed to parse ModeScript WayPoint payload", { error: String(error) });
      return;
    }

    const login = asString(payload.login);
    if (!login) {
      return;
    }
    const isEndRace = Boolean(payload.isendrace);
    const raceTime = asNumber(payload.racetime);
    const rawRaceCps = Array.isArray(payload.curracecheckpoints)
      ? payload.curracecheckpoints.filter((v): v is number => typeof v === "number")
      : [];

    if (rawRaceCps.length > 0) {
      checkpointsByLogin.set(login, rawRaceCps);
      const cpIdx = rawRaceCps.length - 1;
      const cpTime = rawRaceCps[cpIdx];
      if (cpTime && cpTime > 0) {
        await events.emit("checkpoint", {
          server: runtime,
          login,
          timeMs: cpTime,
          checkpointIndex: cpIdx,
          isFinish: isEndRace,
        });
      }
    }

    if (isEndRace && raceTime > 0) {
      await handleFinish(login, raceTime, rawRaceCps, receivedAt, "waypoint");
    }
  };

  const handleCallback = async (callback: DedicatedCallback, receivedAt: number): Promise<void> => {
    switch (callback.method) {
      case "ManiaPlanet.PlayerConnect": {
        const login = asString(callback.params[0]);
        const isSpec = Boolean(callback.params[1]);
        await handlePlayerConnect(login, isSpec);
        break;
      }
      case "ManiaPlanet.PlayerDisconnect": {
        const login = asString(callback.params[0]);
        if (login) {
          const onlinePlayer = players.getOnlinePlayer(config.id, login);
          const nickname = onlinePlayer?.nickname ?? login;
          players.trackOffline(config.id, login);
          checkpointsByLogin.delete(login);
          lastFinishKeyByLogin.delete(login);
          await events.emit("playerDisconnect", { server: runtime, login, nickname });
          if (onHudRefresh) {
            await onHudRefresh(config.id);
          }
        }
        break;
      }
      case "ManiaPlanet.PlayerInfoChanged": {
        const raw = callback.params[0];
        if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
          const s = raw as XmlRpcStruct;
          const login = asString(s.Login);
          const playerId = asNumber(s.PlayerId);
          if (login && (!isDedicated || playerId !== serverPlayerId)) {
            const nickname = asString(s.NickName, login);
            players.trackOnline(config.id, {
              login,
              nickname,
              playerId,
              teamId: asNumber(s.TeamId, -1),
              isSpectator: isSpectatorFromStruct(s),
            });
          }
        }
        break;
      }
      case "ManiaPlanet.BeginMap": {
        const parsed = enrichMapInfo(callback.params[0]);
        currentMap = parsed;
        nextMap = null;
        nextMapIsJukeboxed = false;
        matchState.dispatch("begin_map");
        checkpointsByLogin.clear();
        lastFinishKeyByLogin.clear();
        await restoreExtendedLimitIfNeeded();
        await syncModeScriptLimits();
        await refreshNextMapInfo();
        await applyCustomUiProperties(true);
        await events.emit("mapBegin", { server: runtime, map: parsed });
        if (onHudRefresh) {
          await onHudRefresh(config.id, undefined, true);
        }
        break;
      }
      case "ManiaPlanet.BeginMatch": {
        matchState.dispatch("begin_match");
        await applyCustomUiProperties(true);
        if (onHudRefresh) {
          await onHudRefresh(config.id, undefined, true);
        }
        break;
      }
      case "ManiaPlanet.EndMatch": {
        const rawRankings = Array.isArray(callback.params[0]) ? callback.params[0] : [];
        const first = rawRankings[0];
        if (typeof first === "object" && first !== null && !Array.isArray(first)) {
          const top = first as XmlRpcStruct;
          const winnerLogin = asString(top.Login);
          const bestTime = asNumber(top.BestTime, -1);
          const score = asNumber(top.Score, 0);
          if (winnerLogin && (bestTime > 0 || score > 0)) {
            players.incrementWins(winnerLogin);
          }
        }
        await enterPodiumPhase("end_match");
        break;
      }
      case "ManiaPlanet.EndMap": {
        const parsed = enrichMapInfo(callback.params[0]);
        const finished = currentMap && (!parsed || parsed.uid === currentMap.uid) ? currentMap : parsed;
        const transition = matchState.dispatch("end_map");
        lastFinishKeyByLogin.clear();
        players.flushAllPlayTime(config.id);
        await restoreExtendedLimitIfNeeded();
        nextMap = null;
        nextMapIsJukeboxed = false;
        await events.emit("mapEnd", { server: runtime, finishedMap: finished });
        if (!nextMap) {
          await refreshNextMapInfo();
        }
        if (onHudRefresh && (transition.changed || nextMapIsJukeboxed)) {
          await onHudRefresh(config.id, undefined, true);
        }
        break;
      }
      case "ManiaPlanet.BillUpdated": {
        const billId = asNumber(callback.params[0]);
        const state = asNumber(callback.params[1]);
        const stateName = asString(callback.params[2]);
        if (billId > 0) {
          await events.emit("billUpdated", { server: runtime, billId, state, stateName });
        }
        break;
      }
      case "TrackMania.PlayerCheckpoint": {
        const login = asString(callback.params[1]);
        const timeMs = asNumber(callback.params[2]);
        const curLap = asNumber(callback.params[3]);
        const cpIndex = asNumber(callback.params[4]);
        if (login && timeMs > 0) {
          const list = cpIndex === 0 ? [] : [...(checkpointsByLogin.get(login) ?? [])];
          list[cpIndex] = timeMs;
          checkpointsByLogin.set(login, list);

          const totalCps = currentMap?.nbCheckpoints ?? 0;
          const isFinishCp = totalCps > 0 && cpIndex + 1 === totalCps * Math.max(1, curLap);
          const normIdx = totalCps > 0 ? cpIndex % totalCps : cpIndex;
          await events.emit("checkpoint", {
            server: runtime,
            login,
            timeMs,
            checkpointIndex: normIdx,
            isFinish: isFinishCp,
          });
        }
        break;
      }
      case "TrackMania.PlayerFinish": {
        const login = asString(callback.params[1]);
        const timeMs = asNumber(callback.params[2]);
        if (login && timeMs > 0) {
          const cps = checkpointsByLogin.get(login) ?? [];
          await handleFinish(login, timeMs, cps, receivedAt, "legacy");
          checkpointsByLogin.delete(login);
        } else if (login && timeMs === 0) {
          checkpointsByLogin.delete(login);
        }
        break;
      }
      case "ManiaPlanet.ModeScriptCallbackArray": {
        const cbName = asString(callback.params[0]);
        const cbParams = Array.isArray(callback.params[1]) ? callback.params[1] : [];
        await handleModeScriptCallback(cbName, cbParams, receivedAt);
        break;
      }
      case "ManiaPlanet.PlayerManialinkPageAnswer": {
        const login = asString(callback.params[1]);
        const answer = asString(callback.params[2]);
        const rawEntries = Array.isArray(callback.params[3]) ? callback.params[3] : [];
        if (!login || !answer) {
          return;
        }
        const entries: Record<string, string> = {};
        for (const item of rawEntries) {
          if (typeof item === "object" && item !== null && !Array.isArray(item)) {
            const s = item as XmlRpcStruct;
            const name = asString(s.Name);
            if (name) {
              entries[name] = asString(s.Value);
            }
          }
        }
        try {
          await manialink.dispatchAction({
            serverId: config.id,
            login,
            action: answer,
            entries,
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          logger.error("Manialink action failed", { login, action: answer, error: reason });
          const t = currentTheme();
          try {
            await sendChatToLogin(login, `${t.chat.error}Action failed: ${reason}`);
          } catch (replyErr) {
            logger.debug("Failed to notify player of Manialink action error", { login, error: String(replyErr) });
          }
        }
        break;
      }
      case "ManiaPlanet.PlayerChat": {
        const playerUid = asNumber(callback.params[0]);
        const login = asString(callback.params[1]);
        const text = asString(callback.params[2]);
        if ((isDedicated && playerUid === serverPlayerId) || !login || !text) {
          return;
        }
        const trimmed = text.trim();
        const normalizedText =
          trimmed === "+++" || trimmed === "++" || trimmed === "---" || trimmed === "--" ? `/${trimmed}` : text;
        const parsedPreview = chat.parse(normalizedText);
        if (parsedPreview) {
          const maxCmds = Math.max(1, settings.getEffective<number>(config.id, "chat", "rateLimitMax", 20));
          const windowMs = Math.max(1000, settings.getEffective<number>(config.id, "chat", "rateLimitWindowMs", 5000));
          const nowMs = Date.now();
          const recent = (commandTimestampsByLogin.get(login) ?? []).filter((ts) => nowMs - ts < windowMs);
          if (recent.length >= maxCmds) {
            const t = currentTheme();
            await sendChatToLogin(login, `${t.chat.warning}Slow down — command rate limit reached.`);
            return;
          }
          recent.push(nowMs);
          commandTimestampsByLogin.set(login, recent);
        }
        let handled = false;
        try {
          handled = await chat.dispatch({
            serverId: config.id,
            login,
            rawText: normalizedText,
            reply: (message) => sendChatToLogin(login, message),
            broadcast: (message) => sendChat(message),
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          logger.error("Chat command failed", { login, text, error: reason });
          const t = currentTheme();
          try {
            await sendChatToLogin(login, `${t.chat.error}Command failed: ${reason}`);
          } catch (replyErr) {
            logger.debug("Failed to notify player of chat command error", { login, error: String(replyErr) });
          }
          break;
        }
        if (handled) {
          logger.info("Executed chat command", { login, text });
        } else {
          const parsedCmd = chat.parse(normalizedText);
          if (parsedCmd) {
            const t = currentTheme();
            const safeCmd = chat.stripFormatting(parsedCmd.command);
            await sendChatToLogin(
              login,
              `${t.chat.warning}Unknown command ${t.chat.accent}/${safeCmd}${t.chat.warning}. Type ${t.chat.accent}/help${t.chat.warning} for available commands.`
            );
            logger.info("Unknown chat command", { login, command: safeCmd });
          } else if (manualChatRouting) {
            const t = currentTheme();
            const rawNick = players.getOnlinePlayer(config.id, login)?.nickname ?? players.getByLogin(login)?.nickname ?? login;
            const cleanNick = safeDisplayName(rawNick, login);
            const cleanText = sanitizeManiaText(text);
            if (cleanText.trim().length > 0) {
              try {
                await rpc.call(
                  "ChatSendServerMessage",
                  `${t.chat.muted}[${t.chat.text}$<${cleanNick}$z$s$>${t.chat.muted}] ${t.chat.text}${cleanText}`
                );
              } catch (routeErr) {
                logger.warn("Manual chat routing send failed", { login, error: String(routeErr) });
              }
            }
          }
        }
        break;
      }
      default:
        break;
    }

    await events.emit("rawCallback", {
      server: runtime,
      method: callback.method,
      params: callback.params,
    });
  };

  rpc.onStateChange((state) => {
    if (state === "connected") {
      void syncServerState().catch((error) => {
        logger.error("Unhandled syncServerState failure", { error: String(error) });
      });
    } else if (state === "disconnected" || state === "stopped") {
      matchState.dispatch("disconnected");
      players.flushAllPlayTime(config.id);
      players.syncOnline(config.id, []);
    }
  });

  let callbackQueue: Promise<void> = Promise.resolve();
  rpc.onCallback((callback) => {
    const receivedAt = Date.now();
    callbackQueue = callbackQueue
      .then(() => handleCallback(callback, receivedAt))
      .catch((error) => {
        logger.error("Unhandled callback error", { method: callback.method, error: String(error) });
      });
  });

  return runtime;
}
