import { definePlugin, formatRaceTime, type MapStore, type ServerHandle } from "../../sdk/index.ts";
import { createHuntStore, type HuntMapEntry } from "./store.ts";
import { renderHuntWindow } from "./window.tsx";

export { createHuntStore } from "./store.ts";
export type { HuntMapEntry, HuntStore } from "./store.ts";
export { renderHuntWindow } from "./window.tsx";

const PAGE_SIZE = 13;

export const huntPlugin = definePlugin({
  name: "hunt",
  setup(sdk) {
    const store = createHuntStore(sdk.db);
    sdk.services.provide("hunt", store);

    const openHuntWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const maps = sdk.services.get<MapStore>("maps");
      const all = store.list(login);
      const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;

      const poolList = maps?.getServerPool(server.id) ?? [];
      const poolByUid = new Map(poolList.map((m) => [m.uid, m]));
      const queuedUids = new Set((maps?.getJukebox(server.id) ?? []).map((j) => j.mapUid));
      const currentMap = server.snapshot().currentMap;

      const rows = all.slice(start, start + PAGE_SIZE).map((entry, idx) => {
        const poolMap = poolByUid.get(entry.mapUid) ?? maps?.getByUid(entry.mapUid) ?? null;
        const displayAuthor =
          poolMap?.authorNick ||
          sdk.players.getOnlinePlayer(server.id, entry.author)?.nickname ||
          sdk.players.getByLogin(entry.author)?.nickname ||
          entry.author;
        return {
          index: start + idx + 1,
          uid: entry.mapUid,
          name: entry.mapName,
          author: displayAuthor,
          authorTime: formatRaceTime(entry.authorTime),
          isQueued: queuedUids.has(entry.mapUid),
          inPool: poolByUid.size === 0 || poolByUid.has(entry.mapUid),
          jukeboxAction: `inv:hunt:jb:${entry.mapUid}`,
          removeAction: `inv:hunt:rm:${entry.mapUid}`,
        };
      });

      const t = sdk.getTheme(server.id);
      const node = renderHuntWindow({
        title: `Hunt List (${all.length}) — Click to Jukebox`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows,
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        addCurrentAction: currentMap && !store.has(login, currentMap.uid) ? "inv:hunt:addcur" : undefined,
        prevAction: currentPage > 1 ? `inv:hunt:page:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:hunt:page:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "HuntWindow", node);
    };

    const jukeboxHuntEntry = async (
      server: ServerHandle,
      login: string,
      entry: HuntMapEntry
    ): Promise<boolean> => {
      const maps = sdk.services.get<MapStore>("maps");
      const t = sdk.getTheme(server.id);
      if (!maps) {
        await server.sendChatToLogin(login, `${t.chat.error}Maps plugin is not loaded.`);
        return false;
      }
      const poolMap = maps.getServerPool(server.id).find((m) => m.uid === entry.mapUid);
      if (!poolMap) {
        await server.sendChatToLogin(
          login,
          `${t.chat.warning}${sdk.chat.stripFormatting(entry.mapName)} is not in this server's map pool.`
        );
        return false;
      }
      const queued = maps.enqueueJukebox(server.id, {
        mapUid: poolMap.uid,
        fileName: poolMap.fileName,
        mapName: poolMap.name,
        requestedBy: login,
      });
      if (!queued) {
        await server.sendChatToLogin(login, `${t.chat.warning}${poolMap.nameStripped} is already in the jukebox.`);
        return false;
      }
      const playerLabel = sdk.formatPlayer(server.id, login, t.chat.text);
      const mapLabel = sdk.formatMap(poolMap.name, t.chat.text);
      await server.sendChat(`${playerLabel} jukeboxed ${mapLabel} ${t.chat.muted}(hunt)`);
      await sdk.hud.renderServer(server);
      return true;
    };

    sdk.manialink.registerActionPrefix("inv:hunt:page:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:hunt:page:".length), 10) || 1;
      await openHuntWindow(server, actionCtx.login, page);
    });

    sdk.manialink.registerActionPrefix("inv:hunt:jb:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const uid = actionCtx.action.slice("inv:hunt:jb:".length);
      const entry = store.list(actionCtx.login).find((e) => e.mapUid === uid);
      if (!entry) return;
      await jukeboxHuntEntry(server, actionCtx.login, entry);
      await openHuntWindow(server, actionCtx.login, 1);
    });

    sdk.manialink.registerActionPrefix("inv:hunt:rm:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const uid = actionCtx.action.slice("inv:hunt:rm:".length);
      const removed = store.remove(actionCtx.login, uid);
      if (removed) {
        const t = sdk.getTheme(actionCtx.serverId);
        await server.sendChatToLogin(actionCtx.login, `${t.chat.muted}Removed map from your hunt list.`);
      }
      await openHuntWindow(server, actionCtx.login, 1);
    });

    sdk.manialink.registerAction("inv:hunt:addcur", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      const map = server?.snapshot().currentMap;
      if (!server || !map) return;
      const added = store.add({
        playerLogin: actionCtx.login,
        mapUid: map.uid,
        mapName: map.name,
        fileName: map.fileName,
        author: map.authorNick || map.author,
        authorTime: map.authorTime,
      });
      const t = sdk.getTheme(actionCtx.serverId);
      if (added) {
        await server.sendChatToLogin(
          actionCtx.login,
          `${t.chat.success}Added ${sdk.formatMap(map.name, t.chat.success)} to your private hunt list.`
        );
      }
      await openHuntWindow(server, actionCtx.login, 1);
    });

    sdk.chat.register({
      name: "hunt",
      aliases: ["hunts"],
      summary: "Private hunt map list (/hunt [add|del|jb|list] [query])",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const maps = sdk.services.get<MapStore>("maps");
        const sub = (cmd.args[0] ?? "list").toLowerCase();
        const query = cmd.args.slice(1).join(" ").trim();

        if (sub === "add" || sub === "+") {
          let target = server.snapshot().currentMap;
          if (query && maps) {
            const needle = query.toLowerCase();
            const found = maps
              .getServerPool(cmd.serverId)
              .find((m) => m.nameStripped.toLowerCase().includes(needle) || m.uid.toLowerCase() === needle);
            if (!found) {
              await cmd.reply(`${t.chat.warning}No map in server pool matching "${query}".`);
              return;
            }
            target = found;
          }
          if (!target) {
            await cmd.reply(`${t.chat.warning}No active map to add.`);
            return;
          }
          const added = store.add({
            playerLogin: cmd.login,
            mapUid: target.uid,
            mapName: target.name,
            fileName: target.fileName,
            author: target.authorNick || target.author,
            authorTime: target.authorTime,
          });
          if (!added) {
            await cmd.reply(`${t.chat.muted}${sdk.formatMap(target.name, t.chat.muted)} is already in your hunt list.`);
            return;
          }
          await cmd.reply(
            `${t.chat.success}Added ${sdk.formatMap(target.name, t.chat.success)} to your private hunt list.`
          );
          return;
        }

        if (sub === "del" || sub === "remove" || sub === "rm" || sub === "-") {
          const list = store.list(cmd.login);
          let targetUid = server.snapshot().currentMap?.uid ?? "";
          let targetName = server.snapshot().currentMap?.name ?? "";

          if (query) {
            const idx = Number.parseInt(query, 10);
            if (Number.isFinite(idx) && idx >= 1 && idx <= list.length && list[idx - 1]) {
              targetUid = list[idx - 1]!.mapUid;
              targetName = list[idx - 1]!.mapName;
            } else {
              const needle = query.toLowerCase();
              const matched = list.find(
                (e) =>
                  sdk.chat.stripFormatting(e.mapName).toLowerCase().includes(needle) ||
                  e.mapUid.toLowerCase() === needle
              );
              if (!matched) {
                await cmd.reply(`${t.chat.warning}No hunt map matching "${query}".`);
                return;
              }
              targetUid = matched.mapUid;
              targetName = matched.mapName;
            }
          }

          if (!targetUid || !store.remove(cmd.login, targetUid)) {
            await cmd.reply(`${t.chat.muted}That map is not in your hunt list.`);
            return;
          }
          await cmd.reply(`${t.chat.warning}Removed ${sdk.formatMap(targetName, t.chat.warning)} from your hunt list.`);
          return;
        }

        if (sub === "jb" || sub === "juke" || sub === "next") {
          const list = store.list(cmd.login);
          if (list.length === 0) {
            await cmd.reply(`${t.chat.muted}Your hunt list is empty. Add maps with ${t.chat.accent}/hunt add`);
            return;
          }
          let picked: HuntMapEntry | undefined;
          if (query) {
            const idx = Number.parseInt(query, 10);
            if (Number.isFinite(idx) && idx >= 1 && idx <= list.length) {
              picked = list[idx - 1];
            } else {
              const needle = query.toLowerCase();
              picked = list.find(
                (e) =>
                  sdk.chat.stripFormatting(e.mapName).toLowerCase().includes(needle) ||
                  e.mapUid.toLowerCase() === needle
              );
            }
          } else {
            const curUid = server.snapshot().currentMap?.uid;
            const queued = new Set((maps?.getJukebox(cmd.serverId) ?? []).map((j) => j.mapUid));
            const poolUids = new Set((maps?.getServerPool(cmd.serverId) ?? []).map((m) => m.uid));
            picked =
              list.find((e) => e.mapUid !== curUid && !queued.has(e.mapUid) && poolUids.has(e.mapUid)) ??
              list.find((e) => poolUids.has(e.mapUid)) ??
              list[0];
          }
          if (!picked) {
            await cmd.reply(`${t.chat.warning}No matching map in your hunt list.`);
            return;
          }
          await jukeboxHuntEntry(server, cmd.login, picked);
          return;
        }

        const list = store.list(cmd.login);
        if (list.length === 0) {
          await cmd.reply(`${t.chat.muted}Your hunt list is empty. Use ${t.chat.accent}/hunt add${t.chat.muted} to bookmark maps.`);
        } else {
          const preview = list
            .slice(0, 8)
            .map((e, i) => `${t.chat.accent}${i + 1}. ${sdk.formatMap(e.mapName, t.chat.muted)}`)
            .join(` ${t.chat.muted}| `);
          await cmd.reply(`Your Hunt List (${t.chat.accent}${list.length}${t.chat.text}): ${preview}`);
        }
        await openHuntWindow(server, cmd.login, 1);
      },
    });
  },
});
