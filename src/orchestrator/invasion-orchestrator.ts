import { dirname, resolve } from "node:path";
import type {
  AdminGroupStore,
  ChatRouter,
  DatabaseHandle,
  HudStore,
  InvasionConfig,
  Logger,
  ManiaLinkEngine,
  PlayerStore,
  SettingsStore,
  StatusHttpServer,
  StatusSnapshot,
  ThemeProvider,
} from "../contracts/index.ts";
import { createAdminGroupStore } from "../modules/admin-groups/index.ts";
import { createChatRouter } from "../modules/chat/index.ts";
import { xmlRpcCodec } from "../modules/gbx-rpc/index.ts";
import { createHudStore } from "../modules/hud/index.ts";
import { createLogger } from "../modules/logger/index.ts";
import { createManiaLinkEngine } from "../modules/manialink/index.ts";
import { createPlayerStore } from "../modules/players/index.ts";
import { createSettingsStore } from "../modules/settings/index.ts";
import { openSqliteDatabase, startSqliteBackupScheduler, type BackupScheduler } from "../modules/sqlite/index.ts";
import { startStatusHttpServer } from "../modules/status-http/index.ts";
import { createThemeProvider } from "../modules/theme/index.ts";
import { BUILTIN_PLUGINS, loadExternalPlugin } from "../plugins/index.ts";
import type {
  ManiaExchangeClient,
  PluginHttpHandler,
  PluginSdk,
  SdkPlugin,
  ServerSnapshot,
  ServerStatusExtension,
} from "../sdk/index.ts";
import { INVASION_NAME, INVASION_VERSION } from "../version.ts";
import { createPluginEventBus } from "./event-bus.ts";
import { formatMapName, formatPlayerName, resolveServerTheme } from "./formatting.ts";
import { createHudController, type HudController } from "./hud-controller.ts";
import { createServerRuntime, type ServerRuntime } from "./server-runtime.ts";

export interface OrchestratorOptions {
  readonly logger?: Logger;
  readonly maniaExchange?: ManiaExchangeClient;
  readonly plugins?: readonly SdkPlugin[];
  readonly pluginsBaseDir?: string;
  readonly onShutdownRequested?: () => Promise<void> | void;
}

export interface InvasionOrchestrator {
  readonly db: DatabaseHandle;
  readonly settings: SettingsStore;
  readonly players: PlayerStore;
  readonly adminGroups: AdminGroupStore;
  readonly manialink: ManiaLinkEngine;
  readonly hud: HudStore;
  readonly theme: ThemeProvider;
  readonly hudController: HudController;
  readonly chat: ChatRouter;
  readonly logger: Logger;
  readonly sdk: PluginSdk;
  readonly statusHttp: StatusHttpServer | null;
  readonly loadedPlugins: readonly string[];
  start(): Promise<void>;
  stop(): Promise<void>;
  getServer(id: string): ServerRuntime | undefined;
  getSnapshots(): ServerSnapshot[];
  getStatusSnapshot(): StatusSnapshot;
}

