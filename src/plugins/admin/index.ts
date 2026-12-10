import type { ThemeToken } from "../../contracts/index.ts";
import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import {
  definePlugin,
  formatPlaytime,
  formatSecondsClock,
  mapLapCount,
  type LocalRecordStore,
  type MapStore,
  type VoteManager,
} from "../../sdk/index.ts";

function extractCountry(rawNation: string | undefined): string {
  if (!rawNation) {
    return "";
  }
  const parts = rawNation
    .split("|")
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && p.toLowerCase() !== "world");
  if (parts.length >= 2) {
    return parts[1] ?? "";
  }
  return parts[0] ?? "";
}

export const adminPlugin = definePlugin({
  name: "admin",
  setup(sdk) {
    const infoTimers = new Map<string, ReturnType<typeof setInterval>>();
    const infoCursors = new Map<string, number>();
    const sessionJoinAt = new Map<string, number>();

    const resolveRoleLabel = (serverId: string, login: string): string => {
      const groups = sdk.adminGroups.getPlayerGroups(serverId, login);
      const firstGroup = groups[0]?.name;
      if (firstGroup) {
        return firstGroup.charAt(0).toUpperCase() + firstGroup.slice(1);
      }
      if (sdk.hasPermission(serverId, login, "*")) {
        return "MasterAdmin";
      }
      return "Player";
    };

    sdk.events.on("serverSync", ({ server }) => {
      for (const online of sdk.players.getOnline(server.id)) {
        const key = `${server.id}:${online.login}`;
        if (!sessionJoinAt.has(key)) {
          sessionJoinAt.set(key, online.connectedAt || Math.floor(Date.now() / 1000));
        }
      }
      const existing = infoTimers.get(server.id);
      if (existing) {
        clearInterval(existing);
      }
      const timer = setInterval(() => {
        if (server.snapshot().state !== "connected") {
          return;
        }
        const messages = sdk.settings.getEffective<string[]>(server.id, "info", "messages", []);
        if (!Array.isArray(messages) || messages.length === 0) {
          return;
        }
        const intervalSec = Math.max(15, sdk.settings.getEffective<number>(server.id, "info", "intervalSec", 180));
        const nowSec = Math.floor(Date.now() / 1000);
        if (nowSec % intervalSec >= 15) {
          return;
        }
        const cursor = infoCursors.get(server.id) ?? 0;
        const msg = messages[cursor % messages.length];
        infoCursors.set(server.id, cursor + 1);
        if (typeof msg === "string" && msg.trim().length > 0) {
          const t = sdk.getTheme(server.id);
          void server.sendChat(`${t.chat.info}${msg}`).catch((error) => {
            sdk.logger.warn("InfoMessage broadcast failed", { serverId: server.id, error: String(error) });
          });
        }
      }, 15000);
      infoTimers.set(server.id, timer);
    });

    sdk.events.on("serverStop", ({ server }) => {
      const timer = infoTimers.get(server.id);
      if (timer) {
        clearInterval(timer);
        infoTimers.delete(server.id);
      }
    });

    sdk.events.on("mapBegin", async ({ server, map }) => {
      if (!map || map.authorTime <= 0) {
        return;
      }
      const enabled = sdk.settings.getEffective<boolean>(server.id, "autotime", "enabled", false);
      if (!enabled) {
        return;
      }
      const multiplier = sdk.settings.getEffective<number>(server.id, "autotime", "multiplier", 7);
      const minSec = sdk.settings.getEffective<number>(server.id, "autotime", "minSec", 180);
      const maxSec = sdk.settings.getEffective<number>(server.id, "autotime", "maxSec", 600);
      const computed = Math.max(minSec, Math.min(maxSec, Math.round((map.authorTime / 1000) * multiplier)));
      try {
        await server.rpc.call("SetModeScriptSettings", { S_TimeLimit: computed });
        const t = sdk.getTheme(server.id);
        await server.sendChat(`${t.chat.info}Autotime set map limit to ${t.chat.accent}${formatSecondsClock(computed)}`);
      } catch (error) {
        sdk.logger.warn("Autotime SetModeScriptSettings failed", {
          serverId: server.id,
          computed,
          error: String(error),
        });
      }
    });

    sdk.events.on("playerConnect", async ({ server, login, nation, isSpectator }) => {
      sessionJoinAt.set(`${server.id}:${login}`, Math.floor(Date.now() / 1000));
      const announce = sdk.settings.getEffective<boolean>(server.id, "chat", "joinLeave", true);
      if (!announce) return;
      const t = sdk.getTheme(server.id);
      const stored = sdk.players.getByLogin(login);
      const roleLabel = resolveRoleLabel(server.id, login);
      const playerLabel = sdk.formatPlayer(server.id, login, t.chat.muted);
      const country = extractCountry(nation || stored?.nation);
      const fromPart = country ? ` ${t.chat.muted}from ${t.chat.text}${country}` : "";
      const specPart = isSpectator ? ` ${t.chat.muted}(Spectator)` : "";

      const extras: string[] = [];
      const localRecs = sdk.services.get<LocalRecordStore>("local-records");
      const mapsSvc = sdk.services.get<MapStore>("maps");
      if (localRecs) {
        const recCount = localRecs.getPlayerRecordCount(login);
        let rankPart = "";
        if (mapsSvc && recCount > 0) {
          const mapLaps = new Map<string, number>();
          for (const m of mapsSvc.getServerPool(server.id)) {
            mapLaps.set(m.uid, mapLapCount(m));
          }
          const rankings = localRecs.getServerRankings(mapLaps, 500);
          const entry = rankings.find((r) => r.playerLogin === login);
          if (entry) {
            rankPart = `Rank ${t.chat.recordLocal}#${entry.rank}${t.chat.muted} `;
          }
        }
        if (recCount > 0) {
          extras.push(`${rankPart}(${t.chat.accent}${recCount}${t.chat.muted} rec${recCount === 1 ? "" : "s"})`);
        }
      }
      if (stored && stored.timePlayed > 0) {
        extras.push(`Playtime: ${t.chat.text}${formatPlaytime(stored.timePlayed)}`);
      }
      const extraSuffix = extras.length > 0 ? ` ${t.chat.muted}| ${extras.join(` ${t.chat.muted}| `)}` : "";

      await server.sendChat(
        `${t.chat.accent}${roleLabel} ${playerLabel} ${t.chat.muted}(${t.chat.text}${login}${t.chat.muted})${fromPart} ${t.chat.success}joined!${specPart}${extraSuffix}`
      );
    });

    sdk.events.on("playerDisconnect", async ({ server, login }) => {
      const joinKey = `${server.id}:${login}`;
      const joinedAt = sessionJoinAt.get(joinKey);
      sessionJoinAt.delete(joinKey);
      const announce = sdk.settings.getEffective<boolean>(server.id, "chat", "joinLeave", true);
      if (!announce) return;
      const t = sdk.getTheme(server.id);
      const stored = sdk.players.getByLogin(login);
      const roleLabel = resolveRoleLabel(server.id, login);
      const playerLabel = sdk.formatPlayer(server.id, login, t.chat.muted);
      const country = extractCountry(stored?.nation);
      const fromPart = country ? ` ${t.chat.muted}from ${t.chat.text}${country}` : "";
      const sessionSec = joinedAt ? Math.max(0, Math.floor(Date.now() / 1000) - joinedAt) : 0;
      const sessionPart =
        sessionSec > 0 ? ` ${t.chat.muted}| Session: ${t.chat.text}${formatPlaytime(sessionSec)}` : "";
      await server.sendChat(
        `${t.chat.accent}${roleLabel} ${playerLabel} ${t.chat.muted}(${t.chat.text}${login}${t.chat.muted})${fromPart} ${t.chat.muted}left!${sessionPart}`
      );
    });

    sdk.manialink.registerAction("inv:win:close", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (server) {
        await sdk.hud.closeWindow(server, actionCtx.login);
      }
    });

    sdk.manialink.registerActionPrefix("inv:hud:save:", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const widgetId = actionCtx.action.slice("inv:hud:save:".length);
      if (!sdk.hud.store.listDefaults().some((d) => d.widgetId === widgetId)) {
        return;
      }
      const posX = Number.parseFloat(actionCtx.entries.pos_x ?? "");
      const posY = Number.parseFloat(actionCtx.entries.pos_y ?? "");
      if (!Number.isFinite(posX) || !Number.isFinite(posY)) {
        return;
      }
      const saved = sdk.hud.store.savePosition({
        playerLogin: actionCtx.login,
        gameMode: "default",
        widgetId,
        posX,
        posY,
      });
      await server.sendChatToLogin(actionCtx.login, `Saved ${widgetId} position (${saved.posX}, ${saved.posY}).`);
      await sdk.hud.renderPlayer(server, actionCtx.login, true);
    });

    sdk.chat.register({
      name: "hud",
      summary: "HUD layout controls (/hud move|lock|reset|hide|show|pos)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const sub = (cmd.args[0] ?? "").toLowerCase();
        if (sub === "move") {
          sdk.hud.store.setMoveMode(cmd.serverId, cmd.login, true);
          await sdk.hud.renderPlayer(server, cmd.login, true);
          await cmd.reply(
            `${t.chat.info}HUD move mode enabled — drag widgets with your mouse, then type ${t.chat.accent}/hud lock${t.chat.text}.`
          );
          return;
        }
        if (sub === "lock") {
          sdk.hud.store.setMoveMode(cmd.serverId, cmd.login, false);
          await sdk.hud.renderPlayer(server, cmd.login, true);
          await cmd.reply(`${t.chat.success}HUD locked.`);
          return;
        }
        if (sub === "reset") {
          sdk.hud.store.resetPlayer(cmd.login);
          sdk.hud.store.setMoveMode(cmd.serverId, cmd.login, false);
          await sdk.hud.renderPlayer(server, cmd.login, true);
          await cmd.reply(`${t.chat.success}HUD positions reset to defaults.`);
          return;
        }
        if (sub === "hide" || sub === "show") {
          const widgetId = cmd.args[1] ?? "";
          const ok = sdk.hud.store.setVisibility(cmd.login, "default", widgetId, sub === "show");
          if (!ok) {
            const valid = sdk.hud.store
              .listDefaults()
              .map((d) => d.widgetId)
              .join(", ");
            await cmd.reply(`${t.chat.warning}Unknown widget "${widgetId}". Available: ${t.chat.accent}${valid}`);
            return;
          }
          await sdk.hud.renderPlayer(server, cmd.login, true);
          await cmd.reply(`Widget ${t.chat.accent}${widgetId}${t.chat.text} ${sub === "show" ? "shown" : "hidden"}.`);
          return;
        }
        if (sub === "pos") {
          const widgetId = cmd.args[1] ?? "";
          const x = Number.parseFloat(cmd.args[2] ?? "");
          const y = Number.parseFloat(cmd.args[3] ?? "");
          if (!widgetId || !Number.isFinite(x) || !Number.isFinite(y)) {
            await cmd.reply(`Usage: ${t.chat.accent}/hud pos <widgetId> <x> <y>`);
            return;
          }
          if (!sdk.hud.store.listDefaults().some((d) => d.widgetId === widgetId)) {
            const valid = sdk.hud.store
              .listDefaults()
              .map((d) => d.widgetId)
              .join(", ");
            await cmd.reply(`${t.chat.warning}Unknown widget "${widgetId}". Available: ${t.chat.accent}${valid}`);
            return;
          }
          const saved = sdk.hud.store.savePosition({
            playerLogin: cmd.login,
            gameMode: "default",
            widgetId,
            posX: x,
            posY: y,
          });
          await sdk.hud.renderPlayer(server, cmd.login, true);
          await cmd.reply(`Moved ${t.chat.accent}${widgetId}${t.chat.text} to (${saved.posX}, ${saved.posY}).`);
          return;
        }
        const valid = sdk.hud.store
          .listDefaults()
          .map((d) => d.widgetId)
          .join(", ");
        await cmd.reply(
          `Usage: ${t.chat.accent}/hud move | lock | reset | hide <id> | show <id> | pos <id> <x> <y> ${t.chat.muted}(${valid})`
        );
      },
    });

    sdk.chat.register({
      name: "theme",
      summary: "Configure server theme colors (/theme list|set|reset)",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const sub = (cmd.args[0] ?? "list").toLowerCase();
        const validTokens = Object.keys(sdk.theme.defaults) as ThemeToken[];

        if (sub === "list") {
          const preview = validTokens
            .map((token) => `${t.chat[token]}${token}${t.chat.muted}(#${t.hex[token]})`)
            .join(" ");
          const colorNames = Object.keys(sdk.theme.palette).join(", ");
          await cmd.reply(`Theme: ${preview} ${t.chat.muted}| Colors: ${colorNames}`);
          return;
        }

        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.SETTINGS_EDIT)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.SETTINGS_EDIT}).`);
          return;
        }

        if (sub === "set") {
          const token = cmd.args[1] as ThemeToken | undefined;
          const colorArg = cmd.args[2] ?? "";
          const scope = cmd.args[3] === "global" ? "global" : cmd.serverId;
          if (!token || !validTokens.includes(token)) {
            await cmd.reply(`${t.chat.warning}Invalid token. Available: ${validTokens.join(", ")}`);
            return;
          }
          const parsed = sdk.theme.parseColorToHex(colorArg);
          if (!parsed) {
            await cmd.reply(
              `${t.chat.warning}Invalid color "${colorArg}". Use a named color (${Object.keys(sdk.theme.palette).join(", ")}) or #RRGGBB.`
            );
            return;
          }
          sdk.settings.set(scope, "theme", token, parsed);
          await sdk.hud.renderServer(server, true);
          const updated = sdk.getTheme(cmd.serverId);
          await cmd.reply(
            `${updated.chat.success}Updated theme.${token} (${scope}) to ${updated.chat[token]}#${parsed}${updated.chat.text}.`
          );
          return;
        }

        if (sub === "reset") {
          const scope = cmd.args[1] === "global" ? "global" : cmd.serverId;
          for (const token of validTokens) {
            sdk.settings.remove(scope, "theme", token);
          }
          await sdk.hud.renderServer(server, true);
          await cmd.reply(`${t.chat.success}Reset theme (${scope}) to defaults.`);
          return;
        }

        await cmd.reply(
          `Usage: ${t.chat.accent}/theme list | /theme set <token> <color> [global] | /theme reset [global]`
        );
      },
    });

    sdk.chat.register({
      name: "admin",
      summary: "Run admin commands (shorthand: //command)",
      usage: "/admin <subcommand> [args] or //<subcommand> [args]",
      subcommands: [
        { name: "skip", summary: "Skip to the next map immediately" },
        { name: "res", aliases: ["restart"], summary: "Restart the current map immediately" },
        { name: "ext", aliases: ["extend"], summary: "Temporarily change current map time limit", usage: "//ext <±minutes|set <min>|reset>" },
        { name: "timelimit", summary: "Set permanent default TimeAttack limit (saved to match settings)", usage: "//timelimit <minutes>" },
        { name: "pass", summary: "Force the active vote to pass" },
        { name: "cancel", summary: "Cancel the active vote" },
        { name: "kick", summary: "Kick a player from the server", usage: "//kick <login> [reason]" },
        { name: "ban", summary: "Ban a player from the server", usage: "//ban <login> [reason]" },
        { name: "unban", summary: "Remove a player from the ban list", usage: "//unban <login>" },
        { name: "black", aliases: ["blacklist"], summary: "Blacklist a player", usage: "//black <login>" },
        { name: "unblack", aliases: ["unblacklist"], summary: "Remove a player from the blacklist", usage: "//unblack <login>" },
        { name: "mute", aliases: ["ignore"], summary: "Mute a player in chat", usage: "//mute <login>" },
        { name: "unmute", aliases: ["unignore"], summary: "Unmute a player in chat", usage: "//unmute <login>" },
        { name: "forcespec", aliases: ["spec"], summary: "Force a player into spectator mode", usage: "//spec <login>" },
        { name: "forceplay", aliases: ["play"], summary: "Release a player from spectator mode", usage: "//play <login>" },
        { name: "warn", summary: "Send a warning message to a player", usage: "//warn <login> [reason]" },
        { name: "guest", summary: "Add a player to the guest list", usage: "//guest <login>" },
        { name: "unguest", summary: "Remove a player from the guest list", usage: "//unguest <login>" },
        { name: "group", summary: "Manage admin groups and permissions", usage: "//group <list|create|delete|add|remove|grant|revoke> ..." },
        { name: "autotime", summary: "Configure automatic dynamic time limit", usage: "//autotime <on|off|mult <N>|min <sec>|max <sec>>" },
        { name: "info", summary: "Show server runtime info and current settings" },
        { name: "joinleave", summary: "Toggle join/leave chat announcements", usage: "//joinleave <on|off>" },
        { name: "delrec", summary: "Delete a player's local record on the current map", usage: "//delrec <login>" },
        { name: "getbanlist", summary: "List banned logins" },
        { name: "getblacklist", summary: "List blacklisted logins" },
        { name: "getguestlist", summary: "List guest logins" },
        { name: "getignorelist", summary: "List muted/ignored logins" },
        { name: "cleanbanlist", summary: "Clear the entire ban list" },
        { name: "cleanblacklist", summary: "Clear the entire blacklist" },
        { name: "name", summary: "Set the server name", usage: "//name <server name>" },
        { name: "comment", summary: "Set the server description", usage: "//comment <description>" },
        { name: "password", summary: "Set or clear the player password", usage: "//password [pass]" },
        { name: "specpassword", summary: "Set or clear the spectator password", usage: "//specpassword [pass]" },
        { name: "maxplayers", summary: "Set maximum player slots", usage: "//maxplayers <count>" },
        { name: "maxspectators", summary: "Set maximum spectator slots", usage: "//maxspectators <count>" },
        { name: "chattime", summary: "Set podium chat time in milliseconds", usage: "//chattime <ms>" },
        { name: "planets", summary: "Show server planet balance" },
        { name: "pay", summary: "Send planets from server to a player", usage: "//pay <login> <amount> [label]" },
        { name: "endround", summary: "Force end of current round" },
        { name: "endwu", summary: "End current warmup" },
        { name: "pause", summary: "Pause the current match" },
        { name: "resume", summary: "Resume a paused match" },
        { name: "rskip", summary: "Skip map keeping current match state" },
        { name: "rres", summary: "Restart map without full reset" },
        { name: "mode", aliases: ["ta", "rounds", "laps", "cup", "team"], summary: "Switch game mode or reload current ModeScript", usage: "//mode <ta|rounds|laps|cup|team|reload>" },
        { name: "script", summary: "Load a specific ModeScript file", usage: "//script <scriptName>" },
        { name: "channel", aliases: ["c"], summary: "Send a message to admin-only chat", usage: "//c <message>" },
      ],
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const action = (cmd.args[0] ?? "").toLowerCase();
        if (!action) {
          await cmd.reply(
            `Usage: ${t.chat.accent}/admin <skip|res|extend|pass|cancel|kick|ban|mute|unmute|forcespec|forceplay|delrec|group|autotime|info|joinleave>`
          );
          return;
        }

        const requirePerm = async (permission: string): Promise<boolean> => {
          if (!sdk.hasPermission(cmd.serverId, cmd.login, permission)) {
            await cmd.reply(`${t.chat.error}Permission denied (${permission}).`);
            return false;
          }
          return true;
        };

        const adminLabel = sdk.formatPlayer(cmd.serverId, cmd.login);

        switch (action) {
          case "skip":
            if (!(await requirePerm(PERMISSIONS.MAP_SKIP))) return;
            await cmd.broadcast(`Admin ${adminLabel} skipped the map.`);
            await server.skipMap();
            break;
          case "res":
          case "restart":
            if (!(await requirePerm(PERMISSIONS.MAP_RESTART))) return;
            await cmd.broadcast(`Admin ${adminLabel} restarted the map.`);
            await server.restartMap();
            break;
          case "timelimit": {
            if (!(await requirePerm(PERMISSIONS.MAP_EXTEND))) return;
            const parsed = Number.parseFloat(cmd.args[1] ?? "");
            if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1440) {
              await cmd.reply(`Usage: ${t.chat.accent}//timelimit <minutes>${t.chat.text} (e.g. //timelimit 5)`);
              return;
            }
            const res = await server.setBaseLimit(parsed);
            if (!res.ok) {
              await cmd.reply(`${t.chat.warning}${res.reason}`);
              return;
            }
            if (res.kind === "time") {
              await cmd.broadcast(
                `Admin ${adminLabel} set default time limit to ${t.chat.accent}${formatSecondsClock(res.newLimit)}`
              );
            } else {
              await cmd.broadcast(`Admin ${adminLabel} set default points limit to ${t.chat.accent}${res.newLimit}`);
            }
            break;
          }
          case "ext":
          case "extend": {
            if (!(await requirePerm(PERMISSIONS.MAP_EXTEND))) return;
            const rawArg = cmd.args[1]?.trim().toLowerCase();
            if (rawArg === "set") {
              const parsed = Number.parseFloat(cmd.args[2] ?? "");
              if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1440) {
                await cmd.reply(`Usage: ${t.chat.accent}//ext set <minutes>${t.chat.text} (temporary for current map)`);
                return;
              }
              const res = await server.setTempLimit(parsed);
              if (!res.ok) {
                await cmd.reply(`${t.chat.warning}${res.reason}`);
                return;
              }
              if (res.kind === "time") {
                await cmd.broadcast(
                  `Admin ${adminLabel} set current map time limit to ${t.chat.accent}${formatSecondsClock(res.newLimit)}`
                );
              } else {
                await cmd.broadcast(`Admin ${adminLabel} set current map points limit to ${t.chat.accent}${res.newLimit}`);
              }
              break;
            }
            if (rawArg === "reset" || rawArg === "default") {
              const res = await server.resetLimit();
              if (!res.ok) {
                await cmd.reply(`${t.chat.warning}${res.reason}`);
                return;
              }
              if (res.kind === "time") {
                await cmd.broadcast(
                  `Admin ${adminLabel} reset time limit to ${t.chat.accent}${formatSecondsClock(res.newLimit)}`
                );
              } else {
                await cmd.broadcast(`Admin ${adminLabel} reset points limit to ${t.chat.accent}${res.newLimit}`);
              }
              break;
            }
            let amount: number | undefined;
            if (cmd.args[1] !== undefined) {
              const parsed = Number.parseFloat(cmd.args[1]);
              if (!Number.isFinite(parsed) || parsed === 0 || Math.abs(parsed) > 1440) {
                await cmd.reply(`${t.chat.warning}Invalid amount "${cmd.args[1]}". Use minutes (e.g. 5, -5) or "reset".`);
                return;
              }
              amount = parsed;
            }
            const res = await server.extendLimit(amount);
            if (!res.ok) {
              await cmd.reply(`${t.chat.warning}${res.reason}`);
              return;
            }
            if (res.kind === "time") {
              const verb = res.addedSeconds < 0 ? "reduced" : "extended";
              await cmd.broadcast(
                `Admin ${adminLabel} ${verb} time limit by ${t.chat.accent}${formatSecondsClock(Math.abs(res.addedSeconds))} ${t.chat.muted}(${formatSecondsClock(res.newLimit)})`
              );
            } else {
              const verb = res.addedPoints < 0 ? "reduced" : "extended";
              await cmd.broadcast(
                `Admin ${adminLabel} ${verb} points limit by ${t.chat.accent}${Math.abs(res.addedPoints)} ${t.chat.muted}(${res.newLimit})`
              );
            }
            break;
          }
          case "pass": {
            if (!(await requirePerm(PERMISSIONS.VOTE_MANAGE))) return;
            const votes = sdk.services.get<VoteManager>("votes");
            const passed = votes?.passVote(cmd.serverId) ?? null;
            if (!passed) {
              await cmd.reply(`${t.chat.muted}No active vote.`);
              return;
            }
            if (passed.kind === "skip") {
              await cmd.broadcast(`${t.chat.success}Vote passed: skipping map!`);
              await server.skipMap();
            } else if (passed.kind === "restart") {
              await cmd.broadcast(`${t.chat.success}Vote passed: restarting map!`);
              await server.restartMap();
            } else if (passed.kind === "extend") {
              await server.extendLimit();
              await cmd.broadcast(`${t.chat.success}Vote passed: extended map limit!`);
            }
            await sdk.hud.renderServer(server);
            break;
          }
          case "cancel": {
            if (!(await requirePerm(PERMISSIONS.VOTE_MANAGE))) return;
            const votes = sdk.services.get<VoteManager>("votes");
            const cancelled = votes?.cancelVote(cmd.serverId) ?? null;
            if (!cancelled) {
              await cmd.reply(`${t.chat.muted}No active vote.`);
              return;
            }
            await cmd.broadcast(`Admin ${adminLabel} cancelled the vote.`);
            await sdk.hud.renderServer(server);
            break;
          }
          case "kick": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_KICK))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin kick <login> [reason]`);
              return;
            }
            await server.kickPlayer(target, cmd.args.slice(2).join(" "));
            await cmd.broadcast(`Admin ${adminLabel} kicked ${sdk.formatPlayer(cmd.serverId, target)}.`);
            break;
          }
          case "ban": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BAN))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin ban <login> [reason]`);
              return;
            }
            await server.banPlayer(target, cmd.args.slice(2).join(" "));
            await cmd.broadcast(`Admin ${adminLabel} banned ${sdk.formatPlayer(cmd.serverId, target)}.`);
            break;
          }
          case "mute":
          case "ignore": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_MUTE))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin mute <login>`);
              return;
            }
            await server.mutePlayer(target);
            await cmd.broadcast(`Admin ${adminLabel} muted ${sdk.formatPlayer(cmd.serverId, target)}.`);
            break;
          }
          case "unmute":
          case "unignore": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_MUTE))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin unmute <login>`);
              return;
            }
            await server.unmutePlayer(target);
            await cmd.broadcast(`Admin ${adminLabel} unmuted ${sdk.formatPlayer(cmd.serverId, target)}.`);
            break;
          }
          case "forcespec":
          case "spec": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_FORCE_SPEC))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin forcespec <login>`);
              return;
            }
            await server.forceSpectator(target, 1);
            await cmd.broadcast(`Admin ${adminLabel} moved ${sdk.formatPlayer(cmd.serverId, target)} to spectators.`);
            break;
          }
          case "forceplay":
          case "play": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_FORCE_SPEC))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin forceplay <login>`);
              return;
            }
            await server.forceSpectator(target, 2);
            await server.forceSpectator(target, 0);
            await cmd.broadcast(`Admin ${adminLabel} released ${sdk.formatPlayer(cmd.serverId, target)} to play.`);
            break;
          }
          case "group": {
            if (!(await requirePerm(PERMISSIONS.ADMIN_MANAGE))) return;
            const sub = (cmd.args[1] ?? "list").toLowerCase();
            if (sub === "list") {
              const groups = sdk.adminGroups.listGroups();
              if (groups.length === 0) {
                await cmd.reply(
                  `${t.chat.muted}No admin groups configured. Create one with ${t.chat.accent}/admin group create <name>`
                );
                return;
              }
              const summary = groups
                .map(
                  (g) => `${t.chat.accent}${g.name}${t.chat.muted}(${g.scope}:${g.members.length}m,${g.permissions.length}p)`
                )
                .join(" | ");
              await cmd.reply(`Admin Groups: ${summary}`);
              return;
            }
            const groupName = cmd.args[2] ?? "";
            if (sub === "create") {
              if (!groupName) {
                await cmd.reply(`Usage: ${t.chat.accent}/admin group create <name> [global|server]`);
                return;
              }
              const scope = cmd.args[3] === "server" ? cmd.serverId : "global";
              const created = sdk.adminGroups.createGroup(groupName, scope);
              await cmd.reply(`${t.chat.success}Created admin group "${created.name}" (${created.scope}).`);
              return;
            }
            const targetGroup =
              sdk.adminGroups.listGroups(cmd.serverId).find((g) => g.name.toLowerCase() === groupName.toLowerCase()) ??
              sdk.adminGroups.listGroups().find((g) => g.name.toLowerCase() === groupName.toLowerCase());
            if (!targetGroup) {
              await cmd.reply(`${t.chat.warning}Admin group "${groupName}" not found.`);
              return;
            }
            if (sub === "delete") {
              sdk.adminGroups.deleteGroup(targetGroup.name, targetGroup.scope);
              await sdk.hud.renderServer(server, true);
              await cmd.reply(`${t.chat.success}Deleted admin group "${targetGroup.name}".`);
              return;
            }
            const arg = cmd.args[3] ?? "";
            if (!arg) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin group ${sub} <group> <value>`);
              return;
            }
            if (sub === "add") {
              sdk.adminGroups.addMember(targetGroup.name, arg, targetGroup.scope);
              await sdk.hud.renderServer(server, true);
              await cmd.reply(`${t.chat.success}Added ${arg} to "${targetGroup.name}".`);
              return;
            }
            if (sub === "remove") {
              sdk.adminGroups.removeMember(targetGroup.name, arg, targetGroup.scope);
              await sdk.hud.renderServer(server, true);
              await cmd.reply(`${t.chat.success}Removed ${arg} from "${targetGroup.name}".`);
              return;
            }
            if (sub === "grant") {
              sdk.adminGroups.grantPermission(targetGroup.name, arg, targetGroup.scope);
              await sdk.hud.renderServer(server, true);
              await cmd.reply(`${t.chat.success}Granted "${arg}" to "${targetGroup.name}".`);
              return;
            }
            if (sub === "revoke") {
              sdk.adminGroups.revokePermission(targetGroup.name, arg, targetGroup.scope);
              await sdk.hud.renderServer(server, true);
              await cmd.reply(`${t.chat.success}Revoked "${arg}" from "${targetGroup.name}".`);
              return;
            }
            await cmd.reply(`Usage: ${t.chat.accent}/admin group <list|create|delete|add|remove|grant|revoke>`);
            break;
          }
          case "autotime": {
            if (!(await requirePerm(PERMISSIONS.SETTINGS_EDIT))) return;
            const sub = (cmd.args[1] ?? "status").toLowerCase();
            if (sub === "on") {
              const mult = Number.parseFloat(cmd.args[2] ?? "");
              const minSec = Number.parseInt(cmd.args[3] ?? "", 10);
              const maxSec = Number.parseInt(cmd.args[4] ?? "", 10);
              sdk.settings.set(cmd.serverId, "autotime", "enabled", true);
              if (Number.isFinite(mult) && mult > 0) sdk.settings.set(cmd.serverId, "autotime", "multiplier", mult);
              if (Number.isFinite(minSec) && minSec >= 30) sdk.settings.set(cmd.serverId, "autotime", "minSec", minSec);
              if (Number.isFinite(maxSec) && maxSec >= 60) sdk.settings.set(cmd.serverId, "autotime", "maxSec", maxSec);
              await cmd.reply(`${t.chat.success}Autotime enabled for ${cmd.serverId}.`);
              return;
            }
            if (sub === "off") {
              sdk.settings.set(cmd.serverId, "autotime", "enabled", false);
              await cmd.reply(`${t.chat.warning}Autotime disabled for ${cmd.serverId}.`);
              return;
            }
            const enabled = sdk.settings.getEffective<boolean>(cmd.serverId, "autotime", "enabled", false);
            const mult = sdk.settings.getEffective<number>(cmd.serverId, "autotime", "multiplier", 7);
            const minSec = sdk.settings.getEffective<number>(cmd.serverId, "autotime", "minSec", 180);
            const maxSec = sdk.settings.getEffective<number>(cmd.serverId, "autotime", "maxSec", 600);
            await cmd.reply(
              `Autotime: ${enabled ? `${t.chat.success}ON` : `${t.chat.muted}OFF`} ${t.chat.muted}(x${mult}, ${minSec}s..${maxSec}s)`
            );
            break;
          }
          case "info": {
            if (!(await requirePerm(PERMISSIONS.SETTINGS_EDIT))) return;
            const sub = (cmd.args[1] ?? "list").toLowerCase();
            const current = sdk.settings.getEffective<string[]>(cmd.serverId, "info", "messages", []);
            if (sub === "add") {
              const msg = cmd.args.slice(2).join(" ").trim();
              if (!msg) {
                await cmd.reply(`Usage: ${t.chat.accent}/admin info add <message>`);
                return;
              }
              sdk.settings.set(cmd.serverId, "info", "messages", [...current, msg]);
              await cmd.reply(`${t.chat.success}Added info message (#${current.length + 1}).`);
              return;
            }
            if (sub === "clear") {
              sdk.settings.set(cmd.serverId, "info", "messages", []);
              await cmd.reply(`${t.chat.warning}Cleared all info messages.`);
              return;
            }
            if (sub === "interval") {
              const sec = Number.parseInt(cmd.args[2] ?? "", 10);
              if (!Number.isFinite(sec) || sec < 15) {
                await cmd.reply(`Usage: ${t.chat.accent}/admin info interval <seconds>=15`);
                return;
              }
              sdk.settings.set(cmd.serverId, "info", "intervalSec", sec);
              await cmd.reply(`${t.chat.success}Info message interval set to ${sec}s.`);
              return;
            }
            const intervalSec = sdk.settings.getEffective<number>(cmd.serverId, "info", "intervalSec", 180);
            await cmd.reply(
              `Info messages (${t.chat.accent}${current.length}${t.chat.text}, every ${intervalSec}s)${current.length > 0 ? `: ${current.join(" | ")}` : ""}`
            );
            break;
          }
          case "joinleave": {
            if (!(await requirePerm(PERMISSIONS.SETTINGS_EDIT))) return;
            const sub = (cmd.args[1] ?? "").toLowerCase();
            if (sub !== "on" && sub !== "off") {
              const enabled = sdk.settings.getEffective<boolean>(cmd.serverId, "chat", "joinLeave", true);
              await cmd.reply(
                `Join/Leave messages: ${enabled ? `${t.chat.success}ON` : `${t.chat.muted}OFF`} ${t.chat.muted}(/admin joinleave on|off)`
              );
              return;
            }
            sdk.settings.set(cmd.serverId, "chat", "joinLeave", sub === "on");
            await cmd.reply(`${t.chat.success}Join/Leave messages turned ${sub.toUpperCase()}.`);
            break;
          }
          case "delrec": {
            if (!(await requirePerm(PERMISSIONS.RECORDS_DELETE))) return;
            const target = cmd.args[1];
            const map = server.snapshot().currentMap;
            if (!target || !map) {
              await cmd.reply(`Usage: ${t.chat.accent}/admin delrec <login>`);
              return;
            }
            const localRecords = sdk.services.get<LocalRecordStore>("local-records");
            const deleted = localRecords?.deleteRecord(map.uid, target, mapLapCount(map)) ?? false;
            await cmd.reply(
              deleted
                ? `${t.chat.success}Deleted local record for ${sdk.formatPlayer(cmd.serverId, target, t.chat.success)}.`
                : `${t.chat.muted}No record found for ${target}.`
            );
            break;
          }
          case "unban": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BAN))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}//unban <login>`);
              return;
            }
            await server.unbanPlayer(target);
            await cmd.broadcast(`Admin ${adminLabel} unbanned ${target}.`);
            break;
          }
          case "black":
          case "blacklist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BLACKLIST))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}//black <login>`);
              return;
            }
            await server.blacklistPlayer(target);
            await cmd.broadcast(`Admin ${adminLabel} blacklisted ${sdk.formatPlayer(cmd.serverId, target)}.`);
            break;
          }
          case "unblack":
          case "unblacklist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BLACKLIST))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}//unblack <login>`);
              return;
            }
            await server.unblacklistPlayer(target);
            await cmd.broadcast(`Admin ${adminLabel} removed ${target} from the blacklist.`);
            break;
          }
          case "guest": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_GUEST))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}//guest <login>`);
              return;
            }
            await server.addGuest(target);
            await cmd.reply(`${t.chat.success}Added ${target} to the guest list.`);
            break;
          }
          case "unguest": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_GUEST))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}//unguest <login>`);
              return;
            }
            await server.removeGuest(target);
            await cmd.reply(`${t.chat.success}Removed ${target} from the guest list.`);
            break;
          }
          case "warn": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_WARN))) return;
            const target = cmd.args[1];
            if (!target) {
              await cmd.reply(`Usage: ${t.chat.accent}//warn <login> [reason]`);
              return;
            }
            const reason = cmd.args.slice(2).join(" ").trim() || "Please follow the server rules.";
            await server.sendNoticeToLogin(target, `${t.chat.warning}WARNING: ${t.chat.text}${reason}`, cmd.login, 2);
            await server.sendChatToLogin(target, `${t.chat.warning}[WARNING] ${t.chat.text}${reason}`);
            await cmd.broadcast(
              `Admin ${adminLabel} warned ${sdk.formatPlayer(cmd.serverId, target)}: ${t.chat.warning}${reason}`
            );
            break;
          }
          case "getbanlist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BAN))) return;
            const list = await server.getBanList();
            await cmd.reply(`Ban list (${list.length}): ${list.length > 0 ? list.slice(0, 20).join(", ") : `${t.chat.muted}empty`}`);
            break;
          }
          case "getblacklist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BLACKLIST))) return;
            const list = await server.getBlackList();
            await cmd.reply(`Black list (${list.length}): ${list.length > 0 ? list.slice(0, 20).join(", ") : `${t.chat.muted}empty`}`);
            break;
          }
          case "getguestlist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_GUEST))) return;
            const list = await server.getGuestList();
            await cmd.reply(`Guest list (${list.length}): ${list.length > 0 ? list.slice(0, 20).join(", ") : `${t.chat.muted}empty`}`);
            break;
          }
          case "getignorelist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_MUTE))) return;
            const list = await server.getIgnoreList();
            await cmd.reply(`Ignore list (${list.length}): ${list.length > 0 ? list.slice(0, 20).join(", ") : `${t.chat.muted}empty`}`);
            break;
          }
          case "cleanbanlist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BAN))) return;
            await server.cleanBanList();
            await cmd.reply(`${t.chat.success}Cleared ban list.`);
            break;
          }
          case "cleanblacklist": {
            if (!(await requirePerm(PERMISSIONS.PLAYER_BLACKLIST))) return;
            await server.cleanBlackList();
            await cmd.reply(`${t.chat.success}Cleared and saved blacklist.`);
            break;
          }
          case "name": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const newName = cmd.args.slice(1).join(" ").trim();
            if (!newName) {
              await cmd.reply(`Usage: ${t.chat.accent}//name <server name>`);
              return;
            }
            await server.rpc.call("SetServerName", newName);
            await cmd.reply(`${t.chat.success}Server name updated.`);
            break;
          }
          case "comment": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const newComment = cmd.args.slice(1).join(" ").trim();
            await server.rpc.call("SetServerComment", newComment);
            await cmd.reply(`${t.chat.success}Server comment updated.`);
            break;
          }
          case "password": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const pwd = cmd.args[1] ?? "";
            await server.rpc.call("SetServerPassword", pwd);
            await cmd.reply(pwd ? `${t.chat.success}Server password set.` : `${t.chat.warning}Server password cleared.`);
            break;
          }
          case "specpassword": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const pwd = cmd.args[1] ?? "";
            await server.rpc.call("SetServerPasswordForSpectator", pwd);
            await cmd.reply(pwd ? `${t.chat.success}Spectator password set.` : `${t.chat.warning}Spectator password cleared.`);
            break;
          }
          case "maxplayers": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const count = Number.parseInt(cmd.args[1] ?? "", 10);
            if (!Number.isFinite(count) || count < 1 || count > 255) {
              await cmd.reply(`Usage: ${t.chat.accent}//maxplayers <1..255>`);
              return;
            }
            await server.rpc.call("SetMaxPlayers", count);
            await cmd.reply(`${t.chat.success}Max players set to ${count}.`);
            break;
          }
          case "maxspectators": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const count = Number.parseInt(cmd.args[1] ?? "", 10);
            if (!Number.isFinite(count) || count < 0 || count > 255) {
              await cmd.reply(`Usage: ${t.chat.accent}//maxspectators <0..255>`);
              return;
            }
            await server.rpc.call("SetMaxSpectators", count);
            await cmd.reply(`${t.chat.success}Max spectators set to ${count}.`);
            break;
          }
          case "chattime": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const ms = Number.parseInt(cmd.args[1] ?? "", 10);
            if (!Number.isFinite(ms) || ms < 0 || ms > 60000) {
              await cmd.reply(`Usage: ${t.chat.accent}//chattime <0..60000 ms>`);
              return;
            }
            await server.rpc.call("SetChatTime", ms);
            await cmd.reply(`${t.chat.success}Podium chat time set to ${ms}ms.`);
            break;
          }
          case "planets": {
            if (!(await requirePerm(PERMISSIONS.SERVER_PLANETS))) return;
            const balance = await server.getServerPlanets();
            await cmd.reply(`Server balance: ${t.chat.recordDedi}${balance} Planets`);
            break;
          }
          case "pay": {
            if (!(await requirePerm(PERMISSIONS.SERVER_PLANETS))) return;
            const target = cmd.args[1]?.trim() ?? "";
            const amount = Number.parseInt(cmd.args[2] ?? "", 10);
            const label = cmd.args.slice(3).join(" ").trim() || "Server Payout";
            if (!target || !Number.isFinite(amount) || amount < 10 || amount > 1000000) {
              await cmd.reply(`Usage: ${t.chat.accent}//pay <login> <10..1000000> [label]`);
              return;
            }
            const billId = await server.payPlanets(target, amount, label);
            await cmd.reply(
              `${t.chat.success}Paid ${t.chat.recordDedi}${amount} Planets${t.chat.success} to ${target} (bill #${billId}).`
            );
            break;
          }
          case "endround": {
            if (!(await requirePerm(PERMISSIONS.MAP_SKIP))) return;
            await server.endRound();
            await cmd.broadcast(`Admin ${adminLabel} ended the current round.`);
            break;
          }
          case "endwu": {
            if (!(await requirePerm(PERMISSIONS.MAP_SKIP))) return;
            await server.endWarmUp();
            await cmd.broadcast(`Admin ${adminLabel} ended warm-up.`);
            break;
          }
          case "pause": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            await server.setPause(true);
            await cmd.broadcast(`Admin ${adminLabel} paused the match.`);
            break;
          }
          case "resume": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            await server.setPause(false);
            await cmd.broadcast(`Admin ${adminLabel} resumed the match.`);
            break;
          }
          case "rskip": {
            if (!(await requirePerm(PERMISSIONS.MAP_SKIP))) return;
            await server.rpc.call("NextMap", true);
            await cmd.broadcast(`Admin ${adminLabel} skipped the map (scores reset).`);
            break;
          }
          case "rres": {
            if (!(await requirePerm(PERMISSIONS.MAP_RESTART))) return;
            await server.rpc.call("RestartMap", true);
            await cmd.broadcast(`Admin ${adminLabel} restarted the map (scores reset).`);
            break;
          }
          case "ta":
          case "rounds":
          case "laps":
          case "cup":
          case "team":
          case "mode": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const scriptMap: Record<string, string> = {
              ta: "TimeAttack.Script.txt",
              timeattack: "TimeAttack.Script.txt",
              round: "Rounds.Script.txt",
              rounds: "Rounds.Script.txt",
              laps: "Laps.Script.txt",
              cup: "Cup.Script.txt",
              team: "Team.Script.txt",
            };
            let scriptName = "";
            if (action === "mode") {
              const rawArg = (cmd.args[1] ?? "").trim();
              const lowerArg = rawArg.toLowerCase();
              if (lowerArg === "reload") {
                const rawScript = await server.rpc.call("GetScriptName");
                if (typeof rawScript === "object" && rawScript !== null && !Array.isArray(rawScript)) {
                  const s = rawScript as Record<string, unknown>;
                  const cur = typeof s.CurrentValue === "string" ? s.CurrentValue : "";
                  const next = typeof s.NextValue === "string" ? s.NextValue : "";
                  scriptName = cur === "<in-development>" || !cur ? next : cur;
                }
                if (!scriptName) {
                  await cmd.reply(`${t.chat.error}Unable to determine current ModeScript name.`);
                  return;
                }
              } else if (lowerArg in scriptMap) {
                scriptName = scriptMap[lowerArg] ?? "";
              } else if (rawArg) {
                scriptName = rawArg.toLowerCase().endsWith(".script.txt") ? rawArg : `${rawArg}.Script.txt`;
              }
            } else {
              scriptName = scriptMap[action] ?? "";
            }
            if (!scriptName || scriptName.includes("..")) {
              await cmd.reply(
                `Usage: ${t.chat.accent}//mode <reload|ta|rounds|laps|cup|team|Script.txt>`
              );
              return;
            }
            await server.rpc.call("SetScriptName", scriptName);
            const verb = action === "mode" && (cmd.args[1] ?? "").trim().toLowerCase() === "reload"
              ? "reloaded game mode"
              : "switched next game mode to";
            await cmd.broadcast(
              `Admin ${adminLabel} ${verb} ${t.chat.accent}${scriptName}${t.chat.text} (takes effect on next map/restart).`
            );
            break;
          }
          case "script": {
            if (!(await requirePerm(PERMISSIONS.SERVER_CONTROL))) return;
            const key = cmd.args[1]?.trim() ?? "";
            const rawVal = cmd.args[2];
            if (!key || rawVal === undefined) {
              await cmd.reply(`Usage: ${t.chat.accent}//script <SettingKey> <value>`);
              return;
            }
            let parsedVal: string | number | boolean = rawVal;
            if (rawVal.toLowerCase() === "true") parsedVal = true;
            else if (rawVal.toLowerCase() === "false") parsedVal = false;
            else if (/^-?\d+(\.\d+)?$/.test(rawVal)) parsedVal = Number(rawVal);
            await server.rpc.call("SetModeScriptSettings", { [key]: parsedVal });
            await cmd.reply(`${t.chat.success}Set ModeScript setting ${t.chat.accent}${key}${t.chat.text} = ${String(parsedVal)}`);
            break;
          }
          case "channel":
          case "c": {
            if (!(await requirePerm(PERMISSIONS.CHAT_ADMIN))) return;
            const message = cmd.args.slice(1).join(" ").trim();
            if (!message) {
              await cmd.reply(`Usage: ${t.chat.accent}//channel <message>`);
              return;
            }
            const online = sdk.players.getOnline(cmd.serverId);
            const recipients = online.filter(
              (p) =>
                sdk.hasPermission(cmd.serverId, p.login, PERMISSIONS.CHAT_ADMIN) ||
                sdk.hasPermission(cmd.serverId, p.login, PERMISSIONS.ADMIN_MANAGE)
            );
            const formatted = `${t.chat.warning}[Admin] ${adminLabel}${t.chat.warning}: ${t.chat.text}${message}`;
            for (const recipient of recipients) {
              await server.sendChatToLogin(recipient.login, formatted);
            }
            break;
          }
          default:
            await cmd.reply(`${t.chat.warning}Unknown admin action: ${action}`);
            break;
        }
      },
    });
  },
});
