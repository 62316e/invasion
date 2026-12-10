import type { DedicatedMapInfo, RecordRowView } from "../contracts/index.ts";

export function formatRaceTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "--:--.---";
  }
  const total = Math.floor(ms);
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

export function formatTimeDelta(deltaMs: number): string {
  const sign = deltaMs < 0 ? "-" : "+";
  const abs = Math.abs(Math.floor(deltaMs));
  const seconds = Math.floor(abs / 1000);
  const millis = abs % 1000;
  return `${sign}${seconds}.${String(millis).padStart(3, "0")}`;
}

export function formatPlaytime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, "0")}m`;
  }
  if (mins > 0) {
    return `${mins}m`;
  }
  return `${s}s`;
}

export function formatClockNow(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
}

export function formatSecondsClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function mapLapCount(map: DedicatedMapInfo | null): number {
  return map && map.lapRace ? Math.max(1, map.nbLaps) : 0;
}

export function sanitizeManiaText(input: string): string {
  if (!input) {
    return "";
  }
  const stripped = input.replace(
    /\$\$|\$[lhp](?:\[[^\]]*\]|\[)?|\$[<>]/gi,
    (match) => (match === "$$" ? "$$" : "")
  );
  let trailingDollars = 0;
  for (let i = stripped.length - 1; i >= 0 && stripped[i] === "$"; i--) {
    trailingDollars++;
  }
  const balanced = trailingDollars % 2 === 1 ? stripped.slice(0, -1) : stripped;
  return balanced.replace(/\$\$|\$([0-9a-f]{1,2})(?![0-9a-f])/gi, (match, hex?: string) => {
    if (match === "$$" || !hex) {
      return match;
    }
    return `$${hex.padEnd(3, "0")}`;
  });
}

export function safeDisplayName(raw: string | null | undefined, fallback: string): string {
  const sanitized = sanitizeManiaText(raw ?? "");
  const visible = sanitized
    .replace(/\$\$/g, "\0")
    .replace(/\$[0-9a-f]{3}/gi, "")
    .replace(/\$[a-z]/gi, "")
    .replaceAll("\0", "$")
    .trim();
  return visible.length > 0 ? sanitized : fallback;
}

export function selectVisibleRecords(
  allRows: readonly RecordRowView[],
  viewerLogin: string,
  totalSlots: number,
  topCount = 3
): RecordRowView[] {
  if (allRows.length <= totalSlots) {
    return [...allRows];
  }
  const viewerIdx = allRows.findIndex((row) => row.login === viewerLogin);
  if (viewerIdx === -1 || viewerIdx < totalSlots) {
    return allRows.slice(0, totalSlots);
  }
  const clampedTop = Math.min(topCount, totalSlots - 1);
  const remaining = totalSlots - clampedTop;
  const halfAfter = Math.floor((remaining - 1) / 2);
  let end = Math.min(allRows.length, viewerIdx + 1 + halfAfter);
  const start = Math.max(clampedTop, end - remaining);
  end = Math.min(allRows.length, start + remaining);
  return [...allRows.slice(0, clampedTop), ...allRows.slice(start, end)];
}
