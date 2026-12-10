import type { Logger } from "../../contracts/index.ts";
import type {
  ManiaExchangeClient,
  MxDownloadResult,
  MxMapSummary,
  MxRandomOptions,
  MxSite,
  MxWorldRecord,
} from "../../sdk/index.ts";

export interface ManiaExchangeClientOptions {
  readonly logger: Logger;
  readonly baseUrls?: Partial<Record<MxSite, string>>;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly userAgent?: string;
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

const DEFAULT_BASE_URLS: Record<MxSite, string> = {
  tm: "https://tm.mania.exchange",
  sm: "https://sm.mania.exchange",
};

const TM2_ENV_IDS: Readonly<Record<string, number>> = {
  canyon: 1,
  stadium: 2,
  valley: 3,
  lagoon: 4,
};

const TM2_ENV_NAMES: Readonly<Record<number, string>> = {
  1: "Canyon",
  2: "Stadium",
  3: "Valley",
  4: "Lagoon",
};

const MAP_FIELDS = "MapId,MapUid,Name,GbxMapName,Uploader.Name,Environment,Vehicle,MoodFull,TitlePack,AwardCount,Length";
const MAX_MX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
const MAX_MX_CACHE_ENTRIES = 500;

function parseMapSummary(raw: unknown): MxMapSummary | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const mapId = typeof obj.MapId === "number" ? obj.MapId : Number.parseInt(String(obj.MapId ?? ""), 10);
  const mapUid = typeof obj.MapUid === "string" ? obj.MapUid : "";
  if (!Number.isFinite(mapId) || mapId <= 0) {
    return null;
  }
  const uploader =
    typeof obj.Uploader === "object" && obj.Uploader !== null
      ? String((obj.Uploader as Record<string, unknown>).Name ?? "")
      : "";
  const gbxName = typeof obj.GbxMapName === "string" && obj.GbxMapName.length > 0 ? obj.GbxMapName : "";
  const name = gbxName || (typeof obj.Name === "string" ? obj.Name : `MX #${mapId}`);

  const environment =
    typeof obj.Environment === "string"
      ? obj.Environment
      : typeof obj.Environment === "number"
        ? (TM2_ENV_NAMES[obj.Environment] ?? String(obj.Environment))
        : "";

  return {
    mapId,
    mapUid,
    name,
    author: uploader,
    environment,
    mood: typeof obj.MoodFull === "string" ? obj.MoodFull : "",
    titlePack: typeof obj.TitlePack === "string" ? obj.TitlePack : "",
    awards: typeof obj.AwardCount === "number" ? obj.AwardCount : 0,
    lengthMs: typeof obj.Length === "number" ? obj.Length : 0,
  };
}

