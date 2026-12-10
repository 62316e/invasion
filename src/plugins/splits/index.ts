import {
  definePlugin,
  formatRaceTime,
  mapLapCount,
  type DedimaniaRecord,
  type LocalRecordStore,
} from "../../sdk/index.ts";
import { renderBestCheckpointsWidget, renderSplitsWidget } from "./widgets.tsx";

export { renderBestCheckpointsWidget, renderSplitsWidget } from "./widgets.tsx";

interface SplitTarget {
  readonly source: "dedi" | "local";
  readonly rank: number;
}

interface DedimaniaReadService {
  getCachedRecords(serverId: string): readonly DedimaniaRecord[];
}

export const splitsPlugin = definePlugin({
  name: "splits",
  setup(sdk) {
    const splitTargetByLogin = new Map<string, SplitTarget>();
    const bestCpsByServer = new Map<string, Map<number, { time: number; login: string }>>();

    const getServerBestCps = (serverId: string): Map<number, { time: number; login: string }> => {
      let map = bestCpsByServer.get(serverId);
      if (!map) {
        map = new Map();
        bestCpsByServer.set(serverId, map);
      }
      return map;
    };

    sdk.events.on("mapBegin", ({ server }) => {
      getServerBestCps(server.id).clear();
    });

    sdk.events.on("checkpoint", async ({ server, login, timeMs, checkpointIndex, isFinish }) => {
      if (isFinish || timeMs <= 0) {
        return;
      }
      const cps = getServerBestCps(server.id);
      const prev = cps.get(checkpointIndex);
      if (!prev || timeMs < prev.time) {
        cps.set(checkpointIndex, { time: timeMs, login });
        await sdk.hud.renderServer(server);
      }
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "best_checkpoints",
      title: "Best Checkpoints",
      posX: -105,
      posY: 88,
      width: 210,
      height: 10,
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "splits",
      title: "Checkpoint Splits",
      posX: 0,
      posY: 44.2,
      width: 27,
      height: 6,
    });

    sdk.hud.registerWidget({
      id: "best_checkpoints",
      pageId: "inv_widget_best_checkpoints",
      title: "Best Checkpoints",
      phases: ["race"],
      managedByHudStore: true,
      render({ runtime, placement }) {
        const cps = [...getServerBestCps(runtime.id).entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([index, entry]) => ({ index: index + 1, time: entry.time, login: entry.login }));

        if (cps.length === 0 && !placement.moveMode) {
          return null;
        }
        const profiles = sdk.players.getByLogins(cps.map((cp) => cp.login));
        const items = cps.map((cp) => {
          const rawTime = formatRaceTime(cp.time);
          const paddedTime = rawTime.indexOf(":") === 1 ? `0${rawTime}` : rawTime;
          return {
            index: cp.index,
            formattedTime: paddedTime,
            holderName:
              sdk.players.getOnlinePlayer(runtime.id, cp.login)?.nickname ??
              profiles.get(cp.login)?.nickname ??
              cp.login,
          };
        });
        return renderBestCheckpointsWidget({ items, placement });
      },
    });

    sdk.hud.registerWidget({
      id: "splits",
      pageId: "inv_widget_splits",
      title: "Checkpoint Splits",
      phases: ["race"],
      managedByHudStore: true,
      render({ runtime, login, placement }) {
        const map = runtime.snapshot().currentMap;
        if (!map) {
          return null;
        }
        const laps = mapLapCount(map);
        const localRecords = sdk.services.get<LocalRecordStore>("local-records");
        const dedimania = sdk.services.get<DedimaniaReadService>("dedimania");

        const pb = localRecords?.getPlayerRecord(map.uid, login, laps) ?? null;
        const pref = splitTargetByLogin.get(login);
        const dediRecs = dedimania?.getCachedRecords(runtime.id) ?? [];
        const localRecs = localRecords?.getMapRecords(map.uid, laps, 20) ?? [];

        let targetCps: readonly number[] = [];
        let targetLabel = "";

        if (pref?.source === "local") {
          const picked = localRecs[pref.rank - 1];
          if (picked && picked.checkpoints.length > 0) {
            targetCps = picked.checkpoints;
            targetLabel = `Loc #${picked.rank}`;
          }
        } else if (pref?.source === "dedi") {
          const picked = dediRecs[pref.rank - 1];
          if (picked && picked.checkpoints.length > 0) {
            targetCps = picked.checkpoints;
            targetLabel = `Dedi #${picked.rank}`;
          }
        } else if (dediRecs[0] && dediRecs[0].checkpoints.length > 0) {
          targetCps = dediRecs[0].checkpoints;
          targetLabel = "Dedi #1";
        } else if (localRecs[0] && localRecs[0].checkpoints.length > 0) {
          targetCps = localRecs[0].checkpoints;
          targetLabel = "Loc #1";
        }

        return renderSplitsWidget({
          totalCheckpoints: Math.max(1, map.nbCheckpoints || pb?.checkpoints.length || 1),
          lapRace: map.lapRace,
          pbCheckpoints: pb?.checkpoints ?? [],
          targetCheckpoints: targetCps,
          targetLabel,
          placement,
        });
      },
    });

    sdk.manialink.registerActionPrefix("inv:cpt:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const tail = actionCtx.action.slice("inv:cpt:".length);
      const sep = tail.indexOf(":");
      if (sep <= 0) return;
      const source = tail.slice(0, sep);
      const rank = Number.parseInt(tail.slice(sep + 1), 10);
      if ((source !== "dedi" && source !== "local") || !Number.isFinite(rank) || rank < 1) {
        return;
      }
      const prev = splitTargetByLogin.get(actionCtx.login);
      if (prev && prev.source === source && prev.rank === rank) {
        return;
      }
      splitTargetByLogin.set(actionCtx.login, { source, rank });
      await sdk.hud.renderPlayer(server, actionCtx.login, true);
      const t = sdk.getTheme(actionCtx.serverId);
      await server.sendChatToLogin(
        actionCtx.login,
        `${t.chat.success}Checkpoint split target set to ${source === "dedi" ? "Dedi" : "Local"} #${rank}.`
      );
    });

    sdk.chat.register({
      name: "cpt",
      summary: "Set checkpoint split target (/cpt <rank> <dedi|local>)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const rank = Number.parseInt(cmd.args[0] ?? "", 10);
        const target = (cmd.args[1] ?? "").toLowerCase();
        if (!Number.isFinite(rank) || rank < 1 || (target !== "dedi" && target !== "local")) {
          await cmd.reply(`Usage: ${t.chat.accent}/cpt <rank> <dedi|local>`);
          return;
        }
        splitTargetByLogin.set(cmd.login, { source: target, rank });
        await sdk.hud.renderPlayer(server, cmd.login, true);
        await cmd.reply(`${t.chat.success}Checkpoint split target set to ${target} #${rank}.`);
      },
    });
  },
});
