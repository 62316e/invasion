import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SPRITE_COLS = 4;
export const SPRITE_ROWS = 4;
export const SPRITE_FRAMES = SPRITE_COLS * SPRITE_ROWS;
export const SPRITE_FPS = 8;
const TILE_W = 128;
const TILE_H = 128;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const MAX_CACHED_PREVIEWS = 120;
const MAX_CACHED_SPRITES = 40;
const FFMPEG_TIMEOUT_MS = 6000;

export interface SpriteBuildResult {
  readonly ok: boolean;
  readonly fileName?: string;
  readonly error?: string;
}

function hashUrl(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 16);
}

function pruneOldFiles(dir: string, prefix: string, maxKeep: number): void {
  try {
    const entries = readdirSync(dir)
      .filter((name) => name.startsWith(prefix) && name.endsWith(".png"))
      .map((name) => {
        const full = join(dir, name);
        let mtime = 0;
        try {
          mtime = statSync(full).mtimeMs;
        } catch (err) {
          void err;
        }
        return { full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (const stale of entries.slice(maxKeep)) {
      try {
        unlinkSync(stale.full);
      } catch (err) {
        void err;
      }
    }
  } catch (err) {
    void err;
  }
}

async function downloadMedia(url: string, timeoutMs = 10000): Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Invasion-Controller/1.0" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, error: `Media download failed (HTTP ${res.status})` };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_MEDIA_BYTES) {
      return { ok: false, error: "Media file is empty or exceeds 12 MB limit" };
    }
    return { ok: true, bytes };
  } catch (error) {
    clearTimeout(timer);
    const isTimeout = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      error: isTimeout ? "Media download timed out" : `Media download error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function runFfmpeg(args: readonly string[]): Promise<{ ok: boolean; stderr: string }> {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const proc = Bun.spawn(["ffmpeg", ...args], {
      stdout: "ignore",
      stderr: "pipe",
    });
    timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill("SIGKILL");
      } catch (err) {
        void err;
      }
    }, FFMPEG_TIMEOUT_MS);
    const stderr = await new Response(proc.stderr).text();
    const exitCode = await proc.exited;
    if (timer) {
      clearTimeout(timer);
    }
    if (timedOut) {
      return { ok: false, stderr: `ffmpeg timed out after ${FFMPEG_TIMEOUT_MS}ms` };
    }
    return { ok: exitCode === 0, stderr: stderr.trim() };
  } catch (error) {
    if (timer) {
      clearTimeout(timer);
    }
    return {
      ok: false,
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function ensurePreviewPng(cacheDir: string, mediaUrl: string): Promise<SpriteBuildResult> {
  mkdirSync(cacheDir, { recursive: true });
  const fileName = `p4_${hashUrl(mediaUrl)}.png`;
  const outPath = join(cacheDir, fileName);
  if (existsSync(outPath)) {
    return { ok: true, fileName };
  }
  const dl = await downloadMedia(mediaUrl, 8000);
  if (!dl.ok || !dl.bytes) {
    return { ok: false, error: dl.error ?? "Preview download failed" };
  }
  const ext = mediaUrl.toLowerCase().includes(".mp4") ? "mp4" : mediaUrl.toLowerCase().includes(".gif") ? "gif" : "bin";
  const tmpIn = join(cacheDir, `tmp_p_${hashUrl(mediaUrl)}_${Date.now()}.${ext}`);
  writeFileSync(tmpIn, dl.bytes);
  try {
    const ff = await runFfmpeg([
      "-y",
      "-i",
      tmpIn,
      "-frames:v",
      "1",
      "-vf",
      `scale=${TILE_W}:${TILE_H}:force_original_aspect_ratio=decrease,pad=${TILE_W}:${TILE_H}:(ow-iw)/2:(oh-ih)/2:black,format=rgba`,
      "-pix_fmt",
      "rgba",
      "-compression_level",
      "6",
      outPath,
    ]);
    if (!ff.ok || !existsSync(outPath)) {
      return { ok: false, error: `ffmpeg preview failed: ${ff.stderr.slice(-140)}` };
    }
    pruneOldFiles(cacheDir, "p4_", MAX_CACHED_PREVIEWS);
    return { ok: true, fileName };
  } finally {
    try {
      unlinkSync(tmpIn);
    } catch (err) {
      void err;
    }
  }
}

export async function buildGifSpriteSheet(cacheDir: string, mediaUrl: string): Promise<SpriteBuildResult> {
  mkdirSync(cacheDir, { recursive: true });
  const fileName = `s4_${hashUrl(mediaUrl)}.png`;
  const outPath = join(cacheDir, fileName);
  if (existsSync(outPath)) {
    return { ok: true, fileName };
  }
  const dl = await downloadMedia(mediaUrl, 10000);
  if (!dl.ok || !dl.bytes) {
    return { ok: false, error: dl.error ?? "GIF download failed" };
  }
  const ext = mediaUrl.toLowerCase().includes(".mp4") ? "mp4" : "gif";
  const tmpIn = join(cacheDir, `tmp_s_${hashUrl(mediaUrl)}_${Date.now()}.${ext}`);
  writeFileSync(tmpIn, dl.bytes);
  try {
    const ff = await runFfmpeg([
      "-y",
      "-stream_loop",
      "3",
      "-i",
      tmpIn,
      "-vf",
      `fps=${SPRITE_FPS},scale=${TILE_W}:${TILE_H}:force_original_aspect_ratio=decrease,pad=${TILE_W}:${TILE_H}:(ow-iw)/2:(oh-ih)/2:black,format=rgba,tile=${SPRITE_COLS}x${SPRITE_ROWS}:nb_frames=${SPRITE_FRAMES}`,
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgba",
      "-compression_level",
      "6",
      outPath,
    ]);
    if (!ff.ok || !existsSync(outPath)) {
      return { ok: false, error: `ffmpeg sprite conversion failed: ${ff.stderr.slice(-160)}` };
    }
    pruneOldFiles(cacheDir, "s4_", MAX_CACHED_SPRITES);
    return { ok: true, fileName };
  } finally {
    try {
      unlinkSync(tmpIn);
    } catch (err) {
      void err;
    }
  }
}