export function createManiaExchangeClient(options: ManiaExchangeClientOptions): ManiaExchangeClient {
  const { logger } = options;
  const timeoutMs = options.timeoutMs ?? 15000;
  const cacheTtlMs = options.cacheTtlMs ?? 300000;
  const userAgent = options.userAgent ?? "InvasionController/0.1.0";
  const baseUrls: Record<MxSite, string> = {
    tm: options.baseUrls?.tm ?? DEFAULT_BASE_URLS.tm,
    sm: options.baseUrls?.sm ?? DEFAULT_BASE_URLS.sm,
  };

  const cache = new Map<string, CacheEntry<unknown>>();

  const getCached = <T>(key: string): T | undefined => {
    const entry = cache.get(key);
    if (!entry) {
      return undefined;
    }
    if (Date.now() > entry.expiresAt) {
      cache.delete(key);
      return undefined;
    }
    return entry.value as T;
  };

  const setCached = <T>(key: string, value: T): void => {
    if (cache.size >= MAX_MX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
    cache.set(key, { value, expiresAt: Date.now() + cacheTtlMs });
  };

  let lastError: string | null = null;

  const fetchJson = async (url: string): Promise<Record<string, unknown> | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": userAgent,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `ManiaExchange API error (HTTP ${res.status})`;
        logger.warn("ManiaExchange API returned non-OK status", { url, status: res.status });
        return null;
      }
      const data = await res.json();
      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        lastError = "ManiaExchange API returned invalid JSON response";
        logger.warn("ManiaExchange API returned unexpected payload", { url });
        return null;
      }
      lastError = null;
      return data as Record<string, unknown>;
    } catch (error) {
      clearTimeout(timer);
      const isTimeout = error instanceof Error && error.name === "AbortError";
      lastError = isTimeout
        ? `ManiaExchange API timed out (${Math.round(timeoutMs / 1000)}s)`
        : `ManiaExchange API unreachable (${error instanceof Error ? error.message : String(error)})`;
      logger.warn("ManiaExchange API request failed", { url, error: String(error) });
      return null;
    }
  };

  return {
    get lastError(): string | null {
      return lastError;
    },

    async getMapById(site: MxSite, mapId: number): Promise<MxMapSummary | null> {
      const key = `id:${site}:${mapId}`;
      const cached = getCached<MxMapSummary | null>(key);
      if (cached !== undefined) {
        lastError = null;
        return cached;
      }
      const url = `${baseUrls[site]}/api/maps?fields=${MAP_FIELDS}&id=${Math.floor(mapId)}`;
      const json = await fetchJson(url);
      if (!json) {
        return null;
      }
      const results = Array.isArray(json.Results) ? json.Results : [];
      const summary = parseMapSummary(results[0]);
      setCached(key, summary);
      return summary;
    },

    async getMapByUid(site: MxSite, uid: string): Promise<MxMapSummary | null> {
      const key = `uid:${site}:${uid}`;
      const cached = getCached<MxMapSummary | null>(key);
      if (cached !== undefined) {
        lastError = null;
        return cached;
      }
      const url = `${baseUrls[site]}/api/maps?fields=${MAP_FIELDS}&uid=${encodeURIComponent(uid)}`;
      const json = await fetchJson(url);
      if (!json) {
        return null;
      }
      const results = Array.isArray(json.Results) ? json.Results : [];
      const summary = parseMapSummary(results[0]);
      setCached(key, summary);
      return summary;
    },

    async getReplays(site: MxSite, mapId: number, limit = 25): Promise<MxWorldRecord[]> {
      const id = Math.floor(mapId);
      if (!Number.isFinite(id) || id <= 0) {
        return [];
      }
      const count = Math.max(1, Math.min(50, Math.floor(limit)));
      const key = `replays:${site}:${id}:${count}`;
      const cached = getCached<MxWorldRecord[]>(key);
      if (cached !== undefined) {
        lastError = null;
        return cached;
      }
      const url = `${baseUrls[site]}/api/replays?mapid=${id}&count=${count}`;
      const json = await fetchJson(url);
      if (!json) {
        return [];
      }
      const results = Array.isArray(json.Results) ? json.Results : [];
      const parsed: MxWorldRecord[] = [];
      for (const item of results) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          continue;
        }
        const obj = item as Record<string, unknown>;
        const timeMs = typeof obj.ReplayTime === "number" ? obj.ReplayTime : 0;
        if (timeMs <= 0) {
          continue;
        }
        const replayId =
          typeof obj.ReplayId === "number"
            ? obj.ReplayId
            : typeof obj.ReplayID === "number"
              ? obj.ReplayID
              : undefined;
        const user =
          typeof obj.User === "object" && obj.User !== null
            ? String((obj.User as Record<string, unknown>).Name ?? "")
            : typeof obj.Username === "string"
              ? obj.Username
              : "";
        const hasFile = obj.HasFile !== false;
        parsed.push({
          mapId: id,
          timeMs,
          holder: user,
          replayId,
          replayUrl: hasFile && replayId && replayId > 0 ? `${baseUrls[site]}/recordgbx/${replayId}` : undefined,
        });
      }
      setCached(key, parsed);
      return parsed;
    },

    async getWorldRecord(site: MxSite, mapId: number): Promise<MxWorldRecord | null> {
      const id = Math.floor(mapId);
      if (!Number.isFinite(id) || id <= 0) {
        return null;
      }
      const key = `wr:${site}:${id}`;
      const cached = getCached<MxWorldRecord | null>(key);
      if (cached !== undefined) {
        lastError = null;
        return cached;
      }
      const url = `${baseUrls[site]}/api/replays?mapid=${id}&count=1`;
      const json = await fetchJson(url);
      if (!json) {
        return null;
      }
      const results = Array.isArray(json.Results) ? json.Results : [];
      const first = results[0];
      let wr: MxWorldRecord | null = null;
      if (typeof first === "object" && first !== null && !Array.isArray(first)) {
        const obj = first as Record<string, unknown>;
        const timeMs = typeof obj.ReplayTime === "number" ? obj.ReplayTime : 0;
        const replayId =
          typeof obj.ReplayId === "number"
            ? obj.ReplayId
            : typeof obj.ReplayID === "number"
              ? obj.ReplayID
              : undefined;
        const user =
          typeof obj.User === "object" && obj.User !== null
            ? String((obj.User as Record<string, unknown>).Name ?? "")
            : typeof obj.Username === "string"
              ? obj.Username
              : "";
        const hasFile = obj.HasFile !== false;
        if (timeMs > 0) {
          wr = {
            mapId: id,
            timeMs,
            holder: user,
            replayId,
            replayUrl: hasFile && replayId && replayId > 0 ? `${baseUrls[site]}/recordgbx/${replayId}` : undefined,
          };
        }
      }
      setCached(key, wr);
      return wr;
    },

    async searchMaps(site: MxSite, query: string, limit = 10): Promise<MxMapSummary[]> {
      const cleaned = query.trim();
      if (!cleaned) {
        return [];
      }
      const count = Math.max(1, Math.min(50, Math.floor(limit)));
      const key = `search:${site}:${cleaned.toLowerCase()}:${count}`;
      const cached = getCached<MxMapSummary[]>(key);
      if (cached !== undefined) {
        lastError = null;
        return cached;
      }
      const url = `${baseUrls[site]}/api/maps?fields=${MAP_FIELDS}&name=${encodeURIComponent(cleaned)}&count=${count}`;
      const json = await fetchJson(url);
      if (!json) {
        return [];
      }
      const results = Array.isArray(json.Results) ? json.Results : [];
      const parsed = results.map(parseMapSummary).filter((m): m is MxMapSummary => m !== null);
      setCached(key, parsed);
      return parsed;
    },

    async getRandomMaps(site: MxSite, options?: MxRandomOptions): Promise<MxMapSummary[]> {
      const draws = Math.max(1, Math.min(8, Math.floor(options?.count ?? 4)));
      const params = new URLSearchParams();
      params.set("fields", MAP_FIELDS);
      params.set("random", "1");
      params.set("count", "1");
      if (options?.environment) {
        const envId = TM2_ENV_IDS[options.environment.trim().toLowerCase()];
        if (envId !== undefined) {
          params.set("environment", String(envId));
          params.set("vehicle", String(envId));
        }
      }
      if (options?.author && options.author.trim().length > 0) {
        params.set("author", options.author.trim());
      }
      if (options?.minAwards && options.minAwards > 0) {
        params.set("awardsmin", String(Math.floor(options.minAwards)));
      }
      if (options?.minLengthMs && options.minLengthMs > 0) {
        params.set("lengthmin", String(Math.floor(options.minLengthMs)));
      }
      if (options?.maxLengthMs && options.maxLengthMs > 0) {
        params.set("lengthmax", String(Math.floor(options.maxLengthMs)));
      }
      const expectedVehicle = options?.environment ? TM2_ENV_IDS[options.environment.trim().toLowerCase()] : undefined;
      const url = `${baseUrls[site]}/api/maps?${params.toString()}`;
      const batches = await Promise.all(Array.from({ length: draws }, () => fetchJson(url)));
      const seen = new Set<number>();
      const collected: MxMapSummary[] = [];
      for (const json of batches) {
        const results = Array.isArray(json?.Results) ? json.Results : [];
        for (const raw of results) {
          if (expectedVehicle !== undefined && typeof raw === "object" && raw !== null) {
            const vehicle = (raw as Record<string, unknown>).Vehicle;
            if (typeof vehicle === "number" && vehicle !== expectedVehicle) {
              continue;
            }
          }
          const parsed = parseMapSummary(raw);
          if (!parsed || seen.has(parsed.mapId)) {
            continue;
          }
          if (options?.minLengthMs && parsed.lengthMs > 0 && parsed.lengthMs < options.minLengthMs) {
            continue;
          }
          if (options?.maxLengthMs && parsed.lengthMs > 0 && parsed.lengthMs > options.maxLengthMs) {
            continue;
          }
          seen.add(parsed.mapId);
          collected.push(parsed);
        }
      }
      return collected;
    },

    async getMapPackMaps(site: MxSite, packId: number): Promise<MxMapSummary[]> {
      const id = Math.floor(packId);
      if (!Number.isFinite(id) || id <= 0) {
        return [];
      }
      const url = `${baseUrls[site]}/api/maps?fields=${MAP_FIELDS}&mappackid=${id}&count=50`;
      const json = await fetchJson(url);
      const results = Array.isArray(json?.Results) ? json.Results : [];
      return results.map(parseMapSummary).filter((m): m is MxMapSummary => m !== null);
    },

    async downloadMap(site: MxSite, mapId: number): Promise<MxDownloadResult> {
      const id = Math.floor(mapId);
      if (!Number.isFinite(id) || id <= 0) {
        return { ok: false, reason: "Invalid ManiaExchange map id" };
      }

      const url = `${baseUrls[site]}/mapgbx/${id}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": userAgent },
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status === 403) {
          return { ok: false, reason: "Map author disabled downloads on ManiaExchange" };
        }
        if (res.status === 404) {
          return { ok: false, reason: `Map #${id} not found on ManiaExchange` };
        }
        if (!res.ok) {
          return { ok: false, reason: `ManiaExchange download failed (HTTP ${res.status})` };
        }

        const contentLength = Number.parseInt(res.headers.get("content-length") ?? "", 10);
        if (Number.isFinite(contentLength) && contentLength > MAX_MX_DOWNLOAD_BYTES) {
          return { ok: false, reason: "Map file exceeds 16 MB safety limit" };
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > MAX_MX_DOWNLOAD_BYTES) {
          return { ok: false, reason: "Map file exceeds 16 MB safety limit" };
        }
        if (bytes.length < 16 || Buffer.from(bytes.subarray(0, 3)).toString("ascii") !== "GBX") {
          return { ok: false, reason: "Downloaded file is not a valid GBX map" };
        }

        return { ok: true, bytes };
      } catch (error) {
        clearTimeout(timer);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
