export interface DedimaniaWebStats {
  readonly login: string;
  readonly totalRecords: number;
  readonly wrCount: number;
  readonly top3Count: number;
  readonly top10Count: number;
  readonly mapUids: readonly string[];
}

interface CacheEntry {
  readonly value: DedimaniaWebStats | null;
  readonly expiresAt: number;
}

export function parseDedimaniaStatsHtml(login: string, html: string): DedimaniaWebStats | null {
  if (!html || html.length < 32) {
    return null;
  }
  const trPattern = new RegExp(`<tr\\b[^>]*class=["']?tabl[12]["']?[^>]*>[\\s\\S]*?<\\/tr>`, "gi");
  const rankCellPattern = new RegExp(`<td\\b[^>]*class=["']?c["']?[^>]*>\\s*(\\d{1,3})\\s*<\\/td>`, "gi");
  const tdPattern = new RegExp(`<td\\b[^>]*>([\\s\\S]*?)<\\/td>`, "gi");
  const tagStripPattern = new RegExp(`<[^>]+>`, "g");
  const uidPattern = new RegExp(`[?&]UId=([A-Za-z0-9_-]{16,32})`, "gi");
  const uidSet = new Set<string>();
  for (const m of html.matchAll(uidPattern)) {
    if (m[1]) uidSet.add(m[1]);
  }
  const mapUids = [...uidSet];
  const rows = html.match(trPattern);
  if (!rows || rows.length === 0) {
    const rankCells = [...html.matchAll(rankCellPattern)];
    if (rankCells.length === 0) {
      return null;
    }
    let wrCount = 0;
    let top3Count = 0;
    let top10Count = 0;
    for (const m of rankCells) {
      const rank = Number.parseInt(m[1] ?? "0", 10);
      if (rank === 1) wrCount++;
      if (rank >= 1 && rank <= 3) top3Count++;
      if (rank >= 1 && rank <= 10) top10Count++;
    }
    return { login, totalRecords: rankCells.length, wrCount, top3Count, top10Count, mapUids };
  }

  let totalRecords = 0;
  let wrCount = 0;
  let top3Count = 0;
  let top10Count = 0;

  for (const row of rows) {
    const cells = [...row.matchAll(tdPattern)].map((m) => (m[1] ?? "").replace(tagStripPattern, "").trim());
    const rankCell = cells.find((c) => /^\d{1,3}$/.test(c));
    if (!rankCell) {
      continue;
    }
    const rank = Number.parseInt(rankCell, 10);
    if (!Number.isFinite(rank) || rank < 1) {
      continue;
    }
    totalRecords++;
    if (rank === 1) wrCount++;
    if (rank <= 3) top3Count++;
    if (rank <= 10) top10Count++;
  }

  return { login, totalRecords, wrCount, top3Count, top10Count, mapUids };
}

export interface DedimaniaWebStatsOptions {
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly onError?: (reason: string, url: string) => void;
}

export function createDedimaniaWebStatsFetcher(options?: DedimaniaWebStatsOptions) {
  const baseUrl = options?.baseUrl ?? "http://dedimania.net/tm2stats/";
  const timeoutMs = options?.timeoutMs ?? 6000;
  const cacheTtlMs = options?.cacheTtlMs ?? 300000;
  const cache = new Map<string, CacheEntry>();

  return async (login: string): Promise<DedimaniaWebStats | null> => {
    const key = login.trim().toLowerCase();
    if (!key) {
      return null;
    }
    const cached = cache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.value;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const url = `${baseUrl}?do=stat&Login=${encodeURIComponent(key)}&Show=RECORDS`;
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      clearTimeout(timer);
      if (!res.ok) {
        options?.onError?.(`HTTP ${res.status}`, url);
        return null;
      }
      const html = await res.text();
      const parsed = parseDedimaniaStatsHtml(key, html);
      cache.set(key, { value: parsed, expiresAt: Date.now() + cacheTtlMs });
      return parsed;
    } catch (error) {
      clearTimeout(timer);
      const reason =
        error instanceof Error && error.name === "AbortError"
          ? `timed out (${Math.round(timeoutMs / 1000)}s)`
          : error instanceof Error
            ? error.message
            : String(error);
      options?.onError?.(reason, url);
      return null;
    }
  };
}

export function createDedimaniaMapRecordChecker(options?: DedimaniaWebStatsOptions) {
  const baseUrl = options?.baseUrl ?? "http://dedimania.net/tm2stats/";
  const timeoutMs = options?.timeoutMs ?? 6000;
  const cacheTtlMs = options?.cacheTtlMs ?? 300000;
  const cache = new Map<string, { readonly hasRecord: boolean; readonly expiresAt: number }>();

  return async (login: string, mapUid: string): Promise<boolean | null> => {
    const cleanLogin = login.trim().toLowerCase();
    const cleanUid = mapUid.trim();
    if (!cleanLogin || !cleanUid) {
      return null;
    }
    const key = `${cleanLogin}:${cleanUid}`;
    const cached = cache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.hasRecord;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const url = `${baseUrl}?do=stat&UId=${encodeURIComponent(cleanUid)}&Login=${encodeURIComponent(cleanLogin)}&Show=RECORDS`;
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      clearTimeout(timer);
      if (!res.ok) {
        options?.onError?.(`HTTP ${res.status}`, url);
        return null;
      }
      const html = await res.text();
      if (!html || html.length < 128) {
        options?.onError?.("empty or stub response", url);
        return null;
      }
      const hasRecord = /[?&]Show=RECORD(?=['"&])/i.test(html);
      cache.set(key, { hasRecord, expiresAt: Date.now() + cacheTtlMs });
      return hasRecord;
    } catch (error) {
      clearTimeout(timer);
      const reason =
        error instanceof Error && error.name === "AbortError"
          ? `timed out (${Math.round(timeoutMs / 1000)}s)`
          : error instanceof Error
            ? error.message
            : String(error);
      options?.onError?.(reason, url);
      return null;
    }
  };
}
