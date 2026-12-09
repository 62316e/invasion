import type { RecordRowView } from "../../contracts/index.ts";
import {
  definePlugin,
  formatRaceTime,
  formatTimeDelta,
  mapLapCount,
  renderRankingCard,
  renderRecordsCard,
  renderRecordsWindow,
  selectVisibleRecords,
  type DedimaniaRecord,
  type MapStore,
  type ServerHandle,
} from "../../sdk/index.ts";
import { createLocalRecordStore } from "./store.ts";
import { renderPersonalBestWidget } from "./widgets.tsx";

export { createLocalRecordStore } from "./store.ts";
export { renderPersonalBestWidget } from "./widgets.tsx";

interface DedimaniaReadService {
  getCachedRecords(serverId: string): readonly DedimaniaRecord[];
}

const PAGE_SIZE = 13;

export const localRecordsPlugin = definePlugin({
  name: "local-records",
  setup(sdk) {
    const localRecords = createLocalRecordStore(sdk.db);
    sdk.services.provide("local-records", localRecords);

    const buildRows = (server: ServerHandle, viewerLogin: string, limit: number): RecordRowView[] => {
      const map = server.snapshot().currentMap;
      if (!map) {
        return [];
      }
      const recs = localRecords.getMapRecords(map.uid, mapLapCount(map), limit);
      const profiles = sdk.players.getByLogins(recs.map((r) => r.playerLogin));
      return recs.map((r) => ({
        rank: r.rank,
        login: r.playerLogin,
        displayName: profiles.get(r.playerLogin)?.nickname ?? r.playerLogin,
        formattedTime: formatRaceTime(r.score),
        isCurrentPlayer: r.playerLogin === viewerLogin,
      }));
    };

    const openWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const all = buildRows(server, login, 100);
      const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;
      const t = sdk.getTheme(server.id);

      const node = renderRecordsWindow({
        title: `Local Records (${all.length})`,
        headerColor: sdk.theme.withAlpha(t.hex.recordLocal, "dd"),
        highlightColor: sdk.theme.withAlpha(t.hex.accent, "55"),
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows: all.slice(start, start + PAGE_SIZE),
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:win:local:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:win:local:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "LocalRecordsWindow", node);
    };

    sdk.events.on("finish", async ({ server, login, timeMs, checkpoints, map }) => {
      const nbLaps = mapLapCount(map);
      const res = localRecords.submit({
        mapUid: map.uid,
        playerLogin: login,
        nbLaps,
        score: timeMs,
        checkpoints,
      });

      const t = sdk.getTheme(server.id);
      const playerLabel = sdk.formatPlayer(server.id, login, t.chat.text);

      if (res.outcome === "new") {
        await server.sendChat(
          `${playerLabel} ${t.chat.recordLocal}claimed #${res.record.rank} local record: ${t.chat.text}${formatRaceTime(timeMs)}`
        );
      } else if (res.outcome === "improved" && res.previousScore !== null) {
        const delta = formatTimeDelta(timeMs - res.previousScore);
        await server.sendChat(
          `${playerLabel} ${t.chat.recordLocal}improved #${res.record.rank} local record: ${t.chat.text}${formatRaceTime(timeMs)} ${t.chat.success}(${delta})`
        );
      }
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "local_records",
      title: "Local Records",
      posX: 112,
      posY: 51,
      width: 46,
      height: 65,
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "personal_best",
      title: "Personal Best",
      posX: -158,
      posY: -27,
      width: 46,
      height: 16,
    });

    sdk.hud.registerWidget({
      id: "local_records",
      pageId: "inv_widget_local_records",
      title: "Local Records",
      phases: ["race"],
      managedByHudStore: true,
      render({ runtime, login, placement, theme }) {
        const allLocal = buildRows(runtime, login, 100);
        return renderRecordsCard({
          widgetId: "local_records",
          title: "LOCAL RECORDS",
          accentColor: sdk.theme.withAlpha(theme.hex.recordLocal, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          rows: selectVisibleRecords(allLocal, login, 11, 3),
          openWindowAction: "inv:win:local:1",
          placement,
        });
      },
    });

    sdk.hud.registerWidget({
      id: "personal_best",
      pageId: "inv_widget_personal_best",
      title: "Personal Best",
      phases: ["race"],
      managedByHudStore: true,
      render({ runtime, login, placement, theme }) {
        const map = runtime.snapshot().currentMap;
        const pb = map ? localRecords.getPlayerRecord(map.uid, login, mapLapCount(map)) : null;
        const dedimania = sdk.services.get<DedimaniaReadService>("dedimania");
        const dediMatch = dedimania?.getCachedRecords(runtime.id).find((r) => r.login === login);
        return renderPersonalBestWidget({
          localRank: pb?.rank ?? null,
          localTime: pb ? formatRaceTime(pb.score) : "--:--.---",
          avgTime: pb ? formatRaceTime(pb.avgScore) : "--:--.---",
          finishes: pb?.nbFinish ?? 0,
          dediRank: dediMatch?.rank ?? null,
          accentColor: sdk.theme.withAlpha(theme.hex.info, "dd"),
          placement,
        });
      },
    });

    sdk.hud.registerWidget({
      id: "podium_ranks",
      pageId: "inv_podium_ranks",
      title: "Server Ranks",
      phases: ["podium"],
      managedByHudStore: false,
      fixedLayout: { posX: -158, posY: 51, width: 46, height: 75 },
      render({ runtime, login, placement, theme }) {
        const maps = sdk.services.get<MapStore>("maps");
        const pool = maps?.getServerPool(runtime.id) ?? [];
        const mapLaps = new Map<string, number>();
        for (const m of pool) {
          mapLaps.set(m.uid, m.lapRace ? Math.max(1, m.nbLaps) : 0);
        }
        const serverRanks = localRecords.getServerRankings(mapLaps, 12);
        const rankProfiles = sdk.players.getByLogins(serverRanks.map((r) => r.playerLogin));
        return renderRankingCard({
          title: "SERVER RANKS",
          icon: "award",
          accentColor: sdk.theme.withAlpha(theme.hex.primary, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          emptyLabel: "No server ranks yet",
          rows: serverRanks.map((entry) => ({
            rank: entry.rank,
            displayName: rankProfiles.get(entry.playerLogin)?.nickname ?? entry.playerLogin,
            formattedValue: `avg ${entry.averageRank.toFixed(1)}`,
            isCurrentPlayer: entry.playerLogin === login,
          })),
          placement,
        });
      },
    });

    sdk.manialink.registerActionPrefix("inv:win:local:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:win:local:".length), 10) || 1;
      await openWindow(server, actionCtx.login, page);
    });

    sdk.chat.register({
      name: "recs",
      aliases: ["records"],
      summary: "Show top local records on the current map",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) {
          await cmd.reply(`${t.chat.warning}No active map.`);
          return;
        }
        const records = localRecords.getMapRecords(map.uid, mapLapCount(map), 10);
        if (records.length === 0) {
          await cmd.reply(`${t.chat.muted}No local records on this map yet.`);
          return;
        }
        const profiles = sdk.players.getByLogins(records.map((r) => r.playerLogin));
        const summary = records
          .map((r) => {
            const rawNick = profiles.get(r.playerLogin)?.nickname ?? r.playerLogin;
            return `${t.chat.recordLocal}#${r.rank} $fff${rawNick}$z$s ${t.chat.muted}(${t.chat.text}${formatRaceTime(r.score)}${t.chat.muted})`;
          })
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.recordLocal}Local Records${t.chat.text}: ${summary}`);
        await openWindow(server, cmd.login, 1);
      },
    });

    sdk.chat.register({
      name: "pb",
      summary: "Show your personal best on the current map",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!server || !map) {
          await cmd.reply(`${t.chat.warning}No active map.`);
          return;
        }
        const rec = localRecords.getPlayerRecord(map.uid, cmd.login, mapLapCount(map));
        if (!rec) {
          await cmd.reply(`${t.chat.muted}You do not have a local record on this map yet.`);
          return;
        }
        await cmd.reply(
          `Your PB: ${t.chat.recordLocal}#${rec.rank}${t.chat.text} — ${t.chat.accent}${formatRaceTime(rec.score)} ${t.chat.muted}(avg ${formatRaceTime(rec.avgScore)}, ${rec.nbFinish} finishes)`
        );
      },
    });

    sdk.chat.register({
      name: "topranks",
      aliases: ["ranks"],
      summary: "Show top ranked players across this server's map pool",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const maps = sdk.services.get<MapStore>("maps");
        const pool = maps?.getServerPool(cmd.serverId) ?? [];
        if (pool.length === 0) {
          await cmd.reply(`${t.chat.muted}No maps loaded.`);
          return;
        }
        const mapLaps = new Map<string, number>();
        for (const m of pool) {
          mapLaps.set(m.uid, m.lapRace ? Math.max(1, m.nbLaps) : 0);
        }
        const ranks = localRecords.getServerRankings(mapLaps, 10);
        if (ranks.length === 0) {
          await cmd.reply(`${t.chat.muted}No rankings available yet.`);
          return;
        }
        const profiles = sdk.players.getByLogins(ranks.map((r) => r.playerLogin));
        const summary = ranks
          .map((entry) => {
            const rawNick = profiles.get(entry.playerLogin)?.nickname ?? entry.playerLogin;
            return `${t.chat.accent}#${entry.rank} $fff${rawNick}$z$s ${t.chat.muted}(avg ${entry.averageRank})`;
          })
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.primary}Top Ranks${t.chat.text}: ${summary}`);
      },
    });
  },
});
