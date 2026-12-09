import type { PlayerStore, ResolvedTheme, SettingsStore, ThemeProvider } from "../contracts/index.ts";

export function resolveServerTheme(
  settings: SettingsStore,
  theme: ThemeProvider,
  serverId: string
): ResolvedTheme {
  const globalOverrides = settings.list("global", "theme");
  const serverOverrides = settings.list(serverId, "theme");
  return theme.resolve({ ...globalOverrides, ...serverOverrides });
}

export function formatPlayerName(
  players: PlayerStore,
  serverId: string,
  login: string,
  resetColor: string
): string {
  const online = players.getOnlinePlayer(serverId, login);
  const nickname = online?.nickname || players.getByLogin(login)?.nickname || login;
  return `$fff${nickname}$z$s${resetColor}`;
}

export function formatMapName(mapName: string, resetColor: string): string {
  return `$fff${mapName}$z$s${resetColor}`;
}
