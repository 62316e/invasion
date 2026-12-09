import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import {
  definePlugin,
  formatRaceTime,
  type ManiaExchangeClient,
  type MxWorldRecord,
  type ServerHandle,
} from "../../sdk/index.ts";
import { createManiaExchangeClient } from "./mx-client.ts";
import { createMapStore } from "./store.ts";
import { renderMapInfoWidget, renderMapsWindow, renderNextMapWidget } from "./widgets.tsx";

export { parseGbxHeader } from "./gbx-header.ts";
export { createManiaExchangeClient } from "./mx-client.ts";
export type { ManiaExchangeClientOptions } from "./mx-client.ts";
export { createMapStore } from "./store.ts";
export { renderMapInfoWidget, renderMapsWindow, renderNextMapWidget } from "./widgets.tsx";

const PAGE_SIZE = 13;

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

    const mxWrByServer = new Map<string, { mapUid: string; wr: MxWorldRecord | null }>();

    const refreshMxWr = (server: ServerHandle, mapUid: string | null): void => {
      if (!mapUid) {
        mxWrByServer.delete(server.id);
        return;
      }
      mxWrByServer.set(server.id, { mapUid, wr: null });
      const site = server.snapshot().mxSite;
      void maniaExchange
        .getMapByUid(site, mapUid)
        .then(async (info) => {
          if (!info || server.snapshot().currentMap?.uid !== mapUid) {
            return;
          }
          const wr = await maniaExchange.getWorldRecord(site, info.mapId);
          if (server.snapshot().currentMap?.uid !== mapUid) {
            return;
          }
          mxWrByServer.set(server.id, { mapUid, wr });
          if (wr) {
            await sdk.hud.renderServer(server);
          }
        })
        .catch((error) => {
          sdk.logger.debug("MX world record lookup failed", { serverId: server.id, mapUid, error: String(error) });
        });
    };

    const resolveAuthor = (serverId: string, authorLogin: string): string => {
      return (
        sdk.players.getOnlinePlayer(serverId, authorLogin)?.nickname ??
        sdk.players.getByLogin(authorLogin)?.nickname ??
        authorLogin
      );
    };

    const openMapsWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const pool = maps.getServerPool(server.id);
      const totalPages = Math.max(1, Math.ceil(pool.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;
      const queuedUids = new Set(maps.getJukebox(server.id).map((j) => j.mapUid));

      const rows = pool.slice(start, start + PAGE_SIZE).map((m, idx) => ({
        index: start + idx + 1,
        uid: m.uid,
        name: m.name,
        author: m.author,
        authorTime: formatRaceTime(m.authorTime),
        jukeboxAction: `inv:jb:${m.uid}`,
        isQueued: queuedUids.has(m.uid),
      }));

      const t = sdk.getTheme(server.id);
      const node = renderMapsWindow({
        title: `Maps (${pool.length}) — Click to Jukebox`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows,
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:win:maps:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:win:maps:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "MapsWindow", node);
    };

    sdk.events.on("serverSync", ({ server, currentMap, mapList }) => {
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
      refreshMxWr(server, currentMap?.uid ?? null);
    });

    sdk.events.on("mapBegin", ({ server, map }) => {
      if (map) {
        maps.upsertMaps([{ ...map, nameStripped: sdk.chat.stripFormatting(map.name) }]);
      }
      refreshMxWr(server, map?.uid ?? null);
    });

    sdk.events.on("mapEnd", async ({ server }) => {
      const queued = maps.dequeueJukebox(server.id);
      if (!queued) {
        return;
      }
      try {
        await server.chooseNextMap(queued.fileName);
        const queuedRecord = maps.getByUid(queued.mapUid);
        const nextOverride = queuedRecord
          ? {
              uid: queuedRecord.uid,
              name: queuedRecord.name,
              fileName: queuedRecord.fileName,
              author: queuedRecord.author,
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
        const t = sdk.getTheme(server.id);
        const mapLabel = sdk.formatMap(queued.mapName, t.chat.text);
        const playerLabel = sdk.formatPlayer(server.id, queued.requestedBy, t.chat.muted);
        await server.sendChat(
          `Next jukeboxed map: ${mapLabel} ${t.chat.muted}(requested by ${playerLabel}${t.chat.muted})`
        );
      } catch (error) {
        sdk.logger.warn("ChooseNextMap failed for jukebox entry", {
          serverId: server.id,
          fileName: queued.fileName,
          error: String(error),
        });
      }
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
        return renderMapInfoWidget({
          mapName: map ? map.name : "No Map",
          author: map ? resolveAuthor(runtime.id, map.author) : "-",
          authorTime: map && map.authorTime > 0 ? formatRaceTime(map.authorTime) : "-",
          mxWrTime,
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
          author: resolveAuthor(runtime.id, map.author),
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
              name: queuedMap.name,
              author: queuedMap.author,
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
          author: resolveAuthor(runtime.id, upcoming.author),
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
      const page = Number.parseInt(actionCtx.action.slice("inv:win:maps:".length), 10) || 1;
      await openMapsWindow(server, actionCtx.login, page);
    });

    sdk.manialink.registerActionPrefix("inv:jb:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const uid = actionCtx.action.slice("inv:jb:".length);
      const map = maps.getServerPool(actionCtx.serverId).find((m) => m.uid === uid);
      if (!map) return;
      const queued = maps.enqueueJukebox(actionCtx.serverId, {
        mapUid: map.uid,
        fileName: map.fileName,
        mapName: map.name,
        requestedBy: actionCtx.login,
      });
      const t = sdk.getTheme(actionCtx.serverId);
      if (queued) {
        const playerLabel = sdk.formatPlayer(actionCtx.serverId, actionCtx.login, t.chat.text);
        const mapLabel = sdk.formatMap(map.name, t.chat.text);
        await server.sendChat(`${playerLabel} jukeboxed ${mapLabel}`);
        await sdk.hud.renderServer(server);
      } else {
        await server.sendChatToLogin(actionCtx.login, `${t.chat.warning}${map.nameStripped} is already in the jukebox.`);
      }
      await openMapsWindow(server, actionCtx.login, 1);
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
          maps.upsertMaps([{ ...added, nameStripped: sdk.chat.stripFormatting(added.name) }]);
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
      summary: "List or search maps in this server pool",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const pool = maps.getServerPool(cmd.serverId);
        const query = cmd.args.join(" ").trim().toLowerCase();
        const filtered = query
          ? pool.filter(
              (m) => m.nameStripped.toLowerCase().includes(query) || m.author.toLowerCase().includes(query)
            )
          : pool;

        if (filtered.length === 0) {
          await cmd.reply(`${t.chat.warning}No matching maps found.`);
          return;
        }
        const top = filtered
          .slice(0, 10)
          .map((m, idx) => `${t.chat.accent}${idx + 1}. ${sdk.formatMap(m.name, t.chat.muted)}(${m.author})`)
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`Maps (${t.chat.accent}${filtered.length}${t.chat.text}): ${top}`);
        const server = sdk.servers.get(cmd.serverId);
        if (server && !query) {
          await openMapsWindow(server, cmd.login, 1);
        }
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
          const results = await maniaExchange.searchMaps(site, query, 8);
          if (results.length === 0) {
            await cmd.reply(`${t.chat.warning}No MX maps found for "${query}".`);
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
          const info = await maniaExchange.getMapByUid(site, current.uid);
          if (!info) {
            await cmd.reply(`${t.chat.muted}Current map was not found on ManiaExchange.`);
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
      summary: "Add a map by ManiaExchange ID",
      async execute(cmd) {
        await addMapFromMx(cmd.serverId, cmd.login, cmd.args[0] ?? "", cmd.reply, cmd.broadcast);
      },
    });
  },
});
