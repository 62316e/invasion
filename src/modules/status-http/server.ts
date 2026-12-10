import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, normalize, resolve, sep } from "node:path";
import type { StatusHttpServer, StatusSnapshot } from "../../contracts/index.ts";

export interface StartStatusHttpOptions {
  readonly host?: string;
  readonly port?: number;
  readonly assetsDir?: string;
  readonly replaysDir?: string;
  readonly shutdownToken?: string;
  readonly getSnapshot: () => StatusSnapshot;
  readonly onShutdown?: () => Promise<void> | void;
  readonly onRequest?: (req: Request, url: URL) => Promise<Response | null> | Response | null;
  readonly onError?: (error: unknown) => void;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".dds": "image/vnd-ms.dds",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) {
    return false;
  }
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function tokensMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export function startStatusHttpServer(options: StartStatusHttpOptions): StatusHttpServer {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 8080;
  const assetsRoot = options.assetsDir ? resolve(options.assetsDir) : null;
  const realAssetsRoot = assetsRoot && existsSync(assetsRoot) ? realpathSync(assetsRoot) : assetsRoot;
  const assetsPrefix = realAssetsRoot ? (realAssetsRoot.endsWith(sep) ? realAssetsRoot : `${realAssetsRoot}${sep}`) : null;
  const replaysRoot = options.replaysDir ? resolve(options.replaysDir) : null;

  const server = Bun.serve({
    hostname: host,
    port: requestedPort,
    async fetch(req, srv) {
      let url: URL;
      try {
        url = new URL(req.url, "http://localhost");
      } catch (error) {
        void error;
        return new Response("Bad Request", { status: 400 });
      }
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
        const remoteIp = srv.requestIP(req)?.address;
        const authHeader = req.headers.get("authorization") ?? "";
        const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
        const tokenAuthorized = Boolean(
          options.shutdownToken && bearerToken.length > 0 && tokensMatch(options.shutdownToken, bearerToken)
        );
        const loopbackAuthorized = !options.shutdownToken && isLoopbackAddress(remoteIp);
        if (!tokenAuthorized && !loopbackAuthorized) {
          return new Response("Forbidden", { status: 403 });
        }
        setTimeout(() => {
          void Promise.resolve(options.onShutdown?.()).catch((error) => {
            options.onError?.(error);
          });
        }, 20);
        return Response.json({ ok: true, stopping: true });
      }
      if (realAssetsRoot && assetsPrefix && url.pathname.startsWith("/assets/")) {
        const rawRel = url.pathname.slice("/assets/".length);
        if (rawRel.includes("..") || rawRel.includes("\0")) {
          return new Response("Forbidden", { status: 403 });
        }
        const rel = normalize(rawRel);
        const candidate = resolve(realAssetsRoot, rel);
        if (candidate.startsWith(assetsPrefix) && existsSync(candidate)) {
          const ext = extname(candidate).toLowerCase();
          const contentType = MIME_BY_EXT[ext];
          if (!contentType) {
            return new Response("Forbidden", { status: 403 });
          }
          const resolvedReal = realpathSync(candidate);
          if (!resolvedReal.startsWith(assetsPrefix) || !statSync(resolvedReal).isFile()) {
            return new Response("Forbidden", { status: 403 });
          }
          const bytes = readFileSync(resolvedReal);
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
      if (replaysRoot && url.pathname.startsWith("/replays/")) {
        const rawRel = url.pathname.slice("/replays/".length);
        if (rawRel.includes("..") || rawRel.includes("\0") || rawRel.length === 0) {
          return new Response("Forbidden", { status: 403 });
        }
        const realReplaysRoot = existsSync(replaysRoot) ? realpathSync(replaysRoot) : null;
        if (realReplaysRoot) {
          const replaysPrefix = realReplaysRoot.endsWith(sep) ? realReplaysRoot : `${realReplaysRoot}${sep}`;
          const rel = normalize(rawRel);
          const candidate = resolve(realReplaysRoot, rel);
          if (candidate.startsWith(replaysPrefix) && existsSync(candidate)) {
            if (extname(candidate).toLowerCase() !== ".gbx") {
              return new Response("Forbidden", { status: 403 });
            }
            const resolvedReal = realpathSync(candidate);
            if (!resolvedReal.startsWith(replaysPrefix) || !statSync(resolvedReal).isFile()) {
              return new Response("Forbidden", { status: 403 });
            }
            const bytes = readFileSync(resolvedReal);
            return new Response(bytes, {
              status: 200,
              headers: {
                "Content-Type": "application/octet-stream",
                "Content-Length": String(bytes.byteLength),
                "Cache-Control": "public, max-age=300",
              },
            });
          }
        }
      }
      if (options.onRequest) {
        const handled = await options.onRequest(req, url);
        if (handled) {
          return handled;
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
