import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import {
  definePlugin,
  formatPlaytime,
  safeDisplayName,
  type DonationStore,
  type LocalRecordStore,
  type MapStore,
  type ServerHandle,
  type VoteManager,
} from "../../sdk/index.ts";
import {
  renderAdminGroupDetailWindow,
  renderAdminGroupsWindow,
  renderAdminPanelWindow,
  renderMenuBarWidget,
  renderModListsWindow,
  renderPlayersWindow,
  renderStatsWindow,
  type MenuBarItem,
} from "./windows.tsx";

export {
  renderAdminGroupDetailWindow,
  renderAdminGroupsWindow,
  renderAdminPanelWindow,
  renderMenuBarWidget,
  renderModListsWindow,
  renderPlayersWindow,
  renderStatsWindow,
} from "./windows.tsx";

const PAGE_SIZE = 13;
const MANAGEABLE_PERMISSIONS: readonly string[] = [
  PERMISSIONS.ALL,
  PERMISSIONS.ADMIN_MANAGE,
  PERMISSIONS.MAP_SKIP,
  PERMISSIONS.MAP_RESTART,
  PERMISSIONS.MAP_EXTEND,
  PERMISSIONS.MAP_JUKEBOX,
  PERMISSIONS.MAP_ADD_MX,
  PERMISSIONS.MAP_REMOVE,
  PERMISSIONS.PLAYER_KICK,
  PERMISSIONS.PLAYER_BAN,
  PERMISSIONS.PLAYER_BLACKLIST,
  PERMISSIONS.PLAYER_WARN,
  PERMISSIONS.PLAYER_MUTE,
  PERMISSIONS.PLAYER_FORCE_SPEC,
  PERMISSIONS.VOTE_MANAGE,
  PERMISSIONS.RECORDS_DELETE,
  PERMISSIONS.SETTINGS_EDIT,
  PERMISSIONS.SERVER_CONTROL,
  PERMISSIONS.CHAT_ADMIN,
];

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

    const playersViewState = new Map<string, { page: number; fromAdmin: boolean }>();

    const openPlayersWindow = async (
      server: ServerHandle,
      login: string,
      page?: number,
      fromAdmin?: boolean
    ): Promise<void> => {
      const stateKey = `${server.id}:${login}`;
      const prev = playersViewState.get(stateKey);
      const nextFromAdmin = fromAdmin ?? prev?.fromAdmin ?? false;
      const requestedPage = page ?? prev?.page ?? 1;

      const online = sdk.players.getOnline(server.id);
      const totalPages = Math.max(1, Math.ceil(online.length / PAGE_SIZE));
      const currentPage = Math.max(1, Math.min(totalPages, requestedPage));
      playersViewState.set(stateKey, { page: currentPage, fromAdmin: nextFromAdmin });
      const start = (currentPage - 1) * PAGE_SIZE;

      const allowSpec = canAdmin(server.id, login, PERMISSIONS.PLAYER_FORCE_SPEC);
      const allowMute = canAdmin(server.id, login, PERMISSIONS.PLAYER_MUTE);
      const allowWarn = canAdmin(server.id, login, PERMISSIONS.PLAYER_WARN);
      const allowKick = canAdmin(server.id, login, PERMISSIONS.PLAYER_KICK);
      const allowBan = canAdmin(server.id, login, PERMISSIONS.PLAYER_BAN);

      let mutedSet = new Set<string>();
      if (allowMute) {
        try {
          mutedSet = new Set(await server.getIgnoreList());
        } catch (error) {
          sdk.logger.debug("GetIgnoreList skipped in PlayersWindow", { serverId: server.id, error: String(error) });
        }
      }

      const rows = online.slice(start, start + PAGE_SIZE).map((p, idx) => {
        const isMuted = mutedSet.has(p.login);
        return {
          index: start + idx + 1,
          login: p.login,
          nickname: p.nickname,
          isSpectator: p.isSpectator,
          isMuted,
          specAction: allowSpec
            ? p.isSpectator
              ? `inv:menu:play:${p.login}`
              : `inv:menu:spec:${p.login}`
            : undefined,
          muteAction: allowMute
            ? isMuted
              ? `inv:menu:unmute_p:${p.login}`
              : `inv:menu:mute:${p.login}`
            : undefined,
          warnAction: allowWarn && p.login !== login ? `inv:menu:warn:${p.login}` : undefined,
          kickAction: allowKick && p.login !== login ? `inv:menu:kick:${p.login}` : undefined,
          banAction: allowBan && p.login !== login ? `inv:menu:ban:${p.login}` : undefined,
        };
      });

      const node = renderPlayersWindow({
        title: `Online Players (${online.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        rows,
        page: currentPage,
        totalPages,
        closeAction: "inv:win:close",
        backAction: nextFromAdmin && isExplicitAdmin(server.id, login) ? "inv:menu:admin" : undefined,
        prevAction: currentPage > 1 ? `inv:menu:players:${currentPage - 1}` : undefined,
        nextAction: currentPage < totalPages ? `inv:menu:players:${currentPage + 1}` : undefined,
      });

      await sdk.hud.openWindow(server, login, "PlayersWindow", node);
    };

    const openAdminGroupsWindow = async (server: ServerHandle, login: string): Promise<void> => {
      if (!canAdmin(server.id, login, PERMISSIONS.ADMIN_MANAGE)) {
        const t = sdk.getTheme(server.id);
        await server.sendChatToLogin(login, `${t.chat.error}Permission denied (${PERMISSIONS.ADMIN_MANAGE}).`);
        return;
      }
      const all = sdk.adminGroups.listGroups();
      const node = renderAdminGroupsWindow({
        title: `Admin Groups & Roles (${all.length})`,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        groups: all.map((g) => ({
          id: g.id,
          name: g.name,
          scope: g.scope,
          memberCount: g.members.length,
          permissionCount: g.permissions.length,
          openAction: `inv:menu:grp:open:${g.id}`,
          deleteAction: `inv:menu:grp:del:${g.id}`,
        })),
        createAction: "inv:menu:grp:create",
        backAction: "inv:menu:admin",
        closeAction: "inv:win:close",
      });
      await sdk.hud.openWindow(server, login, "AdminGroupsWindow", node);
    };

    const openAdminGroupDetail = async (server: ServerHandle, login: string, groupId: number): Promise<void> => {
      if (!canAdmin(server.id, login, PERMISSIONS.ADMIN_MANAGE)) {
        return;
      }
      const group = sdk.adminGroups.listGroups().find((g) => g.id === groupId);
      if (!group) {
        await openAdminGroupsWindow(server, login);
        return;
      }
      const profiles = sdk.players.getByLogins(group.members);
      const permSet = new Set(group.permissions);
      const node = renderAdminGroupDetailWindow({
        groupName: group.name,
        scope: group.scope,
        theme: sdk.getTheme(server.id),
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        members: group.members.map((m) => ({
          login: m,
          nickname: profiles.get(m)?.nickname ?? m,
          removeAction: `inv:menu:grp:rem:${group.id}:${m}`,
        })),
        permissions: MANAGEABLE_PERMISSIONS.map((perm) => ({
          permission: perm,
          enabled: permSet.has(perm),
          toggleAction: `inv:menu:grp:perm:${group.id}:${perm}`,
        })),
        addMemberAction: `inv:menu:grp:add:${group.id}`,
        backAction: "inv:menu:groups",
        deleteAction: `inv:menu:grp:del:${group.id}`,
        closeAction: "inv:win:close",
      });
      await sdk.hud.openWindow(server, login, "AdminGroupDetailWindow", node);
    };

    const openModListsWindow = async (server: ServerHandle, login: string): Promise<void> => {
      if (!isExplicitAdmin(server.id, login)) {
        return;
      }
      const t = sdk.getTheme(server.id);
      const [bans, blacks, ignores] = await Promise.all([
        server.getBanList(),
        server.getBlackList(),
        server.getIgnoreList(),
      ]);
      const allowBan = canAdmin(server.id, login, PERMISSIONS.PLAYER_BAN);
      const allowBlack = canAdmin(server.id, login, PERMISSIONS.PLAYER_BLACKLIST);
      const allowMute = canAdmin(server.id, login, PERMISSIONS.PLAYER_MUTE);

      const node = renderModListsWindow({
        title: `Moderation Lists — ${server.snapshot().serverName}`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        columns: [
          {
            title: "BAN LIST",
            accentHex: t.hex.error,
            entries: bans.map((l) => ({
              login: l,
              removeAction: allowBan ? `inv:menu:unban:${l}` : undefined,
              removeLabel: "UNBAN",
            })),
          },
          {
            title: "BLACKLIST",
            accentHex: t.hex.warning,
            entries: blacks.map((l) => ({
              login: l,
              removeAction: allowBlack ? `inv:menu:unblack:${l}` : undefined,
              removeLabel: "UNBLK",
            })),
          },
          {
            title: "MUTED / IGNORED",
            accentHex: t.hex.info,
            entries: ignores.map((l) => ({
              login: l,
              removeAction: allowMute ? `inv:menu:unmute:${l}` : undefined,
              removeLabel: "UNMUTE",
            })),
          },
        ],
        backAction: "inv:menu:admin",
        closeAction: "inv:win:close",
      });
      await sdk.hud.openWindow(server, login, "ModListsWindow", node);
    };

    const openAdminPanel = async (server: ServerHandle, login: string): Promise<void> => {
      const t = sdk.getTheme(server.id);
      const autotime = sdk.settings.getEffective<boolean>(server.id, "autotime", "enabled", false);
      const joinLeave = sdk.settings.getEffective<boolean>(server.id, "chat", "joinLeave", true);
      const moveMode = sdk.hud.store.isMoveMode(server.id, login);

      const buttons = [
        { label: "PLAYERS (KICK / BAN / MUTE)", colorHex: t.hex.accent, action: "inv:menu:admplayers" },
        { label: "ADMINS & ROLES", colorHex: t.hex.primary, action: "inv:menu:groups" },
        { label: "BAN / BLACK / MUTE LISTS", colorHex: t.hex.warning, action: "inv:menu:modlists" },
        { label: "MAPS & JUKEBOX", colorHex: t.hex.mapAccent, action: "inv:win:maps:1" },
        { label: "SKIP MAP", colorHex: t.hex.warning, action: "inv:menu:act:skip" },
        { label: "RESTART MAP", colorHex: t.hex.info, action: "inv:menu:act:res" },
        { label: "TRASH THIS MAP", colorHex: t.hex.error, action: "inv:menu:act:trash" },
        { label: "TRASH + SKIP", colorHex: t.hex.error, action: "inv:menu:act:trashskip" },
        { label: "EXTEND +5 MIN", colorHex: t.hex.success, action: "inv:menu:act:extend5" },
        { label: "PASS / CANCEL VOTE", colorHex: t.hex.success, action: "inv:menu:act:pass" },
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
        { label: "CANCEL ACTIVE VOTE", colorHex: t.hex.error, action: "inv:menu:act:cancel" },
      ];

      const node = renderAdminPanelWindow({
        title: `Admin Control Panel — ${server.snapshot().serverName}`,
        theme: t,
        assetsBaseUrl: sdk.hud.getAssetsBaseUrl(),
        closeAction: "inv:win:close",
        buttons,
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
              value: `${r.recordCount} recs`,
              name: safeDisplayName(rankProfiles.get(r.playerLogin)?.nickname, r.playerLogin),
            })),
          },
          {
            title: "TOP PLAYTIME",
            accentHex: t.hex.info,
            rows: playtime.map((p, idx) => ({
              rank: idx + 1,
              value: formatPlaytime(p.timePlayed),
              name: safeDisplayName(p.nickname, p.login),
            })),
          },
          {
            title: "TOP DONATORS",
            accentHex: t.hex.recordDedi,
            rows: donors.map((d) => ({
              rank: d.rank,
              value: `${d.totalAmount} P`,
              name: safeDisplayName(donorProfiles.get(d.playerLogin)?.nickname, d.playerLogin),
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

    sdk.manialink.registerAction("inv:menu:admplayers", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !isExplicitAdmin(actionCtx.serverId, actionCtx.login)) return;
      await openPlayersWindow(server, actionCtx.login, 1, true);
    });

    sdk.manialink.registerAction("inv:menu:groups", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      await openAdminGroupsWindow(server, actionCtx.login);
    });

    sdk.manialink.registerAction("inv:menu:modlists", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      await openModListsWindow(server, actionCtx.login);
    });

    sdk.manialink.registerAction("inv:menu:grp:create", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.ADMIN_MANAGE)) return;
      const name = (actionCtx.entries.group_name ?? "").trim();
      const t = sdk.getTheme(actionCtx.serverId);
      if (!name || name.length > 32) {
        await server.sendChatToLogin(actionCtx.login, `${t.chat.warning}Enter a valid group name (1..32 chars).`);
        await openAdminGroupsWindow(server, actionCtx.login);
        return;
      }
      const created = sdk.adminGroups.createGroup(name, "global");
      await server.sendChatToLogin(actionCtx.login, `${t.chat.success}Created admin group "${created.name}".`);
      await openAdminGroupDetail(server, actionCtx.login, created.id);
    });

    sdk.manialink.registerActionPrefix("inv:menu:grp:open:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const id = Number.parseInt(actionCtx.action.slice("inv:menu:grp:open:".length), 10);
      if (Number.isFinite(id)) {
        await openAdminGroupDetail(server, actionCtx.login, id);
      }
    });

    sdk.manialink.registerActionPrefix("inv:menu:grp:del:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.ADMIN_MANAGE)) return;
      const id = Number.parseInt(actionCtx.action.slice("inv:menu:grp:del:".length), 10);
      const target = sdk.adminGroups.listGroups().find((g) => g.id === id);
      if (target) {
        const t = sdk.getTheme(actionCtx.serverId);
        sdk.adminGroups.deleteGroup(target.name, target.scope);
        await server.sendChatToLogin(actionCtx.login, `${t.chat.warning}Deleted admin group "${target.name}".`);
        await sdk.hud.renderServer(server, true);
      }
      await openAdminGroupsWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:grp:add:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.ADMIN_MANAGE)) return;
      const id = Number.parseInt(actionCtx.action.slice("inv:menu:grp:add:".length), 10);
      const group = sdk.adminGroups.listGroups().find((g) => g.id === id);
      const memberLogin = (actionCtx.entries.member_login ?? "").trim();
      if (group && memberLogin) {
        const t = sdk.getTheme(actionCtx.serverId);
        sdk.adminGroups.addMember(group.name, memberLogin, group.scope);
        await server.sendChatToLogin(
          actionCtx.login,
          `${t.chat.success}Added ${t.chat.accent}${memberLogin}${t.chat.success} to admin group "${group.name}".`
        );
        await sdk.hud.renderServer(server, true);
      }
      if (Number.isFinite(id)) {
        await openAdminGroupDetail(server, actionCtx.login, id);
      }
    });

    sdk.manialink.registerActionPrefix("inv:menu:grp:rem:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.ADMIN_MANAGE)) return;
      const rest = actionCtx.action.slice("inv:menu:grp:rem:".length);
      const sepIdx = rest.indexOf(":");
      if (sepIdx <= 0) return;
      const id = Number.parseInt(rest.slice(0, sepIdx), 10);
      const memberLogin = rest.slice(sepIdx + 1);
      const group = sdk.adminGroups.listGroups().find((g) => g.id === id);
      if (group && memberLogin) {
        const t = sdk.getTheme(actionCtx.serverId);
        sdk.adminGroups.removeMember(group.name, memberLogin, group.scope);
        await server.sendChatToLogin(
          actionCtx.login,
          `${t.chat.warning}Removed ${t.chat.accent}${memberLogin}${t.chat.warning} from admin group "${group.name}".`
        );
        await sdk.hud.renderServer(server, true);
      }
      if (Number.isFinite(id)) {
        await openAdminGroupDetail(server, actionCtx.login, id);
      }
    });

    sdk.manialink.registerActionPrefix("inv:menu:grp:perm:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.ADMIN_MANAGE)) return;
      const rest = actionCtx.action.slice("inv:menu:grp:perm:".length);
      const sepIdx = rest.indexOf(":");
      if (sepIdx <= 0) return;
      const id = Number.parseInt(rest.slice(0, sepIdx), 10);
      const perm = rest.slice(sepIdx + 1);
      if (!MANAGEABLE_PERMISSIONS.includes(perm)) return;
      const group = sdk.adminGroups.listGroups().find((g) => g.id === id);
      if (group) {
        const t = sdk.getTheme(actionCtx.serverId);
        if (group.permissions.includes(perm)) {
          sdk.adminGroups.revokePermission(group.name, perm, group.scope);
          await server.sendChatToLogin(
            actionCtx.login,
            `${t.chat.warning}Revoked ${t.chat.accent}${perm}${t.chat.warning} from "${group.name}".`
          );
        } else {
          sdk.adminGroups.grantPermission(group.name, perm, group.scope);
          await server.sendChatToLogin(
            actionCtx.login,
            `${t.chat.success}Granted ${t.chat.accent}${perm}${t.chat.success} to "${group.name}".`
          );
        }
        await sdk.hud.renderServer(server, true);
      }
      if (Number.isFinite(id)) {
        await openAdminGroupDetail(server, actionCtx.login, id);
      }
    });

    sdk.manialink.registerActionPrefix("inv:menu:warn:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_WARN)) return;
      const target = actionCtx.action.slice("inv:menu:warn:".length);
      const t = sdk.getTheme(actionCtx.serverId);
      const reason = "Please follow the server rules.";
      await server.sendNoticeToLogin(target, `${t.chat.warning}WARNING: ${t.chat.text}${reason}`, actionCtx.login, 2);
      await server.sendChatToLogin(target, `${t.chat.warning}[WARNING] ${t.chat.text}${reason}`);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} warned ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:ban:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_BAN)) return;
      const target = actionCtx.action.slice("inv:menu:ban:".length);
      if (target === actionCtx.login) return;
      await server.banPlayer(target, "Banned by admin");
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} banned ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login, 1, true);
    });

    sdk.manialink.registerActionPrefix("inv:menu:unban:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_BAN)) return;
      const target = actionCtx.action.slice("inv:menu:unban:".length);
      await server.unbanPlayer(target);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} unbanned ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openModListsWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:unblack:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_BLACKLIST)) return;
      const target = actionCtx.action.slice("inv:menu:unblack:".length);
      await server.unblacklistPlayer(target);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} removed ${sdk.formatPlayer(actionCtx.serverId, target)} from blacklist.`
      );
      await openModListsWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:unmute:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_MUTE)) return;
      const target = actionCtx.action.slice("inv:menu:unmute:".length);
      await server.unmutePlayer(target);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} unmuted ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openModListsWindow(server, actionCtx.login);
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
      const existing = sdk.players.getOnlinePlayer(actionCtx.serverId, target);
      if (existing?.isSpectator) {
        return;
      }
      await server.forceSpectator(target, 1);
      if (existing) {
        sdk.players.trackOnline(actionCtx.serverId, { ...existing, isSpectator: true });
      }
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} moved ${sdk.formatPlayer(actionCtx.serverId, target)} to spectators.`
      );
      await openPlayersWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:play:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_FORCE_SPEC)) return;
      const target = actionCtx.action.slice("inv:menu:play:".length);
      const existing = sdk.players.getOnlinePlayer(actionCtx.serverId, target);
      if (existing && !existing.isSpectator) {
        return;
      }
      await server.forceSpectator(target, 2);
      await server.forceSpectator(target, 0);
      if (existing) {
        sdk.players.trackOnline(actionCtx.serverId, { ...existing, isSpectator: false });
      }
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} moved ${sdk.formatPlayer(actionCtx.serverId, target)} to players.`
      );
      await openPlayersWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:mute:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_MUTE)) return;
      const target = actionCtx.action.slice("inv:menu:mute:".length);
      await server.mutePlayer(target);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} muted ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:unmute_p:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_MUTE)) return;
      const target = actionCtx.action.slice("inv:menu:unmute_p:".length);
      await server.unmutePlayer(target);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} unmuted ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login);
    });

    sdk.manialink.registerActionPrefix("inv:menu:kick:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server || !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.PLAYER_KICK)) return;
      const target = actionCtx.action.slice("inv:menu:kick:".length);
      await server.kickPlayer(target, "Kicked by admin");
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} kicked ${sdk.formatPlayer(actionCtx.serverId, target)}.`
      );
      await openPlayersWindow(server, actionCtx.login);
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
      if ((act === "trash" || act === "trashskip") && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.MAP_REMOVE)) {
        const map = server.snapshot().currentMap;
        if (!map) {
          await server.sendChatToLogin(actionCtx.login, `${t.chat.warning}No active map to trash.`);
          return;
        }
        if (act === "trashskip" && !canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.MAP_SKIP)) {
          await server.sendChatToLogin(actionCtx.login, `${t.chat.error}Permission denied (${PERMISSIONS.MAP_SKIP}).`);
          return;
        }
        await sdk.hud.closeWindow(server, actionCtx.login);
        await server.removeMap(map.fileName, true);
        sdk.services.get<MapStore>("maps")?.removeFromServerPool(actionCtx.serverId, map.uid);
        if (act === "trashskip") {
          await server.sendChat(`Admin ${adminTag} trashed ${sdk.formatMap(map.name, t.chat.text)} and skipped it.`);
          await server.skipMap();
        } else {
          await server.sendChat(`Admin ${adminTag} trashed ${sdk.formatMap(map.name, t.chat.text)}.`);
        }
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
        if (!passed) {
          await server.sendChatToLogin(actionCtx.login, `${t.chat.muted}No active vote to pass.`);
        } else {
          await server.sendChat(`Admin ${adminTag} passed vote: ${t.chat.accent}${passed.label}.`);
          if (passed.kind === "skip") await server.skipMap();
          else if (passed.kind === "restart") await server.restartMap();
          else if (passed.kind === "extend") await server.extendLimit();
        }
        await sdk.hud.renderServer(server);
        await openAdminPanel(server, actionCtx.login);
        return;
      }
      if (act === "cancel" && canAdmin(actionCtx.serverId, actionCtx.login, PERMISSIONS.VOTE_MANAGE)) {
        const votes = sdk.services.get<VoteManager>("votes");
        if (votes?.cancelVote(actionCtx.serverId)) {
          await server.sendChat(`Admin ${adminTag} cancelled the vote.`);
        } else {
          await server.sendChatToLogin(actionCtx.login, `${t.chat.muted}No active vote to cancel.`);
        }
        await sdk.hud.renderServer(server);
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
        await server.sendChatToLogin(
          actionCtx.login,
          next
            ? `${t.chat.info}HUD move mode enabled — drag widgets to reposition, then lock HUD.`
            : `${t.chat.success}HUD locked.`
        );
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
