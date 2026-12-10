import { definePlugin, type ServerHandle } from "../../sdk/index.ts";
import { createChatLogStore } from "./store.ts";
import { renderWaveFlash } from "./wave-flash.tsx";
import { renderChatLogWindow, type ChatLogRow } from "./window.tsx";

export { createChatLogStore } from "./store.ts";
export type { ChatLogStore, StoredChatLog } from "./store.ts";
export { renderWaveFlash } from "./wave-flash.tsx";
export { renderChatLogWindow } from "./window.tsx";

const PAGE_SIZE = 13;
const WAVE_PAGE_ID = "inv_wave_flash";
const WAVE_PLAYER_COOLDOWN_MS = 3000;
const WAVE_HIDE_DELAY_MS = 1700;
const WAVE_TOKEN_RE = /(?:^|\s)(\\o\/|\\o|o\/)(?=$|\s|[!?.])/i;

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
    const lastWaveAtByPlayer = new Map<string, number>();
    const waveHideTimerByServer = new Map<string, ReturnType<typeof setTimeout>>();
    let waveNonce = 0;

    const triggerWaveFlash = (server: ServerHandle, login: string, glyph: string): void => {
      const now = Date.now();
      const playerKey = `${server.id}:${login}`;
      const prevAt = lastWaveAtByPlayer.get(playerKey) ?? 0;
      if (now - prevAt < WAVE_PLAYER_COOLDOWN_MS) {
        return;
      }
      lastWaveAtByPlayer.set(playerKey, now);
      const existingTimer = waveHideTimerByServer.get(server.id);
      if (existingTimer) {
        clearTimeout(existingTimer);
        waveHideTimerByServer.delete(server.id);
      }
      waveNonce++;
      const xml = sdk.manialink.renderPage({
        id: WAVE_PAGE_ID,
        name: "WaveFlash",
        node: renderWaveFlash({ glyph, theme: sdk.getTheme(server.id), nonce: waveNonce }),
      });
      void server.sendManiaLinkAll(xml).catch((error) => {
        sdk.logger.debug("Wave flash send failed", { serverId: server.id, error: String(error) });
      });
      const timer = setTimeout(() => {
        waveHideTimerByServer.delete(server.id);
        void server.sendManiaLinkAll(sdk.manialink.renderHide(WAVE_PAGE_ID)).catch((error) => {
          sdk.logger.debug("Wave flash hide failed", { serverId: server.id, error: String(error) });
        });
      }, WAVE_HIDE_DELAY_MS);
      waveHideTimerByServer.set(server.id, timer);
    };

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
      const plain = sdk.chat.stripFormatting(text).trim();
      const waveMatch = WAVE_TOKEN_RE.exec(plain);
      if (waveMatch?.[1]) {
        triggerWaveFlash(server, login, waveMatch[1]);
      }
    });

    sdk.events.on("serverStop", ({ server }) => {
      const timer = waveHideTimerByServer.get(server.id);
      if (timer) {
        clearTimeout(timer);
        waveHideTimerByServer.delete(server.id);
      }
      const prefix = `${server.id}:`;
      for (const key of lastWaveAtByPlayer.keys()) {
        if (key.startsWith(prefix)) {
          lastWaveAtByPlayer.delete(key);
        }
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
