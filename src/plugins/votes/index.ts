import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import { definePlugin, formatSecondsClock, type ServerHandle } from "../../sdk/index.ts";
import { createVoteManager } from "./manager.ts";
import { renderActiveVoteWidget } from "./widget.tsx";

export { createVoteManager } from "./manager.ts";
export { renderActiveVoteWidget } from "./widget.tsx";
export type { ActiveVoteWidgetView } from "./widget.tsx";

interface PendingVoteMeta {
  readonly action: "skip" | "restart" | "extend" | "endround" | "balance" | "kick" | "ban";
  readonly amount?: number;
  readonly targetLogin?: string;
}

export const votesPlugin = definePlugin({
  name: "votes",
  setup(sdk) {
    const votes = createVoteManager();
    const pendingMetaByServer = new Map<string, PendingVoteMeta>();
    const expiryTimersByServer = new Map<string, ReturnType<typeof setTimeout>>();
    const lastVoteAtByPlayer = new Map<string, number>();
    sdk.services.provide("votes", votes);

    const clearExpiryTimer = (serverId: string): void => {
      const existing = expiryTimersByServer.get(serverId);
      if (existing) {
        clearTimeout(existing);
        expiryTimersByServer.delete(serverId);
      }
    };

    const scheduleExpiryTimer = (server: ServerHandle, expiresAt: number): void => {
      clearExpiryTimer(server.id);
      const delayMs = Math.max(50, expiresAt - Date.now() + 50);
      const timer = setTimeout(() => {
        expiryTimersByServer.delete(server.id);
        const expired = votes.expireIfNeeded(server.id, Date.now());
        if (!expired) {
          return;
        }
        pendingMetaByServer.delete(server.id);
        const t = sdk.getTheme(server.id);
        void server
          .sendChat(`${t.chat.warning}Vote expired: ${t.chat.text}${expired.label}.`)
          .then(() => sdk.hud.renderServer(server))
          .catch((error) => {
            sdk.logger.warn("Vote expiry broadcast failed", { serverId: server.id, error: String(error) });
          });
      }, delayMs);
      expiryTimersByServer.set(server.id, timer);
    };

    sdk.events.on("mapBegin", async ({ server }) => {
      clearExpiryTimer(server.id);
      const cancelled = votes.cancelVote(server.id);
      pendingMetaByServer.delete(server.id);
      if (cancelled) {
        await sdk.hud.renderServer(server);
      }
    });

    sdk.events.on("serverStop", ({ server }) => {
      clearExpiryTimer(server.id);
    });

    sdk.hud.registerDefaultLayout({
      widgetId: "active_vote",
      title: "Active Vote",
      posX: -46,
      posY: 74,
      width: 92,
      height: 27.5,
    });

    sdk.hud.registerWidget({
      id: "active_vote",
      pageId: "inv_widget_active_vote",
      title: "Active Vote",
      phases: ["race", "podium"],
      managedByHudStore: true,
      render({ runtime, login, placement }) {
        votes.expireIfNeeded(runtime.id, Date.now());
        const active = votes.getActiveVote(runtime.id);
        if (!active && !placement.moveMode) {
          return null;
        }
        const eligible = Math.max(1, sdk.players.getOnline(runtime.id).length);
        const requiredYes = active ? Math.max(1, Math.ceil(eligible * active.ratio)) : 1;
        const remainingSec = active ? Math.max(0, Math.ceil((active.expiresAt - Date.now()) / 1000)) : 30;
        const starterName = active
          ? (sdk.players.getOnlinePlayer(runtime.id, active.startedBy)?.nickname ??
            sdk.players.getByLogin(active.startedBy)?.nickname ??
            active.startedBy)
          : login;
        const playerChoice: "yes" | "no" | null = active
          ? active.yesLogins.includes(login)
            ? "yes"
            : active.noLogins.includes(login)
              ? "no"
              : null
          : null;

        return renderActiveVoteWidget({
          kind: active?.kind ?? "skip",
          label: active?.label ?? "Skip current map",
          startedByName: starterName,
          yesCount: active?.yesLogins.length ?? 1,
          noCount: active?.noLogins.length ?? 0,
          requiredYes,
          eligibleVoters: eligible,
          remainingSec,
          playerChoice,
          canManage: sdk.hasPermission(runtime.id, login, PERMISSIONS.VOTE_MANAGE),
          yesAction: "inv:vote:yes",
          noAction: "inv:vote:no",
          passAction: "inv:vote:pass",
          cancelAction: "inv:vote:cancel",
          placement,
        });
      },
    });

    const executeVoteOutcome = async (
      server: ServerHandle,
      meta: PendingVoteMeta,
      broadcast: (msg: string) => Promise<void>
    ): Promise<void> => {
      const t = sdk.getTheme(server.id);
      if (meta.action === "skip") {
        await broadcast(`${t.chat.success}Vote passed: skipping map!`);
        await server.skipMap();
      } else if (meta.action === "restart") {
        await broadcast(`${t.chat.success}Vote passed: restarting map!`);
        await server.restartMap();
      } else if (meta.action === "endround") {
        await broadcast(`${t.chat.success}Vote passed: ending current round!`);
        await server.endRound();
      } else if (meta.action === "balance") {
        await broadcast(`${t.chat.success}Vote passed: balancing teams!`);
        await server.rpc.call("AutoTeamBalance");
      } else if (meta.action === "kick" && meta.targetLogin) {
        await broadcast(`${t.chat.success}Vote passed: kicking ${sdk.formatPlayer(server.id, meta.targetLogin)}!`);
        await server.kickPlayer(meta.targetLogin, "Vote-kicked by players");
      } else if (meta.action === "ban" && meta.targetLogin) {
        await broadcast(`${t.chat.success}Vote passed: banning ${sdk.formatPlayer(server.id, meta.targetLogin)}!`);
        await server.banPlayer(meta.targetLogin, "Vote-banned by players");
      } else {
        const res = await server.extendLimit(meta.amount);
        if (!res.ok) {
          await broadcast(`${t.chat.warning}Vote passed, but extend failed: ${res.reason}`);
          return;
        }
        if (res.kind === "time") {
          await broadcast(
            `${t.chat.success}Vote passed: extended time limit by ${t.chat.accent}${formatSecondsClock(res.addedSeconds)} ${t.chat.muted}(${formatSecondsClock(res.newLimit)})`
          );
        } else {
          await broadcast(
            `${t.chat.success}Vote passed: extended points limit by ${t.chat.accent}${res.addedPoints} ${t.chat.muted}(${res.newLimit})`
          );
        }
      }
    };

    const startVoteFlow = async (
      serverId: string,
      login: string,
      kind: "skip" | "restart" | "extend" | "custom",
      label: string,
      meta: PendingVoteMeta,
      reply: (msg: string) => Promise<void>,
      broadcast: (msg: string) => Promise<void>,
      ratio?: number
    ): Promise<void> => {
      const server = sdk.servers.get(serverId);
      if (!server) return;
      const t = sdk.getTheme(serverId);

      if (!sdk.hasPermission(serverId, login, PERMISSIONS.VOTE_MANAGE)) {
        const cooldownSec = Math.max(0, sdk.settings.getEffective<number>(serverId, "votes", "cooldownSec", 20));
        if (cooldownSec > 0) {
          const key = `${serverId}:${login}`;
          const prevAt = lastVoteAtByPlayer.get(key) ?? 0;
          const remainingMs = prevAt + cooldownSec * 1000 - Date.now();
          if (remainingMs > 0) {
            await reply(`${t.chat.warning}Please wait ${Math.ceil(remainingMs / 1000)}s before calling another vote.`);
            return;
          }
          lastVoteAtByPlayer.set(key, Date.now());
        }
      }

      const eligible = Math.max(1, sdk.players.getOnline(serverId).length);
      const res = votes.startVote({
        serverId,
        kind,
        label,
        startedBy: login,
        eligibleVoters: eligible,
        ratio,
      });

      if (!res.started) {
        await reply(`${t.chat.warning}${res.reason ?? "Could not start vote."}`);
        return;
      }

      if (res.resolution === "passed") {
        clearExpiryTimer(serverId);
        await executeVoteOutcome(server, meta, broadcast);
        await sdk.hud.renderServer(server);
        return;
      }

      pendingMetaByServer.set(serverId, meta);
      if (res.vote) {
        scheduleExpiryTimer(server, res.vote.expiresAt);
      }
      await broadcast(
        `${sdk.formatPlayer(serverId, login)} started a vote: ${t.chat.accent}${label}${t.chat.text}. Press ${t.chat.success}F1${t.chat.text}/${t.chat.error}F2${t.chat.text} or type ${t.chat.success}/y${t.chat.text} / ${t.chat.error}/n${t.chat.text}.`
      );
      await sdk.hud.renderServer(server);
    };

    const castChoice = async (
      serverId: string,
      login: string,
      choice: "yes" | "no",
      reply: (msg: string) => Promise<void>,
      broadcast: (msg: string) => Promise<void>,
      fromChat = true
    ): Promise<void> => {
      const server = sdk.servers.get(serverId);
      if (!server) return;
      const t = sdk.getTheme(serverId);
      const current = votes.getActiveVote(serverId);
      if (current) {
        const alreadySame =
          choice === "yes" ? current.yesLogins.includes(login) : current.noLogins.includes(login);
        if (alreadySame) {
          if (fromChat) {
            await reply(`${t.chat.muted}You already voted ${choice}.`);
          }
          return;
        }
      }
      const eligible = Math.max(1, sdk.players.getOnline(serverId).length);
      const res = votes.castVote(serverId, login, choice, eligible);
      if (!res.accepted || !res.vote) {
        await reply(`${t.chat.warning}${res.reason ?? "No active vote."}`);
        await sdk.hud.renderServer(server);
        return;
      }

      if (res.resolution === "passed") {
        clearExpiryTimer(serverId);
        const meta = pendingMetaByServer.get(serverId) ?? {
          action: res.vote.kind === "skip" ? "skip" : res.vote.kind === "extend" ? "extend" : "restart",
        };
        pendingMetaByServer.delete(serverId);
        await sdk.hud.renderServer(server);
        await executeVoteOutcome(server, meta, broadcast);
      } else if (res.resolution === "failed") {
        clearExpiryTimer(serverId);
        pendingMetaByServer.delete(serverId);
        await broadcast(`${t.chat.error}Vote failed: ${t.chat.text}${res.vote.label}.`);
        await sdk.hud.renderServer(server);
      } else {
        const badge = choice === "yes" ? `${t.chat.success}YES` : `${t.chat.error}NO`;
        await broadcast(
          `${sdk.formatPlayer(serverId, login)} voted ${badge} ${t.chat.muted}(${t.chat.success}${res.vote.yesLogins.length} yes ${t.chat.muted}/ ${t.chat.error}${res.vote.noLogins.length} no${t.chat.muted}).`
        );
        await sdk.hud.renderServer(server);
      }
    };

    sdk.manialink.registerAction("inv:vote:yes", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      await castChoice(
        actionCtx.serverId,
        actionCtx.login,
        "yes",
        (msg) => server.sendChatToLogin(actionCtx.login, msg),
        (msg) => server.sendChat(msg),
        false
      );
    });

    sdk.manialink.registerAction("inv:vote:no", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      await castChoice(
        actionCtx.serverId,
        actionCtx.login,
        "no",
        (msg) => server.sendChatToLogin(actionCtx.login, msg),
        (msg) => server.sendChat(msg),
        false
      );
    });

    sdk.manialink.registerAction("inv:vote:pass", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const t = sdk.getTheme(actionCtx.serverId);
      if (!sdk.hasPermission(actionCtx.serverId, actionCtx.login, PERMISSIONS.VOTE_MANAGE)) {
        await server.sendChatToLogin(actionCtx.login, `${t.chat.error}Permission denied (${PERMISSIONS.VOTE_MANAGE}).`);
        return;
      }
      clearExpiryTimer(actionCtx.serverId);
      const passed = votes.passVote(actionCtx.serverId);
      if (!passed) {
        await sdk.hud.renderServer(server);
        return;
      }
      const meta = pendingMetaByServer.get(actionCtx.serverId) ?? {
        action: passed.kind === "skip" ? "skip" : passed.kind === "extend" ? "extend" : "restart",
      };
      pendingMetaByServer.delete(actionCtx.serverId);
      await server.sendChat(
        `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} passed vote: ${t.chat.accent}${passed.label}.`
      );
      await sdk.hud.renderServer(server);
      await executeVoteOutcome(server, meta, (msg) => server.sendChat(msg));
    });

    sdk.manialink.registerAction("inv:vote:cancel", async (actionCtx) => {
      const server = sdk.servers.get(actionCtx.serverId);
      if (!server) return;
      const t = sdk.getTheme(actionCtx.serverId);
      if (!sdk.hasPermission(actionCtx.serverId, actionCtx.login, PERMISSIONS.VOTE_MANAGE)) {
        await server.sendChatToLogin(actionCtx.login, `${t.chat.error}Permission denied (${PERMISSIONS.VOTE_MANAGE}).`);
        return;
      }
      clearExpiryTimer(actionCtx.serverId);
      const cancelled = votes.cancelVote(actionCtx.serverId);
      pendingMetaByServer.delete(actionCtx.serverId);
      if (cancelled) {
        await server.sendChat(
          `Admin ${sdk.formatPlayer(actionCtx.serverId, actionCtx.login)} cancelled vote: ${t.chat.muted}${cancelled.label}.`
        );
      }
      await sdk.hud.renderServer(server);
    });

    sdk.chat.register({
      name: "skip",
      summary: "Call a vote to skip the current map",
      async execute(cmd) {
        await startVoteFlow(cmd.serverId, cmd.login, "skip", "Skip current map", { action: "skip" }, cmd.reply, cmd.broadcast);
      },
    });

    sdk.chat.register({
      name: "res",
      aliases: ["restart", "replay"],
      summary: "Call a vote to restart the current map",
      async execute(cmd) {
        await startVoteFlow(
          cmd.serverId,
          cmd.login,
          "restart",
          "Restart current map",
          { action: "restart" },
          cmd.reply,
          cmd.broadcast
        );
      },
    });

    sdk.chat.register({
      name: "y",
      aliases: ["yes"],
      summary: "Vote YES on the active vote",
      async execute(cmd) {
        await castChoice(cmd.serverId, cmd.login, "yes", cmd.reply, cmd.broadcast);
      },
    });

    sdk.chat.register({
      name: "n",
      aliases: ["no"],
      summary: "Vote NO on the active vote",
      async execute(cmd) {
        await castChoice(cmd.serverId, cmd.login, "no", cmd.reply, cmd.broadcast);
      },
    });

    sdk.chat.register({
      name: "extend",
      aliases: ["ext"],
      summary: "Call a vote to extend the current map time (/extend [minutes])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        let amount: number | undefined;
        if (cmd.args[0] !== undefined) {
          const parsed = Number.parseFloat(cmd.args[0]);
          if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 120) {
            await cmd.reply(`${t.chat.warning}Invalid extension amount "${cmd.args[0]}". Use 1..120.`);
            return;
          }
          amount = parsed;
        }
        const label = amount !== undefined ? `Extend map by ${amount}m` : "Extend map time";
        await startVoteFlow(cmd.serverId, cmd.login, "extend", label, { action: "extend", amount }, cmd.reply, cmd.broadcast);
      },
    });

    sdk.chat.register({
      name: "endround",
      aliases: ["er"],
      summary: "Call a vote to end the current round",
      async execute(cmd) {
        await startVoteFlow(
          cmd.serverId,
          cmd.login,
          "custom",
          "End current round",
          { action: "endround" },
          cmd.reply,
          cmd.broadcast
        );
      },
    });

    sdk.chat.register({
      name: "balance",
      aliases: ["bal"],
      summary: "Call a vote to auto-balance teams",
      async execute(cmd) {
        await startVoteFlow(
          cmd.serverId,
          cmd.login,
          "custom",
          "Auto-balance teams",
          { action: "balance" },
          cmd.reply,
          cmd.broadcast
        );
      },
    });

    sdk.chat.register({
      name: "kick",
      summary: "Call a vote to kick a player (/kick <login>)",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const query = (cmd.args[0] ?? "").trim().toLowerCase();
        if (!query) {
          await cmd.reply(`Usage: ${t.chat.accent}/kick <login>`);
          return;
        }
        const target = sdk.players
          .getOnline(cmd.serverId)
          .find((p) => p.login.toLowerCase() === query || p.login.toLowerCase().includes(query));
        if (!target) {
          await cmd.reply(`${t.chat.warning}Player "${cmd.args[0]}" is not online.`);
          return;
        }
        if (
          target.login === cmd.login ||
          sdk.hasPermission(cmd.serverId, target.login, PERMISSIONS.PLAYER_KICK) ||
          sdk.hasPermission(cmd.serverId, target.login, PERMISSIONS.ADMIN_MANAGE)
        ) {
          await cmd.reply(`${t.chat.error}Cannot call a kick vote against this player.`);
          return;
        }
        await startVoteFlow(
          cmd.serverId,
          cmd.login,
          "custom",
          `Kick ${sdk.chat.stripFormatting(target.nickname)}`,
          { action: "kick", targetLogin: target.login },
          cmd.reply,
          cmd.broadcast,
          0.66
        );
      },
    });

    sdk.chat.register({
      name: "ban",
      summary: "Call a vote to ban a player (/ban <login>)",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const query = (cmd.args[0] ?? "").trim().toLowerCase();
        if (!query) {
          await cmd.reply(`Usage: ${t.chat.accent}/ban <login>`);
          return;
        }
        const target = sdk.players
          .getOnline(cmd.serverId)
          .find((p) => p.login.toLowerCase() === query || p.login.toLowerCase().includes(query));
        if (!target) {
          await cmd.reply(`${t.chat.warning}Player "${cmd.args[0]}" is not online.`);
          return;
        }
        if (
          target.login === cmd.login ||
          sdk.hasPermission(cmd.serverId, target.login, PERMISSIONS.PLAYER_BAN) ||
          sdk.hasPermission(cmd.serverId, target.login, PERMISSIONS.ADMIN_MANAGE)
        ) {
          await cmd.reply(`${t.chat.error}Cannot call a ban vote against this player.`);
          return;
        }
        await startVoteFlow(
          cmd.serverId,
          cmd.login,
          "custom",
          `Ban ${sdk.chat.stripFormatting(target.nickname)}`,
          { action: "ban", targetLogin: target.login },
          cmd.reply,
          cmd.broadcast,
          0.75
        );
      },
    });
  },
});
