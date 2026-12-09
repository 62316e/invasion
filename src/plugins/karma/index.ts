import { definePlugin } from "../../sdk/index.ts";
import { createMapRatingStore } from "./store.ts";
import { renderEndMapKarmaWidget, renderKarmaWidget } from "./widgets.tsx";

export { createMapRatingStore } from "./store.ts";
export { renderEndMapKarmaWidget, renderKarmaWidget } from "./widgets.tsx";

export const karmaPlugin = definePlugin({
  name: "karma",
  setup(sdk) {
    const mapRatings = createMapRatingStore(sdk.db);
    sdk.services.provide("karma", mapRatings);

    sdk.hud.registerDefaultLayout({
      widgetId: "karma",
      title: "Map Karma",
      posX: 112,
      posY: 68.5,
      width: 46,
      height: 15.8,
    });

    sdk.hud.registerWidget({
      id: "karma",
      pageId: "inv_widget_karma",
      title: "Map Karma",
      phases: ["race", "podium"],
      managedByHudStore: true,
      render({ runtime, login, placement }) {
        const map = runtime.snapshot().currentMap;
        if (!map) {
          return null;
        }
        const summary = mapRatings.getSummary(map.uid);
        const playerVote = mapRatings.getPlayerVote(map.uid, login);
        return renderKarmaWidget({
          positive: summary.positive,
          negative: summary.negative,
          total: summary.total,
          percentage: summary.percentage,
          playerVote,
          upvoteAction: "inv:karma:up",
          downvoteAction: "inv:karma:down",
          placement,
        });
      },
    });

    sdk.hud.registerWidget({
      id: "podium_karma",
      pageId: "inv_podium_karma",
      title: "Rate Map",
      phases: ["podium"],
      managedByHudStore: false,
      fixedLayout: { posX: -28, posY: 80, width: 56, height: 13.5 },
      render({ runtime, login, placement }) {
        const map = runtime.snapshot().currentMap;
        if (!map || mapRatings.getPlayerVote(map.uid, login) !== null) {
          return null;
        }
        return renderEndMapKarmaWidget({
          mapName: map.name,
          upvoteAction: "inv:karma:up",
          downvoteAction: "inv:karma:down",
          placement,
        });
      },
    });

    const castKarma = async (serverId: string, login: string, rating: 1 | -1, fromChat = false): Promise<void> => {
      const server = sdk.servers.get(serverId);
      const map = server?.snapshot().currentMap;
      if (!server || !map) return;
      const t = sdk.getTheme(serverId);
      const prevVote = mapRatings.getPlayerVote(map.uid, login);
      const badge = rating > 0 ? `${t.chat.success}++` : `${t.chat.error}--`;
      if (prevVote === rating) {
        if (fromChat) {
          await server.sendChatToLogin(login, `${t.chat.muted}You already rated this map ${badge}${t.chat.muted}.`);
        }
        return;
      }
      const summary = mapRatings.vote(map.uid, login, rating);
      const playerLabel = sdk.formatPlayer(serverId, login, t.chat.text);
      await server.sendChat(
        `${playerLabel} rated map ${badge} ${t.chat.muted}(${summary.percentage}% · ${summary.positive}+ / ${summary.negative}-)`
      );
      await sdk.hud.renderServer(server);
    };

    sdk.manialink.registerAction("inv:karma:up", async (actionCtx) => {
      await castKarma(actionCtx.serverId, actionCtx.login, 1);
    });

    sdk.manialink.registerAction("inv:karma:down", async (actionCtx) => {
      await castKarma(actionCtx.serverId, actionCtx.login, -1);
    });

    sdk.chat.register({
      name: "++",
      aliases: ["+++", "like"],
      summary: "Upvote the current map",
      async execute(cmd) {
        await castKarma(cmd.serverId, cmd.login, 1, true);
      },
    });

    sdk.chat.register({
      name: "--",
      aliases: ["---", "dislike"],
      summary: "Downvote the current map",
      async execute(cmd) {
        await castKarma(cmd.serverId, cmd.login, -1, true);
      },
    });

    sdk.chat.register({
      name: "karma",
      summary: "Show karma rating for the current map",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const server = sdk.servers.get(cmd.serverId);
        const map = server?.snapshot().currentMap;
        if (!map) {
          await cmd.reply(`${t.chat.warning}No active map.`);
          return;
        }
        const summary = mapRatings.getSummary(map.uid);
        await cmd.reply(
          `Map Karma: ${t.chat.success}${summary.percentage}% ${t.chat.muted}(${summary.positive}+ / ${summary.negative}-, ${summary.total} votes)`
        );
      },
    });
  },
});
