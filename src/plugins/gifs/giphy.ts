export interface GiphyGifItem {
  readonly id: string;
  readonly title: string;
  readonly previewUrl: string;
  readonly mediaUrl: string;
}

export interface GiphySearchResult {
  readonly ok: boolean;
  readonly items: readonly GiphyGifItem[];
  readonly hasNext: boolean;
  readonly error?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickField(images: Record<string, unknown> | null, variant: string, field: "url" | "mp4"): string {
  if (!images) return "";
  const v = asRecord(images[variant]);
  const val = v?.[field];
  return typeof val === "string" && val.startsWith("http") ? val : "";
}

function parseGiphyItem(raw: unknown): GiphyGifItem | null {
  const obj = asRecord(raw);
  if (!obj) {
    return null;
  }
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!id) {
    return null;
  }
  const rawTitle = typeof obj.title === "string" ? obj.title.trim() : "";
  const title = rawTitle.replace(/\s+GIF(\s+by\s+.*)?$/i, "").trim() || id;
  const images = asRecord(obj.images);

  const previewUrl =
    pickField(images, "fixed_width_small_still", "url") ||
    pickField(images, "fixed_height_small_still", "url") ||
    pickField(images, "fixed_width_still", "url") ||
    pickField(images, "fixed_height_still", "url") ||
    pickField(images, "downsized_still", "url");

  const mediaUrl =
    pickField(images, "fixed_height_small", "mp4") ||
    pickField(images, "fixed_width_small", "mp4") ||
    pickField(images, "downsized_small", "mp4") ||
    pickField(images, "fixed_height", "mp4") ||
    pickField(images, "fixed_height_small", "url") ||
    pickField(images, "downsized", "url") ||
    pickField(images, "original", "mp4") ||
    pickField(images, "original", "url");

  if (!mediaUrl) {
    return null;
  }

  return {
    id,
    title,
    previewUrl: previewUrl || mediaUrl,
    mediaUrl,
  };
}

export async function searchGiphyGifs(input: {
  readonly apiKey: string;
  readonly query: string;
  readonly page: number;
  readonly perPage?: number;
  readonly timeoutMs?: number;
}): Promise<GiphySearchResult> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    return {
      ok: false,
      items: [],
      hasNext: false,
      error: "GIPHY API key is not configured (set gif.apiKey in servers.json).",
    };
  }
  const perPage = Math.max(1, Math.min(25, Math.floor(input.perPage ?? 6)));
  const page = Math.max(1, Math.floor(input.page));
  const offset = (page - 1) * perPage;
  const query = input.query.trim();
  const params = new URLSearchParams({
    api_key: apiKey,
    limit: String(perPage),
    offset: String(offset),
    rating: "pg-13",
  });
  const endpoint = query ? "search" : "trending";
  if (query) {
    params.set("q", query);
    params.set("lang", "en");
  }
  const url = `https://api.giphy.com/v1/gifs/${endpoint}?${params.toString()}`;
  const timeoutMs = input.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "Invasion-Controller/1.0" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, items: [], hasNext: false, error: `GIPHY API returned HTTP ${res.status}` };
    }
    const body = asRecord(await res.json());
    const rawList = Array.isArray(body?.data) ? body.data : [];
    const items = rawList.map(parseGiphyItem).filter((item): item is GiphyGifItem => item !== null);
    const pagination = asRecord(body?.pagination);
    const totalCount = typeof pagination?.total_count === "number" ? pagination.total_count : 0;
    const count = typeof pagination?.count === "number" ? pagination.count : items.length;
    const hasNext = totalCount > 0 ? offset + count < totalCount : items.length >= perPage;
    return { ok: true, items, hasNext };
  } catch (error) {
    clearTimeout(timer);
    const isTimeout = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      items: [],
      hasNext: false,
      error: isTimeout
        ? `GIPHY API timed out (${Math.round(timeoutMs / 1000)}s)`
        : `GIPHY API error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
