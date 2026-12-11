import type { DedicatedMapInfo, RecordRowView } from "../../contracts/index.ts";
import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import {
  definePlugin,
  formatRaceTime,
  formatTimeDelta,
  renderRecordsCard,
  renderRecordsWindow,
  selectVisibleRecords,
  type DedimaniaRecord,
  type MapStore,
  type ServerHandle,
} from "../../sdk/index.ts";
import { createDedimaniaClient } from "./client.ts";
import type { DedimaniaClient, DedimaniaServerPayload, DedimaniaTimeEntry } from "./types.ts";
import { createDedimaniaMapRecordChecker, createDedimaniaWebStatsFetcher } from "./web-stats.ts";
import { createDedimaniaWrStore } from "./wr-store.ts";

export { createDedimaniaClient } from "./client.ts";
export type { DedimaniaClientDeps } from "./client.ts";
export { createDedimaniaWebStatsFetcher, parseDedimaniaStatsHtml } from "./web-stats.ts";
export type { DedimaniaWebStats } from "./web-stats.ts";
export { createDedimaniaWrStore } from "./wr-store.ts";
export type { DedimaniaWrLeader, DedimaniaWrStore } from "./wr-store.ts";

interface ServerDediState {
  readonly client: DedimaniaClient;
  readonly mapBestRuns: Map<string, DedimaniaTimeEntry>;
  activeMapUid: string | null;
  mapBestTime: number | null;
  hadNewDediRecord: boolean;
  capturedVReplay: Uint8Array;
  capturedGReplay: Uint8Array;
  keepaliveTimer: ReturnType<typeof setInterval> | null;
}

const PAGE_SIZE = 13;

function readReplayBestTimeMs(bytes: Uint8Array): number | null {
  if (bytes.length < 32) {
    return null;
  }
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 4096))).toString("latin1");
  const match = /<times[^>]*\bbest="(\d+)"/i.exec(head);
  if (!match) {
    return null;
  }
  const ms = Number.parseInt(match[1] ?? "", 10);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function readReplayMapUid(bytes: Uint8Array): string | null {
  if (bytes.length < 32) {
    return null;
  }
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 4096))).toString("latin1");
  const match = /<map[^>]*\buid="([^"]+)"/i.exec(head);
  return match?.[1] ? match[1] : null;
}

const SUPPORTED_DEDI_MODES = new Set(["timeattack", "rounds", "cup", "team", "laps"]);
const ROUNDS_DEDI_MODES = new Set(["rounds", "cup", "team"]);

function normalizeScriptMode(scriptName: string | undefined): string {
  if (!scriptName || scriptName.trim().length === 0) {
    return "";
  }
  return (
    scriptName
      .replace(/\\/g, "/")
      .split("/")
      .pop()
      ?.replace(/\.script\.txt$/i, "")
      .trim()
      .toLowerCase() ?? ""
  );
}

function isDedimaniaSupportedMode(scriptName: string | undefined, hasGravity?: boolean): boolean {
  if (hasGravity) {
    return false;
  }
  const normalized = normalizeScriptMode(scriptName);
  if (!normalized) {
    return true;
  }
  return SUPPORTED_DEDI_MODES.has(normalized);
}

function resolveDediGameMode(scriptName: string | undefined): "TA" | "Rounds" {
  return ROUNDS_DEDI_MODES.has(normalizeScriptMode(scriptName)) ? "Rounds" : "TA";
}

