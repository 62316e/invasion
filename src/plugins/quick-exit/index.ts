import { definePlugin } from "../../sdk/index.ts";

const RAGE_QUIT_LINES = ["Rage quit!", "$oRoaaarrrrrr!!!"] as const;
const AFK_LINES = [
  "Away From Keyboard",
  "AFK, Letting my game spec itself for a moment",
  "Away from keyboard: I'll be speccing, but i'm not here so don't panic",
] as const;

function pick(lines: readonly string[]): string {
  return lines[Math.floor(Math.random() * lines.length)] ?? lines[0] ?? "";
}

export const quickExitPlugin = definePlugin({
  name: "quick-exit",
  setup(sdk) {
    sdk.chat.register({
      name: "rq",
      aliases: ["ragequit"],
      summary: "Rage quit: announce it in chat and leave the server",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const line = pick(RAGE_QUIT_LINES);
        const color = line.startsWith("$o") ? t.chat.error : t.chat.accent;
        await cmd.broadcast(`${sdk.formatPlayer(cmd.serverId, cmd.login, t.chat.text)} ${color}${line}`);
        await server.kickPlayer(cmd.login, "thanks for playing");
      },
    });

    sdk.chat.register({
      name: "afk",
      summary: "Announce you are away and move to spectator",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const extra = cmd.args.join(" ").trim();
        const suffix = extra ? ` ${t.chat.text}${extra}` : "";
        await cmd.broadcast(`${sdk.formatPlayer(cmd.serverId, cmd.login, t.chat.text)} ${t.chat.accent}${pick(AFK_LINES)}${suffix}`);
        await server.forceSpectator(cmd.login, 3);
      },
    });
  },
});
