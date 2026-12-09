import type { Logger } from "../contracts/index.ts";
import type { PluginEventBus, PluginEventHandler, PluginEventMap, PluginEventName } from "../sdk/index.ts";

export function createPluginEventBus(logger: Logger): PluginEventBus {
  const listeners = new Map<PluginEventName, Set<PluginEventHandler<PluginEventName>>>();

  return {
    on<K extends PluginEventName>(event: K, handler: PluginEventHandler<K>): () => void {
      let bucket = listeners.get(event);
      if (!bucket) {
        bucket = new Set();
        listeners.set(event, bucket);
      }
      const typed = handler as PluginEventHandler<PluginEventName>;
      bucket.add(typed);
      return () => {
        bucket.delete(typed);
      };
    },

    async emit<K extends PluginEventName>(event: K, payload: PluginEventMap[K]): Promise<void> {
      const bucket = listeners.get(event);
      if (!bucket || bucket.size === 0) {
        return;
      }
      for (const handler of [...bucket]) {
        try {
          await handler(payload);
        } catch (error) {
          logger.error("Plugin event handler failed", { event, error: String(error) });
        }
      }
    },
  };
}
