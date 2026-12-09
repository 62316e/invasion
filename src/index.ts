import { resolve } from "node:path";
import { createInvasionOrchestrator, loadConfigFile } from "./orchestrator/index.ts";

const configPath = resolve(process.argv[2] ?? process.env.INVASION_CONFIG ?? "servers.json");
const config = loadConfigFile(configPath);

let shuttingDown = false;

const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  orchestrator.logger.info("Received shutdown signal", { signal });
  await orchestrator.stop();
  process.exit(0);
};

const orchestrator = createInvasionOrchestrator(config, {
  onShutdownRequested: () => shutdown("HTTP"),
});

process.on("SIGINT", () => {
  void shutdown("SIGINT").catch((error) => {
    orchestrator.logger.error("Graceful shutdown failed on SIGINT", { error: String(error) });
    process.exit(1);
  });
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM").catch((error) => {
    orchestrator.logger.error("Graceful shutdown failed on SIGTERM", { error: String(error) });
    process.exit(1);
  });
});

await orchestrator.start();
