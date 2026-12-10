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
  readonly getAssetsBaseUrl?: (serverId?: string) => string | undefined;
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
  getAssetsBaseUrl(serverId?: string): string | undefined;
}

const DEFAULT_GAME_MODE = "default";
const WINDOW_PAGE_ID = "inv_window";
const SPLITS_WIDGET_ID = "splits";
const SPLITS_PAGE_ID = "inv_widget_splits";

const buildModalAnimScript = (animateEntrance: boolean): string => {
  const entranceBlock = animateEntrance
    ? `
  declare CMlFrame ModalRoot <=> (Page.GetFirstChild("inv_modal_root") as CMlFrame);
  if (ModalRoot != Null) {
    ModalRoot.RelativePosition_V3 = <0., -2.5>;
    ModalRoot.RelativeScale = 0.96;
    AnimMgr.Add(ModalRoot, "<frame pos='0 0' scale='1.' />", 160, CAnimManager::EAnimManagerEasing::CubicOut);
  }`
    : "";
  return `
main() {${entranceBlock}
  declare CMlFrame GlowClip <=> (Page.GetFirstChild("inv_glow_clip") as CMlFrame);
  declare CMlQuad Glow <=> (Page.GetFirstChild("inv_glow") as CMlQuad);
  declare Real GlowOp = 0.;
  while (True) {
    yield;
    if (GlowClip != Null && Glow != Null) {
      declare Real W = GlowClip.ClipWindowSize.X;
      declare Real H = GlowClip.ClipWindowSize.Y;
      if (W <= 0.) W = GlowClip.Size.X;
      if (H <= 0.) H = GlowClip.Size.Y;
      declare Real RelX = MouseX - GlowClip.AbsolutePosition_V3.X;
      declare Real RelY = MouseY - GlowClip.AbsolutePosition_V3.Y;
      declare Boolean Inside = W > 0. && H > 0. && RelX >= -2. && RelX <= W + 2. && RelY <= 2. && RelY >= -(H + 2.);
      if (Inside) {
        declare Real TargetX = RelX;
        if (TargetX < 2.) TargetX = 2.;
        if (TargetX > W - 2.) TargetX = W - 2.;
        declare Real TargetY = RelY;
        if (TargetY > -2.) TargetY = -2.;
        if (TargetY < -(H - 2.)) TargetY = -(H - 2.);
        declare Vec2 Cur = Glow.RelativePosition_V3;
        Glow.RelativePosition_V3 = <Cur.X + (TargetX - Cur.X) * 0.25, Cur.Y + (TargetY - Cur.Y) * 0.25>;
        GlowOp += (0.20 - GlowOp) * 0.20;
      } else {
        GlowOp += (0. - GlowOp) * 0.16;
      }
      if (GlowOp < 0.004) GlowOp = 0.;
      Glow.Opacity = GlowOp;
    }
    foreach (Event in PendingEvents) {
      if (Event.Control != Null && Event.Control.HasClass("inv_btn")) {
        if (Event.Type == CMlScriptEvent::Type::MouseOver) {
          AnimMgr.Add(Event.Control, "<quad opacity='0.95' />", 100, CAnimManager::EAnimManagerEasing::QuadOut);
        } else if (Event.Type == CMlScriptEvent::Type::MouseOut) {
          AnimMgr.Add(Event.Control, "<quad opacity='0.56' />", 120, CAnimManager::EAnimManagerEasing::QuadOut);
        }
      }
    }
  }
}
`;
};

