import { resolve } from "node:path";
import { loadConfigFile } from "../src/orchestrator/config-loader.ts";

const action = (process.argv[2] ?? "status").toLowerCase();
const configPath = resolve(process.argv[3] ?? process.env.INVASION_CONFIG ?? "servers.json");
const config = loadConfigFile(configPath);
const rawHost = config.statusHttp?.host ?? "127.0.0.1";
const host = rawHost === "0.0.0.0" || rawHost === "::" ? "127.0.0.1" : rawHost;
const port = config.statusHttp?.port ?? 8080;
const baseUrl = `http://${host}:${port}`;
const shutdownHeaders: Record<string, string> = config.statusHttp?.shutdownToken
  ? { Authorization: `Bearer ${config.statusHttp.shutdownToken}` }
  : {};

try {
  if (action === "stop") {
    const res = await fetch(`${baseUrl}/shutdown`, { method: "POST", headers: shutdownHeaders });
    if (!res.ok) {
      console.error(`Stop failed: HTTP ${res.status}`);
      process.exit(1);
    }
    const body = await res.json();
    console.log("Invasion stopping:", JSON.stringify(body));
  } else if (action === "health") {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    console.log(JSON.stringify(body, null, 2));
    if (!res.ok) process.exit(1);
  } else {
    const res = await fetch(`${baseUrl}/status`);
    const body = await res.json();
    console.log(JSON.stringify(body, null, 2));
    if (!res.ok) process.exit(1);
  }
} catch (error) {
  console.error(`Invasion is not reachable at ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
