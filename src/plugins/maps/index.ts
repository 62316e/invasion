import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import {
  definePlugin,
  formatRaceTime,
  formatTimeDelta,
  mapLapCount,
  safeDisplayName,
  type DedimaniaService,
  type LocalRecordStore,
  type ManiaExchangeClient,
  type MapRatingStore,
  type MxRandomOptions,
  type MxSite,
  type MxWorldRecord,
  type ServerHandle,
} from "../../sdk/index.ts";
import { createManiaExchangeClient } from "./mx-client.ts";
import { createMapStore } from "./store.ts";
import {
  renderMapInfoWidget,
  renderMapsWindow,
  renderNextMapWidget,
  type MapsFilterMode,
  type MapsSortColumn,
  type MapsSortDirection,
} from "./widgets.tsx";

export { parseGbxHeader } from "./gbx-header.ts";
export { createManiaExchangeClient } from "./mx-client.ts";
export type { ManiaExchangeClientOptions } from "./mx-client.ts";
export { createMapStore } from "./store.ts";
export { renderMapInfoWidget, renderMapsWindow, renderNextMapWidget } from "./widgets.tsx";

const PAGE_SIZE = 12;

interface MapsBrowserState {
  filter: MapsFilterMode;
  sortBy: MapsSortColumn;
  sortDir: MapsSortDirection;
  query: string;
  page: number;
}

