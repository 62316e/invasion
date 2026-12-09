import { definePlugin, type ServerHandle } from "../../sdk/index.ts";
import { createChatLogStore } from "./store.ts";
import { renderChatLogWindow, type ChatLogRow } from "./window.tsx";

export { createChatLogStore } from "./store.ts";
export type { ChatLogStore, StoredChatLog } from "./store.ts";
export { renderChatLogWindow } from "./window.tsx";

const PAGE_SIZE = 13;

function formatUnixClock(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export const chatlogPlugin = definePlugin({
  name: "chatlog",
  setup(sdk) {
    const store = createChatLogStore(sdk.db);
    sdk.services.provide("chatlog", store);

    const openWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const stored = store.listRecent(server.id, 150);
      const rows: ChatLogRow[] = stored.map((entry) => ({
        time: formatUnixClock(entry.createdAt),
        nickname: entry.nickname,
        text: entry.message,
      }));
      const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;

      const node = renderChatLogWindow({
        title: `Chat Log (${rows.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows: rows.slice(start, start + PAGE_SIZE),
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:chatlog:page:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:chatlog:page:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "ChatLogWindow", node);
    };

    sdk.events.on("rawCallback", ({ server, method, params }) => {
      if (method !== "ManiaPlanet.PlayerChat") {
        return;
      }
      const login = typeof params[1] === "string" ? params[1] : "";
      const text = typeof params[2] === "string" ? params[2].trim() : "";
      if (!login || !text || text.startsWith("/")) {
        return;
      }
      const online = sdk.players.getOnlinePlayer(server.id, login);
      if (!online) {
        return;
      }
      store.append({
        serverId: server.id,
        playerLogin: login,
        nickname: online.nickname,
        message: text,
      });
    });

    sdk.manialink.registerActionPrefix("inv:chatlog:page:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:chatlog:page:".length), 10) || 1;
      await openWindow(server, actionCtx.login, page);
    });

    sdk.chat.register({
      name: "chatlog",
      aliases: ["clog"],
      summary: "Open recent public chat history window",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        await openWindow(server, cmd.login, 1);
      },
    });

    sdk.chat.register({
      name: "shrug",
      summary: "Print ¯\\_(ツ)_/¯ to the chat",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const extra = cmd.args.join(" ").trim();
        const shrug = extra ? `${extra} ¯\\_(ツ)_/¯` : "¯\\_(ツ)_/¯";
        await cmd.broadcast(`${sdk.formatPlayer(cmd.serverId, cmd.login, t.chat.text)} ${shrug}`);
        const online = sdk.players.getOnlinePlayer(cmd.serverId, cmd.login);
        if (online) {
          store.append({
            serverId: cmd.serverId,
            playerLogin: cmd.login,
            nickname: online.nickname,
            message: shrug,
          });
        }
      },
    });
  },
});
