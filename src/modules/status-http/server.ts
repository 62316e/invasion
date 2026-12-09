import { existsSync, readFileSync } from "node:fs";
import { extname, normalize, resolve } from "node:path";
import type { StatusHttpServer, StatusSnapshot } from "../../contracts/index.ts";

export interface StartStatusHttpOptions {
  readonly host?: string;
  readonly port?: number;
  readonly assetsDir?: string;
  readonly getSnapshot: () => StatusSnapshot;
  readonly onShutdown?: () => Promise<void> | void;
  readonly onError?: (error: unknown) => void;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".dds": "image/vnd-ms.dds",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

export function startStatusHttpServer(options: StartStatusHttpOptions): StatusHttpServer {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 8080;
  const assetsRoot = options.assetsDir ? resolve(options.assetsDir) : null;

  const server = Bun.serve({
    hostname: host,
    port: requestedPort,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/health") {
        const snap = options.getSnapshot();
        const connected = snap.servers.filter((s) => s.state === "connected").length;
        return Response.json({
          ok: true,
          version: snap.version,
          connectedServers: connected,
          totalServers: snap.servers.length,
        });
      }
      if (url.pathname === "/status") {
        return Response.json(options.getSnapshot());
      }
      if (url.pathname === "/shutdown" && req.method === "POST" && options.onShutdown) {
        setTimeout(() => {
          void Promise.resolve(options.onShutdown?.()).catch((error) => {
            options.onError?.(error);
          });
        }, 20);
        return Response.json({ ok: true, stopping: true });
      }
      if (assetsRoot && url.pathname.startsWith("/assets/")) {
        const rel = normalize(url.pathname.slice("/assets/".length)).replace(/^(\.\.[/\\])+/, "");
        const full = resolve(assetsRoot, rel);
        if (full.startsWith(assetsRoot) && existsSync(full)) {
          const contentType = MIME_BY_EXT[extname(full).toLowerCase()] ?? "application/octet-stream";
          const bytes = readFileSync(full);
          return new Response(bytes, {
            status: 200,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(bytes.byteLength),
              "Cache-Control": "public, max-age=3600",
            },
          });
        }
      }
      return new Response("Not Found", { status: 404 });
    },
  });

  const boundPort = server.port ?? requestedPort;

  return {
    port: boundPort,
    url: `http://${host}:${boundPort}`,
    stop(): void {
      server.stop(true);
    },
  };
}
