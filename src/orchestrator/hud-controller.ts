import type {
  HudStore,
  Logger,
  ManiaLinkEngine,
  ManiaLinkNode,
  ManiaLinkPageSpec,
  PlayerStore,
  PluginWidgetDescriptor,
  SettingsStore,
  ThemeProvider,
  WidgetDefaultLayout,
  WidgetPlacement,
} from "../contracts/index.ts";
import type { ServerHandle } from "../sdk/index.ts";
import { resolveServerTheme } from "./formatting.ts";

export interface HudControllerDeps {
  readonly hud: HudStore;
  readonly manialink: ManiaLinkEngine;
  readonly players: PlayerStore;
  readonly settings: SettingsStore;
  readonly theme: ThemeProvider;
  readonly logger: Logger;
  readonly getAssetsBaseUrl?: () => string | undefined;
}

export interface HudController {
  readonly store: HudStore;
  registerWidget(descriptor: PluginWidgetDescriptor<ServerHandle>): void;
  registerDefaultLayout(layout: WidgetDefaultLayout): void;
  listWidgets(): readonly PluginWidgetDescriptor<ServerHandle>[];
  renderPlayerHud(server: ServerHandle, login: string, force?: boolean): Promise<void>;
  renderServerHud(server: ServerHandle, force?: boolean): Promise<void>;
  hideServerHud(server: ServerHandle): Promise<void>;
  openWindow(server: ServerHandle, login: string, name: string, node: ManiaLinkNode): Promise<void>;
  closeWindow(server: ServerHandle, login: string): Promise<void>;
  getAssetsBaseUrl(): string | undefined;
}

const DEFAULT_GAME_MODE = "default";
const WINDOW_PAGE_ID = "inv_window";

export function createHudController(deps: HudControllerDeps): HudController {
  const { hud, manialink, players, settings, theme, logger, getAssetsBaseUrl } = deps;
  const registry = new Map<string, PluginWidgetDescriptor<ServerHandle>>();

  const renderPlayerHud = async (server: ServerHandle, login: string, force = false): Promise<void> => {
    const snap = server.snapshot();
    if (snap.state !== "connected") {
      return;
    }

    const moveMode = hud.isMoveMode(server.id, login);
    const resolvedTheme = resolveServerTheme(settings, theme, server.id);
    const assetsBaseUrl = getAssetsBaseUrl?.();
    const pagesToSend: ManiaLinkPageSpec[] = [];
    const hideXmls: string[] = [];

    for (const descriptor of registry.values()) {
      const isActivePhase = descriptor.phases.includes(snap.phase);
      let placement: WidgetPlacement | null = null;
      const zIndex = descriptor.layer === "scorestable" ? 20 : undefined;

      if (descriptor.managedByHudStore) {
        const layout = hud.getLayout(login, DEFAULT_GAME_MODE, descriptor.id);
        if (layout && layout.visible && isActivePhase) {
          placement = {
            posX: layout.posX,
            posY: layout.posY,
            zIndex,
            width: layout.width,
            height: layout.height,
            moveMode,
            savePositionAction: `inv:hud:save:${descriptor.id}`,
            theme: resolvedTheme,
            assetsBaseUrl,
          };
        }
      } else if (isActivePhase && descriptor.fixedLayout) {
        placement = {
          posX: descriptor.fixedLayout.posX,
          posY: descriptor.fixedLayout.posY,
          zIndex,
          width: descriptor.fixedLayout.width,
          height: descriptor.fixedLayout.height,
          moveMode: false,
          savePositionAction: `inv:hud:save:${descriptor.id}`,
          theme: resolvedTheme,
          assetsBaseUrl,
        };
      }

      const node = placement
        ? descriptor.render({
            runtime: server,
            login,
            placement,
            theme: resolvedTheme,
            assetsBaseUrl,
          })
        : null;

      if (!node) {
        const hideXml = manialink.renderHide(descriptor.pageId);
        if (force || manialink.shouldSend(server.id, login, descriptor.pageId, hideXml)) {
          hideXmls.push(hideXml);
        }
        continue;
      }

      const spec: ManiaLinkPageSpec = {
        id: descriptor.pageId,
        name: descriptor.title,
        layer: descriptor.layer,
        node,
      };
      const xml = manialink.renderPage(spec);
      if (force || manialink.shouldSend(server.id, login, descriptor.pageId, xml)) {
        pagesToSend.push(spec);
      }
    }

    if (pagesToSend.length > 0) {
      await server.sendManiaLinkToLogin(login, manialink.renderBatch(pagesToSend));
    }
    if (hideXmls.length > 0) {
      const hidePayload =
        hideXmls.length === 1 && hideXmls[0] ? hideXmls[0] : `<manialinks>${hideXmls.join("")}</manialinks>`;
      await server.sendManiaLinkToLogin(login, hidePayload);
    }
  };

  const renderServerHud = async (server: ServerHandle, force = false): Promise<void> => {
    const online = players.getOnline(server.id);
    for (const player of online) {
      try {
        await renderPlayerHud(server, player.login, force);
      } catch (error) {
        manialink.clearCache(server.id, player.login);
        logger.error("Failed to render HUD for player", {
          serverId: server.id,
          login: player.login,
          error: String(error),
        });
      }
    }
  };

  const hideServerHud = async (server: ServerHandle): Promise<void> => {
    manialink.clearCache(server.id);
    await server.hideAllManiaLinks();
  };

  const openWindow = async (server: ServerHandle, login: string, name: string, node: ManiaLinkNode): Promise<void> => {
    const xml = manialink.renderPage({ id: WINDOW_PAGE_ID, name, node });
    await server.sendManiaLinkToLogin(login, xml);
  };

  const closeWindow = async (server: ServerHandle, login: string): Promise<void> => {
    await server.sendManiaLinkToLogin(login, manialink.renderHide(WINDOW_PAGE_ID));
  };

  return {
    store: hud,
    registerWidget(descriptor) {
      registry.set(descriptor.id, descriptor);
    },
    registerDefaultLayout(layout) {
      hud.registerDefault(layout);
    },
    listWidgets() {
      return [...registry.values()];
    },
    renderPlayerHud,
    renderServerHud,
    hideServerHud,
    openWindow,
    closeWindow,
    getAssetsBaseUrl: () => getAssetsBaseUrl?.(),
  };
}
