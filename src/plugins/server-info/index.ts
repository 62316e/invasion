import type { CommandHelpInfo } from "../../contracts/index.ts";
import { definePlugin, formatClockNow, formatPlaytime, type MapStore, type ServerHandle } from "../../sdk/index.ts";
import { renderHelpWindow, type HelpFilterTab } from "./help-window.tsx";
import { renderServerInfoWidget } from "./widget.tsx";

export { renderHelpWindow } from "./help-window.tsx";
export { renderServerInfoWidget } from "./widget.tsx";

const HELP_PAGE_SIZE = 11;

export const serverInfoPlugin = definePlugin({
  name: "server-info",
  setup(sdk) {
    const lastPmFrom = new Map<string, string>();
    const helpViewState = new Map<string, { tab: HelpFilterTab; page: number }>();

    const formatHelpReply = (serverId: string, help: CommandHelpInfo): string => {
      const t = sdk.getTheme(serverId);
      const color = help.isAdmin ? t.chat.warning : t.chat.accent;
      const aliases = help.aliases.length > 0 ? ` ${t.chat.muted}(aliases: ${help.aliases.join(", ")})` : "";
      const params = help.usage
        ? `${t.chat.muted}| Usage: ${t.chat.info}${help.usage}`
        : `${t.chat.muted}| No parameters.`;
      return `${color}${help.displayName}${aliases} ${t.chat.muted}— ${t.chat.text}${help.summary} ${params}`;
    };

    sdk.chat.setHelpHandler(async (help, ctx) => {
      await ctx.reply(formatHelpReply(ctx.serverId, help));
    });

    const openHelpWindow = async (
      server: ServerHandle,
      login: string,
      tab?: HelpFilterTab,
      page?: number
    ): Promise<void> => {
      const stateKey = `${server.id}:${login}`;
      const prev = helpViewState.get(stateKey);
      const activeTab: HelpFilterTab = tab ?? prev?.tab ?? "all";
      const requestedPage = page ?? prev?.page ?? 1;
      const all = sdk.chat.listHelp();
      const filtered =
        activeTab === "player"
          ? all.filter((item) => !item.isAdmin)
          : activeTab === "admin"
            ? all.filter((item) => item.isAdmin)
            : [...all];
      filtered.sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) {
          return a.isAdmin ? 1 : -1;
        }
        return a.name.localeCompare(b.name);
      });
      const totalPages = Math.max(1, Math.ceil(filtered.length / HELP_PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, requestedPage));
      helpViewState.set(stateKey, { tab: activeTab, page: currentPage });
      const start = (currentPage - 1) * HELP_PAGE_SIZE;

      const node = renderHelpWindow({
        title: `COMMANDS HELP (${filtered.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows: filtered.slice(start, start + HELP_PAGE_SIZE),
        activeTab,
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        tabActionPrefix: "inv:help:tab:",
        prevAction: currentPage > 1 ? `inv:help:page:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:help:page:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "HelpWindow", node);
    };

    sdk.manialink.registerActionPrefix("inv:help:tab:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const rawTab = actionCtx.action.slice("inv:help:tab:".length);
      const nextTab: HelpFilterTab = rawTab === "player" || rawTab === "admin" ? rawTab : "all";
      const prev = helpViewState.get(`${server.id}:${actionCtx.login}`);
      if (prev && prev.tab === nextTab && prev.page === 1) {
        return;
      }
      await openHelpWindow(server, actionCtx.login, nextTab, 1);
    });

    sdk.manialink.registerActionPrefix("inv:help:page:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:help:page:".length), 10) || 1;
      const prev = helpViewState.get(`${server.id}:${actionCtx.login}`);
      if (prev && prev.page === page) {
        return;
      }
      await openHelpWindow(server, actionCtx.login, prev?.tab ?? "all", page);
    });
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
      summary: "Open commands help window or show usage for a specific command",
      usage: "/help [command]",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        if (cmd.args.length > 0) {
          const query = cmd.args.join(" ").trim();
          const found = sdk.chat.lookupHelp(query);
          if (!found) {
            await cmd.reply(
              `${t.chat.warning}Unknown command "${query}". ${t.chat.muted}Type /help to browse all commands.`
            );
            return;
          }
          await cmd.reply(formatHelpReply(cmd.serverId, found));
          return;
        }
        await openHelpWindow(server, cmd.login, "all", 1);
      },
    });

    sdk.chat.register({
      name: "players",
      summary: "Show online players on this server",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const online = sdk.players.getOnline(cmd.serverId);
        const list = online.map((p) => `${t.chat.text}${p.nickname}$z$s${t.chat.text}`).join(`${t.chat.muted}, `);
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
        lastPmFrom.set(`${cmd.serverId}:${target.login}`, cmd.login);
        await server.sendChatToLogin(target.login, `${t.chat.info}[PM from ${senderTag}${t.chat.info}] ${t.chat.text}${message}`);
        await cmd.reply(`${t.chat.muted}[PM to ${targetTag}${t.chat.muted}] ${t.chat.text}${message}`);
      },
    });

    sdk.chat.register({
      name: "r",
      aliases: ["reply"],
      summary: "Reply to the last player who sent you a PM (/r <message>)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const message = cmd.args.join(" ").trim();
        if (!message) {
          await cmd.reply(`Usage: ${t.chat.accent}/r <message>`);
          return;
        }
        const prevSender = lastPmFrom.get(`${cmd.serverId}:${cmd.login}`);
        if (!prevSender) {
          await cmd.reply(`${t.chat.muted}Nobody has sent you a PM yet.`);
          return;
        }
        const target = sdk.players.getOnlinePlayer(cmd.serverId, prevSender);
        if (!target) {
          await cmd.reply(`${t.chat.warning}${prevSender} is no longer online.`);
          return;
        }
        lastPmFrom.set(`${cmd.serverId}:${target.login}`, cmd.login);
        const senderTag = sdk.formatPlayer(cmd.serverId, cmd.login, t.chat.text);
        const targetTag = sdk.formatPlayer(cmd.serverId, target.login, t.chat.text);
        await server.sendChatToLogin(target.login, `${t.chat.info}[PM from ${senderTag}${t.chat.info}] ${t.chat.text}${message}`);
        await cmd.reply(`${t.chat.muted}[PM to ${targetTag}${t.chat.muted}] ${t.chat.text}${message}`);
      },
    });

    sdk.chat.register({
      name: "server",
      summary: "Show detailed info about this server",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const snap = server.snapshot();
        const maps = sdk.services.get<MapStore>("maps");
        const poolCount = maps?.getServerPool(cmd.serverId).length ?? 0;
        await cmd.reply(
          `${t.chat.primary}${snap.serverName} ${t.chat.muted}[${snap.titleId || "MP4"}] | Players: ${t.chat.text}${snap.onlineCount}/${snap.maxPlayers}${t.chat.muted} | Maps: ${t.chat.text}${poolCount}${t.chat.muted} | Invasion v${sdk.version}`
        );
      },
    });

    sdk.chat.register({
      name: "serverlogin",
      summary: "Show the dedicated server's ManiaPlanet login",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        await cmd.reply(`Server login: ${t.chat.accent}${server.snapshot().serverLogin}`);
      },
    });

    sdk.chat.register({
      name: "laston",
      summary: "Show when a player was last seen (/laston [login])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const query = (cmd.args[0] ?? cmd.login).trim();
        const found = sdk.players.getByLogin(query) ?? sdk.players.searchByQuery(query, 1)[0] ?? null;
        if (!found) {
          await cmd.reply(`${t.chat.warning}Player "${query}" not found in database.`);
          return;
        }
        const online = sdk.players.getOnlinePlayer(cmd.serverId, found.login);
        const when = online ? `${t.chat.success}ONLINE NOW` : new Date(found.updatedAt * 1000).toISOString().slice(0, 16).replace("T", " ");
        await cmd.reply(
          `${t.chat.text}${found.nickname}$z$s ${t.chat.muted}(${found.login}) — Last seen: ${t.chat.text}${when} ${t.chat.muted}| Playtime: ${formatPlaytime(found.timePlayed)} | Wins: ${found.wins}`
        );
      },
    });

    sdk.chat.register({
      name: "wins",
      summary: "Show top match winners on this server",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const top = sdk.players.getTopWinners(10);
        if (top.length === 0) {
          await cmd.reply(`${t.chat.muted}No match wins recorded yet.`);
          return;
        }
        const list = top
          .map((p, idx) => `${t.chat.recordDedi}#${idx + 1} ${t.chat.text}${p.nickname}$z$s ${t.chat.muted}(${p.wins}w)`)
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.recordDedi}Top Winners${t.chat.text}: ${list}`);
      },
    });
  },
});
