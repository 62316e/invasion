import { existsSync, mkdirSync, openSync, readSync, closeSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  definePlugin,
  formatRaceTime,
  mapLapCount,
  type LocalRecordStore,
  type ManiaExchangeClient,
  type ServerHandle,
} from "../../sdk/index.ts";

export interface GhostReplayTarget {
  readonly url: string;
  readonly label: string;
  readonly login: string;
  readonly timeMs: number;
  readonly rank: number;
}

export interface PlayerGhostRequest {
  readonly seq: number;
  readonly reqKey: string;
  readonly mapUid: string;
  readonly mode: "off" | "mx" | "local";
  readonly url: string | null;
  readonly label: string | null;
  readonly timeMs: number | null;
  readonly updatedAt: number;
}

export interface GhostService {
  hasSavedReplay(mapUid: string, login: string): boolean;
  getSavedReplayUrl(serverId: string, mapUid: string, login: string): string | null;
  getPlayerRequest(serverId: string, login: string): PlayerGhostRequest | null;
}

const MAX_REPLAY_BYTES = 2 * 1024 * 1024;

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
}

function readReplayBestTimeMs(filePath: string): number | null {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const buf = Buffer.alloc(4096);
    const bytesRead = readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead <= 0) {
      return null;
    }
    const head = buf.subarray(0, bytesRead).toString("latin1");
    const match = /<times\b[^>]*\bbest="(\d+)"/i.exec(head);
    if (!match?.[1]) {
      return null;
    }
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch (error) {
    void error;
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch (closeError) {
        void closeError;
      }
    }
  }
}

