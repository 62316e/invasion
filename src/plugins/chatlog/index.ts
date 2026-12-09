import { definePlugin, formatClockNow, type ServerHandle } from "../../sdk/index.ts";
import { renderChatLogWindow, type ChatLogRow } from "./window.tsx";

export { renderChatLogWindow } from "./window.tsx";

const MAX_ENTRIES = 100;
const PAGE_SIZE = 13;

export const chatlogPlugin = definePlugin({
  name: "chatlog",
  setup(sdk) {
    const logByServer = new Map<string, ChatLogRow[]>();

    const getLog = (serverId: string): ChatLogRow[] => {
      let bucket = logByServer.get(serverId);
      if (!bucket) {
        bucket = [];
        logByServer.set(serverId, bucket);
      }
      return bucket;
    };

    const openWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const all = [...getLog(server.id)].reverse();
      const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;

      const node = renderChatLogWindow({
        title: `Chat Log (${all.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows: all.slice(start, start + PAGE_SIZE),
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
      const bucket = getLog(server.id);
      bucket.push({
        time: formatClockNow(),
        nickname: online.nickname,
        text,
      });
      if (bucket.length > MAX_ENTRIES) {
        bucket.splice(0, bucket.length - MAX_ENTRIES);
      }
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
  },
});
