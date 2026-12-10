import type { PlayerStore, ResolvedTheme, SettingsStore, ThemeProvider } from "../contracts/index.ts";
import { safeDisplayName } from "../sdk/index.ts";

export function resolveServerTheme(
  settings: SettingsStore,
  theme: ThemeProvider,
  serverId: string,
  defaultChatPrefix?: string
): ResolvedTheme {
  const globalOverrides = settings.list("global", "theme");
  const serverOverrides = settings.list(serverId, "theme");
  const merged: Record<string, unknown> = { ...globalOverrides, ...serverOverrides };
  if (merged.prefix === undefined && defaultChatPrefix !== undefined) {
    merged.prefix = defaultChatPrefix;
  }
  return theme.resolve(merged);
}

export function formatPlayerName(
  players: PlayerStore,
  serverId: string,
  login: string,
  resetColor: string,
  textColor = resetColor
): string {
  const online = players.getOnlinePlayer(serverId, login);
  const rawNickname = online?.nickname || players.getByLogin(login)?.nickname || login;
  const nickname = safeDisplayName(rawNickname, login);
  return `${textColor}${nickname}$z$s${resetColor}`;
}

export function formatMapName(mapName: string, resetColor: string, textColor = resetColor): string {
  const clean = safeDisplayName(mapName, mapName);
  return `${textColor}${clean}$z$s${resetColor}`;
}
