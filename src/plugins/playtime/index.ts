import { definePlugin, formatPlaytime, renderRankingCard } from "../../sdk/index.ts";

export const playtimePlugin = definePlugin({
  name: "playtime",
  setup(sdk) {
    sdk.hud.registerWidget({
      id: "podium_playtime",
      pageId: "inv_podium_playtime",
      title: "Top Playtime",
      phases: ["podium"],
      managedByHudStore: false,
      fixedLayout: { posX: 112, posY: 51, width: 46, height: 48 },
      render({ login, placement, theme }) {
        const topPlaytime = sdk.players.getTopPlaytime(7);
        return renderRankingCard({
          title: "TOP PLAYTIME",
          icon: "clock",
          accentColor: sdk.theme.withAlpha(theme.hex.info, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          emptyLabel: "No playtime recorded",
          rows: topPlaytime.map((p, idx) => ({
            rank: idx + 1,
            displayName: p.nickname,
            formattedValue: formatPlaytime(p.timePlayed),
            isCurrentPlayer: p.login === login,
          })),
          placement,
        });
      },
    });

    sdk.chat.register({
      name: "playtime",
      aliases: ["topplaytime"],
      summary: "Show top players by total server playtime",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        sdk.players.flushAllPlayTime(cmd.serverId);
        const top = sdk.players.getTopPlaytime(10);
        if (top.length === 0) {
          await cmd.reply(`${t.chat.muted}No playtime recorded yet.`);
          return;
        }
        const summary = top
          .map((p, idx) => `${t.chat.info}#${idx + 1} ${t.chat.text}${p.nickname}$z$s ${t.chat.muted}(${formatPlaytime(p.timePlayed)})`)
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.info}Top Playtime${t.chat.text}: ${summary}`);
      },
    });

    sdk.chat.register({
      name: "played",
      summary: "Show your total recorded playtime and wins",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        sdk.players.flushAllPlayTime(cmd.serverId);
        const profile = sdk.players.getByLogin(cmd.login);
        if (!profile) {
          await cmd.reply(`${t.chat.muted}No playtime recorded yet.`);
          return;
        }
        await cmd.reply(
          `Your stats: ${t.chat.info}${formatPlaytime(profile.timePlayed)} ${t.chat.muted}played | ${t.chat.recordDedi}${profile.wins} ${t.chat.muted}wins`
        );
      },
    });
  },
});
