import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import {
  definePlugin,
  formatPlaytime,
  type DonationStore,
  type LocalRecordStore,
  type MapStore,
  type ServerHandle,
  type VoteManager,
} from "../../sdk/index.ts";
import {
  renderAdminPanelWindow,
  renderMenuBarWidget,
  renderPlayersWindow,
  renderStatsWindow,
  type MenuBarItem,
} from "./windows.tsx";

export { renderAdminPanelWindow, renderMenuBarWidget, renderPlayersWindow, renderStatsWindow } from "./windows.tsx";

const PAGE_SIZE = 13;

export const menuPlugin = definePlugin({
  name: "menu",
  setup(sdk) {
    const isExplicitAdmin = (serverId: string, login: string): boolean => {
      return (
        sdk.hasPermission(serverId, login, PERMISSIONS.ALL) ||
        sdk.hasPermission(serverId, login, PERMISSIONS.MAP_SKIP) ||
        sdk.hasPermission(serverId, login, PERMISSIONS.PLAYER_KICK) ||
        sdk.hasPermission(serverId, login, PERMISSIONS.ADMIN_MANAGE)
      );
    };

    const canAdmin = (serverId: string, login: string, perm: string): boolean => {
      return sdk.hasPermission(serverId, login, perm);
    };

    const openPlayersWindow = async (server: ServerHandle, login: string, page = 1): Promise<void> => {
      const online = sdk.players.getOnline(server.id);
      const totalPages = Math.max(1, Math.ceil(online.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, page));
      const start = (currentPage - 1) * PAGE_SIZE;

      const allowSpec = canAdmin(server.id, login, PERMISSIONS.PLAYER_FORCE_SPEC);
      const allowMute = canAdmin(server.id, login, PERMISSIONS.PLAYER_MUTE);
      const allowKick = canAdmin(server.id, login, PERMISSIONS.PLAYER_KICK);

      const rows = online.slice(start, start + PAGE_SIZE).map((p, idx) => ({
        index: start + idx + 1,
        login: p.login,
        nickname: p.nickname,
        isSpectator: p.isSpectator,
        specAction: allowSpec ? `inv:menu:spec:${p.login}` : undefined,
        muteAction: allowMute ? `inv:menu:mute:${p.login}` : undefined,
        kickAction: allowKick && p.login !== login ? `inv:menu:kick:${p.login}` : undefined,
      }));

      const node = renderPlayersWindow({
        title: `Online Players (${online.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows,
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        prevAction: currentPage > 1 ? `inv:menu:players:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:menu:players:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "PlayersWindow", node);
    };

    const openAdminPanel = async (server: ServerHandle, login: string): Promise<void> => {
      const t = sdk.getTheme(server.id);
      const autotime = sdk.settings.getEffective<boolean>(server.id, "autotime", "enabled", false);
      const joinLeave = sdk.settings.getEffective<boolean>(server.id, "chat", "joinLeave", true);
      const moveMode = sdk.hud.store.isMoveMode(server.id, login);

      const node = renderAdminPanelWindow({
        title: `Admin Control Panel — ${server.snapshot().serverName}`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        closeAction: "inv:win:close",
        buttons: [
          { label: "SKIP MAP", colorHex: t.hex.warning, action: "inv:menu:act:skip" },
          { label: "RESTART MAP", colorHex: t.hex.info, action: "inv:menu:act:res" },
          { label: "EXTEND +5 MIN", colorHex: t.hex.success, action: "inv:menu:act:extend5" },
          { label: "PASS ACTIVE VOTE", colorHex: t.hex.success, action: "inv:menu:act:pass" },
          { label: "CANCEL VOTE", colorHex: t.hex.error, action: "inv:menu:act:cancel" },
          {
            label: `AUTOTIME: ${autotime ? "ON" : "OFF"}`,
            colorHex: autotime ? t.hex.success : t.hex.muted,
            action: "inv:menu:act:autotime",
          },
          {
            label: `JOIN/LEAVE: ${joinLeave ? "ON" : "OFF"}`,
            colorHex: joinLeave ? t.hex.success : t.hex.muted,
            action: "inv:menu:act:joinleave",
          },
          {
            label: moveMode ? "LOCK HUD" : "MOVE HUD",
            colorHex: t.hex.accent,
            action: "inv:menu:act:hudtoggle",
          },
          { label: "MAP WISHES", colorHex: t.hex.mapAccent, action: "inv:wish:page:1" },
          { label: "CHAT LOG", colorHex: t.hex.info, action: "inv:chatlog:page:1" },
        ],
      });

      await sdk.hud.openWindow(server, login, "AdminPanelWindow", node);
    };

    const openStatsWindow = async (server: ServerHandle, login: string): Promise<void> => {
      const t = sdk.getTheme(server.id);
      const maps = sdk.services.get<MapStore>("maps");
      const localRecords = sdk.services.get<LocalRecordStore>("local-records");
      const donations = sdk.services.get<DonationStore>("donations");

      const pool = maps?.getServerPool(server.id) ?? [];
      const mapLaps = new Map<string, number>();
      for (const m of pool) {
        mapLaps.set(m.uid, m.lapRace ? Math.max(1, m.nbLaps) : 0);
      }

      const ranks = localRecords?.getServerRankings(mapLaps, 12) ?? [];
      const rankProfiles = sdk.players.getByLogins(ranks.map((r) => r.playerLogin));

      sdk.players.flushAllPlayTime(server.id);
      const playtime = sdk.players.getTopPlaytime(12);

      const donors = donations?.getTopDonators(server.id, 12) ?? [];
      const donorProfiles = sdk.players.getByLogins(donors.map((d) => d.playerLogin));

      const node = renderStatsWindow({
        title: `Server Statistics — ${server.snapshot().serverName}`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        closeAction: "inv:win:close",
        columns: [
          {
            title: "TOP RANKS",
            accentHex: t.hex.primary,
            rows: ranks.map((r) => ({
              rank: r.rank,
              value: `avg ${r.averageRank.toFixed(1)}`,
              name: rankProfiles.get(r.playerLogin)?.nickname ?? r.playerLogin,
            })),
          },
          {
            title: "TOP PLAYTIME",
            accentHex: t.hex.info,
            rows: playtime.map((p, idx) => ({
              rank: idx + 1,
              value: formatPlaytime(p.timePlayed),
              name: p.nickname,
            })),
          },
          {
            title: "TOP DONATORS",
            accentHex: t.hex.recordDedi,
            rows: donors.map((d) => ({
              rank: d.rank,
              value: `${d.totalAmount} P`,
              name: donorProfiles.get(d.playerLogin)?.nickname ?? d.playerLogin,
            })),
          },
        ],
      });

      await sdk.hud.openWindow(server, login, "StatsWindow", node);
    };

    sdk.hud.registerDefaultLayout({
      widgetId: "menu_bar",
      title: "Quick Menu",
      posX: -158,
      posY: 73.5,
      width: 46,
      height: 6.4,
    });

    sdk.hud.registerWidget({
      id: "menu_bar",
      pageId: "inv_widget_menu_bar",
      title: "Quick Menu",
      phases: ["race", "podium"],
      managedByHudStore: true,
      render({ runtime, login, placement, theme }) {
        const items: MenuBarItem[] = [
          { icon: "map", colorHex: theme.hex.mapAccent, action: "inv:win:maps:1" },
          { icon: "timer", colorHex: theme.hex.accent, action: "inv:hunt:page:1" },
          { icon: "users", colorHex: theme.hex.info, action: "inv:menu:players:1" },
          { icon: "award", colorHex: theme.hex.recordDedi, action: "inv:menu:stats" },
        ];
        if (isExplicitAdmin(runtime.id, login)) {
          items.push({ icon: "shield", colorHex: theme.hex.primary, action: "inv:menu:admin" });
        }
        return renderMenuBarWidget({ items, placement });
      },
    });

    sdk.manialink.registerActionPrefix("inv:menu:players:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const page = Number.parseInt(actionCtx.action.slice("inv:menu:players:".length), 10) || 1;
      await openPlayersWindow(server, actionCtx.login, page);
    });

    sdk.manialink.registerAction("inv:menu:admin", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !isExplicitAdmin(actionCtx.serverId, actionCtx.login)) return;
      await openAdminPanel(server, actionCtx.login);
    });

    sdk.manialink.registerAction("inv:menu:stats", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      await openStatsWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:spec:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_FORCE_SPEC)) return;
      const target = actionCtx.action.slice("inv:menu:spec:".length);
      await server.forceSpectator(target, 1);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} moved ${sdk.formatPlayer(actionCtx.serverId, target)} to spectators.`
      );
      await openPlayersWindow(server, actionCtx.login, 1);
    });

    sdk.manialink.registerActionPrefix("inv:menu:mute:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_MUTE)) return;
      const target = actionCtx.action.slice("inv:menu:mute:".length);
      await server.mutePlayer(target);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} muted ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login, 1);
    });

    sdk.manialink.registerActionPrefix("inv:menu:kick:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_KICK)) return;
      const target = actionCtx.action.slice("inv:menu:kick:".length);
      await server.kickPlayer(target, "Kicked by admin");
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} kicked ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login, 1);
    });

    sdk.manialink.registerActionPrefix("inv:menu:act:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const t = sdk.getTheme(actionCtx.serverId);
      const act = actionCtx.action.slice("inv:menu:act:".length);
      const adminTag = sdk.formatPlayer(actionCtx.serverId, actionCtx.login);

      if (act === "skip" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.MAP_SKIP)) {
        await sdk.hud.closeWindow(server, actionCtx.login);
        await server.sendChat(`Admin ${adminTag} skipped the map.`);
        await server.skipMap();
        return;
      }
      if (act === "res" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.MAP_RESTART)) {
        await sdk.hud.closeWindow(server, actionCtx.login);
        await server.sendChat(`Admin ${adminTag} restarted the map.`);
        await server.restartMap();
        return;
      }
      if (act === "extend5" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.MAP_EXTEND)) {
        const res = await server.extendLimit(5);
        if (res.ok) {
          await server.sendChat(`Admin ${adminTag} extended map limit.`);
        }
        await openAdminPanel(server, actionCtx.login);
        return;
      }
      if (act === "pass" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.VOTE_MANAGE)) {
        const votes = sdk.services.get<VoteManager>("votes");
        const passed = votes?.passVote(actionCtx.serverId);
        if (passed?.kind === "skip") await server.skipMap();
        else if (passed?.kind === "restart") await server.restartMap();
        await openAdminPanel(server, actionCtx.login);
        return;
      }
      if (act === "cancel" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.VOTE_MANAGE)) {
        const votes = sdk.services.get<VoteManager>("votes");
        if (votes?.cancelVote(actionCtx.serverId)) {
          await server.sendChat(`Admin ${adminTag} cancelled the vote.`);
        }
        await openAdminPanel(server, actionCtx.login);
        return;
      }
      if (act === "autotime" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.SETTINGS_EDIT)) {
        const next = !sdk.settings.getEffective<boolean>(actionCtx.serverId, "autotime", "enabled", false);
        sdk.settings.set(actionCtx.serverId, "autotime", "enabled", next);
        await server.sendChatToLogin(actionCtx.login, `${t.chat.info}Autotime set to ${next ? "ON" : "OFF"}.`);
        await openAdminPanel(server, actionCtx.login);
        return;
      }
      if (act === "joinleave" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.SETTINGS_EDIT)) {
        const next = !sdk.settings.getEffective<boolean>(actionCtx.serverId, "chat", "joinLeave", true);
        sdk.settings.set(actionCtx.serverId, "chat", "joinLeave", next);
        await server.sendChatToLogin(actionCtx.login, `${t.chat.info}Join/Leave set to ${next ? "ON" : "OFF"}.`);
        await openAdminPanel(server, actionCtx.login);
        return;
      }
      if (act === "hudtoggle") {
        const next = !sdk.hud.store.isMoveMode(actionCtx.serverId, actionCtx.login);
        sdk.hud.store.setMoveMode(actionCtx.serverId, actionCtx.login, next);
        await sdk.hud.closeWindow(server, actionCtx.login);
        await sdk.hud.renderPlayer(server, actionCtx.login, true);
      }
    });

    sdk.chat.register({
      name: "adminpanel",
      aliases: ["adm"],
      summary: "Open the Admin Control Panel window",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        if (!isExplicitAdmin(cmd.serverId, cmd.login)) {
          const t = sdk.getTheme(cmd.serverId);
          await cmd.reply(`${t.chat.error}Permission denied.`);
          return;
        }
        await openAdminPanel(server, cmd.login);
      },
    });

    sdk.chat.register({
      name: "stats",
      summary: "Open the Server Statistics window",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        await openStatsWindow(server, cmd.login);
      },
    });

    sdk.chat.register({
      name: "playerswin",
      aliases: ["plist"],
      summary: "Open the Online Players window",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        await openPlayersWindow(server, cmd.login, 1);
      },
    });
  },
});
