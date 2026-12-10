import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import { definePlugin, type ManiaExchangeClient, type MapStore, type ServerHandle } from "../../sdk/index.ts";
import { createMapSuggestionStore } from "./store.ts";
import { renderWishesWindow } from "./window.tsx";

export { createMapSuggestionStore } from "./store.ts";
export type { MapSuggestionRecord, MapSuggestionStore } from "./store.ts";

const PAGE_SIZE = 13;

export const mapSuggestionPlugin = definePlugin({
  name: "map-suggestion",
  setup(sdk) {
    const store = createMapSuggestionStore(sdk.db);
    sdk.services.provide("map-suggestion", store);

    const canManage = (serverId: string, login: string): boolean => {
      return sdk.hasPermission(serverId, login, PERMISSIONS.MAP_ADD_MX);
    };

    const openWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const all = store.listPending(server.id);
      const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;
      const isAdmin = canManage(server.id, login);
      const profiles = sdk.players.getByLogins(all.map((w) => w.requestedBy));

      const rows = all.slice(start, start + PAGE_SIZE).map((w, idx) => ({
        index: start + idx + 1,
        id: w.id,
        mxId: w.mxId,
        mapName: w.mapName,
        author: w.author,
        requestedBy: profiles.get(w.requestedBy)?.nickname ?? w.requestedBy,
        approveAction: isAdmin ? `inv:wish:approve:${w.id}` : undefined,
        rejectAction: isAdmin ? `inv:wish:reject:${w.id}` : undefined,
      }));

      const node = renderWishesWindow({
        title: `Map Wishes (${all.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows,
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:wish:page:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:wish:page:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "MapWishesWindow", node);
    };

    const approveWish = async (server: ServerHandle, login: string, id: number): Promise<void> => {
      const t = sdk.getTheme(server.id);
      if (!canManage(server.id, login)) {
        await server.sendChatToLogin(login, `${t.chat.error}Permission denied (${PERMISSIONS.MAP_ADD_MX}).`);
        return;
      }
      const wish = store.getById(id);
      if (!wish || wish.status !== "pending") {
        await server.sendChatToLogin(login, `${t.chat.warning}Wish #${id} not found.`);
        return;
      }
      const mx = sdk.services.get<ManiaExchangeClient>("mania-exchange");
      const maps = sdk.services.get<MapStore>("maps");
      if (!mx || !maps) {
        await server.sendChatToLogin(login, `${t.chat.error}Maps / ManiaExchange plugin is not available.`);
        return;
      }
      const site = server.snapshot().mxSite;
      const download = await mx.downloadMap(site, wish.mxId);
      if (!download.ok || !download.bytes) {
        await server.sendChatToLogin(login, `${t.chat.error}MX download failed: ${download.reason ?? "Unknown error"}`);
        return;
      }
      const header = maps.parseGbxHeader(download.bytes);
      if (!header) {
        await server.sendChatToLogin(login, `${t.chat.error}Downloaded file is not a valid GBX map.`);
        return;
      }
      const relPath = `Downloaded/mx_${wish.mxId}.Map.Gbx`;
      const added = await server.addMapFromBytes(relPath, download.bytes);
      if (added) {
        maps.upsertMaps([{ ...added, nameStripped: sdk.chat.stripFormatting(added.name) }]);
        const existingUids = maps.getServerPool(server.id).map((m) => m.uid);
        if (!existingUids.includes(added.uid)) {
          maps.syncServerPool(server.id, [...existingUids, added.uid]);
        }
      }
      maps.enqueueJukebox(server.id, {
        mapUid: added?.uid ?? header.uid,
        fileName: added?.fileName || relPath,
        mapName: added?.name || wish.mapName,
        requestedBy: wish.requestedBy,
      });
      store.setStatus(wish.id, "approved");
      await server.sendChat(
        `${sdk.formatPlayer(server.id, login)} approved wish ${sdk.formatMap(added?.name || wish.mapName, t.chat.text)} ${t.chat.muted}(MX #${wish.mxId})`
      );
      await sdk.hud.renderServer(server);
    };

    sdk.manialink.registerActionPrefix("inv:wish:page:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:wish:page:".length), 10) || 1;
      await openWindow(server, actionCtx.login, page);
    });

    sdk.manialink.registerActionPrefix("inv:wish:approve:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const id = Number.parseInt(actionCtx.action.slice("inv:wish:approve:".length), 10);
      if (Number.isFinite(id)) {
        await approveWish(server, actionCtx.login, id);
      }
      await openWindow(server, actionCtx.login, 1);
    });

    sdk.manialink.registerActionPrefix("inv:wish:reject:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      if (!canManage(actionCtx.serverId, actionCtx.login)) return;
      const id = Number.parseInt(actionCtx.action.slice("inv:wish:reject:".length), 10);
      if (Number.isFinite(id)) {
        store.setStatus(id, "rejected");
        const t = sdk.getTheme(actionCtx.serverId);
        await server.sendChatToLogin(actionCtx.login, `${t.chat.warning}Rejected map suggestion #${id}.`);
      }
      await openWindow(server, actionCtx.login, 1);
    });

    sdk.chat.register({
      name: "wish",
      aliases: ["suggest"],
      summary: "Suggest an MX map (/wish <mxId> | /wish list | /wish approve <id> | /wish reject <id>)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const sub = (cmd.args[0] ?? "list").toLowerCase();

        if (sub === "list") {
          await openWindow(server, cmd.login, 1);
          return;
        }
        if (sub === "approve") {
          const id = Number.parseInt(cmd.args[1] ?? "", 10);
          if (!Number.isFinite(id)) {
            await cmd.reply(`Usage: ${t.chat.accent}/wish approve <id>`);
            return;
          }
          await approveWish(server, cmd.login, id);
          return;
        }
        if (sub === "reject") {
          if (!canManage(cmd.serverId, cmd.login)) {
            await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.MAP_ADD_MX}).`);
            return;
          }
          const id = Number.parseInt(cmd.args[1] ?? "", 10);
          if (!Number.isFinite(id) || !store.setStatus(id, "rejected")) {
            await cmd.reply(`${t.chat.warning}Wish #${cmd.args[1] ?? ""} not found.`);
            return;
          }
          await cmd.reply(`${t.chat.warning}Rejected map wish #${id}.`);
          return;
        }

        const mxId = Number.parseInt(sub, 10);
        if (!Number.isFinite(mxId) || mxId <= 0) {
          await cmd.reply(`Usage: ${t.chat.accent}/wish <mxId> | /wish list`);
          return;
        }
        const mx = sdk.services.get<ManiaExchangeClient>("mania-exchange");
        if (!mx) {
          await cmd.reply(`${t.chat.error}ManiaExchange client is not available.`);
          return;
        }
        const info = await mx.getMapById(server.snapshot().mxSite, mxId);
        if (!info) {
          await cmd.reply(`${t.chat.warning}MX map #${mxId} not found.`);
          return;
        }
        const created = store.create({
          serverId: cmd.serverId,
          mxId: info.mapId,
          mapName: info.name,
          author: info.author,
          requestedBy: cmd.login,
        });
        if (!created) {
          await cmd.reply(`${t.chat.muted}MX #${mxId} is already in the map wishes queue.`);
          return;
        }
        await cmd.broadcast(
          `${sdk.formatPlayer(cmd.serverId, cmd.login)} wished for ${sdk.formatMap(info.name, t.chat.text)} ${t.chat.muted}(MX #${info.mapId}, wish #${created.id})`
        );
      },
    });

    sdk.chat.register({
      name: "wishes",
      summary: "Open pending map suggestions window",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        await openWindow(server, cmd.login, 1);
      },
    });
  },
});
