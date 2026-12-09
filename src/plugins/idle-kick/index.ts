import { PERMISSIONS } from "../../modules/admin-groups/index.ts";
import { definePlugin, type ServerHandle } from "../../sdk/index.ts";

export const idleKickPlugin = definePlugin({
  name: "idle-kick",
  setup(sdk) {
    const activityByServer = new Map<string, Map<string, number>>();
    const timersByServer = new Map<string, ReturnType<typeof setInterval>>();

    const getActivity = (serverId: string): Map<string, number> => {
      let bucket = activityByServer.get(serverId);
      if (!bucket) {
        bucket = new Map();
        activityByServer.set(serverId, bucket);
      }
      return bucket;
    };

    const touch = (serverId: string, login: string): void => {
      if (!login) return;
      getActivity(serverId).set(login, Date.now());
    };

    const evaluateIdle = async (server: ServerHandle): Promise<void> => {
      if (server.snapshot().state !== "connected") {
        return;
      }
      const specSec = sdk.settings.getEffective<number>(server.id, "idle", "specSec", 0);
      const kickSec = sdk.settings.getEffective<number>(server.id, "idle", "kickSec", 0);
      if (specSec <= 0 && kickSec <= 0) {
        return;
      }

      const now = Date.now();
      const bucket = getActivity(server.id);
      const t = sdk.getTheme(server.id);

      for (const player of sdk.players.getOnline(server.id)) {
        if (sdk.hasPermission(server.id, player.login, PERMISSIONS.PLAYER_KICK)) {
          continue;
        }
        const last = bucket.get(player.login);
        if (last === undefined) {
          bucket.set(player.login, now);
          continue;
        }
        const idleSec = (now - last) / 1000;
        if (kickSec > 0 && idleSec >= kickSec) {
          bucket.delete(player.login);
          try {
            await server.kickPlayer(player.login, "Idle timeout");
            await server.sendChat(
              `${sdk.formatPlayer(server.id, player.login)} ${t.chat.muted}was kicked for being idle.`
            );
          } catch (error) {
            sdk.logger.warn("Idle kick failed", { serverId: server.id, login: player.login, error: String(error) });
          }
          continue;
        }
        if (specSec > 0 && !player.isSpectator && idleSec >= specSec) {
          try {
            await server.forceSpectator(player.login, 1);
            await server.sendChat(
              `${sdk.formatPlayer(server.id, player.login)} ${t.chat.muted}was moved to spectators (idle).`
            );
          } catch (error) {
            sdk.logger.warn("Idle forceSpectator failed", {
              serverId: server.id,
              login: player.login,
              error: String(error),
            });
          }
        }
      }
    };

    sdk.events.on("serverSync", ({ server }) => {
      const now = Date.now();
      const bucket = getActivity(server.id);
      bucket.clear();
      for (const p of sdk.players.getOnline(server.id)) {
        bucket.set(p.login, now);
      }
      const existing = timersByServer.get(server.id);
      if (existing) {
        clearInterval(existing);
      }
      timersByServer.set(
        server.id,
        setInterval(() => {
          void evaluateIdle(server).catch((error) => {
            sdk.logger.error("Idle evaluation tick failed", { serverId: server.id, error: String(error) });
          });
        }, 15000)
      );
    });

    sdk.events.on("serverStop", ({ server }) => {
      const timer = timersByServer.get(server.id);
      if (timer) {
        clearInterval(timer);
        timersByServer.delete(server.id);
      }
      activityByServer.delete(server.id);
    });

    sdk.events.on("playerConnect", ({ server, login }) => touch(server.id, login));
    sdk.events.on("playerDisconnect", ({ server, login }) => {
      getActivity(server.id).delete(login);
    });
    sdk.events.on("checkpoint", ({ server, login }) => touch(server.id, login));
    sdk.events.on("finish", ({ server, login }) => touch(server.id, login));
    sdk.events.on("rawCallback", ({ server, method, params }) => {
      if (method === "ManiaPlanet.PlayerChat" && typeof params[1] === "string") {
        touch(server.id, params[1]);
      }
    });

    sdk.chat.register({
      name: "idle",
      summary: "Configure idle auto-spec / auto-kick (/idle [spec <sec>|kick <sec>|off|status])",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const sub = (cmd.args[0] ?? "status").toLowerCase();
        if (sub === "status") {
          const specSec = sdk.settings.getEffective<number>(cmd.serverId, "idle", "specSec", 0);
          const kickSec = sdk.settings.getEffective<number>(cmd.serverId, "idle", "kickSec", 0);
          await cmd.reply(
            `IdleKick: spec=${specSec > 0 ? `${t.chat.accent}${specSec}s` : `${t.chat.muted}off`}${t.chat.text}, kick=${kickSec > 0 ? `${t.chat.accent}${kickSec}s` : `${t.chat.muted}off`}`
          );
          return;
        }
        if (!sdk.hasPermission(cmd.serverId, cmd.login, PERMISSIONS.SETTINGS_EDIT)) {
          await cmd.reply(`${t.chat.error}Permission denied (${PERMISSIONS.SETTINGS_EDIT}).`);
          return;
        }
        if (sub === "off") {
          sdk.settings.set(cmd.serverId, "idle", "specSec", 0);
          sdk.settings.set(cmd.serverId, "idle", "kickSec", 0);
          await cmd.reply(`${t.chat.warning}Idle auto-spec and auto-kick disabled.`);
          return;
        }
        const sec = Number.parseInt(cmd.args[1] ?? "", 10);
        if ((sub === "spec" || sub === "kick") && Number.isFinite(sec) && sec >= 0) {
          sdk.settings.set(cmd.serverId, "idle", sub === "spec" ? "specSec" : "kickSec", sec);
          await cmd.reply(
            `${t.chat.success}Idle ${sub} timeout set to ${sec > 0 ? `${sec}s` : "disabled"}.`
          );
          return;
        }
        await cmd.reply(`Usage: ${t.chat.accent}/idle status | spec <sec> | kick <sec> | off`);
      },
    });
  },
});
