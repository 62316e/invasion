import type { DedicatedMapInfo, RecordRowView } from "../../contracts/index.ts";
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
import { createDedimaniaWebStatsFetcher } from "./web-stats.ts";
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
  mapBestTime: number | null;
  capturedVReplay: Uint8Array;
  capturedGReplay: Uint8Array;
  keepaliveTimer: ReturnType<typeof setInterval> | null;
}

const PAGE_SIZE = 13;

export const dedimaniaPlugin = definePlugin({
  name: "dedimania",
  setup(sdk) {
    const stateByServer = new Map<string, ServerDediState>();
    const wrStore = createDedimaniaWrStore(sdk.db);
    const fetchWebStats = createDedimaniaWebStatsFetcher();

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
      });
      stateByServer.set(server.id, {
        client,
        mapBestRuns: new Map(),
        mapBestTime: null,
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

    const buildPlayersPayload = (serverId: string): { login: string; isSpec: boolean }[] => {
      return sdk.players.getOnline(serverId).map((p) => ({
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
        gameMode: "TA",
        server: buildServerPayload(server),
        players: buildPlayersPayload(server.id),
      });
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
      if (st.mapBestRuns.size > 0) {
        const times = [...st.mapBestRuns.values()].sort((a, b) => a.best - b.best);
        const bestEntry = times[0];
        let vReplay = st.capturedVReplay;
        if (bestEntry && vReplay.length === 0) {
          try {
            vReplay = await server.getValidationReplay(bestEntry.login);
          } catch (error) {
            sdk.logger.warn("GetValidationReplay failed for Dedimania submission", {
              serverId: server.id,
              error: String(error),
            });
          }
        }
        if (vReplay.length > 0) {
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
            gameMode: "TA",
            times,
            vReplay,
            top1GReplay: st.capturedGReplay.length > 0 ? st.capturedGReplay : undefined,
          });
        }
      }
      const flushed = await st.client.flushPending(finishedMap.uid);
      if (flushed > 0) {
        sdk.logger.info("Submitted Dedimania times", {
          serverId: server.id,
          mapUid: finishedMap.uid,
          batches: flushed,
        });
      }
    };

    sdk.events.on("serverSync", async ({ server }) => {
      const st = stateByServer.get(server.id);
      if (!st) return;
      await refreshForCurrentMap(server, st);
      if (!st.keepaliveTimer) {
        st.keepaliveTimer = setInterval(() => {
          const snap = server.snapshot();
          if (!snap.currentMap || !st.client.isOpen) {
            return;
          }
          void st.client
            .updateServerPlayers({
              server: buildServerPayload(server),
              mapUid: snap.currentMap.uid,
              gameMode: "TA",
              players: buildPlayersPayload(server.id),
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
        }, 240000);
      }
    });

    sdk.events.on("mapBegin", ({ server }) => {
      const st = stateByServer.get(server.id);
      if (!st) return;
      st.mapBestRuns.clear();
      st.mapBestTime = null;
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

    sdk.events.on("mapEnd", async ({ server, finishedMap }) => {
      const st = stateByServer.get(server.id);
      if (!st) return;
      await flushTimes(server, st, finishedMap);
    });

    sdk.events.on("finish", async ({ server, login, nickname, timeMs, checkpoints, map }) => {
      const st = stateByServer.get(server.id);
      if (!st || map.nbCheckpoints <= 1) {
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
          if (replay.length > 0) {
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
          gameMode: "TA",
          times: [...st.mapBestRuns.values()],
          vReplay: st.capturedVReplay,
          top1GReplay: st.capturedGReplay.length > 0 ? st.capturedGReplay : undefined,
        });
      }

      if (dediResult) {
        const t = sdk.getTheme(server.id);
        const playerLabel = sdk.formatPlayer(server.id, login, t.chat.text);
        const deltaText =
          dediResult.previousBest !== null
            ? ` ${t.chat.success}(${formatTimeDelta(timeMs - dediResult.previousBest)})`
            : "";
        await server.sendChat(
          `${playerLabel} ${t.chat.recordDedi}claimed #${dediResult.rank} Dedimania record: ${t.chat.text}${formatRaceTime(timeMs)}${deltaText}`
        );
      }
    });

    sdk.events.on("playerConnect", async ({ server, login, nickname, nation, isSpectator }) => {
      const st = stateByServer.get(server.id);
      if (!st || !st.client.isOpen) return;
      await st.client.playerConnect({
        login,
        nickName: nickname,
        path: nation || "World",
        isSpec: isSpectator,
      });
    });

    sdk.events.on("playerDisconnect", async ({ server, login }) => {
      const st = stateByServer.get(server.id);
      if (!st || !st.client.isOpen) return;
      await st.client.playerDisconnect(login);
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
        }));
    };

    const openWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const all = buildRows(server.id, login, 100);
      const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;
      const t = sdk.getTheme(server.id);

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
        if (!stateByServer.has(runtime.id)) {
          return null;
        }
        const allDedi = buildRows(runtime.id, login, 100);
        return renderRecordsCard({
          widgetId: "dedimania",
          title: "DEDIMANIA",
          accentColor: sdk.theme.withAlpha(theme.hex.recordDedi, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          rows: selectVisibleRecords(allDedi, login, 12, 3),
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
              `${t.chat.recordDedi}#${r.rank} $fff${r.nickName}$z$s ${t.chat.muted}(${t.chat.text}${formatRaceTime(r.best)}${t.chat.muted})`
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
              `${t.chat.recordDedi}${entry.rank}. $fff${entry.nickname}$z$s ${t.chat.muted}(${t.chat.text}${entry.count} WR${t.chat.muted})`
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
        const maps = sdk.services.get<MapStore>("maps");
        const poolUids = maps?.getServerPool(cmd.serverId).map((m) => m.uid);
        const serverWrs = wrStore.getPlayerWrCount(target, poolUids && poolUids.length > 0 ? poolUids : undefined);
        const web = await fetchWebStats(target);
        const label = sdk.formatPlayer(cmd.serverId, target, t.chat.text);
        if (web) {
          await cmd.reply(
            `${t.chat.recordDedi}Dedimania Stats${t.chat.text} (${label}): ${t.chat.accent}${web.totalRecords}${t.chat.text} recs (${t.chat.recordDedi}${web.wrCount} WR${t.chat.text}, ${web.top3Count} Top3, ${web.top10Count} Top10) ${t.chat.muted}| Server pool: ${serverWrs} WR`
          );
          return;
        }
        await cmd.reply(
          `${t.chat.recordDedi}Dedimania Stats${t.chat.text} (${label}): ${t.chat.accent}${serverWrs} WR${t.chat.text} on this server's cached maps ${t.chat.muted}(global web stats unavailable)`
        );
      },
    });
  },
});
