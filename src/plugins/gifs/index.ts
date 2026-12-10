import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { definePlugin, type ServerHandle } from "../../sdk/index.ts";
import { searchGiphyGifs, type GiphyGifItem } from "./giphy.ts";
import { renderGifOverlay } from "./overlay.tsx";
import { buildGifSpriteSheet, ensurePreviewPng } from "./sprite.ts";
import { renderGifPickerWindow, type GifPickerTile } from "./window.tsx";

export { searchGiphyGifs } from "./giphy.ts";
export { renderGifOverlay } from "./overlay.tsx";
export { renderGifPickerWindow } from "./window.tsx";

const GIF_OVERLAY_PAGE_ID = "inv_gif_overlay";
const SAFE_FILE_RE = /^[ps]4_[a-f0-9]{16}\.png$/;

interface PickerState {
  query: string;
  page: number;
  hasNext: boolean;
  items: GiphyGifItem[];
}

export const gifsPlugin = definePlugin({
  name: "gifs",
  setup(sdk) {
    const cacheDir = resolve("data", "gifs");
    mkdirSync(cacheDir, { recursive: true });

    const pickerByServerLogin = new Map<string, PickerState>();
    const lastPlayAtByServer = new Map<string, number>();
    const hideTimerByServer = new Map<string, ReturnType<typeof setTimeout>>();
    let overlayNonce = 0;

    const getApiKey = (): string => {
      return (sdk.gifConfig?.apiKey || process.env.GIPHY_API_KEY || process.env.GIPHY || "").trim();
    };

    const getCooldownMs = (): number => {
      const sec = sdk.gifConfig?.cooldownSec ?? 12;
      return Math.max(0, Math.floor(sec * 1000));
    };

    const getGifsBaseUrl = (serverId: string): string | null => {
      const assetsBase = sdk.hud.getAssetsBaseUrl(serverId);
      if (!assetsBase) {
        return null;
      }
      return `${assetsBase.replace(/\/assets\/?$/, "")}/gifs`;
    };

    const isPlayerMuted = (serverId: string, login: string): boolean => {
      return sdk.settings.get<boolean>(serverId, "gif_mute", login.toLowerCase(), false);
    };

    const setPlayerMuted = (serverId: string, login: string, muted: boolean): void => {
      sdk.settings.set(serverId, "gif_mute", login.toLowerCase(), muted);
    };

    sdk.registerHttpRoute("/gifs", (_req, url) => {
      if (!url.pathname.startsWith("/gifs/")) {
        return null;
      }
      const fileName = url.pathname.slice("/gifs/".length);
      if (!SAFE_FILE_RE.test(fileName)) {
        return new Response("Not Found", { status: 404 });
      }
      const fullPath = join(cacheDir, fileName);
      if (!existsSync(fullPath)) {
        return new Response("Not Found", { status: 404 });
      }
      const bytes = readFileSync(fullPath);
      return new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(bytes.byteLength),
          "Cache-Control": "public, max-age=3600",
        },
      });
    });

    const openPicker = async (
      server: ServerHandle,
      login: string,
      query: string,
      page: number
    ): Promise<void> => {
      const t = sdk.getTheme(server.id);
      const apiKey = getApiKey();
      const gifsBase = getGifsBaseUrl(server.id);
      if (!apiKey) {
        await server.sendChatToLogin(
          login,
          `${t.chat.error}GIF search is not configured yet (set gif.apiKey in servers.json).`
        );
        return;
      }
      if (!gifsBase) {
        await server.sendChatToLogin(
          login,
          `${t.chat.error}GIF display requires statusHttp.publicUrl to be configured.`
        );
        return;
      }

      const result = await searchGiphyGifs({
        apiKey,
        query,
        page,
        perPage: 6,
      });

      if (!result.ok) {
        await server.sendChatToLogin(login, `${t.chat.error}${result.error ?? "GIPHY search failed."}`);
        return;
      }

      const items = [...result.items].slice(0, 6);
      const stateKey = `${server.id}:${login}`;
      pickerByServerLogin.set(stateKey, {
        query,
        page,
        hasNext: result.hasNext,
        items,
      });

      const prepared = await Promise.all(
        items.map(async (item, idx): Promise<GifPickerTile | null> => {
          const preview = await ensurePreviewPng(cacheDir, item.previewUrl);
          if (!preview.ok || !preview.fileName) {
            sdk.logger.warn("GIF preview conversion failed", {
              serverId: server.id,
              id: item.id,
              error: preview.error,
            });
            return null;
          }
          return {
            index: idx,
            title: item.title.slice(0, 28),
            previewUrl: `${gifsBase}/${preview.fileName}`,
            selectAction: `inv:gif:pick:${idx}`,
          };
        })
      );

      const tiles = prepared.filter((tile): tile is GifPickerTile => tile !== null);
      const node = renderGifPickerWindow({
        query,
        page,
        hasNext: result.hasNext,
        muted: isPlayerMuted(server.id, login),
        tiles,
        statusMessage:
          items.length === 0
            ? `${t.chat.muted}No GIFs found for "${query}".`
            : tiles.length === 0
              ? `${t.chat.error}Failed to build GIF thumbnails (is ffmpeg installed?).`
              : undefined,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(server.id),
        searchAction: "inv:gif:search",
        trendingAction: "inv:gif:trending",
        prevAction: page > 1 ? `inv:gif:page:${page - 1}` : undefined,
        nextAction: result.hasNext ? `inv:gif:page:${page + 1}` : undefined,
        toggleMuteAction: "inv:gif:mute",
        closeAction: "inv:win:close",
      });

      await sdk.hud.openWindow(server, login, "GifPickerWindow", node);
    };

    const playSelectedGif = async (server: ServerHandle, login: string, index: number): Promise<void> => {
      const t = sdk.getTheme(server.id);
      const stateKey = `${server.id}:${login}`;
      const state = pickerByServerLogin.get(stateKey);
      const item = state?.items[index];
      if (!state || !item) {
        await server.sendChatToLogin(login, `${t.chat.warning}GIF selection expired. Run /gif again.`);
        return;
      }

      const cooldownMs = getCooldownMs();
      const now = Date.now();
      const lastAt = lastPlayAtByServer.get(server.id) ?? 0;
      if (cooldownMs > 0 && now - lastAt < cooldownMs) {
        const remainSec = Math.ceil((cooldownMs - (now - lastAt)) / 1000);
        await server.sendChatToLogin(login, `${t.chat.warning}GIF cooldown: wait ${remainSec}s.`);
        return;
      }

      const gifsBase = getGifsBaseUrl(server.id);
      if (!gifsBase) {
        await server.sendChatToLogin(login, `${t.chat.error}GIF public URL is unavailable.`);
        return;
      }

      await sdk.hud.closeWindow(server, login);
      await server.sendChatToLogin(login, `${t.chat.info}Preparing GIF sprite...`);

      const built = await buildGifSpriteSheet(cacheDir, item.mediaUrl);
      if (!built.ok || !built.fileName) {
        await server.sendChatToLogin(login, `${t.chat.error}${built.error ?? "Failed to convert GIF."}`);
        return;
      }

      lastPlayAtByServer.set(server.id, Date.now());
      const existingTimer = hideTimerByServer.get(server.id);
      if (existingTimer) {
        clearTimeout(existingTimer);
        hideTimerByServer.delete(server.id);
      }

      overlayNonce++;
      const sheetUrl = `${gifsBase}/${built.fileName}`;
      const senderLabel = sdk.formatPlayer(server.id, login, t.chat.text);
      const xml = sdk.manialink.renderPage({
        id: GIF_OVERLAY_PAGE_ID,
        name: "GifOverlay",
        node: renderGifOverlay({
          sheetUrl,
          senderLabel,
          queryLabel: state.query || item.title.slice(0, 20),
          theme: t,
          nonce: overlayNonce,
        }),
      });

      const online = sdk.players.getOnline(server.id);
      const anyMuted = online.some((p) => isPlayerMuted(server.id, p.login));
      const targetLogins = online.filter((p) => !isPlayerMuted(server.id, p.login)).map((p) => p.login);

      if (!anyMuted) {
        try {
          await server.sendManiaLinkAll(xml);
        } catch (error) {
          sdk.logger.warn("GIF overlay broadcast failed", {
            serverId: server.id,
            error: String(error),
          });
        }
      } else if (targetLogins.length > 0) {
        try {
          await server.sendManiaLinkToLogin(targetLogins.join(","), xml);
        } catch (error) {
          sdk.logger.warn("GIF overlay targeted send failed", {
            serverId: server.id,
            recipients: targetLogins.length,
            error: String(error),
          });
        }
      }

      sdk.logger.info("Played GIF overlay", {
        serverId: server.id,
        sender: login,
        fileName: built.fileName,
        broadcast: !anyMuted,
        recipients: targetLogins,
      });

      const hideXml = sdk.manialink.renderHide(GIF_OVERLAY_PAGE_ID);
      const timer = setTimeout(() => {
        hideTimerByServer.delete(server.id);
        const hideTask = !anyMuted
          ? server.sendManiaLinkAll(hideXml)
          : targetLogins.length > 0
            ? server.sendManiaLinkToLogin(targetLogins.join(","), hideXml)
            : Promise.resolve();
        void hideTask.catch((error) => {
          sdk.logger.debug("GIF overlay hide failed", { serverId: server.id, error: String(error) });
        });
      }, 5500);
      hideTimerByServer.set(server.id, timer);
    };

    const runDetached = (server: ServerHandle, login: string, task: () => Promise<void>): void => {
      void task().catch(async (error) => {
        const reason = error instanceof Error ? error.message : String(error);
        sdk.logger.error("GIF async task failed", { serverId: server.id, login, error: reason });
        const t = sdk.getTheme(server.id);
        try {
          await server.sendChatToLogin(login, `${t.chat.error}GIF error: ${reason}`);
        } catch (replyErr) {
          sdk.logger.debug("GIF error chat notify failed", { serverId: server.id, login, error: String(replyErr) });
        }
      });
    };

    sdk.manialink.registerAction("inv:gif:search", (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const query = (actionCtx.entries.gif_query ?? "").trim();
      runDetached(server, actionCtx.login, () => openPicker(server, actionCtx.login, query, 1));
    });

    sdk.manialink.registerAction("inv:gif:trending", (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      runDetached(server, actionCtx.login, () => openPicker(server, actionCtx.login, "", 1));
    });

    sdk.manialink.registerAction("inv:gif:mute", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const nextMuted = !isPlayerMuted(server.id, actionCtx.login);
      setPlayerMuted(server.id, actionCtx.login, nextMuted);
      const t = sdk.getTheme(server.id);
      await server.sendChatToLogin(
        actionCtx.login,
        nextMuted ? `${t.chat.info}GIFs muted for you.` : `${t.chat.success}GIFs enabled for you.`
      );
      const st = pickerByServerLogin.get(`${server.id}:${actionCtx.login}`);
      runDetached(server, actionCtx.login, () => openPicker(server, actionCtx.login, st?.query ?? "", st?.page ?? 1));
    });

    sdk.manialink.registerActionPrefix("inv:gif:page:", (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:gif:page:".length), 10) || 1;
      const st = pickerByServerLogin.get(`${server.id}:${actionCtx.login}`);
      runDetached(server, actionCtx.login, () => openPicker(server, actionCtx.login, st?.query ?? "", page));
    });

    sdk.manialink.registerActionPrefix("inv:gif:pick:", (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const idx = Number.parseInt(actionCtx.action.slice("inv:gif:pick:".length), 10);
      if (!Number.isFinite(idx) || idx < 0) return;
      runDetached(server, actionCtx.login, () => playSelectedGif(server, actionCtx.login, idx));
    });

    sdk.events.on("serverStop", ({ server }) => {
      const timer = hideTimerByServer.get(server.id);
      if (timer) {
        clearTimeout(timer);
        hideTimerByServer.delete(server.id);
      }
      lastPlayAtByServer.delete(server.id);
    });

    sdk.chat.register({
      name: "gif",
      aliases: ["giphy"],
      summary: "Open GIF picker window or mute/unmute GIF overlays",
      usage: "/gif [query|off|on]",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const query = cmd.args.join(" ").trim();
        const lower = query.toLowerCase();
        if (lower === "off" || lower === "mute") {
          setPlayerMuted(cmd.serverId, cmd.login, true);
          await cmd.reply(`${t.chat.info}GIF overlays muted for you (use /gif on to re-enable).`);
          return;
        }
        if (lower === "on" || lower === "unmute") {
          setPlayerMuted(cmd.serverId, cmd.login, false);
          await cmd.reply(`${t.chat.success}GIF overlays enabled for you.`);
          return;
        }
        await cmd.reply(`${t.chat.info}Loading GIF picker${query ? ` for "${query}"` : " (trending)"}...`);
        runDetached(server, cmd.login, () => openPicker(server, cmd.login, query, 1));
      },
    });
  },
});
