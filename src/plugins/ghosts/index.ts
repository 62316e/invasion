import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  definePlugin,
  formatRaceTime,
  mapLapCount,
  type DedimaniaRecord,
  type LocalRecordStore,
  type ManiaExchangeClient,
  type ServerHandle,
} from "../../sdk/index.ts";

interface DedimaniaReadService {
  getCachedRecords(serverId: string): readonly DedimaniaRecord[];
}

export interface GhostReplayTarget {
  readonly url: string;
  readonly label: string;
  readonly login: string;
  readonly timeMs: number;
  readonly rank: number;
}

export interface PlayerGhostRequest {
  readonly seq: number;
  readonly mapUid: string;
  readonly mode: "off" | "dedi" | "mx" | "local";
  readonly url: string | null;
  readonly label: string | null;
  readonly updatedAt: number;
}

export interface GhostService {
  hasSavedReplay(mapUid: string, login: string): boolean;
  getSavedReplayUrl(serverId: string, mapUid: string, login: string): string | null;
  buildDedimaniaRecordPageUrl(environment: string, mapUid: string, login: string): string | null;
  getPlayerRequest(serverId: string, login: string): PlayerGhostRequest | null;
}

const MAX_REPLAY_BYTES = 512 * 1024;

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
}

export function buildDedimaniaRecordPageUrl(environment: string, mapUid: string, login: string): string | null {
  const env = environment.trim();
  const uid = mapUid.trim();
  const cleanLogin = login.trim();
  if (!env || uid.length < 3 || !cleanLogin) {
    return null;
  }
  return `http://dedimania.net/tm2stats/?do=stat&Envir=${encodeURIComponent(env)}&UId=${encodeURIComponent(uid)}&Login=${encodeURIComponent(cleanLogin)}&Mode=M2&Show=RECORD`;
}

