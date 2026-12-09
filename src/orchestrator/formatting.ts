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
  resetColor: string,
  textColor = resetColor
): string {
  const online = players.getOnlinePlayer(serverId, login);
  const nickname = online?.nickname || players.getByLogin(login)?.nickname || login;
  return `${textColor}${nickname}$z$s${resetColor}`;
}

export function formatMapName(mapName: string, resetColor: string, textColor = resetColor): string {
  return `${textColor}${mapName}$z$s${resetColor}`;
}