export const mapsPlugin = definePlugin({
  name: "maps",
  setup(sdk) {
    const maps = createMapStore(sdk.db);
    const maniaExchange =
      sdk.services.get<ManiaExchangeClient>("mania-exchange") ??
      createManiaExchangeClient({
        logger: sdk.logger.child({ plugin: "maps" }),
        userAgent: `Invasion/${sdk.version}`,
      });

    sdk.services.provide("maps", maps);
    sdk.services.provide("mania-exchange", maniaExchange);

    const mxWrByServer = new Map<string, { mapUid: string; mapId: number | null; site: MxSite; wr: MxWorldRecord | null }>();
    const beatenTargetsByServer = new Map<string, { mapUid: string; atLogins: Set<string>; mxLogins: Set<string> }>();

    const getBeatenTargets = (serverId: string, mapUid: string) => {
      const existing = beatenTargetsByServer.get(serverId);
      if (existing && existing.mapUid === mapUid) {
        return existing;
      }
      const fresh = { mapUid, atLogins: new Set<string>(), mxLogins: new Set<string>() };
      beatenTargetsByServer.set(serverId, fresh);
      return fresh;
    };

    const extractMxIdFromFileName = (fileName: string | undefined): number | null => {
      if (!fileName) {
        return null;
      }
      const match = /(?:^|[\\/])mx_(\d+)\.map\.gbx$/i.exec(fileName.trim());
      if (!match?.[1]) {
        return null;
      }
      const id = Number.parseInt(match[1], 10);
      return Number.isFinite(id) && id > 0 ? id : null;
    };

    const refreshMxWr = (server: ServerHandle, mapUid: string | null, fileName?: string): void => {
      if (!mapUid) {
        mxWrByServer.delete(server.id);
        return;
      }
      const site = server.snapshot().mxSite;
      const initialMapId = extractMxIdFromFileName(fileName ?? server.snapshot().currentMap?.fileName);
      mxWrByServer.set(server.id, { mapUid, mapId: initialMapId, site, wr: null });
      void maniaExchange
        .getMapByUid(site, mapUid)
        .then(async (info) => {
          if (server.snapshot().currentMap?.uid !== mapUid) {
            return;
          }
          const resolvedId = info?.mapId ?? initialMapId;
          if (!resolvedId) {
            return;
          }
          mxWrByServer.set(server.id, { mapUid, mapId: resolvedId, site, wr: null });
          await sdk.hud.renderServer(server);
          const wr = await maniaExchange.getWorldRecord(site, resolvedId);
          if (server.snapshot().currentMap?.uid !== mapUid) {
            return;
          }
          mxWrByServer.set(server.id, { mapUid, mapId: resolvedId, site, wr });
          await sdk.hud.renderServer(server);
        })
        .catch((error) => {
          sdk.logger.debug("MX world record lookup failed", { serverId: server.id, mapUid, error: String(error) });
        });
    };

    const resolveAuthor = (serverId: string, authorLogin: string, authorNick?: string, mapUid?: string): string => {
      if (authorNick && authorNick.trim().length > 0) {
        return safeDisplayName(authorNick, authorLogin);
      }
      if (mapUid) {
        const storedNick = maps.getByUid(mapUid)?.authorNick;
        if (storedNick && storedNick.trim().length > 0) {
          return safeDisplayName(storedNick, authorLogin);
        }
      }
      const raw =
        sdk.players.getOnlinePlayer(serverId, authorLogin)?.nickname ??
        sdk.players.getByLogin(authorLogin)?.nickname ??
        authorLogin;
      return safeDisplayName(raw, authorLogin);
    };

    const browserState = new Map<string, MapsBrowserState>();
    const getBrowserState = (serverId: string, login: string): MapsBrowserState => {
      const key = `${serverId}:${login}`;
      let state = browserState.get(key);
      if (!state) {
        state = { filter: "all", sortBy: "index", sortDir: "asc", query: "", page: 1 };
        browserState.set(key, state);
      }
      return state;
    };

    const openMapsWindow = async (server: ServerHandle, login: string, page?: number): Promise<void> => {
      const state = getBrowserState(server.id, login);
      if (page !== undefined) {
        state.page = page;
      }
      const pool = maps.getServerPool(server.id);
      const jukeboxQueue = maps.getJukebox(server.id);
      const queuedUids = new Set(jukeboxQueue.map((j) => j.mapUid));
      const jukeboxPosByUid = new Map(jukeboxQueue.map((j, idx) => [j.mapUid, idx + 1]));
      const localRecords = sdk.services.get<LocalRecordStore>("local-records");
      const karmaStore = sdk.services.get<MapRatingStore>("karma");
      const dediSvc = sdk.services.get<DedimaniaService>("dedimania");
      const dediRanks = dediSvc?.getPlayerMapRanks?.(login) ?? new Map<string, number>();
      const t = sdk.getTheme(server.id);

      const enriched = pool.map((m, poolIndex) => {
        const laps = mapLapCount(m);
        const rec = localRecords?.getPlayerRecord(m.uid, login, laps) ?? null;
        const dediRank = dediRanks.get(m.uid) ?? null;
        const karma = karmaStore?.getSummary(m.uid) ?? { positive: 0, negative: 0, total: 0, percentage: 0 };
        const isQueued = queuedUids.has(m.uid);
        const displayAuthor = resolveAuthor(server.id, m.author, m.authorNick);
        return {
          map: m,
          displayAuthor,
          displayAuthorStripped: sdk.chat.stripFormatting(displayAuthor),
          poolIndex: poolIndex + 1,
          rank: rec?.rank ?? null,
          dediRank,
          karmaPercent: karma.total > 0 ? karma.percentage : null,
          karmaTotal: karma.total,
          isQueued,
        };
      });

      const q = state.query.trim().toLowerCase();
      const filtered = enriched.filter((item) => {
        if (q) {
          const matchesName = item.map.nameStripped.toLowerCase().includes(q);
          const matchesAuthor =
            item.map.author.toLowerCase().includes(q) || item.displayAuthorStripped.toLowerCase().includes(q);
          if (!matchesName && !matchesAuthor) {
            return false;
          }
        }
        if (state.filter === "norec") return item.rank === null;
        if (state.filter === "nodedi") return item.dediRank === null;
        if (state.filter === "finished") return item.rank !== null;
        if (state.filter === "rated") return item.karmaTotal > 0;
        if (state.filter === "jb") return item.isQueued;
        return true;
      });

      const dir = state.sortDir === "asc" ? 1 : -1;
      filtered.sort((a, b) => {
        switch (state.sortBy) {
          case "name":
            return a.map.nameStripped.localeCompare(b.map.nameStripped) * dir;
          case "author":
            return a.displayAuthorStripped.localeCompare(b.displayAuthorStripped) * dir;
          case "at":
            return ((a.map.authorTime || Number.MAX_SAFE_INTEGER) - (b.map.authorTime || Number.MAX_SAFE_INTEGER)) * dir;
          case "karma": {
            const ak = a.karmaPercent ?? -1;
            const bk = b.karmaPercent ?? -1;
            if (ak === bk) return (a.poolIndex - b.poolIndex) * dir;
            return (ak - bk) * dir;
          }
          case "rank": {
            const ar = a.rank ?? Number.MAX_SAFE_INTEGER;
            const br = b.rank ?? Number.MAX_SAFE_INTEGER;
            if (ar === br) return a.poolIndex - b.poolIndex;
            return (ar - br) * dir;
          }
          case "dedi": {
            const ad = a.dediRank ?? Number.MAX_SAFE_INTEGER;
            const bd = b.dediRank ?? Number.MAX_SAFE_INTEGER;
            if (ad === bd) return a.poolIndex - b.poolIndex;
            return (ad - bd) * dir;
          }
          default:
            if (state.filter === "jb") {
              const aj = jukeboxPosByUid.get(a.map.uid) ?? Number.MAX_SAFE_INTEGER;
              const bj = jukeboxPosByUid.get(b.map.uid) ?? Number.MAX_SAFE_INTEGER;
              return (aj - bj) * dir;
            }
            return (a.poolIndex - b.poolIndex) * dir;
        }
      });

      const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, state.page));
      state.page = currentPage;
      const start = (currentPage - 1) * PAGE_SIZE;

      const formatKarmaCell = (pct: number | null): string => {
        if (pct === null) return `${t.chat.muted}-`;
        const color = pct >= 60 ? t.chat.success : pct >= 40 ? t.chat.warning : t.chat.error;
        return `${color}${pct}%`;
      };

      const formatLocalRankCell = (rank: number | null): string => {
        if (rank === null) return `${t.chat.muted}-`;
        if (rank === 1) return `${t.chat.recordLocal}1.`;
        return `${t.chat.muted}${rank}.`;
      };

      const formatDediRankCell = (rank: number | null): string => {
        if (rank === null) return `${t.chat.muted}-`;
        if (rank === 1) return `${t.chat.recordDedi}1.`;
        if (rank <= 3) return `${t.chat.warning}${rank}.`;
        return `${t.chat.muted}${rank}.`;
      };

      const rows = filtered.slice(start, start + PAGE_SIZE).map((entry) => ({
        index: state.filter === "jb" ? (jukeboxPosByUid.get(entry.map.uid) ?? entry.poolIndex) : entry.poolIndex,
        uid: entry.map.uid,
        name: entry.map.name,
        author: entry.displayAuthor,
        authorTime: entry.map.authorTime > 0 ? formatRaceTime(entry.map.authorTime) : "-",
        karmaText: formatKarmaCell(entry.karmaPercent),
        playerRankText: formatLocalRankCell(entry.rank),
        dediRankText: formatDediRankCell(entry.dediRank),
        jukeboxAction: `inv:jb:${entry.map.uid}`,
        isQueued: entry.isQueued,
      }));

      const node = renderMapsWindow({
        title:
          state.filter === "jb"
            ? `Jukebox (${filtered.length}) — Next maps in order`
            : `Maps (${filtered.length}/${pool.length}) — Click to Jukebox`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows,
        page: currentPage,
        totalPages,
        filter: state.filter,
        sortBy: state.sortBy,
        sortDir: state.sortDir,
        query: state.query || undefined,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:win:maps:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:win:maps:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "MapsWindow", node);
    };

    const jukeboxAppliedByServer = new Set<string>();

    const syncJukeboxHead = async (server: ServerHandle): Promise<void> => {
      const head = maps.peekJukebox(server.id);
      if (!head) {
        return;
      }
      try {
        await server.chooseNextMap(head.fileName);
        const queuedRecord = maps.getByUid(head.mapUid);
        if (queuedRecord) {
          server.setNextMapOverride(
            {
              uid: queuedRecord.uid,
              name: queuedRecord.name,
              fileName: queuedRecord.fileName,
              author: queuedRecord.author,
              authorNick: queuedRecord.authorNick,
              environment: queuedRecord.environment,
              mood: queuedRecord.mood,
              bronzeTime: queuedRecord.bronzeTime,
              silverTime: queuedRecord.silverTime,
              goldTime: queuedRecord.goldTime,
              authorTime: queuedRecord.authorTime,
              lapRace: queuedRecord.lapRace,
              nbLaps: queuedRecord.nbLaps,
              nbCheckpoints: queuedRecord.nbCheckpoints,
            },
            true
          );
        }
      } catch (error) {
        sdk.logger.warn("syncJukeboxHead ChooseNextMap failed", {
          serverId: server.id,
          fileName: head.fileName,
          error: String(error),
        });
      }
    };

    const applyNextJukebox = async (server: ServerHandle): Promise<void> => {
      if (jukeboxAppliedByServer.has(server.id)) {
        return;
      }
      const queued = maps.dequeueJukebox(server.id);
      if (!queued) {
        return;
      }
      jukeboxAppliedByServer.add(server.id);
      try {
        await server.chooseNextMap(queued.fileName);
        const queuedRecord = maps.getByUid(queued.mapUid);
        const nextOverride = queuedRecord
          ? {
              uid: queuedRecord.uid,
              name: queuedRecord.name,
              fileName: queuedRecord.fileName,
              author: queuedRecord.author,
              authorNick: queuedRecord.authorNick,
              environment: queuedRecord.environment,
              mood: queuedRecord.mood,
              bronzeTime: queuedRecord.bronzeTime,
              silverTime: queuedRecord.silverTime,
              goldTime: queuedRecord.goldTime,
              authorTime: queuedRecord.authorTime,
              lapRace: queuedRecord.lapRace,
              nbLaps: queuedRecord.nbLaps,
              nbCheckpoints: queuedRecord.nbCheckpoints,
            }
          : null;
        server.setNextMapOverride(nextOverride, true);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await sdk.reportPluginError(
          server.id,
          "maps",
          `Failed to queue jukebox map ${queued.mapName}: ${reason}`,
          { level: "warn", error }
        );
      }
    };

    const nextMapAnnouncedByServer = new Set<string>();

    const announceNextMap = async (server: ServerHandle): Promise<void> => {
      if (nextMapAnnouncedByServer.has(server.id)) {
        return;
      }
      nextMapAnnouncedByServer.add(server.id);
      const t = sdk.getTheme(server.id);
      const head = maps.peekJukebox(server.id);
      if (head) {
        const record = maps.getByUid(head.mapUid);
        const author = record ? resolveAuthor(server.id, record.author, record.authorNick, record.uid) : "?";
        const envPart = record?.environment ? ` ${t.chat.muted}(${record.environment})` : "";
        await server.sendChat(
          `${t.chat.info}Next map will be ${sdk.formatMap(head.mapName, t.chat.info)} ${t.chat.info}by ${t.chat.text}${author}$z$s${t.chat.info}, as requested by ${sdk.formatPlayer(server.id, head.requestedBy, t.chat.info)}${envPart}`
        );
        return;
      }
      const next = server.snapshot().nextMap;
      if (!next) {
        return;
      }
      const author = resolveAuthor(server.id, next.author, next.authorNick, next.uid);
      await server.sendChat(
        `${t.chat.info}Next map will be ${sdk.formatMap(next.name, t.chat.info)} ${t.chat.info}by ${t.chat.text}${author}$z$s`
      );
    };

    sdk.events.on("serverSync", async ({ server, currentMap, mapList }) => {
      jukeboxAppliedByServer.delete(server.id);
      const mapRows = mapList.map((m) => ({
        ...m,
        nameStripped: sdk.chat.stripFormatting(m.name),
      }));
      const poolUids = mapRows.map((m) => m.uid);
      if (currentMap && !poolUids.includes(currentMap.uid)) {
        poolUids.push(currentMap.uid);
        mapRows.push({
          ...currentMap,
          nameStripped: sdk.chat.stripFormatting(currentMap.name),
        });
      }
      if (mapRows.length > 0) {
        maps.upsertMaps(mapRows);
        maps.syncServerPool(server.id, poolUids);
      }
      if (currentMap) {
        maps.recordHistory(server.id, {
          mapUid: currentMap.uid,
          mapName: currentMap.name,
          fileName: currentMap.fileName,
        });
      }
      await syncJukeboxHead(server);
      if (currentMap) {
        getBeatenTargets(server.id, currentMap.uid);
      } else {
        beatenTargetsByServer.delete(server.id);
      }
      refreshMxWr(server, currentMap?.uid ?? null, currentMap?.fileName);
    });

    sdk.events.on("mapBegin", async ({ server, map }) => {
      jukeboxAppliedByServer.delete(server.id);
      nextMapAnnouncedByServer.delete(server.id);
      if (map) {
        maps.upsertMaps([{ ...map, nameStripped: sdk.chat.stripFormatting(map.name) }]);
        maps.recordHistory(server.id, {
          mapUid: map.uid,
          mapName: map.name,
          fileName: map.fileName,
        });
        beatenTargetsByServer.set(server.id, {
          mapUid: map.uid,
          atLogins: new Set<string>(),
          mxLogins: new Set<string>(),
        });
      } else {
        beatenTargetsByServer.delete(server.id);
      }
      await syncJukeboxHead(server);
      refreshMxWr(server, map?.uid ?? null, map?.fileName);
    });

    sdk.events.on("finish", async ({ server, login, timeMs, map }) => {
      const state = getBeatenTargets(server.id, map.uid);
      const localRecs = sdk.services.get<LocalRecordStore>("local-records");
      const prevPb = localRecs?.getPlayerRecord(map.uid, login, mapLapCount(map)) ?? null;
      const t = sdk.getTheme(server.id);
      const playerLabel = sdk.formatPlayer(server.id, login, t.chat.text);

      if (map.authorTime > 0 && timeMs < map.authorTime) {
        const alreadyBeatAt = state.atLogins.has(login) || (prevPb !== null && prevPb.score < map.authorTime);
        state.atLogins.add(login);
        if (!alreadyBeatAt) {
          const delta = formatTimeDelta(timeMs - map.authorTime);
          await server.sendChat(
            `${playerLabel} ${t.chat.success}beat Author Time: ${t.chat.text}${formatRaceTime(timeMs)} ${t.chat.success}(${delta})`
          );
        }
      }

      const cachedWr = mxWrByServer.get(server.id);
      const mxWr = cachedWr && cachedWr.mapUid === map.uid ? cachedWr.wr : null;
      if (mxWr && mxWr.timeMs > 0 && timeMs < mxWr.timeMs) {
        const alreadyBeatMx = state.mxLogins.has(login) || (prevPb !== null && prevPb.score < mxWr.timeMs);
        state.mxLogins.add(login);
        if (!alreadyBeatMx) {
          const delta = formatTimeDelta(timeMs - mxWr.timeMs);
          await server.sendChat(
            `${playerLabel} ${t.chat.info}beat MX World Record: ${t.chat.text}${formatRaceTime(timeMs)} ${t.chat.success}(${delta})`
          );
        }
      }
    });

    sdk.events.on("phaseChange", async ({ server, to }) => {
      if (to === "podium") {
        await syncJukeboxHead(server);
        await announceNextMap(server);
      }
    });

    sdk.events.on("mapEnd", async ({ server }) => {
      await announceNextMap(server);
      await applyNextJukebox(server);
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "map_info",
      title: "Map Info",
      posX: 112,
      posY: 88,
      width: 46,
      height: 17.5,
    });

    sdk.hud.registerWidget({
      id: "map_info",
      pageId: "inv_widget_map_info",
      title: "Map Info",
      phases: ["race", "podium"],
      managedByHudStore: true,
      render({ runtime, placement, theme }) {
        const map = runtime.snapshot().currentMap;
        const cachedWr = mxWrByServer.get(runtime.id);
        const mxWrTime =
          map && cachedWr && cachedWr.mapUid === map.uid && cachedWr.wr
            ? formatRaceTime(cachedWr.wr.timeMs)
            : undefined;
        const resolvedMapId =
          map && cachedWr && cachedWr.mapUid === map.uid && cachedWr.mapId
            ? cachedWr.mapId
            : extractMxIdFromFileName(map?.fileName);
        const mxSite = runtime.snapshot().mxSite;
        const mxPageUrl = map
          ? resolvedMapId
            ? `https://${mxSite}.mania.exchange/maps/${resolvedMapId}`
            : `https://${mxSite}.mania.exchange/mapsearch?name=${encodeURIComponent(sdk.chat.stripFormatting(map.name))}`
          : undefined;
        return renderMapInfoWidget({
          mapName: map ? map.name : "No Map",
          author: map ? resolveAuthor(runtime.id, map.author, map.authorNick, map.uid) : "-",
          authorTime: map && map.authorTime > 0 ? formatRaceTime(map.authorTime) : "-",
          mxWrTime,
          mxPageUrl,
          environment: map ? map.environment : "",
          accentColor: sdk.theme.withAlpha(theme.hex.mapAccent, "dd"),
          openMapsAction: "inv:win:maps:1",
          placement,
        });
      },
    });

    sdk.hud.registerWidget({
      id: "scorestable_now_playing",
      pageId: "inv_scorestable_now_playing",
      title: "Now Playing",
      phases: ["race", "podium"],
      layer: "scorestable",
      managedByHudStore: false,
      fixedLayout: { posX: -76, posY: 70, width: 72, height: 15.5 },
      render({ runtime, placement }) {
        const map = runtime.snapshot().currentMap;
        if (!map) {
          return null;
        }
        return renderNextMapWidget({
          headerTitle: "NOW PLAYING",
          icon: "map",
          mapName: map.name,
          author: resolveAuthor(runtime.id, map.author, map.authorNick, map.uid),
          authorTime: formatRaceTime(map.authorTime),
          environment: map.environment,
          isJukeboxed: false,
          placement,
        });
      },
    });

    sdk.hud.registerWidget({
      id: "scorestable_next_map",
      pageId: "inv_scorestable_next_map",
      title: "Next Map",
      phases: ["race", "podium"],
      layer: "scorestable",
      managedByHudStore: false,
      fixedLayout: { posX: 4, posY: 70, width: 72, height: 15.5 },
      render({ runtime, placement }) {
        const snap = runtime.snapshot();
        const firstQueued = maps.getJukebox(runtime.id)[0];
        const queuedMap = firstQueued ? maps.getByUid(firstQueued.mapUid) : null;
        const upcoming = queuedMap
          ? {
              uid: queuedMap.uid,
              name: queuedMap.name,
              author: queuedMap.author,
              authorNick: queuedMap.authorNick,
              authorTime: queuedMap.authorTime,
              environment: queuedMap.environment,
            }
          : snap.nextMap;
        if (!upcoming) {
          return null;
        }
        const isJb = Boolean(queuedMap) || snap.nextMapIsJukeboxed;
        return renderNextMapWidget({
          headerTitle: isJb ? "NEXT MAP (JUKEBOX)" : "NEXT MAP",
          icon: "arrow-right",
          mapName: upcoming.name,
          author: resolveAuthor(runtime.id, upcoming.author, upcoming.authorNick, upcoming.uid),
          authorTime: formatRaceTime(upcoming.authorTime),
          environment: upcoming.environment,
          isJukeboxed: isJb,
          placement,
        });
      },
    });

    sdk.manialink.registerActionPrefix("inv:win:maps:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const tail = actionCtx.action.slice("inv:win:maps:".length);
      const state = getBrowserState(actionCtx.serverId, actionCtx.login);
      if (tail.startsWith("filter:")) {
        const mode = tail.slice("filter:".length) as MapsFilterMode;
        if (mode === "all" || mode === "norec" || mode === "nodedi" || mode === "finished" || mode === "rated" || mode === "jb") {
          if (state.filter === mode) {
            return;
          }
          state.filter = mode;
          state.page = 1;
        }
        await openMapsWindow(server, actionCtx.login);
        return;
      }
      if (tail.startsWith("sort:")) {
        const col = tail.slice("sort:".length) as MapsSortColumn;
        if (
          col === "index" ||
          col === "name" ||
          col === "author" ||
          col === "at" ||
          col === "karma" ||
          col === "rank" ||
          col === "dedi"
        ) {
          if (state.sortBy === col) {
            state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
          } else {
            state.sortBy = col;
            state.sortDir = col === "karma" ? "desc" : "asc";
          }
          state.page = 1;
        }
        await openMapsWindow(server, actionCtx.login);
        return;
      }
      if (tail === "clearq") {
        state.query = "";
        state.page = 1;
        await openMapsWindow(server, actionCtx.login);
        return;
      }
      const page = Number.parseInt(tail, 10) || 1;
      await openMapsWindow(server, actionCtx.login, page);
    });

    const canEnqueueForPlayer = (serverId: string, login: string): { ok: boolean; limit: number } => {
      if (sdk.hasPermission(serverId, login, PERMISSIONS.MAP_JUKEBOX)) {
        return { ok: true, limit: 0 };
      }
      const limit = Math.max(1, sdk.settings.getEffective<number>(serverId, "maps", "maxJukeboxPerPlayer", 2));
      const count = maps.getPlayerJukeboxCount(serverId, login);
      return { ok: count < limit, limit };
    };

    const detectServerEnv = (server: ServerHandle): string | undefined => {
      const snap = server.snapshot();
      const env = snap.currentMap?.environment?.trim();
      if (env && env.length > 0) {
        return env;
      }
      const title = snap.titleId.toLowerCase();
      if (title.includes("valley")) return "Valley";
      if (title.includes("canyon")) return "Canyon";
      if (title.includes("stadium")) return "Stadium";
      if (title.includes("lagoon")) return "Lagoon";
      return undefined;
    };

    sdk.manialink.registerActionPrefix("inv:jb:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const t = sdk.getTheme(actionCtx.serverId);
      const uid = actionCtx.action.slice("inv:jb:".length);
      const map = maps.getServerPool(actionCtx.serverId).find((m) => m.uid === uid);
      if (!map) return;
      const quota = canEnqueueForPlayer(actionCtx.serverId, actionCtx.login);
      if (!quota.ok) {
        await server.sendChatToLogin(
          actionCtx.login,
          `${t.chat.warning}You already have ${quota.limit} map(s) in the jukebox. Use ${t.chat.accent}/drop${t.chat.warning} first.`
        );
        return;
      }
      const queued = maps.enqueueJukebox(actionCtx.serverId, {
        mapUid: map.uid,
        fileName: map.fileName,
        mapName: map.name,
        requestedBy: actionCtx.login,
      });
      if (queued) {
        await syncJukeboxHead(server);
        const playerLabel = sdk.formatPlayer(actionCtx.serverId, actionCtx.login, t.chat.text);
        const mapLabel = sdk.formatMap(map.name, t.chat.text);
        await server.sendChat(`${playerLabel} jukeboxed ${mapLabel}`);
        await sdk.hud.renderServer(server);
        await openMapsWindow(server, actionCtx.login);
      }
    });

    const addMapFromMx = async (
      serverId: string,
      login: string,
      rawId: string,
      reply: (msg: string) => Promise<void>,
      broadcast: (msg: string) => Promise<void>
    ): Promise<void> => {
      const server = sdk.servers.get(serverId);
      if (!server) return;
      const t = sdk.getTheme(serverId);

      if (!sdk.hasPermission(serverId, login, PERMISSIONS.MAP_ADD_MX)) {
        await reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_ADD_MX}).`);
        return;
      }

      const mxId = Number.parseInt(rawId, 10);
      if (!Number.isFinite(mxId) || mxId <= 0) {
        await reply(`Usage: ${t.chat.accent}/mx add <mapId>`);
        return;
      }

      const site = server.snapshot().mxSite;
      await reply(`${t.chat.info}Downloading MX map #${mxId} from ${site}.mania.exchange...`);

      const download = await maniaExchange.downloadMap(site, mxId);
      if (!download.ok || !download.bytes) {
        await reply(`${t.chat.error}MX download failed: ${download.reason ?? "Unknown error"}`);
        return;
      }

      const header = maps.parseGbxHeader(download.bytes);
      if (!header) {
        await reply(`${t.chat.error}Downloaded file is not a readable GBX map.`);
        return;
      }

      const relPath = `Downloaded/mx_${mxId}.Map.Gbx`;
      try {
        const added = await server.addMapFromBytes(relPath, download.bytes);
        if (added) {
          maps.upsertMaps([
            {
              ...added,
              authorNick: added.authorNick ?? header.authorNick,
              nameStripped: sdk.chat.stripFormatting(added.name),
            },
          ]);
          const existingUids = maps.getServerPool(server.id).map((m) => m.uid);
          if (!existingUids.includes(added.uid)) {
            maps.syncServerPool(server.id, [...existingUids, added.uid]);
          }
        }

        const mapUid = added?.uid ?? header.uid;
        const mapName = added?.name || header.name || `MX #${mxId}`;
        const fileName = added?.fileName || relPath;

        maps.enqueueJukebox(serverId, {
          mapUid,
          fileName,
          mapName,
          requestedBy: login,
        });
        await syncJukeboxHead(server);

        await broadcast(
          `${sdk.formatPlayer(serverId, login)} added ${sdk.formatMap(mapName, t.chat.text)} ${t.chat.muted}(MX #${mxId})${t.chat.text} and queued it in the jukebox.`
        );
        await sdk.hud.renderServer(server);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await reply(`${t.chat.error}Failed to add MX map #${mxId}: ${reason}`);
      }
    };

    sdk.chat.register({
      name: "list",
      aliases: ["maps"],
      summary: "Open the interactive maps window (/list [query])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const pool = maps.getServerPool(cmd.serverId);
        if (pool.length === 0) {
          await cmd.reply(`${t.chat.warning}No maps in this server pool.`);
          return;
        }
        const query = cmd.args.join(" ").trim();
        const state = getBrowserState(cmd.serverId, cmd.login);
        state.query = query;
        state.page = 1;
        await openMapsWindow(server, cmd.login, 1);
      },
    });

    sdk.chat.register({
      name: "jb",
      aliases: ["jukebox"],
      summary: "Queue a map in the jukebox",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const query = cmd.args.join(" ").trim().toLowerCase();
        if (!query) {
          const queue = maps.getJukebox(cmd.serverId);
          if (queue.length === 0) {
            await cmd.reply(`${t.chat.muted}Jukebox is empty. Usage: ${t.chat.accent}/jb <map name>`);
            return;
          }
          const listing = queue
            .map((q, i) => `${t.chat.accent}${i + 1}. ${sdk.formatMap(q.mapName, t.chat.muted)}`)
            .join(` ${t.chat.muted}| `);
          await cmd.reply(`Jukebox (${t.chat.accent}${queue.length}${t.chat.text}): ${listing}`);
          return;
        }

        const pool = maps.getServerPool(cmd.serverId);
        const match = pool.find(
          (m) => m.nameStripped.toLowerCase().includes(query) || m.uid.toLowerCase() === query
        );
        if (!match) {
          await cmd.reply(`${t.chat.warning}No map matching "${query}".`);
          return;
        }

        const quota = canEnqueueForPlayer(cmd.serverId, cmd.login);
        if (!quota.ok) {
          await cmd.reply(
            `${t.chat.warning}You already have ${quota.limit} map(s) in the jukebox. Use ${t.chat.accent}/drop${t.chat.warning} first.`
          );
          return;
        }

        const queued = maps.enqueueJukebox(cmd.serverId, {
          mapUid: match.uid,
          fileName: match.fileName,
          mapName: match.name,
          requestedBy: cmd.login,
        });

        if (!queued) {
          await cmd.reply(`${t.chat.warning}${match.nameStripped} is already in the jukebox.`);
          return;
        }
        await cmd.broadcast(
          `${sdk.formatPlayer(cmd.serverId, cmd.login)} jukeboxed ${sdk.formatMap(match.name, t.chat.text)}`
        );
        const server = sdk.servers.get(cmd.serverId);
        if (server) {
          await syncJukeboxHead(server);
          await sdk.hud.renderServer(server);
        }
      },
    });

    sdk.chat.register({
      name: "drop",
      summary: "Remove your jukeboxed map",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const removed = maps.removeFromJukebox(cmd.serverId, cmd.login);
        if (!removed) {
          await cmd.reply(`${t.chat.muted}You have no map in the jukebox.`);
          return;
        }
        await cmd.broadcast(
          `${sdk.formatPlayer(cmd.serverId, cmd.login)} dropped ${sdk.formatMap(removed.mapName, t.chat.text)} from the jukebox.`
        );
        const server = sdk.servers.get(cmd.serverId);
        if (server) {
          await syncJukeboxHead(server);
          await sdk.hud.renderServer(server);
        }
      },
    });

    sdk.chat.register({
      name: "mx",
      summary: "ManiaExchange commands (/mx add <id>, /mx search <query>, /mx info)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const sub = (cmd.args[0] ?? "").toLowerCase();
        const site = server.snapshot().mxSite;

        if (sub === "add") {
          await addMapFromMx(cmd.serverId, cmd.login, cmd.args[1] ?? "", cmd.reply, cmd.broadcast);
          return;
        }

        if (sub === "search") {
          const query = cmd.args.slice(1).join(" ").trim();
          if (!query) {
            await cmd.reply(`Usage: ${t.chat.accent}/mx search <query>`);
            return;
          }
          await cmd.reply(`${t.chat.info}Searching ManiaExchange for "${query}"...`);
          const results = await maniaExchange.searchMaps(site, query, 8);
          if (results.length === 0) {
            if (maniaExchange.lastError) {
              await cmd.reply(`${t.chat.error}${maniaExchange.lastError}`);
            } else {
              await cmd.reply(`${t.chat.warning}No MX maps found for "${query}".`);
            }
            return;
          }
          const listing = results
            .map((m) => `${t.chat.accent}#${m.mapId} ${sdk.formatMap(m.name, t.chat.muted)}(${m.author})`)
            .join(` ${t.chat.muted}| `);
          await cmd.reply(`MX Search: ${listing}`);
          return;
        }

        if (sub === "info" || sub === "infos") {
          const current = server.snapshot().currentMap;
          if (!current) {
            await cmd.reply(`${t.chat.warning}No active map.`);
            return;
          }
          await cmd.reply(`${t.chat.info}Looking up current map on ManiaExchange...`);
          const info = await maniaExchange.getMapByUid(site, current.uid);
          if (!info) {
            if (maniaExchange.lastError) {
              await cmd.reply(`${t.chat.error}${maniaExchange.lastError}`);
            } else {
              await cmd.reply(`${t.chat.muted}Current map was not found on ManiaExchange.`);
            }
            return;
          }
          await cmd.reply(
            `${t.chat.info}MX #${info.mapId}${t.chat.text}: ${sdk.formatMap(info.name, t.chat.text)} ${t.chat.muted}by ${t.chat.text}${info.author} ${t.chat.muted}(${t.chat.recordDedi}${info.awards} awards${t.chat.muted})`
          );
          return;
        }

        await cmd.reply(`Usage: ${t.chat.accent}/mx add <id> | /mx search <query> | /mx info`);
      },
    });

    sdk.chat.register({
      name: "add",
      aliases: ["mxadd", "addmx"],
      adminShortcut: true,
      summary: "Add a map by ManiaExchange ID",
      async execute(cmd) {
        await addMapFromMx(cmd.serverId, cmd.login, cmd.args[0] ?? "", cmd.reply, cmd.broadcast);
      },
    });

    const rmxInFlightByServer = new Set<string>();

    sdk.chat.register({
      name: "rmx",
      aliases: ["mxrandom"],
      adminShortcut: true,
      summary: "Add a random ManiaExchange map for current environment",
      usage: "//rmx [short|med|long] [nodedi] [new] [awards:N] [author:Name] [env:Name]",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_ADD_MX)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_ADD_MX}).`);
          return;
        }
        if (!maniaExchange.getRandomMaps) {
          await cmd.reply(`${t.chat.error}Random ManiaExchange lookup is not supported by this MX client.`);
          return;
        }
        if (rmxInFlightByServer.has(cmd.serverId)) {
          await cmd.reply(`${t.chat.warning}A random MX search is already in progress.`);
          return;
        }

        let env = detectServerEnv(server);
        let minLengthMs: number | undefined;
        let maxLengthMs: number | undefined;
        let author: string | undefined;
        let minAwards: number | undefined;
        let noDedi = false;
        let onlyNew = false;

        for (const rawArg of cmd.args) {
          const lower = rawArg.toLowerCase();
          if (lower === "short") {
            maxLengthMs = 30000;
          } else if (lower === "med" || lower === "medium") {
            minLengthMs = 30000;
            maxLengthMs = 60000;
          } else if (lower === "long") {
            minLengthMs = 60000;
          } else if (lower === "nodedi" || lower === "nodr") {
            noDedi = true;
          } else if (lower === "new" || lower === "unplayed" || lower === "nolocal") {
            onlyNew = true;
          } else if (lower.startsWith("author:")) {
            author = rawArg.slice("author:".length).trim() || undefined;
          } else if (lower.startsWith("awards:")) {
            const parsed = Number.parseInt(rawArg.slice("awards:".length), 10);
            if (Number.isFinite(parsed) && parsed > 0) minAwards = parsed;
          } else if (lower.startsWith("env:")) {
            env = rawArg.slice("env:".length).trim() || env;
          }
        }

        const site = server.snapshot().mxSite;
        const filterSummary = cmd.args.length > 0 ? ` (${cmd.args.join(" ")})` : "";
        rmxInFlightByServer.add(cmd.serverId);
        await cmd.reply(
          `${t.chat.info}Searching ManiaExchange for a random ${env ? `${env} ` : ""}map${filterSummary}...`
        );
        const getRandomMaps = maniaExchange.getRandomMaps;
        void (async () => {
          try {
            const poolUids = new Set(maps.getServerPool(cmd.serverId).map((m) => m.uid));
            const localRecs = sdk.services.get<LocalRecordStore>("local-records");
            const dediSvc = sdk.services.get<DedimaniaService>("dedimania");
            const playerDediUids =
              noDedi && dediSvc?.getPlayerKnownUids ? await dediSvc.getPlayerKnownUids(cmd.login) : null;

            const maxAttempts = 10;
            const maxDrawRounds = 6;
            const triedIds = new Set<number>();
            let attempts = 0;
            let dediVerifyFailures = 0;
            let lastError = "No valid GBX candidate downloaded";
            let mxFetchError: string | null = null;
            let sawAnyCandidate = false;

            for (let round = 0; round < maxDrawRounds && attempts < maxAttempts; round++) {
              const opts: MxRandomOptions = {
                environment: env,
                minLengthMs,
                maxLengthMs,
                author,
                minAwards,
                count: noDedi || onlyNew ? 6 : 4,
              };
              const candidates = await getRandomMaps(site, opts);
              if (candidates.length === 0) {
                if (maniaExchange.lastError) {
                  mxFetchError = maniaExchange.lastError;
                  break;
                }
                continue;
              }
              sawAnyCandidate = true;

              for (const pick of candidates) {
                if (attempts >= maxAttempts) {
                  break;
                }
                if (triedIds.has(pick.mapId)) {
                  continue;
                }
                triedIds.add(pick.mapId);

                if (onlyNew) {
                  if (poolUids.has(pick.mapUid)) continue;
                  if (localRecs?.hasAnyRecord?.(pick.mapUid, cmd.login)) continue;
                }
                if (noDedi && playerDediUids?.has(pick.mapUid)) {
                  continue;
                }
                if (noDedi && dediSvc?.hasPlayerRecordOnMap) {
                  const hasRec = await dediSvc.hasPlayerRecordOnMap(cmd.login, pick.mapUid);
                  if (hasRec === true) {
                    continue;
                  }
                  if (hasRec === null) {
                    dediVerifyFailures++;
                  }
                }

                attempts++;
                const dl = await maniaExchange.downloadMap(site, pick.mapId);
                if (!dl.ok || !dl.bytes) {
                  lastError = dl.reason ?? `MX #${pick.mapId} download failed`;
                  continue;
                }
                const header = maps.parseGbxHeader(dl.bytes);
                if (!header) {
                  lastError = `MX #${pick.mapId} has unreadable GBX header`;
                  continue;
                }
                if (header.nbCheckpoints === 1) {
                  lastError = `MX #${pick.mapId} has no checkpoints`;
                  continue;
                }
                const relPath = `Downloaded/mx_${pick.mapId}.Map.Gbx`;
                try {
                  const added = await server.addMapFromBytes(relPath, dl.bytes);
                  if (added) {
                    maps.upsertMaps([
                      {
                        ...added,
                        authorNick: added.authorNick ?? header.authorNick,
                        nameStripped: sdk.chat.stripFormatting(added.name),
                      },
                    ]);
                    const existingUids = maps.getServerPool(server.id).map((m) => m.uid);
                    if (!existingUids.includes(added.uid)) {
                      maps.syncServerPool(server.id, [...existingUids, added.uid]);
                    }
                  }
                  const mapUid = added?.uid ?? header.uid;
                  const mapName = added?.name || header.name || pick.name;
                  const fileName = added?.fileName || relPath;
                  maps.enqueueJukebox(cmd.serverId, { mapUid, fileName, mapName, requestedBy: cmd.login });
                  await syncJukeboxHead(server);
                  if (dediVerifyFailures > 0) {
                    await cmd.reply(
                      `${t.chat.warning}Dedimania web check unreachable for ${dediVerifyFailures} candidate(s); nodedi filter could not verify all maps.`
                    );
                  }
                  await cmd.broadcast(
                    `${sdk.formatPlayer(cmd.serverId, cmd.login)} added random MX map ${sdk.formatMap(mapName, t.chat.text)} ${t.chat.muted}(MX #${pick.mapId}${env ? `, ${env}` : ""})${t.chat.text} to jukebox.`
                  );
                  await sdk.hud.renderServer(server);
                  return;
                } catch (error) {
                  lastError = error instanceof Error ? error.message : String(error);
                  sdk.logger.warn("RMX candidate add failed, trying next", {
                    mapId: pick.mapId,
                    error: lastError,
                  });
                }
              }
            }

            if (dediVerifyFailures > 0) {
              await cmd.reply(
                `${t.chat.warning}Dedimania web check unreachable for ${dediVerifyFailures} candidate(s); nodedi filter could not verify all maps.`
              );
            }
            if (attempts === 0) {
              if (mxFetchError) {
                await cmd.reply(`${t.chat.error}${mxFetchError}`);
              } else if (!sawAnyCandidate) {
                await cmd.reply(`${t.chat.warning}No random MX maps matched your filters.`);
              } else {
                await cmd.reply(`${t.chat.warning}No random MX map passed your nodedi/new filters. Try again.`);
              }
              return;
            }
            await cmd.reply(
              `${t.chat.error}Failed to download/add a valid random MX map after ${attempts} attempt${attempts === 1 ? "" : "s"}: ${lastError}`
            );
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            sdk.logger.warn("RMX search failed", { serverId: cmd.serverId, error: reason });
            try {
              await cmd.reply(`${t.chat.error}Random MX search failed: ${reason}`);
            } catch (replyErr) {
              sdk.logger.debug("RMX error reply skipped", { error: String(replyErr) });
            }
          } finally {
            rmxInFlightByServer.delete(cmd.serverId);
          }
        })();
      },
    });

    sdk.chat.register({
      name: "addpack",
      adminShortcut: true,
      summary: "Import maps from a ManiaExchange mappack (/addpack <packId>)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_ADD_MX)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_ADD_MX}).`);
          return;
        }
        const packId = Number.parseInt(cmd.args[0] ?? "", 10);
        if (!Number.isFinite(packId) || packId <= 0) {
          await cmd.reply(`Usage: ${t.chat.accent}//addpack <packId>`);
          return;
        }
        if (!maniaExchange.getMapPackMaps) {
          await cmd.reply(`${t.chat.error}Mappack import is not supported by this MX client.`);
          return;
        }
        const site = server.snapshot().mxSite;
        await cmd.reply(`${t.chat.info}Fetching ManiaExchange mappack #${packId}...`);
        const packMaps = await maniaExchange.getMapPackMaps(site, packId);
        if (packMaps.length === 0) {
          if (maniaExchange.lastError) {
            await cmd.reply(`${t.chat.error}${maniaExchange.lastError}`);
          } else {
            await cmd.reply(`${t.chat.warning}MX mappack #${packId} not found or empty.`);
          }
          return;
        }
        await cmd.reply(
          `${t.chat.info}Downloading up to ${Math.min(25, packMaps.length)} map(s) from MX pack #${packId}...`
        );
        const existingUids = new Set(maps.getServerPool(server.id).map((m) => m.uid));
        let addedCount = 0;
        let skippedCount = 0;
        const newUids: string[] = [];
        for (const item of packMaps.slice(0, 25)) {
          if (item.mapUid && existingUids.has(item.mapUid)) {
            skippedCount++;
            continue;
          }
          const dl = await maniaExchange.downloadMap(site, item.mapId);
          const packHeader = dl.ok && dl.bytes ? maps.parseGbxHeader(dl.bytes) : null;
          if (!dl.ok || !dl.bytes || !packHeader || packHeader.nbCheckpoints === 1) {
            skippedCount++;
            continue;
          }
          try {
            const added = await server.addMapFromBytes(`Downloaded/mx_${item.mapId}.Map.Gbx`, dl.bytes);
            if (added) {
              maps.upsertMaps([{ ...added, nameStripped: sdk.chat.stripFormatting(added.name) }]);
              if (!existingUids.has(added.uid)) {
                existingUids.add(added.uid);
                newUids.push(added.uid);
              }
            }
            addedCount++;
          } catch (error) {
            sdk.logger.warn("Mappack map add failed", { packId, mapId: item.mapId, error: String(error) });
            skippedCount++;
          }
        }
        if (newUids.length > 0) {
          maps.syncServerPool(server.id, [...maps.getServerPool(server.id).map((m) => m.uid), ...newUids]);
        }
        await cmd.broadcast(
          `${sdk.formatPlayer(cmd.serverId, cmd.login)} imported MX pack #${packId}: ${t.chat.success}${addedCount} added${t.chat.muted}, ${skippedCount} skipped.`
        );
      },
    });

    sdk.chat.register({
      name: "mxupdate",
      adminShortcut: true,
      summary: "Re-download the current map via ManiaExchange",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        const current = server?.snapshot().currentMap;
        if (!server || !current) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_ADD_MX)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_ADD_MX}).`);
          return;
        }
        const site = server.snapshot().mxSite;
        await cmd.reply(`${t.chat.info}Looking up current map on ManiaExchange...`);
        const info = await maniaExchange.getMapByUid(site, current.uid);
        if (!info) {
          if (maniaExchange.lastError) {
            await cmd.reply(`${t.chat.error}${maniaExchange.lastError}`);
          } else {
            await cmd.reply(`${t.chat.warning}Current map was not found on ManiaExchange.`);
          }
          return;
        }
        await addMapFromMx(cmd.serverId, cmd.login, String(info.mapId), cmd.reply, cmd.broadcast);
      },
    });

    sdk.chat.register({
      name: "nextmap",
      summary: "Show the upcoming map",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const queued = maps.peekJukebox(cmd.serverId);
        if (queued) {
          await cmd.reply(
            `Next map (jukebox): ${sdk.formatMap(queued.mapName, t.chat.muted)} (by ${sdk.formatPlayer(cmd.serverId, queued.requestedBy, t.chat.muted)})`
          );
          return;
        }
        const next = server.snapshot().nextMap;
        if (!next) {
          await cmd.reply(`${t.chat.muted}Next map is unknown.`);
          return;
        }
        await cmd.reply(
          `Next map: ${sdk.formatMap(next.name, t.chat.muted)} by ${t.chat.text}${resolveAuthor(cmd.serverId, next.author, next.authorNick, next.uid)}$z$s`
        );
      },
    });

    sdk.chat.register({
      name: "mapinfo",
      summary: "Show detailed info for the current map",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) return;
        const t = sdk.getTheme(cmd.serverId);
        const wr = mxWrByServer.get(cmd.serverId)?.wr;
        const mxPart = wr ? ` | ${t.chat.recordDedi}MX WR ${formatRaceTime(wr.timeMs)}` : "";
        await cmd.reply(
          `${sdk.formatMap(map.name, t.chat.text)} ${t.chat.muted}by ${t.chat.text}${resolveAuthor(cmd.serverId, map.author, map.authorNick, map.uid)}$z$s ${t.chat.muted}[${map.environment || "?"}] | ${t.chat.success}AT ${formatRaceTime(map.authorTime)}${t.chat.muted} | Gold ${formatRaceTime(map.goldTime)} | CPs: ${map.nbCheckpoints}${mxPart}`
        );
      },
    });

    sdk.chat.register({
      name: "history",
      summary: "Show recently played maps on this server",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const hist = maps.getHistory(cmd.serverId, 10);
        if (hist.length === 0) {
          await cmd.reply(`${t.chat.muted}No map history recorded yet.`);
          return;
        }
        const list = hist
          .map((h, i) => `${t.chat.accent}${i + 1}. ${sdk.formatMap(h.mapName, t.chat.muted)}`)
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`Recent Maps: ${list}`);
      },
    });

    sdk.chat.register({
      name: "best",
      summary: "Show highest-rated maps in this server pool",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const karma = sdk.services.get<MapRatingStore>("karma");
        if (!karma) {
          await cmd.reply(`${t.chat.muted}Karma plugin is not loaded.`);
          return;
        }
        const scored = maps
          .getServerPool(cmd.serverId)
          .map((m) => ({ map: m, summary: karma.getSummary(m.uid) }))
          .filter((item) => item.summary.total > 0)
          .sort((a, b) => b.summary.percentage - a.summary.percentage || b.summary.total - a.summary.total)
          .slice(0, 8);
        if (scored.length === 0) {
          await cmd.reply(`${t.chat.muted}No rated maps yet.`);
          return;
        }
        const list = scored
          .map(
            (s, i) =>
              `${t.chat.accent}${i + 1}. ${sdk.formatMap(s.map.name, t.chat.muted)}(${t.chat.success}${s.summary.percentage}%${t.chat.muted})`
          )
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`Best Rated Maps: ${list}`);
      },
    });

    sdk.chat.register({
      name: "worst",
      summary: "Show lowest-rated maps in this server pool",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const karma = sdk.services.get<MapRatingStore>("karma");
        if (!karma) {
          await cmd.reply(`${t.chat.muted}Karma plugin is not loaded.`);
          return;
        }
        const scored = maps
          .getServerPool(cmd.serverId)
          .map((m) => ({ map: m, summary: karma.getSummary(m.uid) }))
          .filter((item) => item.summary.total > 0)
          .sort((a, b) => a.summary.percentage - b.summary.percentage || b.summary.total - a.summary.total)
          .slice(0, 8);
        if (scored.length === 0) {
          await cmd.reply(`${t.chat.muted}No rated maps yet.`);
          return;
        }
        const list = scored
          .map(
            (s, i) =>
              `${t.chat.accent}${i + 1}. ${sdk.formatMap(s.map.name, t.chat.muted)}(${t.chat.error}${s.summary.percentage}%${t.chat.muted})`
          )
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`Worst Rated Maps: ${list}`);
      },
    });

    sdk.chat.register({
      name: "removethis",
      adminShortcut: true,
      summary: "Remove the current map from the server rotation",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_REMOVE)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_REMOVE}).`);
          return;
        }
        await server.removeMap(map.fileName, false);
        maps.removeFromServerPool(cmd.serverId, map.uid);
        await cmd.broadcast(
          `Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} removed ${sdk.formatMap(map.name, t.chat.text)} from the rotation.`
        );
      },
    });

    sdk.chat.register({
      name: "erasethis",
      aliases: ["trashthis"],
      adminShortcut: true,
      summary: "Remove the current map and delete its local file",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_REMOVE)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_REMOVE}).`);
          return;
        }
        await server.removeMap(map.fileName, true);
        maps.removeFromServerPool(cmd.serverId, map.uid);
        await cmd.broadcast(
          `Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} trashed ${sdk.formatMap(map.name, t.chat.text)}.`
        );
      },
    });

    sdk.chat.register({
      name: "ts",
      aliases: ["trashskip", "eraseskip"],
      adminShortcut: true,
      summary: "Erase the current map (remove + delete file) and skip it",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_REMOVE)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_REMOVE}).`);
          return;
        }
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_SKIP)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_SKIP}).`);
          return;
        }
        await server.removeMap(map.fileName, true);
        maps.removeFromServerPool(cmd.serverId, map.uid);
        await cmd.broadcast(
          `Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} trashed ${sdk.formatMap(map.name, t.chat.text)} and skipped it.`
        );
        await server.skipMap();
      },
    });

    sdk.chat.register({
      name: "replaymap",
      adminShortcut: true,
      summary: "Queue the current map to replay next",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_RESTART)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_RESTART}).`);
          return;
        }
        maps.prependJukebox(cmd.serverId, {
          mapUid: map.uid,
          fileName: map.fileName,
          mapName: map.name,
          requestedBy: cmd.login,
        });
        await cmd.broadcast(
          `Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} queued ${sdk.formatMap(map.name, t.chat.text)} to replay next.`
        );
        await sdk.hud.renderServer(server);
      },
    });

    sdk.chat.register({
      name: "prev",
      aliases: ["previous"],
      adminShortcut: true,
      summary: "Jukebox the previously played map (/prev queues normally, //prev puts it next for admins)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const currentUid = server.snapshot().currentMap?.uid;
        const prev = maps.getHistory(cmd.serverId, 5).find((h) => h.mapUid !== currentUid);
        if (!prev) {
          await cmd.reply(`${t.chat.warning}No previous map found in history.`);
          return;
        }
        const trimmedRaw = cmd.rawText.trim().toLowerCase();
        const isAdminInvocation = trimmedRaw.startsWith("//") || trimmedRaw.startsWith("/admin ");
        if (isAdminInvocation) {
          if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_RESTART)) {
            await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_RESTART}).`);
            return;
          }
          maps.prependJukebox(cmd.serverId, {
            mapUid: prev.mapUid,
            fileName: prev.fileName,
            mapName: prev.mapName,
            requestedBy: cmd.login,
          });
          await syncJukeboxHead(server);
          await cmd.broadcast(
            `Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} queued previous map ${sdk.formatMap(prev.mapName, t.chat.text)} next.`
          );
          await sdk.hud.renderServer(server);
          return;
        }

        const quota = canEnqueueForPlayer(cmd.serverId, cmd.login);
        if (!quota.ok) {
          await cmd.reply(
            `${t.chat.warning}You already have ${quota.limit} map(s) in the jukebox. Use ${t.chat.accent}/drop${t.chat.warning} first.`
          );
          return;
        }
        const queued = maps.enqueueJukebox(cmd.serverId, {
          mapUid: prev.mapUid,
          fileName: prev.fileName,
          mapName: prev.mapName,
          requestedBy: cmd.login,
        });
        if (!queued) {
          await cmd.reply(`${t.chat.muted}Previous map ${sdk.formatMap(prev.mapName, t.chat.muted)} is already in the jukebox.`);
          return;
        }
        await syncJukeboxHead(server);
        await cmd.broadcast(
          `${sdk.formatPlayer(cmd.serverId, cmd.login)} jukeboxed previous map ${sdk.formatMap(prev.mapName, t.chat.text)}.`
        );
        await sdk.hud.renderServer(server);
      },
    });

    sdk.chat.register({
      name: "clearjukebox",
      aliases: ["clearjb"],
      adminShortcut: true,
      summary: "Clear all maps from the jukebox",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_JUKEBOX)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_JUKEBOX}).`);
          return;
        }
        maps.clearJukebox(cmd.serverId);
        await cmd.broadcast(`Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} cleared the jukebox.`);
        await sdk.hud.renderServer(server);
      },
    });

    sdk.chat.register({
      name: "shuffle",
      adminShortcut: true,
      summary: "Shuffle the server map pool order",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.MAP_JUKEBOX)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_JUKEBOX}).`);
          return;
        }
        const pool = maps.getServerPool(cmd.serverId).map((m) => m.uid);
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = pool[i];
          const swap = pool[j];
          if (tmp !== undefined && swap !== undefined) {
            pool[i] = swap;
            pool[j] = tmp;
          }
        }
        maps.syncServerPool(cmd.serverId, pool);
        await cmd.broadcast(`Admin ${sdk.formatPlayer(cmd.serverId, cmd.login)} shuffled the map pool (${pool.length} maps).`);
      },
    });
  },
});
