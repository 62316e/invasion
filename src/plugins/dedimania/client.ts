import { deflateRawSync, inflateRawSync } from "node:zlib";
import type {
  DatabaseHandle,
  DedimaniaServerConfig,
  Logger,
  ModuleMigration,
  XmlRpcCodec,
  XmlRpcStruct,
  XmlRpcValue,
} from "../../contracts/index.ts";
import { safeDisplayName, type DedimaniaRecord } from "../../sdk/index.ts";
import type {
  DedimaniaClient,
  DedimaniaMapPayload,
  DedimaniaPlayerInfo,
  DedimaniaSessionInfo,
  DedimaniaSubmitResult,
  DedimaniaTimeEntry,
} from "./types.ts";

export const OWNED_TABLES = ["dedimania_pending", "dedimania_sessions"] as const;

const DEDIMANIA_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS dedimania_pending (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        map_uid TEXT NOT NULL,
        map_json TEXT NOT NULL,
        game_mode TEXT NOT NULL,
        times_json TEXT NOT NULL,
        vreplay BLOB NOT NULL,
        vreplay_checks TEXT NOT NULL DEFAULT '',
        greplay BLOB NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        UNIQUE (server_id, map_uid)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_dedimania_pending_server ON dedimania_pending (server_id, updated_at)`,
    ],
  },
  {
    version: 2,
    sql: [
      `CREATE TABLE IF NOT EXISTS dedimania_sessions (
        server_id TEXT NOT NULL,
        login TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        session_id TEXT NOT NULL,
        max_rank INTEGER NOT NULL DEFAULT 15,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, login, endpoint)
      )`,
    ],
  },
];

export interface DedimaniaClientDeps {
  readonly serverId?: string;
  readonly db?: DatabaseHandle;
  readonly config: DedimaniaServerConfig;
  readonly codec: XmlRpcCodec;
  readonly logger: Logger;
  readonly toolName?: string;
  readonly toolVersion?: string;
  readonly requestTimeoutMs?: number;
  readonly maxRetries?: number;
  readonly circuitCooldownMs?: number;
  readonly minRequestSpacingMs?: number;
  readonly onSubmitError?: (info: {
    readonly mapName: string;
    readonly mapUid: string;
    readonly reason: string;
    readonly permanent: boolean;
  }) => void;
  readonly onWarning?: (info: { readonly method: string; readonly error: string }) => void;
}

interface PendingRow extends Record<string, unknown> {
  id: number;
  server_id: string;
  map_uid: string;
  map_json: string;
  game_mode: string;
  times_json: string;
  vreplay: Uint8Array;
  vreplay_checks: string;
  greplay: Uint8Array;
  attempts: number;
  last_error: string;
  updated_at: number;
}

const DEFAULT_URL = "http://dedimania.net:8082/Dedimania";

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseCheckpoints(raw: unknown): number[] {
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  return raw
    .split(",")
    .map((part) => Number.parseInt(part, 10))
    .filter((n) => Number.isFinite(n));
}

function parseRecords(raw: unknown): DedimaniaRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const records: DedimaniaRecord[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    const s = item as XmlRpcStruct;
    const login = asString(s.Login);
    const best = asNumber(s.Best);
    if (!login || best <= 0) {
      continue;
    }
    records.push({
      login,
      nickName: safeDisplayName(asString(s.NickName, login), login),
      best,
      rank: asNumber(s.Rank, records.length + 1),
      maxRank: asNumber(s.MaxRank, 15),
      checkpoints: parseCheckpoints(s.Checks),
    });
  }
  records.sort((a, b) => a.best - b.best);
  return records.map((rec, idx) => ({ ...rec, rank: idx + 1 }));
}

export function createDedimaniaClient(deps: DedimaniaClientDeps): DedimaniaClient {
  const { config, codec, logger, db } = deps;
  const serverId = deps.serverId ?? config.login;
  const endpoint = config.url ?? DEFAULT_URL;
  const toolName = deps.toolName ?? "Invasion";
  const toolVersion = deps.toolVersion ?? "0.1.0";
  const requestTimeoutMs = deps.requestTimeoutMs ?? 15000;
  const maxRetries = deps.maxRetries ?? 2;
  const circuitCooldownMs = deps.circuitCooldownMs ?? 60000;
  const isLocalEndpoint = endpoint.includes("127.0.0.1") || endpoint.includes("localhost");
  const minRequestSpacingMs = deps.minRequestSpacingMs ?? (isLocalEndpoint ? 0 : 1000);

  if (db) {
    db.runMigrations("dedimania", DEDIMANIA_MIGRATIONS);
  }

  let sessionId: string | null = null;
  let lastError: string | null = null;
  let serverMaxRank = 15;
  let currentMapUid: string | null = null;
  let cachedRecords: DedimaniaRecord[] = [];
  let consecutiveFailures = 0;
  let circuitOpenUntil = 0;
  let nextOpenAttemptAt = 0;
  let lastSocketClosed = false;
  let lastRejectReason: string | null = null;
  let lastWarningError: string | null = null;
  let requestQueue: Promise<void> = Promise.resolve();
  let lastRequestFinishedAt = 0;

  const playerMaxRanks = new Map<string, number>();
  const bannedLogins = new Set<string>();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = async (): Promise<T> => {
      if (minRequestSpacingMs > 0 && lastRequestFinishedAt > 0) {
        const elapsed = Date.now() - lastRequestFinishedAt;
        if (elapsed < minRequestSpacingMs) {
          await Bun.sleep(minRequestSpacingMs - elapsed);
        }
      }
      try {
        return await task();
      } finally {
        lastRequestFinishedAt = Date.now();
      }
    };
    const next = requestQueue.then(run, run);
    requestQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  const isCircuitOpen = (): boolean => Date.now() < circuitOpenUntil;

  const recordSuccess = (): void => {
    consecutiveFailures = 0;
    circuitOpenUntil = 0;
    lastError = null;
    if (db && sessionId) {
      db.execute(
        `UPDATE dedimania_sessions SET updated_at = ? WHERE server_id = ? AND login = ? AND endpoint = ?`,
        [Math.floor(Date.now() / 1000), serverId, config.login.toLowerCase(), endpoint]
      );
    }
  };

  const recordFailure = (reason: string): void => {
    lastError = reason;
    consecutiveFailures++;
    if (consecutiveFailures >= 3) {
      circuitOpenUntil = Date.now() + circuitCooldownMs;
      logger.warn("Dedimania circuit breaker opened", { cooldownMs: circuitCooldownMs, reason });
    }
  };

  const isSocketClosedError = (reason: string): boolean => {
    const lower = reason.toLowerCase();
    return (
      lower.includes("socket") ||
      lower.includes("closed") ||
      lower.includes("econnreset") ||
      lower.includes("epipe") ||
      lower.includes("eof") ||
      lower.includes("http 413") ||
      lower.includes("empty response")
    );
  };

  const logMulticallWarnings = (method: string, warningsEntry: XmlRpcValue | undefined): void => {
    const first = Array.isArray(warningsEntry) ? warningsEntry[0] : warningsEntry;
    if (typeof first !== "object" || first === null || Array.isArray(first)) {
      return;
    }
    const methods = (first as XmlRpcStruct).methods;
    if (!Array.isArray(methods)) {
      return;
    }
    for (const item of methods) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const entry = item as XmlRpcStruct;
      const err = asString(entry.errors).trim();
      if (!err || err.includes("limited to maxrank 15 in TA for not upgraded servers")) {
        continue;
      }
      const warnMethod = asString(entry.methodName, method);
      lastWarningError = err;
      logger.warn("Dedimania service warning", {
        method: warnMethod,
        error: err,
      });
      deps.onWarning?.({ method: warnMethod, error: err });
      if (err.toLowerCase().includes("session") && (err.toLowerCase().includes("not found") || err.toLowerCase().includes("expired"))) {
        sessionId = null;
      }
    }
  };

  const executeMulticallDirect = async (method: string, params: readonly XmlRpcValue[]): Promise<XmlRpcValue | null> => {
    lastSocketClosed = false;
    lastRejectReason = null;
    lastWarningError = null;
    if (!config.enabled) {
      return null;
    }
    if (isCircuitOpen()) {
      logger.warn("Dedimania call skipped because circuit is open", { method });
      return null;
    }

    const multicallPayload: XmlRpcValue[] = [
      { methodName: method, params: [...params] },
      { methodName: "dedimania.WarningsAndTTR2" },
    ];
    const xml = codec.encodeMethodCall("system.multicall", [multicallPayload]);
    const compressed = deflateRawSync(Buffer.from(xml, "utf8"));
    const allowedRetries = method === "dedimania.SetChallengeTimes" ? 0 : maxRetries;

    for (let attempt = 0; attempt <= allowedRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), requestTimeoutMs);

      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Cache-Control": "no-cache",
            "Accept-Encoding": "deflate",
            "Content-Type": "text/xml; charset=UTF-8",
            "Content-Encoding": "deflate",
            "Keep-Alive": "timeout=600, max=2000",
            Connection: "Keep-Alive",
          },
          body: compressed,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!response.ok) {
          const errText = (await response.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
          throw new Error(errText ? `HTTP ${response.status} (${errText})` : `HTTP ${response.status}`);
        }

        const rawBytes = new Uint8Array(await response.arrayBuffer());
        if (rawBytes.length === 0) {
          throw new Error("Empty response from Dedimania");
        }
        let decodedXml: string;
        try {
          decodedXml = inflateRawSync(rawBytes).toString("utf8");
        } catch (inflateError) {
          logger.debug("Dedimania response not raw-deflated, decoding as plain UTF-8", {
            method,
            error: String(inflateError),
          });
          decodedXml = Buffer.from(rawBytes).toString("utf8");
        }

        const parsed = codec.decodeMessage(decodedXml);
        if (parsed.kind === "fault") {
          throw new Error(`Fault ${parsed.fault.faultCode}: ${parsed.fault.faultString}`);
        }
        if (parsed.kind !== "response" || !Array.isArray(parsed.value)) {
          throw new Error("Unexpected Dedimania response structure");
        }

        logMulticallWarnings(method, parsed.value[1]);

        const firstEntry = parsed.value[0];
        if (Array.isArray(firstEntry)) {
          recordSuccess();
          return firstEntry[0] ?? null;
        }
        if (typeof firstEntry === "object" && firstEntry !== null && !Array.isArray(firstEntry)) {
          const maybeFault = firstEntry as XmlRpcStruct;
          if (typeof maybeFault.faultCode === "number") {
            logger.warn("Dedimania method returned fault", {
              method,
              faultCode: maybeFault.faultCode,
              faultString: asString(maybeFault.faultString),
            });
            return null;
          }
        }
        recordSuccess();
        return firstEntry ?? null;
      } catch (error) {
        clearTimeout(timer);
        const reason = error instanceof Error ? error.message : String(error);
        if (method === "dedimania.SetChallengeTimes" && isSocketClosedError(reason)) {
          lastSocketClosed = true;
          const kb = Math.round(compressed.length / 1024);
          lastRejectReason = `Dedimania connection/payload error (${kb} KB, ${reason})`;
          logger.warn("Dedimania SetChallengeTimes transport rejection; not retrying", {
            method,
            payloadBytes: compressed.length,
            reason,
          });
          return null;
        }
        if (attempt < allowedRetries) {
          await Bun.sleep(200 * Math.pow(2, attempt));
          continue;
        }
        recordFailure(reason);
        logger.warn("Dedimania request failed", { method, reason });
        return null;
      }
    }

    return null;
  };

  const executeMulticall = (method: string, params: readonly XmlRpcValue[]): Promise<XmlRpcValue | null> => {
    return enqueue(() => executeMulticallDirect(method, params));
  };

  const submitTimesInternal = async (
    input: {
      readonly map: DedimaniaMapPayload;
      readonly gameMode: "TA" | "Rounds";
      readonly times: readonly DedimaniaTimeEntry[];
      readonly vReplay: Uint8Array;
      readonly vReplayChecks?: string;
      readonly top1GReplay?: Uint8Array;
    },
    allowAnyMapUid: boolean
  ): Promise<DedimaniaSubmitResult & { readonly permanentReject?: boolean }> => {
    return await enqueue(async () => {
      if (!sessionId) {
        return { submitted: false, reason: "Session not open", records: cachedRecords };
      }
      if (input.map.nbCheckpoints <= 1) {
        return {
          submitted: false,
          permanentReject: true,
          reason: "Maps with 1 checkpoint are not accepted by Dedimania",
          records: cachedRecords,
        };
      }
      if (input.map.authorTime > 0 && input.map.authorTime < 6200 && input.map.author.toLowerCase() !== "nadeo") {
        return { submitted: false, permanentReject: true, reason: "Author time below 6200ms", records: cachedRecords };
      }
      if (!allowAnyMapUid && currentMapUid !== null && currentMapUid !== input.map.uid) {
        return { submitted: false, reason: "Map UId mismatch", records: cachedRecords };
      }
      if (input.vReplay.length === 0) {
        return { submitted: false, permanentReject: true, reason: "Validation replay empty", records: cachedRecords };
      }

      const validTimes = input.times
        .filter(
          (t) =>
            !bannedLogins.has(t.login) &&
            t.login !== "----------" &&
            t.best > 5000 &&
            t.best <= 10800000 &&
            t.checkpoints.length > 0 &&
            t.checkpoints[t.checkpoints.length - 1] === t.best
        )
        .sort((a, b) => a.best - b.best);

      if (validTimes.length === 0) {
        return { submitted: false, permanentReject: true, reason: "No valid online times to submit", records: cachedRecords };
      }

      const topTime = validTimes[0];
      const currentBest = cachedRecords[0]?.best ?? null;
      const needsGhost = currentBest === null || (topTime !== undefined && topTime.best < currentBest);
      const safeGhost =
        needsGhost && input.top1GReplay && input.top1GReplay.length <= 2097152 ? input.top1GReplay : "";

      const replays: XmlRpcStruct = {
        VReplay: input.vReplay,
        VReplayChecks: input.vReplayChecks ?? "",
        Top1GReplay: safeGhost,
      };

      const mapStruct: XmlRpcStruct = {
        UId: input.map.uid,
        Name: input.map.name,
        Environment: input.map.environment,
        Author: input.map.author,
        NbCheckpoints: input.map.nbCheckpoints,
        NbLaps: input.map.nbLaps,
      };

      const timesPayload: XmlRpcStruct[] = validTimes.map((t) => ({
        Login: t.login,
        Best: Math.floor(t.best),
        Checks: t.checkpoints.join(","),
      }));

      const raw = await executeMulticallDirect("dedimania.SetChallengeTimes", [
        sessionId,
        mapStruct,
        input.gameMode,
        timesPayload,
        replays,
      ]);

      if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
        const struct = raw as XmlRpcStruct;
        if (Array.isArray(struct.Records) && (!allowAnyMapUid || currentMapUid === input.map.uid)) {
          cachedRecords = parseRecords(struct.Records);
        }
        logger.info("Dedimania SetChallengeTimes confirmed", {
          mapUid: input.map.uid,
          submittedCount: validTimes.length,
        });
        return { submitted: true, records: cachedRecords };
      }

      if (lastSocketClosed) {
        return {
          submitted: false,
          permanentReject: true,
          reason: lastRejectReason ?? "Dedimania rejected replay payload",
          records: cachedRecords,
        };
      }

      if (lastWarningError) {
        const lower = lastWarningError.toLowerCase();
        const isPermanentValidation =
          lower.includes("not the same time") ||
          lower.includes("vreplay") ||
          lower.includes("checkpoint") ||
          lower.includes("invalid") ||
          lower.includes("not allowed") ||
          lower.includes("bad ");
        return {
          submitted: false,
          permanentReject: isPermanentValidation,
          reason: lastWarningError,
          records: cachedRecords,
        };
      }

      return { submitted: false, reason: "Dedimania rejected or failed request", records: cachedRecords };
    });
  };

  return {
    get isOpen(): boolean {
      return sessionId !== null;
    },

    get circuitOpen(): boolean {
      return isCircuitOpen();
    },

    get lastError(): string | null {
      return lastError;
    },

    get serverMaxRank(): number {
      return serverMaxRank;
    },

    get currentMapUid(): string | null {
      return currentMapUid;
    },

    async openSession(input): Promise<DedimaniaSessionInfo | null> {
      return await enqueue(async () => {
        if (sessionId) {
          return { sessionId, maxRank: serverMaxRank };
        }
        const normalizedLogin = config.login.toLowerCase();
        if (db) {
          const cached = db.queryOne<{ session_id: string; max_rank: number; updated_at: number }>(
            `SELECT session_id, max_rank, updated_at FROM dedimania_sessions WHERE server_id = ? AND login = ? AND endpoint = ?`,
            [serverId, normalizedLogin, endpoint]
          );
          const nowSec = Math.floor(Date.now() / 1000);
          if (cached && cached.session_id && nowSec - cached.updated_at < 1800) {
            const check = await executeMulticallDirect("dedimania.CheckSession", [cached.session_id]);
            if (check === true) {
              sessionId = cached.session_id;
              serverMaxRank = cached.max_rank > 0 ? cached.max_rank : 15;
              nextOpenAttemptAt = 0;
              db.execute(
                `UPDATE dedimania_sessions SET updated_at = ? WHERE server_id = ? AND login = ? AND endpoint = ?`,
                [nowSec, serverId, normalizedLogin, endpoint]
              );
              logger.info("Dedimania session resumed from cache", { maxRank: serverMaxRank });
              return { sessionId: cached.session_id, maxRank: serverMaxRank };
            }
            logger.info("Cached Dedimania session expired or invalid, will open new session");
          }
        }

        if (Date.now() < nextOpenAttemptAt) {
          return null;
        }

        const payload: XmlRpcStruct = {
          Game: input.game ?? "TM2",
          Login: normalizedLogin,
          Code: config.code,
          Tool: toolName,
          Version: toolVersion,
          Packmask: input.packmask,
          ServerVersion: input.serverVersion,
          ServerBuild: input.serverBuild,
          Path: input.path,
        };

        const raw = await executeMulticallDirect("dedimania.OpenSession", [payload]);
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
          return null;
        }
        const struct = raw as XmlRpcStruct;
        const sid = asString(struct.SessionId);
        const errMsg = asString(struct.Error);
        if (!sid) {
          const rateLimited = errMsg.includes("too many opensession");
          if (rateLimited) {
            nextOpenAttemptAt = Date.now() + 240000;
          }
          const cleanErr = rateLimited
            ? "Rate-limited by Dedimania (too many opensession — auto-retrying shortly)"
            : errMsg || "Empty SessionId";
          lastError = cleanErr;
          logger.warn("Dedimania OpenSession rejected", { error: errMsg || "Empty SessionId" });
          return null;
        }
        sessionId = sid;
        lastError = null;
        nextOpenAttemptAt = 0;
        serverMaxRank = asNumber(struct.MaxRank, 15);
        if (db) {
          db.execute(
            `INSERT INTO dedimania_sessions (server_id, login, endpoint, session_id, max_rank, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (server_id, login, endpoint) DO UPDATE SET
               session_id = excluded.session_id,
               max_rank = excluded.max_rank,
               updated_at = excluded.updated_at`,
            [serverId, normalizedLogin, endpoint, sid, serverMaxRank, Math.floor(Date.now() / 1000)]
          );
        }
        logger.info("Dedimania session opened", { maxRank: serverMaxRank });
        return { sessionId: sid, maxRank: serverMaxRank };
      });
    },

    async checkSession(): Promise<boolean> {
      if (!sessionId) {
        return false;
      }
      const raw = await executeMulticall("dedimania.CheckSession", [sessionId]);
      const valid = raw === true;
      if (!valid) {
        sessionId = null;
      } else if (db) {
        db.execute(
          `UPDATE dedimania_sessions SET updated_at = ? WHERE server_id = ? AND login = ? AND endpoint = ?`,
          [Math.floor(Date.now() / 1000), serverId, config.login.toLowerCase(), endpoint]
        );
      }
      return valid;
    },

    async fetchMapRecords(input): Promise<readonly DedimaniaRecord[]> {
      return await enqueue(async () => {
        cachedRecords = [];
        currentMapUid = input.map.uid;

        if (!sessionId) {
          return [];
        }
        if (input.map.nbCheckpoints <= 1) {
          return [];
        }
        if (input.map.authorTime > 0 && input.map.authorTime < 6200 && input.map.author.toLowerCase() !== "nadeo") {
          return [];
        }
        const mapStruct: XmlRpcStruct = {
          UId: input.map.uid,
          Name: input.map.name,
          Environment: input.map.environment,
          Author: input.map.author,
          NbCheckpoints: input.map.nbCheckpoints,
          NbLaps: input.map.nbLaps,
        };
        const srvStruct: XmlRpcStruct = {
          SrvName: input.server.srvName,
          Comment: input.server.comment,
          Private: input.server.isPrivate,
          NumPlayers: input.server.numPlayers,
          MaxPlayers: input.server.maxPlayers,
          NumSpecs: input.server.numSpecs,
          MaxSpecs: input.server.maxSpecs,
        };
        const playersList: XmlRpcStruct[] = input.players.map((p) => ({
          Login: p.login,
          IsSpec: p.isSpec,
        }));

        const raw = await executeMulticallDirect("dedimania.GetChallengeRecords", [
          sessionId,
          mapStruct,
          input.gameMode,
          srvStruct,
          playersList,
        ]);

        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
          return [];
        }
        const struct = raw as XmlRpcStruct;
        const returnedUid = asString(struct.UId);
        if (returnedUid && returnedUid !== input.map.uid) {
          cachedRecords = [];
          return [];
        }
        currentMapUid = returnedUid || input.map.uid;
        if (typeof struct.ServerMaxRank === "number" && struct.ServerMaxRank > 0) {
          serverMaxRank = struct.ServerMaxRank;
        }

        if (Array.isArray(struct.Players)) {
          for (const item of struct.Players) {
            if (typeof item === "object" && item !== null && !Array.isArray(item)) {
              const ps = item as XmlRpcStruct;
              const login = asString(ps.Login);
              if (login) {
                playerMaxRanks.set(login, asNumber(ps.MaxRank, serverMaxRank));
                if (Boolean(ps.Banned)) {
                  bannedLogins.add(login);
                }
              }
            }
          }
        }

        cachedRecords = parseRecords(struct.Records);
        return cachedRecords;
      });
    },

    async playerConnect(input): Promise<DedimaniaPlayerInfo | null> {
      if (!sessionId) {
        return null;
      }
      const raw = await executeMulticall("dedimania.PlayerConnect", [
        sessionId,
        input.login,
        input.nickName,
        input.path,
        input.isSpec,
      ]);
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return null;
      }
      const struct = raw as XmlRpcStruct;
      const maxRank = asNumber(struct.MaxRank, serverMaxRank);
      const banned = Boolean(struct.Banned);
      playerMaxRanks.set(input.login, maxRank);
      if (banned) {
        bannedLogins.add(input.login);
      } else {
        bannedLogins.delete(input.login);
      }
      return { login: input.login, maxRank, banned };
    },

    async playerDisconnect(login): Promise<void> {
      playerMaxRanks.delete(login);
      bannedLogins.delete(login);
      if (!sessionId) {
        return;
      }
      await executeMulticall("dedimania.PlayerDisconnect", [sessionId, login, ""]);
    },

    async updateServerPlayers(input): Promise<void> {
      if (!sessionId) {
        return;
      }
      const srvStruct: XmlRpcStruct = {
        SrvName: input.server.srvName,
        Comment: input.server.comment,
        Private: input.server.isPrivate,
        NumPlayers: input.server.numPlayers,
        MaxPlayers: input.server.maxPlayers,
        NumSpecs: input.server.numSpecs,
        MaxSpecs: input.server.maxSpecs,
      };
      const votesInfo: XmlRpcStruct = {
        UId: input.mapUid,
        GameMode: input.gameMode,
      };
      const playersList: XmlRpcStruct[] = input.players.map((p) => ({
        Login: p.login,
        IsSpec: p.isSpec,
        Vote: -1,
      }));
      await executeMulticall("dedimania.UpdateServerPlayers", [sessionId, srvStruct, votesInfo, playersList]);
    },

    async submitTimes(input): Promise<DedimaniaSubmitResult> {
      return await submitTimesInternal(input, false);
    },

    stagePendingTimes(input): void {
      if (!db) {
        return;
      }
      if (input.map.nbCheckpoints <= 1) {
        return;
      }
      if (input.map.authorTime > 0 && input.map.authorTime < 6200 && input.map.author.toLowerCase() !== "nadeo") {
        return;
      }
      const validTimes = input.times
        .filter(
          (t) =>
            !bannedLogins.has(t.login) &&
            t.login !== "----------" &&
            t.best > 5000 &&
            t.best <= 10800000 &&
            t.checkpoints.length > 0 &&
            t.checkpoints[t.checkpoints.length - 1] === t.best
        )
        .sort((a, b) => a.best - b.best);

      if (validTimes.length === 0 || input.vReplay.length === 0) {
        return;
      }

      const now = Math.floor(Date.now() / 1000);
      db.execute(
        `INSERT INTO dedimania_pending (
          server_id, map_uid, map_json, game_mode, times_json, vreplay, vreplay_checks, greplay, attempts, last_error, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?)
        ON CONFLICT (server_id, map_uid) DO UPDATE SET
          map_json = excluded.map_json,
          game_mode = excluded.game_mode,
          times_json = excluded.times_json,
          vreplay = excluded.vreplay,
          vreplay_checks = excluded.vreplay_checks,
          greplay = CASE WHEN length(excluded.greplay) > 0 THEN excluded.greplay ELSE dedimania_pending.greplay END,
          updated_at = excluded.updated_at`,
        [
          serverId,
          input.map.uid,
          JSON.stringify(input.map),
          input.gameMode,
          JSON.stringify(validTimes),
          input.vReplay,
          input.vReplayChecks ?? "",
          input.top1GReplay ?? new Uint8Array(0),
          now,
        ]
      );
    },

    async flushPending(mapUid?: string): Promise<number> {
      if (!db || !sessionId || isCircuitOpen()) {
        return 0;
      }
      const rows =
        mapUid !== undefined
          ? db.query<PendingRow>(
              "SELECT * FROM dedimania_pending WHERE server_id = ? AND map_uid = ? ORDER BY updated_at ASC",
              [serverId, mapUid]
            )
          : db.query<PendingRow>(
              "SELECT * FROM dedimania_pending WHERE server_id = ? ORDER BY updated_at ASC LIMIT 25",
              [serverId]
            );

      let flushed = 0;
      for (const row of rows) {
        let map: DedimaniaMapPayload;
        let times: DedimaniaTimeEntry[];
        try {
          map = JSON.parse(row.map_json) as DedimaniaMapPayload;
          times = JSON.parse(row.times_json) as DedimaniaTimeEntry[];
        } catch (parseError) {
          logger.error("Corrupted Dedimania outbox row dropped", {
            id: row.id,
            mapUid: row.map_uid,
            error: String(parseError),
          });
          db.execute("DELETE FROM dedimania_pending WHERE id = ?", [row.id]);
          continue;
        }

        const result = await submitTimesInternal(
          {
            map,
            gameMode: row.game_mode === "Rounds" ? "Rounds" : "TA",
            times,
            vReplay: row.vreplay instanceof Uint8Array ? row.vreplay : new Uint8Array(row.vreplay),
            vReplayChecks: row.vreplay_checks,
            top1GReplay:
              row.greplay instanceof Uint8Array && row.greplay.length > 0 ? row.greplay : undefined,
          },
          true
        );

        if (result.submitted) {
          db.execute("DELETE FROM dedimania_pending WHERE id = ?", [row.id]);
          flushed++;
        } else if (result.permanentReject) {
          const reason = result.reason ?? "Replay rejected by Dedimania";
          logger.warn("Dropping rejected Dedimania pending batch without retrying", {
            mapUid: row.map_uid,
            reason,
          });
          db.execute("DELETE FROM dedimania_pending WHERE id = ?", [row.id]);
          deps.onSubmitError?.({ mapName: map.name, mapUid: row.map_uid, reason, permanent: true });
        } else if (row.attempts + 1 >= 10) {
          const reason = result.reason ?? "Failed after 10 attempts";
          logger.warn("Dropping stale Dedimania pending batch after 10 attempts", {
            mapUid: row.map_uid,
            reason,
          });
          db.execute("DELETE FROM dedimania_pending WHERE id = ?", [row.id]);
          deps.onSubmitError?.({ mapName: map.name, mapUid: row.map_uid, reason, permanent: true });
        } else {
          const reason = result.reason ?? "Submission failed";
          db.execute(
            "UPDATE dedimania_pending SET attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ?",
            [reason, Math.floor(Date.now() / 1000), row.id]
          );
          if (row.attempts === 0) {
            deps.onSubmitError?.({ mapName: map.name, mapUid: row.map_uid, reason, permanent: false });
          }
        }
      }

      return flushed;
    },

    getPendingCount(): number {
      if (!db) {
        return 0;
      }
      const row = db.queryOne<{ total: number }>(
        "SELECT COUNT(*) AS total FROM dedimania_pending WHERE server_id = ?",
        [serverId]
      );
      return row?.total ?? 0;
    },

    recordLocalRun(input) {
      if (!sessionId || currentMapUid === null) {
        return null;
      }
      if (input.time <= 5000 || input.time > 10800000 || bannedLogins.has(input.login)) {
        return null;
      }
      const allowedMax = Math.max(serverMaxRank, playerMaxRanks.get(input.login) ?? serverMaxRank);
      const existingIndex = cachedRecords.findIndex((r) => r.login === input.login);
      const existing = existingIndex >= 0 ? cachedRecords[existingIndex] : undefined;

      if (existing && input.time >= existing.best) {
        return null;
      }

      const nextList = cachedRecords.filter((r) => r.login !== input.login);
      nextList.push({
        login: input.login,
        nickName: input.nickName,
        best: input.time,
        rank: 0,
        maxRank: allowedMax,
        checkpoints: [...input.checkpoints],
      });
      nextList.sort((a, b) => a.best - b.best);

      const newRank = nextList.findIndex((r) => r.login === input.login) + 1;
      if (newRank <= 0 || newRank > allowedMax) {
        return null;
      }

      const cap = Math.max(serverMaxRank, allowedMax);
      cachedRecords = nextList.slice(0, cap).map((r, idx) => ({ ...r, rank: idx + 1 }));
      return {
        rank: newRank,
        previousBest: existing?.best ?? null,
      };
    },

    clearMapRecords(): void {
      cachedRecords = [];
      currentMapUid = null;
    },

    getCachedRecords(): readonly DedimaniaRecord[] {
      return cachedRecords;
    },

    getPlayerMaxRank(login: string): number {
      return Math.max(serverMaxRank, playerMaxRanks.get(login) ?? serverMaxRank);
    },
  };
}
