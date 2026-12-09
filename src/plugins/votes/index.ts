import { definePlugin, formatSecondsClock, type ServerHandle } from "../../sdk/index.ts";
import { createVoteManager } from "./manager.ts";

export { createVoteManager } from "./manager.ts";

export const votesPlugin = definePlugin({
  name: "votes",
  setup(sdk) {
    const votes = createVoteManager();
    const pendingExtendAmountByServer = new Map<string, number | undefined>();
    sdk.services.provide("votes", votes);

    sdk.events.on("mapBegin", ({ server }) => {
      votes.cancelVote(server.id);
      pendingExtendAmountByServer.delete(server.id);
    });

    const executeVoteOutcome = async (
      server: ServerHandle,
      kind: "skip" | "restart" | "extend",
      broadcast: (msg: string) => Promise<void>,
      amount?: number
    ): Promise<void> => {
      const t = sdk.getTheme(server.id);
      if (kind === "skip") {
        await broadcast(`${t.chat.success}Vote passed: skipping map!`);
        await server.skipMap();
      } else if (kind === "restart") {
        await broadcast(`${t.chat.success}Vote passed: restarting map!`);
        await server.restartMap();
      } else {
        const res = await server.extendLimit(amount);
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

    const startMapVote = async (
      serverId: string,
      login: string,
      kind: "skip" | "restart" | "extend",
      reply: (msg: string) => Promise<void>,
      broadcast: (msg: string) => Promise<void>,
      extendAmount?: number
    ): Promise<void> => {
      const server = sdk.servers.get(serverId);
      if (!server) return;
      const t = sdk.getTheme(serverId);
      const eligible = Math.max(1, sdk.players.getOnline(serverId).length);
      const label =
        kind === "skip"
          ? "Skip current map"
          : kind === "restart"
            ? "Restart current map"
            : extendAmount !== undefined
              ? `Extend map by ${extendAmount}m`
              : "Extend map time";
      const res = votes.startVote({
        serverId,
        kind,
        label,
        startedBy: login,
        eligibleVoters: eligible,
      });

      if (!res.started) {
        await reply(`${t.chat.warning}${res.reason ?? "Could not start vote."}`);
        return;
      }

      if (res.resolution === "passed") {
        await executeVoteOutcome(server, kind, broadcast, extendAmount);
        return;
      }

      pendingExtendAmountByServer.set(serverId, extendAmount);
      await broadcast(
        `${sdk.formatPlayer(serverId, login)} started a vote: ${t.chat.accent}${label}${t.chat.text}. Type ${t.chat.success}/y${t.chat.text} or ${t.chat.error}/n${t.chat.text}.`
      );
    };

    const castChoice = async (
      serverId: string,
      login: string,
      choice: "yes" | "no",
      reply: (msg: string) => Promise<void>,
      broadcast: (msg: string) => Promise<void>
    ): Promise<void> => {
      const server = sdk.servers.get(serverId);
      if (!server) return;
      const t = sdk.getTheme(serverId);
      const eligible = Math.max(1, sdk.players.getOnline(serverId).length);
      const res = votes.castVote(serverId, login, choice, eligible);
      if (!res.accepted || !res.vote) {
        await reply(`${t.chat.warning}${res.reason ?? "No active vote."}`);
        return;
      }

      if (res.resolution === "passed") {
        const amount = pendingExtendAmountByServer.get(serverId);
        pendingExtendAmountByServer.delete(serverId);
        const voteKind =
          res.vote.kind === "skip" ? "skip" : res.vote.kind === "extend" ? "extend" : "restart";
        await executeVoteOutcome(server, voteKind, broadcast, amount);
      } else if (res.resolution === "failed") {
        pendingExtendAmountByServer.delete(serverId);
        await broadcast(`${t.chat.error}Vote failed: ${t.chat.text}${res.vote.label}.`);
      } else {
        await reply(
          `Vote recorded (${t.chat.success}${res.vote.yesLogins.length} yes ${t.chat.muted}/ ${t.chat.error}${res.vote.noLogins.length} no${t.chat.text}).`
        );
      }
    };

    sdk.chat.register({
      name: "skip",
      summary: "Call a vote to skip the current map",
      async execute(cmd) {
        await startMapVote(cmd.serverId, cmd.login, "skip", cmd.reply, cmd.broadcast);
      },
    });

    sdk.chat.register({
      name: "res",
      aliases: ["restart"],
      summary: "Call a vote to restart the current map",
      async execute(cmd) {
        await startMapVote(cmd.serverId, cmd.login, "restart", cmd.reply, cmd.broadcast);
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
        await startMapVote(cmd.serverId, cmd.login, "extend", cmd.reply, cmd.broadcast, amount);
      },
    });
  },
});
