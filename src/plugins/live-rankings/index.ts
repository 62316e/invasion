import type { RecordRowView } from "../../contracts/index.ts";
import { definePlugin, formatRaceTime, renderRecordsCard, selectVisibleRecords } from "../../sdk/index.ts";

interface LiveEntry {
  readonly login: string;
  readonly nickname: string;
  readonly timeMs: number;
}

export const liveRankingsPlugin = definePlugin({
  name: "live-rankings",
  setup(sdk) {
    const runsByServer = new Map<string, Map<string, LiveEntry>>();

    const getServerRuns = (serverId: string): Map<string, LiveEntry> => {
      let bucket = runsByServer.get(serverId);
      if (!bucket) {
        bucket = new Map();
        runsByServer.set(serverId, bucket);
      }
      return bucket;
    };

    const getSortedRows = (serverId: string, viewerLogin: string): RecordRowView[] => {
      const sorted = [...getServerRuns(serverId).values()].sort((a, b) => a.timeMs - b.timeMs);
      return sorted.map((entry, idx) => ({
        rank: idx + 1,
        login: entry.login,
        displayName: entry.nickname,
        formattedTime: formatRaceTime(entry.timeMs),
        isCurrentPlayer: entry.login === viewerLogin,
      }));
    };

    sdk.events.on("serverSync", ({ server }) => {
      getServerRuns(server.id).clear();
    });

    sdk.events.on("mapBegin", ({ server }) => {
      getServerRuns(server.id).clear();
    });

    sdk.events.on("finish", ({ server, login, nickname, timeMs }) => {
      const bucket = getServerRuns(server.id);
      const prev = bucket.get(login);
      if (!prev || timeMs < prev.timeMs) {
        bucket.set(login, { login, nickname, timeMs });
      }
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "live_rankings",
      title: "Live Rankings",
      posX: 112,
      posY: -25,
      width: 46,
      height: 38,
    });

    sdk.hud.registerWidget({
      id: "live_rankings",
      pageId: "inv_widget_live_rankings",
      title: "Live Rankings",
      phases: ["race"],
      managedByHudStore: true,
      render({ runtime, login, placement, theme }) {
        const all = getSortedRows(runtime.id, login);
        if (all.length === 0 && !placement.moveMode) {
          return null;
        }
        return renderRecordsCard({
          widgetId: "live_rankings",
          title: "LIVE RANKINGS",
          accentColor: sdk.theme.withAlpha(theme.hex.success, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          rows: selectVisibleRecords(all, login, 6, 3),
          placement,
        });
      },
    });

    sdk.chat.register({
      name: "live",
      summary: "Show live session rankings for the current map",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const rows = getSortedRows(cmd.serverId, cmd.login).slice(0, 10);
        if (rows.length === 0) {
          await cmd.reply(`${t.chat.muted}No live finishes on this map yet.`);
          return;
        }
        const summary = rows
          .map((r) => `${t.chat.success}${r.rank}. ${t.chat.text}${r.displayName}$z$s ${t.chat.muted}(${t.chat.text}${r.formattedTime}${t.chat.muted})`)
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.success}Live Rankings${t.chat.text}: ${summary}`);
      },
    });
  },
});