export function createHudController(deps: HudControllerDeps): HudController {
  const { hud, manialink, players, settings, theme, logger, getAssetsBaseUrl } = deps;
  const registry = new Map<string, PluginWidgetDescriptor<ServerHandle>>();
  const epochByServer = new Map<string, { key: string; epoch: number }>();
  const openWindowByPlayer = new Map<string, string>();

  const resolveAnimEpoch = (serverId: string, phase: string, mapUid: string | null): number => {
    const key = `${phase}:${mapUid ?? ""}`;
    const prev = epochByServer.get(serverId);
    if (prev && prev.key === key) {
      return prev.epoch;
    }
    const nextEpoch = Math.max((prev?.epoch ?? 0) + 1, Date.now() % 100000000);
    epochByServer.set(serverId, { key, epoch: nextEpoch });
    return nextEpoch;
  };

  const renderPlayerHud = async (server: ServerHandle, login: string, force = false): Promise<void> => {
    const snap = server.snapshot();
    if (snap.state !== "connected") {
      return;
    }

    const moveMode = hud.isMoveMode(server.id, login);
    const resolvedTheme = resolveServerTheme(settings, theme, server.id);
    const assetsBaseUrl = getAssetsBaseUrl?.(server.id);
    const animEpoch = resolveAnimEpoch(server.id, snap.phase, snap.currentMap?.uid ?? null);
    const pagesToSend: ManiaLinkPageSpec[] = [];
    const hideXmls: string[] = [];

    for (const descriptor of registry.values()) {
      const isActivePhase = descriptor.phases.includes(snap.phase);
      const hiddenByModal = descriptor.id === SPLITS_WIDGET_ID && openWindowByPlayer.has(`${server.id}:${login}`);
      let placement: WidgetPlacement | null = null;
      const zIndex = descriptor.layer === "scorestable" ? 20 : undefined;

      if (descriptor.managedByHudStore) {
        const layout = hud.getLayout(login, DEFAULT_GAME_MODE, descriptor.id);
        if (layout && layout.visible && isActivePhase && !hiddenByModal) {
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
            animEpoch,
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
          animEpoch,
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
    for (const key of openWindowByPlayer.keys()) {
      if (key.startsWith(`${server.id}:`)) {
        openWindowByPlayer.delete(key);
      }
    }
    await server.hideAllManiaLinks();
  };

  const openWindow = async (server: ServerHandle, login: string, name: string, node: ManiaLinkNode): Promise<void> => {
    const key = `${server.id}:${login}`;
    const shouldAnimate = openWindowByPlayer.get(key) !== name;
    openWindowByPlayer.set(key, name);
    const contentXml = manialink.renderPage({ id: WINDOW_PAGE_ID, name, node });
    const contentChanged = manialink.shouldSend(server.id, login, `${WINDOW_PAGE_ID}:content`, contentXml);
    const hideSplitsXml = manialink.renderHide(SPLITS_PAGE_ID);
    const shouldHideSplits = manialink.shouldSend(server.id, login, SPLITS_PAGE_ID, hideSplitsXml);
    if (!contentChanged && !shouldHideSplits) {
      return;
    }
    if (shouldHideSplits) {
      await server.sendManiaLinkToLogin(login, hideSplitsXml);
    }
    if (!contentChanged) {
      return;
    }
    const animatedNode: ManiaLinkNode = {
      kind: "fragment",
      children: [
        {
          kind: "element",
          tag: "frame",
          props: { id: "inv_modal_root", pos: "0 0", "z-index": 50 },
          children: [node],
        },
        {
          kind: "element",
          tag: "script",
          props: {},
          children: [buildModalAnimScript(shouldAnimate)],
        },
      ],
    };
    const xml = manialink.renderPage({ id: WINDOW_PAGE_ID, name, node: animatedNode });
    await server.sendManiaLinkToLogin(login, xml);
  };

  const closeWindow = async (server: ServerHandle, login: string): Promise<void> => {
    const key = `${server.id}:${login}`;
    if (!openWindowByPlayer.has(key)) {
      return;
    }
    openWindowByPlayer.delete(key);
    const hideWinXml = manialink.renderHide(WINDOW_PAGE_ID);
    manialink.shouldSend(server.id, login, `${WINDOW_PAGE_ID}:content`, hideWinXml);
    await server.sendManiaLinkToLogin(login, hideWinXml);
    await renderPlayerHud(server, login);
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
    getAssetsBaseUrl: (serverId?: string) => getAssetsBaseUrl?.(serverId),
  };
}