export const ghostsPlugin = definePlugin({
  name: "ghosts",
  setup(sdk) {
    const savedBestByMapLogin = new Map<string, number>();
    const activeRequestByServerLogin = new Map<string, PlayerGhostRequest>();
    const mxWrCacheByMap = new Map<string, GhostReplayTarget | null>();
    let requestSeq = 0;

    const reqKey = (serverId: string, login: string): string => `${serverId}:${login.toLowerCase()}`;

    const setPlayerRequest = (
      serverId: string,
      login: string,
      mapUid: string,
      mode: PlayerGhostRequest["mode"],
      url: string | null,
      label: string | null
    ): PlayerGhostRequest => {
      const next: PlayerGhostRequest = {
        seq: ++requestSeq,
        mapUid,
        mode,
        url,
        label,
        updatedAt: Date.now(),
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
      return `${baseUrl}/${encodeURIComponent(safeUid)}/${encodeURIComponent(safeLogin)}.Replay.Gbx`;
    };

    const service: GhostService = {
      hasSavedReplay(mapUid: string, login: string): boolean {
        const file = replayFilePath(mapUid, login);
        return Boolean(file && existsSync(file));
      },
      getSavedReplayUrl,
      buildDedimaniaRecordPageUrl,
      getPlayerRequest(serverId: string, login: string): PlayerGhostRequest | null {
        return activeRequestByServerLogin.get(reqKey(serverId, login)) ?? null;
      },
    };
    sdk.services.provide("ghosts", service);

    const resolveSavedDedi1Target = (server: ServerHandle): GhostReplayTarget | null => {
      const map = server.snapshot().currentMap;
      if (!map) return null;
      const dedimania = sdk.services.get<DedimaniaReadService>("dedimania");
      const top = dedimania?.getCachedRecords(server.id)[0];
      if (!top) return null;
      const saved = getSavedReplayUrl(server.id, map.uid, top.login);
      if (!saved) return null;
      return {
        url: saved,
        label: `Dedi #1 ${sdk.chat.stripFormatting(top.nickName)} (${formatRaceTime(top.best)})`,
        login: top.login,
        timeMs: top.best,
        rank: 1,
      };
    };

    const resolveDedi1PageUrl = (server: ServerHandle): { url: string; label: string } | null => {
      const map = server.snapshot().currentMap;
      if (!map) return null;
      const dedimania = sdk.services.get<DedimaniaReadService>("dedimania");
      const top = dedimania?.getCachedRecords(server.id)[0];
      if (!top) return null;
      const pageUrl = buildDedimaniaRecordPageUrl(map.environment, map.uid, top.login);
      if (!pageUrl) return null;
      return {
        url: pageUrl,
        label: `Dedi #1 ${sdk.chat.stripFormatting(top.nickName)} (${formatRaceTime(top.best)})`,
      };
    };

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
          mxWrCacheByMap.set(cacheKey, null);
          return null;
        }
        const wr = await mx.getWorldRecord(snap.mxSite, info.mapId);
        if (!wr?.replayUrl) {
          mxWrCacheByMap.set(cacheKey, null);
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
        const nick = sdk.players.getByLogin(rec.playerLogin)?.nickname ?? rec.playerLogin;
        out.push({
          url,
          label: `Local #${rec.rank} ${sdk.chat.stripFormatting(nick)} (${formatRaceTime(rec.score)})`,
          login: rec.playerLogin,
          timeMs: rec.score,
          rank: rec.rank,
        });
        if (out.length >= limit) break;
      }
      return out;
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
      const dedi1 = resolveSavedDedi1Target(server);
      const dedi1Page = resolveDedi1PageUrl(server);
      const mxWr = await resolveMxWrTarget(server);
      const locals = resolveLocalTargets(server, 10);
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
          dedi1,
          dedi1PageUrl: dedi1Page?.url ?? null,
          mxWr,
          local1: locals[0] ?? null,
          locals,
        },
      });
    });

    const sendReplayLink = async (
      server: ServerHandle,
      login: string,
      url: string,
      label: string
    ): Promise<void> => {
      const t = sdk.getTheme(server.id);
      await server.sendChatToLogin(
        login,
        `${t.chat.info}Ghost ${t.chat.accent}${label}${t.chat.info}: $l[${url}]Download .Replay.Gbx$l`
      );
    };

    const resolveReplay = async (
      server: ServerHandle,
      login: string,
      mode: "auto" | "dedi" | "mx" | "local" | "off",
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
        setPlayerRequest(server.id, login, map.uid, "off", null, null);
        await server.sendChatToLogin(login, `${t.chat.info}Ghost cleared.`);
        return;
      }

      const localRecords = sdk.services.get<LocalRecordStore>("local-records");

      const tryDedi = async (notifyPageFallback: boolean): Promise<boolean> => {
        const savedTarget = resolveSavedDedi1Target(server);
        if (savedTarget) {
          setPlayerRequest(server.id, login, map.uid, "dedi", savedTarget.url, savedTarget.label);
          await sendReplayLink(server, login, savedTarget.url, savedTarget.label);
          return true;
        }
        if (notifyPageFallback) {
          const page = resolveDedi1PageUrl(server);
          if (page) {
            await server.sendChatToLogin(
              login,
              `${t.chat.warning}Dedimania restricts direct replay downloads to Premium accounts: $l[${page.url}]${page.label}$l`
            );
            const mxTarget = await resolveMxWrTarget(server);
            if (mxTarget) {
              setPlayerRequest(server.id, login, map.uid, "mx", mxTarget.url, mxTarget.label);
              await sendReplayLink(server, login, mxTarget.url, mxTarget.label);
            }
            return true;
          }
        }
        return false;
      };

      const tryMx = async (): Promise<boolean> => {
        const mxTarget = await resolveMxWrTarget(server);
        if (!mxTarget) return false;
        setPlayerRequest(server.id, login, map.uid, "mx", mxTarget.url, mxTarget.label);
        await sendReplayLink(server, login, mxTarget.url, mxTarget.label);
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
        const nick = sdk.players.getByLogin(chosen.playerLogin)?.nickname ?? chosen.playerLogin;
        const label = `Local #${chosen.rank} ${sdk.chat.stripFormatting(nick)} (${formatRaceTime(chosen.score)})`;
        setPlayerRequest(server.id, login, map.uid, "local", url, label);
        await sendReplayLink(server, login, url, label);
        return true;
      };

      if (mode === "dedi") {
        if (!(await tryDedi(true))) {
          await server.sendChatToLogin(login, `${t.chat.warning}No Dedimania #1 record available on this map.`);
        }
        return;
      }
      if (mode === "mx") {
        if (!(await tryMx())) {
          await server.sendChatToLogin(login, `${t.chat.warning}No ManiaExchange WR replay found for this map.`);
        }
        return;
      }
      if (mode === "local") {
        if (!(await tryLocal(targetArg))) {
          await server.sendChatToLogin(
            login,
            `${t.chat.warning}No saved local replay for that record yet (drive a finish to capture it).`
          );
        }
        return;
      }

      if (await tryDedi(false)) return;
      if (await tryMx()) return;
      if (await tryLocal()) return;
      await server.sendChatToLogin(login, `${t.chat.warning}No downloadable replay available for this map yet.`);
    };

    sdk.events.on("mapBegin", ({ server }) => {
      const prefix = `${server.id}:`;
      for (const key of activeRequestByServerLogin.keys()) {
        if (key.startsWith(prefix)) {
          activeRequestByServerLogin.delete(key);
        }
      }
    });

    sdk.events.on("finish", async ({ server, login, timeMs, map }) => {
      if (!sdk.replaysDir || timeMs <= 0) {
        return;
      }
      const key = `${map.uid}:${login}`;
      const prevBest = savedBestByMapLogin.get(key);
      if (prevBest !== undefined && timeMs >= prevBest) {
        return;
      }
      const targetPath = replayFilePath(map.uid, login);
      if (!targetPath) {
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
      } catch (error) {
        sdk.logger.debug("Best ghost replay save skipped", {
          serverId: server.id,
          login,
          mapUid: map.uid,
          error: String(error),
        });
      }
    });

    sdk.manialink.registerActionPrefix("inv:ghost:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const tail = actionCtx.action.slice("inv:ghost:".length);
      if (tail === "off" || tail === "clear") {
        await resolveReplay(server, actionCtx.login, "off");
        return;
      }
      if (tail === "dedi") {
        await resolveReplay(server, actionCtx.login, "dedi");
        return;
      }
      if (tail === "mx") {
        await resolveReplay(server, actionCtx.login, "mx");
        return;
      }
      if (tail.startsWith("local:")) {
        const target = tail.slice("local:".length);
        await resolveReplay(server, actionCtx.login, "local", target);
      }
    });

    sdk.chat.register({
      name: "ghost",
      aliases: ["gh"],
      summary: "Load or download ghost replay (/ghost [dedi|mx|local [rank]|off])",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const sub = (cmd.args[0] ?? "auto").toLowerCase();
        if (sub === "off" || sub === "clear" || sub === "hide") {
          await resolveReplay(server, cmd.login, "off");
          return;
        }
        if (sub === "dedi" || sub === "dedimania") {
          await resolveReplay(server, cmd.login, "dedi");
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
        await resolveReplay(server, cmd.login, "auto");
      },
    });
  },
});