export const ghostsPlugin = definePlugin({
  name: "ghosts",
  setup(sdk) {
    const savedBestByMapLogin = new Map<string, number>();
    const activeRequestByServerLogin = new Map<string, PlayerGhostRequest>();
    const reportedReqKeyByServerLogin = new Map<string, string>();
    const mxWrCacheByMap = new Map<string, GhostReplayTarget | null>();
    let requestSeq = 0;

    const reqKey = (serverId: string, login: string): string => `${serverId}:${login.toLowerCase()}`;

    const isAutoEnabled = (serverId: string, login: string): boolean =>
      sdk.settings.get<boolean>(serverId, "ghosts", `auto:${login.toLowerCase()}`, false);

    const setAutoEnabled = (serverId: string, login: string, enabled: boolean): void => {
      const settingKey = `auto:${login.toLowerCase()}`;
      if (enabled) {
        sdk.settings.set(serverId, "ghosts", settingKey, true);
      } else {
        sdk.settings.remove(serverId, "ghosts", settingKey);
      }
    };

    const setPlayerRequest = (
      serverId: string,
      login: string,
      mapUid: string,
      mode: PlayerGhostRequest["mode"],
      url: string | null,
      label: string | null,
      timeMs: number | null = null
    ): PlayerGhostRequest => {
      const seq = ++requestSeq;
      const updatedAt = Date.now();
      const next: PlayerGhostRequest = {
        seq,
        reqKey: `${seq}:${updatedAt}`,
        mapUid,
        mode,
        url,
        label,
        timeMs,
        updatedAt,
      };
      activeRequestByServerLogin.set(reqKey(serverId, login), next);
      return next;
    };

    const replayFilePath = (mapUid: string, login: string): string | null => {
      if (!sdk.replaysDir) {
        return null;
      }
      const safeUid = sanitizeSegment(mapUid);
      const safeLogin = sanitizeSegment(login);
      if (!safeUid || !safeLogin) {
        return null;
      }
      return join(sdk.replaysDir, safeUid, `${safeLogin}.Replay.Gbx`);
    };

    const getSavedReplayUrl = (serverId: string, mapUid: string, login: string): string | null => {
      const file = replayFilePath(mapUid, login);
      const baseUrl = sdk.getReplaysBaseUrl(serverId);
      if (!file || !baseUrl || !existsSync(file)) {
        return null;
      }
      const safeUid = sanitizeSegment(mapUid);
      const safeLogin = sanitizeSegment(login);
      let ver = 0;
      try {
        ver = Math.floor(statSync(file).mtimeMs);
      } catch (error) {
        sdk.logger.debug("Replay stat failed", { file, error: String(error) });
      }
      const suffix = ver > 0 ? `?v=${ver}` : "";
      return `${baseUrl}/${encodeURIComponent(safeUid)}/${encodeURIComponent(safeLogin)}.Replay.Gbx${suffix}`;
    };

    const service: GhostService = {
      hasSavedReplay(mapUid: string, login: string): boolean {
        const file = replayFilePath(mapUid, login);
        return Boolean(file && existsSync(file));
      },
      getSavedReplayUrl,
      getPlayerRequest(serverId: string, login: string): PlayerGhostRequest | null {
        return activeRequestByServerLogin.get(reqKey(serverId, login)) ?? null;
      },
    };
    sdk.services.provide("ghosts", service);

    const resolveMxWrTarget = async (server: ServerHandle): Promise<GhostReplayTarget | null> => {
      const snap = server.snapshot();
      const map = snap.currentMap;
      if (!map) return null;
      const cacheKey = `${snap.mxSite}:${map.uid}`;
      if (mxWrCacheByMap.has(cacheKey)) {
        return mxWrCacheByMap.get(cacheKey) ?? null;
      }
      const mx = sdk.services.get<ManiaExchangeClient>("mania-exchange");
      if (!mx) return null;
      try {
        const info = await mx.getMapByUid(snap.mxSite, map.uid);
        if (!info) {
          if (!mx.lastError) {
            mxWrCacheByMap.set(cacheKey, null);
          }
          return null;
        }
        const wr = await mx.getWorldRecord(snap.mxSite, info.mapId);
        if (!wr?.replayUrl) {
          if (!mx.lastError) {
            mxWrCacheByMap.set(cacheKey, null);
          }
          return null;
        }
        const holder = wr.holder || "WR";
        const target: GhostReplayTarget = {
          url: wr.replayUrl,
          label: `MX WR ${holder} (${formatRaceTime(wr.timeMs)})`,
          login: holder,
          timeMs: wr.timeMs,
          rank: 1,
        };
        mxWrCacheByMap.set(cacheKey, target);
        return target;
      } catch (error) {
        sdk.logger.debug("MX WR lookup failed for ghost target", {
          serverId: server.id,
          mapUid: map.uid,
          error: String(error),
        });
        return null;
      }
    };

    const resolveLocalTargets = (server: ServerHandle, limit = 10): GhostReplayTarget[] => {
      const map = server.snapshot().currentMap;
      if (!map) return [];
      const localRecords = sdk.services.get<LocalRecordStore>("local-records");
      if (!localRecords) return [];
      const laps = mapLapCount(map);
      const recs = localRecords.getMapRecords(map.uid, laps, 100);
      const out: GhostReplayTarget[] = [];
      for (const rec of recs) {
        const url = getSavedReplayUrl(server.id, map.uid, rec.playerLogin);
        if (!url) continue;
        const filePath = replayFilePath(map.uid, rec.playerLogin);
        const replayTimeMs = (filePath ? readReplayBestTimeMs(filePath) : null) ?? rec.score;
        const nick = sdk.players.getByLogin(rec.playerLogin)?.nickname ?? rec.playerLogin;
        out.push({
          url,
          label: `Local #${rec.rank} ${sdk.chat.stripFormatting(nick)} (${formatRaceTime(replayTimeMs)})`,
          login: rec.playerLogin,
          timeMs: replayTimeMs,
          rank: rec.rank,
        });
        if (out.length >= limit) break;
      }
      out.sort((a, b) => a.timeMs - b.timeMs);
      return out;
    };

    const pickBestTarget = (
      mxWr: GhostReplayTarget | null,
      local1: GhostReplayTarget | null
    ): { readonly mode: "mx" | "local"; readonly target: GhostReplayTarget } | null => {
      if (mxWr && local1) {
        if (local1.timeMs > 0 && (mxWr.timeMs <= 0 || local1.timeMs <= mxWr.timeMs)) {
          return { mode: "local", target: local1 };
        }
        return { mode: "mx", target: mxWr };
      }
      if (mxWr) return { mode: "mx", target: mxWr };
      if (local1) return { mode: "local", target: local1 };
      return null;
    };

    const pickServerForApi = (serverHint: string | null, loginHint: string | null): ServerHandle | null => {
      const all = sdk.servers.list();
      if (serverHint) {
        const needle = serverHint.trim().toLowerCase();
        const byIdOrLogin = all.find(
          (s) => s.id.toLowerCase() === needle || s.snapshot().serverLogin.toLowerCase() === needle
        );
        if (byIdOrLogin) return byIdOrLogin;
      }
      if (loginHint) {
        const needle = loginHint.trim().toLowerCase();
        for (const s of all) {
          const online = sdk.players.getOnline(s.id);
          if (online.some((p) => p.login.toLowerCase() === needle)) {
            return s;
          }
        }
      }
      return all.find((s) => s.snapshot().state === "connected") ?? all[0] ?? null;
    };

    sdk.registerHttpRoute("/api/ghost", async (req, url) => {
      if (url.pathname === "/api/ghost/status") {
        if (req.method !== "POST") {
          return new Response("Method Not Allowed", { status: 405 });
        }
        let body: Record<string, unknown>;
        try {
          const parsed = (await req.json()) as unknown;
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
          }
          body = parsed as Record<string, unknown>;
        } catch (error) {
          sdk.logger.debug("Invalid /api/ghost/status JSON", { error: String(error) });
          return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
        }
        const login = typeof body.login === "string" ? body.login.trim() : "";
        const serverHint = typeof body.server === "string" ? body.server.trim() : null;
        const reportedKey = typeof body.reqKey === "string" ? body.reqKey.trim() : "";
        const ok = body.ok === true;
        const message = typeof body.message === "string" ? body.message.trim().slice(0, 180) : "";
        const label = typeof body.label === "string" ? body.label.trim().slice(0, 120) : "";
        if (!login || !reportedKey) {
          return Response.json({ ok: false, error: "Missing login or reqKey" }, { status: 400 });
        }
        const server = pickServerForApi(serverHint, login);
        if (!server) {
          return Response.json({ ok: false, error: "No server available" }, { status: 404 });
        }
        const key = reqKey(server.id, login);
        const isOverlayEvent = reportedKey === "overlay" || reportedKey === "clear";
        if (isOverlayEvent) {
          const isOnline = sdk.players.getOnlinePlayer(server.id, login) !== null;
          if (!isOnline) {
            return Response.json({ ok: false, error: "Player not online" }, { status: 403 });
          }
          const t = sdk.getTheme(server.id);
          if (reportedKey === "clear") {
            await server.sendChatToLogin(login, `${t.chat.info}Ghost cleared.`);
          } else if (ok) {
            await server.sendChatToLogin(
              login,
              `${t.chat.success}Ghost loaded: ${t.chat.accent}${label || "ghost"}${t.chat.text} ${t.chat.muted}(respawn to race it)`
            );
          } else {
            await server.sendChatToLogin(
              login,
              `${t.chat.error}Ghost failed to load (${label || "ghost"}): ${t.chat.text}${message || "unknown error"}`
            );
          }
          return Response.json({ ok: true });
        }
        const active = activeRequestByServerLogin.get(key);
        if (!active || active.reqKey !== reportedKey) {
          return Response.json({ ok: false, error: "Unknown or stale request" }, { status: 409 });
        }
        if (reportedReqKeyByServerLogin.get(key) === reportedKey) {
          return Response.json({ ok: true, duplicate: true });
        }
        reportedReqKeyByServerLogin.set(key, reportedKey);
        const t = sdk.getTheme(server.id);
        const displayLabel = label || active.label || "ghost";
        if (ok) {
          await server.sendChatToLogin(
            login,
            `${t.chat.success}Ghost loaded: ${t.chat.accent}${displayLabel}${t.chat.text} ${t.chat.muted}(respawn to race it)`
          );
        } else {
          await server.sendChatToLogin(
            login,
            `${t.chat.error}Ghost failed to load (${displayLabel}): ${t.chat.text}${message || "unknown error"}`
          );
        }
        return Response.json({ ok: true });
      }
      if (req.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405 });
      }
      const pathTail = url.pathname.startsWith("/api/ghost/")
        ? decodeURIComponent(url.pathname.slice("/api/ghost/".length)).trim()
        : "";
      const login = (url.searchParams.get("login") ?? pathTail).trim();
      const serverHint = url.searchParams.get("server");
      const server = pickServerForApi(serverHint, login || null);
      if (!server) {
        return Response.json({ ok: false, error: "No server available" }, { status: 404 });
      }
      const snap = server.snapshot();
      const map = snap.currentMap;
      const mxWr = await resolveMxWrTarget(server);
      const locals = resolveLocalTargets(server, 10);
      const local1 = locals[0] ?? null;
      const best = pickBestTarget(mxWr, local1);
      const storedReq = login ? activeRequestByServerLogin.get(reqKey(server.id, login)) ?? null : null;
      const activeRequest = storedReq && map && storedReq.mapUid === map.uid ? storedReq : null;
      return Response.json({
        ok: true,
        serverId: server.id,
        serverLogin: snap.serverLogin,
        mapUid: map?.uid ?? null,
        mapName: map ? sdk.chat.stripFormatting(map.name) : null,
        environment: map?.environment ?? null,
        request: activeRequest,
        available: {
          best: best?.target ?? null,
          mxWr,
          local1,
          locals,
        },
      });
    });

    const sendReplayLink = async (
      server: ServerHandle,
      login: string,
      url: string,
      label: string,
      heading = "Loading ghost"
    ): Promise<void> => {
      const t = sdk.getTheme(server.id);
      await server.sendChatToLogin(
        login,
        `${t.chat.success}${heading} ${t.chat.accent}${label}${t.chat.text} ${t.chat.muted}(requires Openplanet, or $l[${url}]download .Replay.Gbx$l)`
      );
    };

    const syncAutoGhostForPlayer = async (
      server: ServerHandle,
      login: string,
      options: { readonly announceIfNone: boolean; readonly heading: string }
    ): Promise<void> => {
      const map = server.snapshot().currentMap;
      if (!map) return;
      const t = sdk.getTheme(server.id);
      const mxWr = await resolveMxWrTarget(server);
      const local1 = resolveLocalTargets(server, 1)[0] ?? null;
      const best = pickBestTarget(mxWr, local1);
      if (!best) {
        if (options.announceIfNone) {
          await server.sendChatToLogin(
            login,
            `${t.chat.success}Auto-ghost enabled ${t.chat.muted}(waiting for a record on this map — will auto-load new fastest runs).`
          );
        }
        return;
      }
      const playerKey = reqKey(server.id, login);
      const currentReq = activeRequestByServerLogin.get(playerKey);
      if (
        currentReq &&
        currentReq.mapUid === map.uid &&
        currentReq.url === best.target.url &&
        currentReq.timeMs === best.target.timeMs
      ) {
        if (options.announceIfNone) {
          const alreadyConfirmed = reportedReqKeyByServerLogin.get(playerKey) === currentReq.reqKey;
          await server.sendChatToLogin(
            login,
            alreadyConfirmed
              ? `${t.chat.info}Auto-ghost is active — already tracking ${t.chat.accent}${best.target.label} ${t.chat.muted}(use /ghost off to disable).`
              : `${t.chat.info}Auto-ghost is active — ${t.chat.accent}${best.target.label}${t.chat.info} is already queued.`
          );
        }
        return;
      }
      setPlayerRequest(server.id, login, map.uid, best.mode, best.target.url, best.target.label, best.target.timeMs);
      await sendReplayLink(server, login, best.target.url, best.target.label, options.heading);
    };

    const syncAutoGhostsForServer = async (server: ServerHandle, heading: string): Promise<void> => {
      const online = sdk.players.getOnline(server.id);
      for (const player of online) {
        if (!isAutoEnabled(server.id, player.login)) {
          continue;
        }
        try {
          await syncAutoGhostForPlayer(server, player.login, { announceIfNone: false, heading });
        } catch (error) {
          sdk.logger.debug("Auto-ghost sync skipped", {
            serverId: server.id,
            login: player.login,
            error: String(error),
          });
        }
      }
    };

    const resolveReplay = async (
      server: ServerHandle,
      login: string,
      mode: "auto" | "mx" | "local" | "off",
      targetArg?: string
    ): Promise<void> => {
      const t = sdk.getTheme(server.id);
      const snap = server.snapshot();
      const map = snap.currentMap;
      if (!map) {
        await server.sendChatToLogin(login, `${t.chat.warning}No active map.`);
        return;
      }

      if (mode === "off") {
        const wasAuto = isAutoEnabled(server.id, login);
        setAutoEnabled(server.id, login, false);
        setPlayerRequest(server.id, login, map.uid, "off", null, null, null);
        await server.sendChatToLogin(
          login,
          wasAuto ? `${t.chat.info}Auto-ghost disabled and ghost cleared.` : `${t.chat.info}Ghost cleared.`
        );
        return;
      }

      if (mode === "auto") {
        setAutoEnabled(server.id, login, true);
        await syncAutoGhostForPlayer(server, login, {
          announceIfNone: true,
          heading: "Auto-ghost enabled — loading",
        });
        return;
      }

      setAutoEnabled(server.id, login, false);
      const localRecords = sdk.services.get<LocalRecordStore>("local-records");
      const playerKey = reqKey(server.id, login);
      const currentReq = activeRequestByServerLogin.get(playerKey);

      const queueOrNotifyLoaded = async (
        reqMode: "mx" | "local",
        url: string,
        label: string,
        timeMs: number
      ): Promise<void> => {
        if (currentReq && currentReq.mapUid === map.uid && currentReq.url === url && currentReq.timeMs === timeMs) {
          const alreadyConfirmed = reportedReqKeyByServerLogin.get(playerKey) === currentReq.reqKey;
          await server.sendChatToLogin(
            login,
            alreadyConfirmed
              ? `${t.chat.info}Ghost ${t.chat.accent}${label}${t.chat.info} is already loaded ${t.chat.muted}(use /ghost off to clear).`
              : `${t.chat.info}Ghost ${t.chat.accent}${label}${t.chat.info} is already queued for loading.`
          );
          return;
        }
        setPlayerRequest(server.id, login, map.uid, reqMode, url, label, timeMs);
        await sendReplayLink(server, login, url, label);
      };

      const tryMx = async (): Promise<boolean> => {
        const mxTarget = await resolveMxWrTarget(server);
        if (!mxTarget) return false;
        await queueOrNotifyLoaded("mx", mxTarget.url, mxTarget.label, mxTarget.timeMs);
        return true;
      };

      const tryLocal = async (rankOrLogin?: string): Promise<boolean> => {
        if (!localRecords) return false;
        const laps = mapLapCount(map);
        const recs = localRecords.getMapRecords(map.uid, laps, 100);
        let chosen = recs[0];
        if (rankOrLogin) {
          const parsedRank = Number.parseInt(rankOrLogin, 10);
          if (Number.isFinite(parsedRank) && parsedRank > 0) {
            chosen = recs.find((r) => r.rank === parsedRank);
          } else {
            const needle = rankOrLogin.toLowerCase();
            chosen = recs.find((r) => r.playerLogin.toLowerCase() === needle);
          }
        }
        if (!chosen) return false;
        const url = getSavedReplayUrl(server.id, map.uid, chosen.playerLogin);
        if (!url) return false;
        const filePath = replayFilePath(map.uid, chosen.playerLogin);
        const replayTimeMs = (filePath ? readReplayBestTimeMs(filePath) : null) ?? chosen.score;
        const nick = sdk.players.getByLogin(chosen.playerLogin)?.nickname ?? chosen.playerLogin;
        const label = `Local #${chosen.rank} ${sdk.chat.stripFormatting(nick)} (${formatRaceTime(replayTimeMs)})`;
        await queueOrNotifyLoaded("local", url, label, replayTimeMs);
        return true;
      };

      if (mode === "mx") {
        if (!(await tryMx())) {
          const mx = sdk.services.get<ManiaExchangeClient>("mania-exchange");
          if (mx?.lastError) {
            await server.sendChatToLogin(login, `${t.chat.error}${mx.lastError}`);
          } else {
            await server.sendChatToLogin(login, `${t.chat.warning}No ManiaExchange WR replay found for this map.`);
          }
        }
        return;
      }
      if (!(await tryLocal(targetArg))) {
        await server.sendChatToLogin(
          login,
          `${t.chat.warning}No saved local replay for that record yet (drive a finish to capture it).`
        );
      }
    };

    sdk.events.on("mapBegin", ({ server }) => {
      const prefix = `${server.id}:`;
      for (const key of activeRequestByServerLogin.keys()) {
        if (key.startsWith(prefix)) {
          activeRequestByServerLogin.delete(key);
        }
      }
      for (const key of reportedReqKeyByServerLogin.keys()) {
        if (key.startsWith(prefix)) {
          reportedReqKeyByServerLogin.delete(key);
        }
      }
      void syncAutoGhostsForServer(server, "Auto-ghost loading").catch((error) => {
        sdk.logger.debug("Auto-ghost mapBegin sync failed", { serverId: server.id, error: String(error) });
      });
    });

    sdk.events.on("playerConnect", ({ server, login }) => {
      if (!isAutoEnabled(server.id, login)) {
        return;
      }
      void syncAutoGhostForPlayer(server, login, {
        announceIfNone: false,
        heading: "Auto-ghost loading",
      }).catch((error) => {
        sdk.logger.debug("Auto-ghost connect sync failed", { serverId: server.id, login, error: String(error) });
      });
    });

    sdk.events.on("finish", async ({ server, login, timeMs, map }) => {
      if (!sdk.replaysDir || timeMs <= 0) {
        return;
      }
      const key = `${map.uid}:${login}`;
      const targetPath = replayFilePath(map.uid, login);
      if (!targetPath) {
        return;
      }
      const hasFile = existsSync(targetPath);
      const prevBest = savedBestByMapLogin.get(key) ?? (hasFile ? readReplayBestTimeMs(targetPath) : null);
      if (hasFile && prevBest !== null && timeMs >= prevBest) {
        return;
      }
      try {
        const bytes = await server.getBestGhostReplay(login);
        if (bytes.length < 32 || bytes.length > MAX_REPLAY_BYTES) {
          return;
        }
        const dirPath = join(sdk.replaysDir, sanitizeSegment(map.uid));
        mkdirSync(dirPath, { recursive: true });
        writeFileSync(targetPath, bytes);
        savedBestByMapLogin.set(key, timeMs);
        const mxWr = await resolveMxWrTarget(server);
        const local1 = resolveLocalTargets(server, 1)[0] ?? null;
        const best = pickBestTarget(mxWr, local1);
        if (best && best.mode === "local" && best.target.login === login) {
          await syncAutoGhostsForServer(server, "Auto-ghost updated to");
        }
      } catch (error) {
        sdk.logger.debug("Best ghost replay save skipped", {
          serverId: server.id,
          login,
          mapUid: map.uid,
          error: String(error),
        });
      }
    });

    sdk.chat.register({
      name: "ghost",
      aliases: ["gh"],
      summary: "Auto-track fastest ghost (MX WR / Local #1, updates live on new records) or load a specific target",
      usage: "/ghost [auto|mx|local [rank|login]|off]",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const sub = (cmd.args[0] ?? "auto").toLowerCase();
        if (sub === "off" || sub === "clear" || sub === "hide") {
          await resolveReplay(server, cmd.login, "off");
          return;
        }
        if (sub === "mx") {
          await resolveReplay(server, cmd.login, "mx");
          return;
        }
        if (sub === "local" || sub === "loc") {
          await resolveReplay(server, cmd.login, "local", cmd.args[1]);
          return;
        }
        if (sub === "auto" || sub === "best") {
          await resolveReplay(server, cmd.login, "auto");
          return;
        }
        const t = sdk.getTheme(cmd.serverId);
        await cmd.reply(`${t.chat.warning}Unknown ghost mode "${cmd.args[0]}". Usage: ${t.chat.info}/ghost [auto|mx|local [rank|login]|off]`);
      },
    });
  },
});
