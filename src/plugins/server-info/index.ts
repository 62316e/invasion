import { definePlugin, formatClockNow } from "../../sdk/index.ts";
import { renderServerInfoWidget } from "./widget.tsx";

export { renderServerInfoWidget } from "./widget.tsx";

export const serverInfoPlugin = definePlugin({
  name: "server-info",
  setup(sdk) {
    sdk.hud.registerDefaultLayout({
      widgetId: "server_info",
      title: "Server Info",
      posX: -158,
      posY: 88,
      width: 46,
      height: 11.5,
    });

    sdk.hud.registerWidget({
      id: "server_info",
      pageId: "inv_widget_server_info",
      title: "Server Info",
      phases: ["race", "podium"],
      managedByHudStore: true,
      render({ runtime, placement }) {
        const snap = runtime.snapshot();
        return renderServerInfoWidget({
          serverName: snap.serverName,
          playerCount: Math.max(0, snap.onlineCount - snap.spectatorCount),
          maxPlayers: snap.maxPlayers,
          spectatorCount: snap.spectatorCount,
          maxSpectators: snap.maxSpectators,
          initialClock: formatClockNow(),
          placement,
        });
      },
    });

    sdk.chat.register({
      name: "ping",
      summary: "Check if Invasion controller is responsive",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        await cmd.reply(`${t.chat.success}pong ${t.chat.muted}(${cmd.serverId})`);
      },
    });

    sdk.chat.register({
      name: "help",
      aliases: ["commands"],
      summary: "List available chat commands",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const names = sdk.chat
          .list()
          .map((c) => `${t.chat.accent}/${c.name}`)
          .join(`${t.chat.muted}, `);
        await cmd.reply(`Commands: ${names}`);
      },
    });

    sdk.chat.register({
      name: "players",
      summary: "Show online players on this server",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const online = sdk.players.getOnline(cmd.serverId);
        const list = online.map((p) => `$fff${p.nickname}$z$s${t.chat.text}`).join(`${t.chat.muted}, `);
        await cmd.reply(`Online (${t.chat.accent}${online.length}${t.chat.text}): ${list || `${t.chat.muted}none`}`);
      },
    });

    sdk.chat.register({
      name: "servers",
      summary: "Show all servers managed by this controller",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const list = sdk.servers.list();
        const summary = list
          .map((srv) => {
            const snap = srv.snapshot();
            return `${t.chat.accent}${snap.id}${t.chat.muted}[${snap.state}:${snap.onlineCount}]`;
          })
          .join(`${t.chat.muted}, `);
        await cmd.reply(`Servers (${t.chat.accent}${list.length}${t.chat.text}): ${summary}`);
      },
    });

    sdk.chat.register({
      name: "pm",
      aliases: ["msg", "w"],
      summary: "Send a private message (/pm <login> <message>)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const targetQuery = (cmd.args[0] ?? "").trim();
        const message = cmd.args.slice(1).join(" ").trim();
        if (!targetQuery || !message) {
          await cmd.reply(`Usage: ${t.chat.accent}/pm <login> <message>`);
          return;
        }
        const online = sdk.players.getOnline(cmd.serverId);
        const needle = targetQuery.toLowerCase();
        const target =
          online.find((p) => p.login.toLowerCase() === needle) ??
          online.find((p) => p.login.toLowerCase().includes(needle));
        if (!target) {
          await cmd.reply(`${t.chat.warning}Player "${targetQuery}" is not online.`);
          return;
        }
        const senderTag = sdk.formatPlayer(cmd.serverId, cmd.login, t.chat.text);
        const targetTag = sdk.formatPlayer(cmd.serverId, target.login, t.chat.text);
        await server.sendChatToLogin(target.login, `${t.chat.info}[PM from ${senderTag}${t.chat.info}] ${t.chat.text}${message}`);
        await cmd.reply(`${t.chat.muted}[PM to ${targetTag}${t.chat.muted}] ${t.chat.text}${message}`);
      },
    });
  },
});