export const dedimaniaPlugin = definePlugin({
  name: "dedimania",
  setup(sdk) {
    const stateByServer = new Map<string, ServerDediState>();
    const wrStore = createDedimaniaWrStore(sdk.db);
    let lastWebStatsError: string | null = null;
    const fetchWebStats = createDedimaniaWebStatsFetcher({
      onError: (reason, url) => {
        lastWebStatsError = reason;
        sdk.logger.warn("Dedimania web stats request failed", { reason, url });
      },
    });
    const checkPlayerMapRecord = createDedimaniaMapRecordChecker({
      onError: (reason, url) => {
        sdk.logger.warn("Dedimania per-map record check failed", { reason, url });
      },
    });

    for (const server of sdk.servers.list()) {
      const dediCfg = server.config.dedimania;
      if (!dediCfg || !dediCfg.enabled) {
        continue;
      }
      const client = createDedimaniaClient({
        serverId: server.id,
        db: sdk.db,
        config: dediCfg,
        codec: sdk.xmlRpcCodec,
        logger: sdk.logger.child({ serverId: server.id, plugin: "dedimania" }),
        toolVersion: sdk.version,
        onSubmitError: (info) => {
          const t = sdk.getTheme(server.id);
          void server
            .sendChat(
              `${t.chat.error}Dedimania could not save records for ${sdk.formatMap(info.mapName, t.chat.error)}: ${t.chat.text}${info.reason}`
            )
            .catch((err) => {
              sdk.logger.debug("Dedimania chat error notice failed", { serverId: server.id, error: String(err) });
            });
        },
        onWarning: (info) => {
          const t = sdk.getTheme(server.id);
          void server
            .sendChat(`${t.chat.warning}Dedimania warning (${info.method}): ${t.chat.text}${info.error}`)
            .catch((err) => {
              sdk.logger.debug("Dedimania chat warning notice failed", { serverId: server.id, error: String(err) });
            });
        },
      });
      stateByServer.set(server.id, {
        client,
        mapBestRuns: new Map(),
        activeMapUid: null,
        mapBestTime: null,
        hadNewDediRecord: false,
        capturedVReplay: new Uint8Array(0),
        capturedGReplay: new Uint8Array(0),
        keepaliveTimer: null,
      });
    }

    sdk.services.provide("dedimania", {
      getClient(serverId: string): DedimaniaClient | undefined {
        return stateByServer.get(serverId)?.client;
      },
      getCachedRecords(serverId: string): readonly DedimaniaRecord[] {
        return stateByServer.get(serverId)?.client.getCachedRecords() ?? [];
      },
      getRecords(serverId: string): readonly DedimaniaRecord[] {
        return stateByServer.get(serverId)?.client.getCachedRecords() ?? [];
      },
      getPlayerRecord(serverId: string, login: string): DedimaniaRecord | null {
        const list = stateByServer.get(serverId)?.client.getCachedRecords() ?? [];
        return list.find((r) => r.login === login) ?? null;
      },
      async flushOutbox(serverId: string): Promise<number> {
        const st = stateByServer.get(serverId);
        if (!st) return 0;
        const before = st.client.getPendingCount();
        await st.client.flushPending();
        return Math.max(0, before - st.client.getPendingCount());
      },
      async getPlayerKnownUids(login: string): Promise<ReadonlySet<string>> {
        const set = new Set<string>(wrStore.getPlayerMapRanks(login).keys());
        const web = await fetchWebStats(login);
        if (web) {
          for (const uid of web.mapUids) {
            set.add(uid);
          }
        }
        return set;
      },
      async hasPlayerRecordOnMap(login: string, mapUid: string): Promise<boolean | null> {
        const knownRanks = wrStore.getPlayerMapRanks(login);
        if (knownRanks.has(mapUid)) {
          return true;
        }
        return checkPlayerMapRecord(login, mapUid);
      },
      getPlayerMapRanks(login: string): ReadonlyMap<string, number> {
        const ranks = wrStore.getPlayerMapRanks(login);
        for (const st of stateByServer.values()) {
          const mapUid = st.client.currentMapUid;
          if (!mapUid) continue;
          const liveRec = st.client.getCachedRecords().find((r) => r.login === login);
          if (liveRec) {
            ranks.set(mapUid, liveRec.rank);
          }
        }
        return ranks;
      },
    });

    sdk.registerStatusContributor((serverId) => {
      const st = stateByServer.get(serverId);
      return {
        dedimaniaOpen: st?.client.isOpen ?? false,
        dedimaniaPending: st?.client.getPendingCount() ?? 0,
      };
    });

    const buildServerPayload = (server: ServerHandle): DedimaniaServerPayload => {
      const snap = server.snapshot();
      return {
        srvName: snap.serverName,
        comment: snap.serverComment,
        isPrivate: snap.serverPrivate,
        numPlayers: Math.max(0, snap.onlineCount - snap.spectatorCount),
        maxPlayers: snap.maxPlayers,
        numSpecs: snap.spectatorCount,
        maxSpecs: snap.maxSpectators,
      };
    };

    const buildPlayersPayload = (server: ServerHandle): { login: string; isSpec: boolean }[] => {
      const srvLogin = server.snapshot().serverLogin.toLowerCase();
      return sdk.players
        .getOnline(server.id)
        .filter((p) => p.login.toLowerCase() !== srvLogin)
        .map((p) => ({
          login: p.login,
          isSpec: p.isSpectator,
        }));
    };

    const refreshForCurrentMap = async (server: ServerHandle, st: ServerDediState): Promise<void> => {
      const snap = server.snapshot();
      const map = snap.currentMap;
      if (!map) {
        return;
      }
      if (!st.client.isOpen) {
        const opened = await st.client.openSession({
          serverVersion: snap.serverVersion,
          serverBuild: snap.serverBuild,
          packmask: map.environment || "Stadium",
          path: snap.serverPath,
        });
        if (opened) {
          const recovered = await st.client.flushPending();
          if (recovered > 0) {
            sdk.logger.info("Flushed recovered Dedimania batches on startup", {
              serverId: server.id,
              recovered,
            });
          }
        } else {
          await sdk.reportPluginError(
            server.id,
            "dedimania",
            st.client.lastError ?? "Failed to open Dedimania session (auto-retrying)",
            { level: "warn", cooldownMs: 120000 }
          );
        }
      }
      if (!st.client.isOpen) {
        return;
      }
      const fetched = await st.client.fetchMapRecords({
        map: {
          uid: map.uid,
          name: map.name,
          environment: map.environment,
          author: map.author,
          nbCheckpoints: map.nbCheckpoints,
          nbLaps: map.nbLaps,
          authorTime: map.authorTime,
        },
        gameMode: resolveDediGameMode(snap.scriptName),
        server: buildServerPayload(server),
        players: buildPlayersPayload(server),
      });
      wrStore.syncMapRecords(map.uid, fetched);
      if (fetched[0]) {
        wrStore.recordWr(map.uid, fetched[0].login, fetched[0].nickName, fetched[0].best);
      }
    };

    const flushTimes = async (
      server: ServerHandle,
      st: ServerDediState,
      finishedMap: DedicatedMapInfo | null
    ): Promise<void> => {
      if (!st.client.isOpen || !finishedMap) {
        return;
      }
      if (!isDedimaniaSupportedMode(server.snapshot().scriptName, server.snapshot().hasGravity)) {
        st.mapBestRuns.clear();
        st.mapBestTime = null;
        st.hadNewDediRecord = false;
        st.capturedVReplay = new Uint8Array(0);
        st.capturedGReplay = new Uint8Array(0);
        return;
      }
      let submittedCount = 0;
      const announceSaved = st.hadNewDediRecord;
      if (st.mapBestRuns.size > 0) {
        const times = [...st.mapBestRuns.values()].sort((a, b) => a.best - b.best);
        const bestEntry = times[0];
        let vReplay = st.capturedVReplay;
        const capturedUid = readReplayMapUid(vReplay);
        if (capturedUid !== null && capturedUid !== finishedMap.uid) {
          vReplay = new Uint8Array(0);
        }
        const capturedMs = readReplayBestTimeMs(vReplay);
        if (bestEntry && capturedMs !== null && capturedMs !== bestEntry.best) {
          vReplay = new Uint8Array(0);
        }
        if (vReplay.length > 0) {
          submittedCount = times.length;
          st.client.stagePendingTimes({
            map: {
              uid: finishedMap.uid,
              name: finishedMap.name,
              environment: finishedMap.environment,
              author: finishedMap.author,
              nbCheckpoints: finishedMap.nbCheckpoints,
              nbLaps: finishedMap.nbLaps,
              authorTime: finishedMap.authorTime,
            },
            gameMode: resolveDediGameMode(server.snapshot().scriptName),
            times,
            vReplay,
            top1GReplay: st.capturedGReplay.length > 0 ? st.capturedGReplay : undefined,
          });
          st.mapBestRuns.clear();
          st.mapBestTime = null;
          st.hadNewDediRecord = false;
          st.capturedVReplay = new Uint8Array(0);
          st.capturedGReplay = new Uint8Array(0);
        }
      }
      const flushed = await st.client.flushPending(finishedMap.uid);
      if (flushed > 0) {
        sdk.logger.info("Submitted Dedimania times", {
          serverId: server.id,
          mapUid: finishedMap.uid,
          batches: flushed,
        });
        if (submittedCount > 0 && announceSaved) {
          const t = sdk.getTheme(server.id);
          await server.sendChat(
            `${t.chat.success}Dedimania saved ${submittedCount} time${submittedCount === 1 ? "" : "s"} for ${sdk.formatMap(finishedMap.name, t.chat.success)}.`
          );
        }
      }
    };

    sdk.events.on("serverSync", async ({ server, currentMap }) => {
      const st = stateByServer.get(server.id);
      if (!st) return;
      const syncedUid = currentMap?.uid ?? null;
      if (syncedUid !== st.activeMapUid) {
        st.activeMapUid = syncedUid;
        st.mapBestRuns.clear();
        st.mapBestTime = null;
        st.hadNewDediRecord = false;
        st.capturedVReplay = new Uint8Array(0);
        st.capturedGReplay = new Uint8Array(0);
      }
      await refreshForCurrentMap(server, st);
      if (!st.keepaliveTimer) {
        st.keepaliveTimer = setInterval(() => {
          const snap = server.snapshot();
          if (!snap.currentMap) {
            return;
          }
          if (!st.client.isOpen) {
            void refreshForCurrentMap(server, st)
              .then(async () => {
                if (st.client.isOpen) {
                  await sdk.hud.renderServer(server);
                }
              })
              .catch((error) => {
                sdk.logger.warn("Dedimania reconnect retry failed", {
                  serverId: server.id,
                  error: String(error),
                });
              });
            return;
          }
          void st.client
            .updateServerPlayers({
              server: buildServerPayload(server),
              mapUid: snap.currentMap.uid,
              gameMode: resolveDediGameMode(snap.scriptName),
              players: buildPlayersPayload(server),
            })
            .catch((error) => {
              sdk.logger.error("Dedimania keepalive updateServerPlayers failed", {
                serverId: server.id,
                error: String(error),
              });
            });
          void st.client.flushPending().catch((error) => {
            sdk.logger.error("Dedimania keepalive flushPending failed", {
              serverId: server.id,
              error: String(error),
            });
          });
        }, 180000);
      }
    });

    sdk.events.on("mapBegin", ({ server, map }) => {
      const st = stateByServer.get(server.id);
      if (!st) return;
      st.activeMapUid = map?.uid ?? null;
      st.mapBestRuns.clear();
      st.mapBestTime = null;
      st.hadNewDediRecord = false;
      st.capturedVReplay = new Uint8Array(0);
      st.capturedGReplay = new Uint8Array(0);
      st.client.clearMapRecords();
      void refreshForCurrentMap(server, st)
        .then(async () => {
          await sdk.hud.renderServer(server);
        })
        .catch((error) => {
          sdk.logger.error("Failed to refresh Dedimania on mapBegin", {
            serverId: server.id,
            error: String(error),
          });
        });
    });

    sdk.events.on("phaseChange", async ({ server, to }) => {
      if (to !== "podium") {
        return;
      }
      const st = stateByServer.get(server.id);
      if (!st) return;
      await flushTimes(server, st, server.snapshot().currentMap);
    });

    sdk.events.on("mapEnd", async ({ server, finishedMap }) => {
      const st = stateByServer.get(server.id);
      if (!st) return;
      await flushTimes(server, st, finishedMap);
    });

    sdk.events.on("finish", async ({ server, login, nickname, timeMs, checkpoints, map }) => {
      const st = stateByServer.get(server.id);
      if (
        !st ||
        !st.client.isOpen ||
        !isDedimaniaSupportedMode(server.snapshot().scriptName, server.snapshot().hasGravity) ||
        st.client.currentMapUid !== map.uid ||
        map.nbCheckpoints <= 1 ||
        timeMs <= 5000 ||
        timeMs > 10800000 ||
        checkpoints.length === 0 ||
        checkpoints.some((cp) => cp <= 0) ||
        checkpoints[checkpoints.length - 1] !== timeMs
      ) {
        return;
      }
      const existingRun = st.mapBestRuns.get(login);
      if (!existingRun || timeMs < existingRun.best) {
        st.mapBestRuns.set(login, { login, best: timeMs, checkpoints });
      }
      if (st.mapBestTime === null || timeMs < st.mapBestTime) {
        st.mapBestTime = timeMs;
        try {
          const replay = await server.getValidationReplay(login);
          const replayUid = readReplayMapUid(replay);
          if (replay.length > 0 && (replayUid === null || replayUid === map.uid)) {
            st.capturedVReplay = replay;
          }
        } catch (error) {
          sdk.logger.debug("Immediate GetValidationReplay skipped", {
            serverId: server.id,
            login,
            error: String(error),
          });
        }
      }

      const dediResult = st.client.recordLocalRun({
        login,
        nickName: nickname,
        time: timeMs,
        checkpoints,
      });

      if (dediResult) {
        st.hadNewDediRecord = true;
        wrStore.syncMapRecords(map.uid, st.client.getCachedRecords());
      }
      if (dediResult && dediResult.rank === 1) {
        wrStore.recordWr(map.uid, login, nickname, timeMs);
        try {
          const ghost = await server.getBestGhostReplay(login);
          if (ghost.length > 0) {
            st.capturedGReplay = ghost;
          }
        } catch (error) {
          sdk.logger.debug("Top1GReplay capture skipped", { serverId: server.id, login, error: String(error) });
        }
      }

      if (st.capturedVReplay.length > 0) {
        const sortedRuns = [...st.mapBestRuns.values()].sort((a, b) => a.best - b.best);
        const topRun = sortedRuns[0];
        const replayMs = readReplayBestTimeMs(st.capturedVReplay);
        const replayUid = readReplayMapUid(st.capturedVReplay);
        if (
          topRun &&
          (replayMs === null || replayMs === topRun.best) &&
          (replayUid === null || replayUid === map.uid)
        ) {
          st.client.stagePendingTimes({
            map: {
              uid: map.uid,
              name: map.name,
              environment: map.environment,
              author: map.author,
              nbCheckpoints: map.nbCheckpoints,
              nbLaps: map.nbLaps,
              authorTime: map.authorTime,
            },
            gameMode: resolveDediGameMode(server.snapshot().scriptName),
            times: sortedRuns,
            vReplay: st.capturedVReplay,
            top1GReplay: st.capturedGReplay.length > 0 ? st.capturedGReplay : undefined,
          });
        }
      }

      if (dediResult) {
        const t = sdk.getTheme(server.id);
        const playerLabel = sdk.formatPlayer(server.id, login, t.chat.text);
        if (dediResult.previousBest !== null) {
          const delta = formatTimeDelta(timeMs - dediResult.previousBest);
          await server.sendChat(
            `${playerLabel} ${t.chat.recordDedi}improved #${dediResult.rank} Dedimania record: ${t.chat.text}${formatRaceTime(timeMs)} ${t.chat.success}(${delta})`
          );
        } else {
          await server.sendChat(
            `${playerLabel} ${t.chat.recordDedi}claimed #${dediResult.rank} Dedimania record: ${t.chat.text}${formatRaceTime(timeMs)}`
          );
        }
      }
    });

    sdk.events.on("playerConnect", ({ server, login, nickname, nation, isSpectator }) => {
      const st = stateByServer.get(server.id);
      if (!st || !st.client.isOpen) return;
      if (login.toLowerCase() === server.snapshot().serverLogin.toLowerCase()) return;
      void st.client
        .playerConnect({
          login,
          nickName: nickname,
          path: nation || "World",
          isSpec: isSpectator,
        })
        .catch((error) => {
          sdk.logger.debug("Dedimania playerConnect failed", { serverId: server.id, login, error: String(error) });
        });
    });

    sdk.events.on("playerDisconnect", ({ server, login }) => {
      const st = stateByServer.get(server.id);
      if (!st || !st.client.isOpen) return;
      void st.client.playerDisconnect(login).catch((error) => {
        sdk.logger.debug("Dedimania playerDisconnect failed", { serverId: server.id, login, error: String(error) });
      });
    });

    sdk.events.on("serverStop", ({ server }) => {
      const st = stateByServer.get(server.id);
      if (st?.keepaliveTimer) {
        clearInterval(st.keepaliveTimer);
        st.keepaliveTimer = null;
      }
    });

    const buildRows = (serverId: string, viewerLogin: string, limit: number): RecordRowView[] => {
      const st = stateByServer.get(serverId);
      if (!st) {
        return [];
      }
      return st.client
        .getCachedRecords()
        .slice(0, limit)
        .map((r) => ({
          rank: r.rank,
          login: r.login,
          displayName: r.nickName,
          formattedTime: formatRaceTime(r.best),
          isCurrentPlayer: r.login === viewerLogin,
          rowAction: `inv:cpt:dedi:${r.rank}`,
        }));
    };

    const openWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const all = buildRows(server.id, login, 100);
      const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;
      const t = sdk.getTheme(server.id);
      const currentMap = server.snapshot().currentMap;
      const dediUrl = currentMap
        ? `http://dedimania.net/tm2stats/?do=stat&Envir=${encodeURIComponent(currentMap.environment)}&RecOrder3=REC-ASC&UId=${encodeURIComponent(currentMap.uid)}&Show=RECORDS`
        : undefined;

      const node = renderRecordsWindow({
        title: `Dedimania Records (${all.length})`,
        headerColor: sdk.theme.withAlpha(t.hex.recordDedi, "dd"),
        highlightColor: sdk.theme.withAlpha(t.hex.accent, "55"),
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows: all.slice(start, start + PAGE_SIZE),
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:win:dedi:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:win:dedi:${currentPage + 1}` : undefined,
        externalUrl: dediUrl,
        externalUrlLabel: "DEDIMANIA",
      });

      await sdk.hud.openWindow(server, login, "DedimaniaWindow", node);
    };

    sdk.hud.registerDefaultLayout({
      widgetId: "dedimania",
      title: "Dedimania",
      posX: -158,
      posY: 51,
      width: 46,
      height: 75,
    });

    sdk.hud.registerWidget({
      id: "dedimania",
      pageId: "inv_widget_dedimania",
      title: "Dedimania",
      phases: ["race"],
      managedByHudStore: true,
      render({ runtime, login, placement, theme }) {
        const st = stateByServer.get(runtime.id);
        if (!st) {
          return null;
        }
        const allDedi = buildRows(runtime.id, login, 100);
        const emptyText = !st.client.isOpen
          ? st.client.lastError
            ? "Dedimania offline"
            : "Connecting..."
          : "No records yet";
        return renderRecordsCard({
          widgetId: "dedimania",
          title: "DEDIMANIA",
          accentColor: sdk.theme.withAlpha(theme.hex.recordDedi, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          rows: selectVisibleRecords(allDedi, login, 12, 3),
          emptyText,
          openWindowAction: "inv:win:dedi:1",
          placement,
        });
      },
    });

    sdk.manialink.registerActionPrefix("inv:win:dedi:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:win:dedi:".length), 10) || 1;
      await openWindow(server, actionCtx.login, page);
    });

    sdk.chat.register({
      name: "dedirecs",
      aliases: ["dedi"],
      summary: "Show Dedimania records for the current map",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const server = sdk.servers.get(cmd.serverId);
        const st = server ? stateByServer.get(server.id) : undefined;
        if (!server || !st) {
          await cmd.reply(`${t.chat.warning}Dedimania is not enabled on this server.`);
          return;
        }
        const records = st.client.getCachedRecords().slice(0, 10);
        if (records.length === 0) {
          await cmd.reply(`${t.chat.muted}No Dedimania records cached for this map.`);
          return;
        }
        const summary = records
          .map(
            (r) =>
              `${t.chat.recordDedi}#${r.rank} ${t.chat.text}${r.nickName}$z$s ${t.chat.muted}(${t.chat.text}${formatRaceTime(r.best)}${t.chat.muted})`
          )
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.recordDedi}Dedimania${t.chat.text}: ${summary}`);
        await openWindow(server, cmd.login, 1);
      },
    });

    sdk.chat.register({
      name: "deditop",
      aliases: ["dediwrs"],
      summary: "Show top Dedimania #1 holders across this server's map pool",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const maps = sdk.services.get<MapStore>("maps");
        const poolUids = maps?.getServerPool(cmd.serverId).map((m) => m.uid);
        const leaders = wrStore.getTopHolders(poolUids && poolUids.length > 0 ? poolUids : undefined, 10);
        if (leaders.length === 0) {
          await cmd.reply(`${t.chat.muted}No Dedimania #1 records cached for this server yet.`);
          return;
        }
        const summary = leaders
          .map(
            (entry) =>
              `${t.chat.recordDedi}${entry.rank}. ${t.chat.text}${entry.nickname}$z$s ${t.chat.muted}(${t.chat.text}${entry.count} WR${t.chat.muted})`
          )
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.recordDedi}Server Dedi #1 Leaders${t.chat.text}: ${summary}`);
      },
    });

    sdk.chat.register({
      name: "dedistats",
      summary: "Show Dedimania record stats for yourself or a login (/dedistats [login])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const target = (cmd.args[0] ?? cmd.login).trim();
        await cmd.reply(`${t.chat.info}Fetching Dedimania stats for ${target}...`);
        const maps = sdk.services.get<MapStore>("maps");
        const poolUids = maps?.getServerPool(cmd.serverId).map((m) => m.uid);
        const serverWrs = wrStore.getPlayerWrCount(target, poolUids && poolUids.length > 0 ? poolUids : undefined);
        lastWebStatsError = null;
        const web = await fetchWebStats(target);
        const label = sdk.formatPlayer(cmd.serverId, target, t.chat.text);
        if (web) {
          await cmd.reply(
            `${t.chat.recordDedi}Dedimania Stats${t.chat.text} (${label}): ${t.chat.accent}${web.totalRecords}${t.chat.text} recs (${t.chat.recordDedi}${web.wrCount} WR${t.chat.text}, ${web.top3Count} Top3, ${web.top10Count} Top10) ${t.chat.muted}| Server pool: ${serverWrs} WR`
          );
          return;
        }
        const errSuffix = lastWebStatsError ? `dedimania.net error: ${lastWebStatsError}` : "global web stats unavailable";
        await cmd.reply(
          `${t.chat.recordDedi}Dedimania Stats${t.chat.text} (${label}): ${t.chat.accent}${serverWrs} WR${t.chat.text} on this server's cached maps ${t.chat.warning}(${errSuffix})`
        );
      },
    });

    sdk.chat.register({
      name: "dedicps",
      summary: "Show Dedimania checkpoint times or diff against your Dedi PB (/dedicps [rank])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const st = stateByServer.get(cmd.serverId);
        if (!st) {
          await cmd.reply(`${t.chat.warning}Dedimania is not enabled on this server.`);
          return;
        }
        const targetRank = Math.max(1, Number.parseInt(cmd.args[0] ?? "1", 10) || 1);
        const all = st.client.getCachedRecords();
        const target = all[targetRank - 1];
        if (!target || target.checkpoints.length === 0) {
          await cmd.reply(`${t.chat.muted}No Dedimania checkpoint data for rank #${targetRank}.`);
          return;
        }
        const mine = all.find((r) => r.login === cmd.login);
        const parts = target.checkpoints.slice(0, 12).map((cp, idx) => {
          const myCp = mine?.checkpoints[idx];
          if (myCp !== undefined && mine?.login !== target.login) {
            const diff = myCp - cp;
            const sign = diff < 0 ? "-" : "+";
            const color = diff <= 0 ? t.chat.success : t.chat.error;
            return `${t.chat.muted}CP${idx + 1}:${color}${sign}${formatRaceTime(Math.abs(diff))}`;
          }
          return `${t.chat.muted}CP${idx + 1}:${t.chat.text}${formatRaceTime(cp)}`;
        });
        await cmd.reply(`${t.chat.recordDedi}Dedi #${target.rank} CPs${t.chat.text}: ${parts.join(" ")}`);
      },
    });

    sdk.chat.register({
      name: "dediseccps",
      summary: "Show Dedimania sector-by-sector times (/dediseccps [rank])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const st = stateByServer.get(cmd.serverId);
        if (!st) {
          await cmd.reply(`${t.chat.warning}Dedimania is not enabled on this server.`);
          return;
        }
        const targetRank = Math.max(1, Number.parseInt(cmd.args[0] ?? "1", 10) || 1);
        const target = st.client.getCachedRecords()[targetRank - 1];
        if (!target || target.checkpoints.length === 0) {
          await cmd.reply(`${t.chat.muted}No Dedimania sector data for rank #${targetRank}.`);
          return;
        }
        const sectors = target.checkpoints.slice(0, 12).map((cp, idx) => {
          const prev = idx === 0 ? 0 : (target.checkpoints[idx - 1] ?? 0);
          return `${t.chat.muted}S${idx + 1}:${t.chat.text}${formatRaceTime(Math.max(0, cp - prev))}`;
        });
        await cmd.reply(`${t.chat.recordDedi}Dedi #${target.rank} Sectors${t.chat.text}: ${sectors.join(" ")}`);
      },
    });

    sdk.chat.register({
      name: "savededi",
      adminShortcut: true,
      summary: "Manually flush pending Dedimania outbox submissions",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.SETTINGS_EDIT)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.SETTINGS_EDIT}).`);
          return;
        }
        const st = stateByServer.get(cmd.serverId);
        if (!st) {
          await cmd.reply(`${t.chat.warning}Dedimania is not enabled on this server.`);
          return;
        }
        const before = st.client.getPendingCount();
        await st.client.flushPending();
        const after = st.client.getPendingCount();
        await cmd.reply(
          `${t.chat.success}Dedimania outbox flushed: ${before - after} submitted, ${after} pending.`
        );
      },
    });
  },
});
