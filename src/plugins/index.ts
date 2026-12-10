import { resolve } from "node:path";
import type { SdkPlugin } from "../sdk/index.ts";
import { adminPlugin } from "./admin/index.ts";
import { chatlogPlugin } from "./chatlog/index.ts";
import { dedimaniaPlugin } from "./dedimania/index.ts";
import { donationsPlugin } from "./donations/index.ts";
import { ghostsPlugin } from "./ghosts/index.ts";
import { gifsPlugin } from "./gifs/index.ts";
import { huntPlugin } from "./hunt/index.ts";
import { idleKickPlugin } from "./idle-kick/index.ts";
import { karmaPlugin } from "./karma/index.ts";
import { liveRankingsPlugin } from "./live-rankings/index.ts";
import { localRecordsPlugin } from "./local-records/index.ts";
import { mapSuggestionPlugin } from "./map-suggestion/index.ts";
import { mapsPlugin } from "./maps/index.ts";
import { menuPlugin } from "./menu/index.ts";
import { playtimePlugin } from "./playtime/index.ts";
import { quickExitPlugin } from "./quick-exit/index.ts";
import { serverInfoPlugin } from "./server-info/index.ts";
import { splitsPlugin } from "./splits/index.ts";
import { votesPlugin } from "./votes/index.ts";

export const BUILTIN_PLUGINS: readonly SdkPlugin[] = [
  serverInfoPlugin,
  mapsPlugin,
  localRecordsPlugin,
  dedimaniaPlugin,
  karmaPlugin,
  splitsPlugin,
  ghostsPlugin,
  gifsPlugin,
  votesPlugin,
  donationsPlugin,
  playtimePlugin,
  liveRankingsPlugin,
  huntPlugin,
  chatlogPlugin,
  idleKickPlugin,
  quickExitPlugin,
  mapSuggestionPlugin,
  menuPlugin,
  adminPlugin,
];

function isSdkPlugin(candidate: unknown): candidate is SdkPlugin {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  return typeof obj.name === "string" && obj.name.length > 0 && typeof obj.setup === "function";
}

export async function loadExternalPlugin(specifier: string, baseDir = process.cwd()): Promise<SdkPlugin> {
  const target = specifier.startsWith(".") || specifier.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(specifier)
    ? resolve(baseDir, specifier)
    : specifier;
  const loaded = (await import(target)) as Record<string, unknown>;
  const candidate = loaded.default ?? loaded.plugin;
  if (!isSdkPlugin(candidate)) {
    throw new Error(`Invalid Invasion plugin module "${specifier}": expected default or named "plugin" export`);
  }
  return candidate;
}