export function createInvasionOrchestrator(
  config: InvasionConfig,
  options: OrchestratorOptions = {}
): InvasionOrchestrator {
  const startedAtMs = Date.now();
  const logger = options.logger ?? createLogger({ minLevel: "info" });
  const db = openSqliteDatabase(config.databasePath);
  const settings = createSettingsStore(db, logger.child({ module: "settings" }));
  const players = createPlayerStore(db);
  const adminGroups = createAdminGroupStore(db);
  const globalSuperAdmins = new Set<string>(config.superAdmins ?? []);
  const serverSuperAdmins = new Map<string, Set<string>>();
  for (const serverConfig of config.servers) {
    const list = serverConfig.superAdmins ?? [];
    if (list.length > 0) {
      serverSuperAdmins.set(serverConfig.id, new Set(list));
    }
  }
  const manialink = createManiaLinkEngine();
  const hud = createHudStore(db);
  const theme = createThemeProvider();
  const chat = createChatRouter();
  const events = createPluginEventBus(logger.child({ module: "events" }));

  const servers = new Map<string, ServerRuntime>();
  const services = new Map<string, unknown>();
  const lastPluginAlertAt = new Map<string, number>();
  const statusContributors: ((serverId: string) => ServerStatusExtension)[] = [];
  const httpRoutes: { readonly prefix: string; readonly handler: PluginHttpHandler }[] = [];
  const loadedPlugins: string[] = [];
  const assetsDir = resolve(import.meta.dir, "../../assets");
  const replaysDir = config.databasePath === ":memory:" ? undefined : resolve(dirname(config.databasePath), "replays");
  let statusHttp: StatusHttpServer | null = null;
  let backupScheduler: BackupScheduler | null = null;
  let externalPluginsLoaded = false;

  if (options.maniaExchange) {
    services.set("mania-exchange", options.maniaExchange);
  }

  const isLoopbackHost = (h: string): boolean => {
    const lower = h.trim().toLowerCase();
    return lower === "127.0.0.1" || lower === "localhost" || lower === "::1";
  };

  const getPublicBaseUrl = (serverId?: string): string | undefined => {
    if (config.statusHttp?.publicUrl) {
      return config.statusHttp.publicUrl.replace(/\/+$/, "");
    }
    if (!statusHttp) {
      return undefined;
    }
    const httpHost = config.statusHttp?.host ?? "127.0.0.1";
    if (!isLoopbackHost(httpHost)) {
      return statusHttp.url;
    }
    if (serverId) {
      const srv = servers.get(serverId);
      if (srv && !isLoopbackHost(srv.config.host)) {
        return undefined;
      }
    } else if ([...servers.values()].some((srv) => !isLoopbackHost(srv.config.host))) {
      return undefined;
    }
    return statusHttp.url;
  };

  const getAssetsBaseUrl = (serverId?: string): string | undefined => {
    const base = getPublicBaseUrl(serverId);
    return base ? `${base}/assets` : undefined;
  };

  const getReplaysBaseUrl = (serverId?: string): string | undefined => {
    const base = getPublicBaseUrl(serverId);
    return base && replaysDir ? `${base}/replays` : undefined;
  };

  const hudController = createHudController({
    hud,
    manialink,
    players,
    settings,
    theme,
    logger: logger.child({ module: "hud" }),
    getAssetsBaseUrl,
  });

  for (const serverConfig of config.servers) {
    const runtime = createServerRuntime({
      config: serverConfig,
      defaultChatPrefix: serverConfig.chatPrefix ?? config.chatPrefix,
      logger,
      players,
      settings,
      chat,
      manialink,
      theme,
      events,
      onHudRefresh: async (serverId, login, force) => {
        const srv = servers.get(serverId);
        if (!srv) return;
        if (login) {
          await hudController.renderPlayerHud(srv, login, force);
        } else {
          await hudController.renderServerHud(srv, force);
        }
      },
      onHudShutdown: async (serverId) => {
        const srv = servers.get(serverId);
        if (srv) {
          await hudController.hideServerHud(srv);
        }
      },
    });
    servers.set(serverConfig.id, runtime);
  }

  const getTheme = (serverId: string) => resolveServerTheme(settings, theme, serverId);

  const sdk: PluginSdk = {
    version: INVASION_VERSION,
    replaysDir,
    gifConfig: config.gif,
    db,
    logger,
    settings,
    players,
    adminGroups,
    chat,
    manialink,
    theme,
    xmlRpcCodec,
    events,
    hud: {
      store: hud,
      registerWidget: (descriptor) => hudController.registerWidget(descriptor),
      registerDefaultLayout: (layout) => hudController.registerDefaultLayout(layout),
      renderPlayer: (server, login, force) => hudController.renderPlayerHud(server, login, force),
      renderServer: (server, force) => hudController.renderServerHud(server, force),
      openWindow: (server, login, name, node) => hudController.openWindow(server, login, name, node),
      closeWindow: (server, login) => hudController.closeWindow(server, login),
      getAssetsBaseUrl,
    },
    services: {
      provide<T>(name: string, service: T): void {
        services.set(name, service);
      },
      get<T>(name: string): T | undefined {
        return services.get(name) as T | undefined;
      },
    },
    servers: {
      get: (id: string) => servers.get(id),
      list: () => [...servers.values()],
    },
    getTheme,
    getReplaysBaseUrl,
    formatPlayer(serverId: string, login: string, resetColor?: string): string {
      const t = getTheme(serverId);
      return formatPlayerName(players, serverId, login, resetColor ?? t.chat.text, t.chat.text);
    },
    formatMap(name: string, resetColor?: string): string {
      const textColor = theme.resolve().chat.text;
      return formatMapName(name, resetColor ?? textColor, textColor);
    },
    hasPermission(serverId: string, login: string, permission: string): boolean {
      if (globalSuperAdmins.has(login) || serverSuperAdmins.get(serverId)?.has(login)) {
        return true;
      }
      return adminGroups.hasPermission(serverId, login, permission);
    },
    async reportPluginError(serverId, pluginName, message, notifyOpts): Promise<void> {
      const level = notifyOpts?.level ?? "error";
      const errDetail = notifyOpts?.error !== undefined ? String(notifyOpts.error) : undefined;
      if (level === "warn") {
        logger.warn(message, { serverId, plugin: pluginName, ...(errDetail ? { error: errDetail } : {}) });
      } else {
        logger.error(message, { serverId, plugin: pluginName, ...(errDetail ? { error: errDetail } : {}) });
      }
      const srv = servers.get(serverId);
      if (!srv || srv.snapshot().state !== "connected") {
        return;
      }
      const cooldownMs = notifyOpts?.cooldownMs ?? 60000;
      const key = `${serverId}:${pluginName}:${message}`;
      const now = Date.now();
      const prev = lastPluginAlertAt.get(key) ?? 0;
      if (cooldownMs > 0 && now - prev < cooldownMs) {
        return;
      }
      lastPluginAlertAt.set(key, now);
      const t = getTheme(serverId);
      const color = level === "warn" ? t.chat.warning : t.chat.error;
      const text = `${color}[${pluginName}] ${message}`;
      try {
        if (notifyOpts?.adminsOnly) {
          const online = players.getOnline(serverId);
          for (const p of online) {
            if (
              globalSuperAdmins.has(p.login) ||
              serverSuperAdmins.get(serverId)?.has(p.login) ||
              adminGroups.hasPermission(serverId, p.login, "*")
            ) {
              await srv.sendChatToLogin(p.login, text);
            }
          }
        } else {
          await srv.sendChat(text);
        }
      } catch (error) {
        logger.debug("Failed to deliver plugin error chat alert", { serverId, plugin: pluginName, error: String(error) });
      }
    },
    registerStatusContributor(fn: (serverId: string) => ServerStatusExtension): void {
      statusContributors.push(fn);
    },
    registerHttpRoute(prefix: string, handler: PluginHttpHandler): () => void {
      const entry = { prefix, handler };
      httpRoutes.push(entry);
      return () => {
        const idx = httpRoutes.indexOf(entry);
        if (idx >= 0) {
          httpRoutes.splice(idx, 1);
        }
      };
    },
  };

  const disabled = new Set((config.disabledPlugins ?? []).map((n) => n.toLowerCase()));
  const initialPlugins: SdkPlugin[] = [
    ...BUILTIN_PLUGINS.filter((p) => !disabled.has(p.name.toLowerCase())),
    ...(options.plugins ?? []),
  ];

  for (const plugin of initialPlugins) {
    plugin.setup(sdk);
    loadedPlugins.push(plugin.name);
  }

  const getStatusSnapshot = (): StatusSnapshot => {
    const mem = process.memoryUsage();
    return {
      name: INVASION_NAME,
      version: INVASION_VERSION,
      uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
      rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      servers: [...servers.values()].map((srv) => {
        const snap = srv.snapshot();
        let dedimaniaOpen = false;
        let dedimaniaPending = 0;
        for (const contributor of statusContributors) {
          const ext = contributor(snap.id);
          if (ext.dedimaniaOpen !== undefined) dedimaniaOpen = ext.dedimaniaOpen;
          if (ext.dedimaniaPending !== undefined) dedimaniaPending = ext.dedimaniaPending;
        }
        return {
          id: snap.id,
          serverLogin: snap.serverLogin,
          serverName: snap.serverName,
          state: snap.state,
          onlineCount: snap.onlineCount,
          mapUid: snap.currentMap?.uid ?? null,
          mapName: snap.currentMap?.name ?? null,
          dedimaniaOpen,
          dedimaniaPending,
        };
      }),
    };
  };

  return {
    db,
    settings,
    players,
    adminGroups,
    manialink,
    hud,
    theme,
    hudController,
    chat,
    logger,
    sdk,
    loadedPlugins,

    get statusHttp(): StatusHttpServer | null {
      return statusHttp;
    },

    async start(): Promise<void> {
      if (!externalPluginsLoaded && config.plugins && config.plugins.length > 0) {
        externalPluginsLoaded = true;
        for (const specifier of config.plugins) {
          const plugin = await loadExternalPlugin(specifier, options.pluginsBaseDir);
          if (disabled.has(plugin.name.toLowerCase())) {
            continue;
          }
          await plugin.setup(sdk);
          loadedPlugins.push(plugin.name);
          logger.info("Loaded external plugin", { name: plugin.name, specifier });
        }
      }

      logger.info("Starting Invasion orchestrator", {
        version: INVASION_VERSION,
        servers: servers.size,
        plugins: loadedPlugins.length,
        databasePath: config.databasePath,
      });
      if (config.statusHttp?.enabled && !statusHttp) {
        statusHttp = startStatusHttpServer({
          host: config.statusHttp.host,
          port: config.statusHttp.port,
          assetsDir,
          replaysDir,
          shutdownToken: config.statusHttp.shutdownToken,
          getSnapshot: getStatusSnapshot,
          onShutdown: options.onShutdownRequested,
          onRequest: async (req, url) => {
            for (const route of httpRoutes) {
              if (url.pathname === route.prefix || url.pathname.startsWith(`${route.prefix}/`)) {
                const res = await route.handler(req, url);
                if (res) {
                  return res;
                }
              }
            }
            return null;
          },
          onError: (error) => {
            logger.error("Status HTTP shutdown handler failed", { error: String(error) });
          },
        });
        logger.info("Status HTTP endpoint started", { url: statusHttp.url });
      }
      if (config.backup?.enabled && config.databasePath !== ":memory:" && !backupScheduler) {
        const dir = resolve(config.backup.dir ?? "data/backups");
        const intervalMs = Math.max(60000, Math.round((config.backup.intervalHours ?? 24) * 3600 * 1000));
        const retain = config.backup.retain ?? 7;
        backupScheduler = startSqliteBackupScheduler({
          db,
          dir,
          intervalMs,
          retain,
          logger: logger.child({ module: "sqlite" }),
        });
      }
      const startResults = await Promise.allSettled([...servers.values()].map((srv) => srv.start()));
      for (const result of startResults) {
        if (result.status === "rejected") {
          logger.error("Server runtime start failed", { error: String(result.reason) });
        }
      }
    },

    async stop(): Promise<void> {
      logger.info("Stopping Invasion orchestrator", { version: INVASION_VERSION });
      if (backupScheduler) {
        backupScheduler.stop();
        backupScheduler = null;
      }
      if (statusHttp) {
        statusHttp.stop();
        statusHttp = null;
      }
      const stopResults = await Promise.allSettled([...servers.values()].map((srv) => srv.stop()));
      for (const result of stopResults) {
        if (result.status === "rejected") {
          logger.error("Server runtime stop failed", { error: String(result.reason) });
        }
      }
      db.close();
    },

    getServer(id: string): ServerRuntime | undefined {
      return servers.get(id);
    },

    getSnapshots(): ServerSnapshot[] {
      return [...servers.values()].map((srv) => srv.snapshot());
    },

    getStatusSnapshot,
  };
}
