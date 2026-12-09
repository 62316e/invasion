import type {
  ManiaLinkActionContext,
  ManiaLinkActionHandler,
  ManiaLinkEngine,
} from "../../contracts/index.ts";
import { renderBatch, renderHide, renderPage } from "./renderer.ts";

export function createManiaLinkEngine(): ManiaLinkEngine {
  const hashes = new Map<string, bigint>();
  const exactHandlers = new Map<string, ManiaLinkActionHandler>();
  const prefixHandlers = new Map<string, ManiaLinkActionHandler>();

  const cacheKey = (serverId: string, target: string, pageId: string): string =>
    `${serverId}\0${target}\0${pageId}`;

  return {
    renderPage,
    renderBatch,
    renderHide,

    shouldSend(serverId: string, target: string, pageId: string, xml: string): boolean {
      const key = cacheKey(serverId, target, pageId);
      const nextHash = Bun.hash(xml);
      const prevHash = hashes.get(key);
      if (prevHash === nextHash) {
        return false;
      }
      hashes.set(key, nextHash);
      return true;
    },

    clearCache(serverId: string, target?: string, pageId?: string): void {
      if (target !== undefined && pageId !== undefined) {
        hashes.delete(cacheKey(serverId, target, pageId));
        return;
      }
      const prefix = target !== undefined ? `${serverId}\0${target}\0` : `${serverId}\0`;
      for (const key of hashes.keys()) {
        if (key.startsWith(prefix)) {
          hashes.delete(key);
        }
      }
    },

    registerAction(actionId: string, handler: ManiaLinkActionHandler): () => void {
      exactHandlers.set(actionId, handler);
      return () => {
        if (exactHandlers.get(actionId) === handler) {
          exactHandlers.delete(actionId);
        }
      };
    },

    registerActionPrefix(prefix: string, handler: ManiaLinkActionHandler): () => void {
      prefixHandlers.set(prefix, handler);
      return () => {
        if (prefixHandlers.get(prefix) === handler) {
          prefixHandlers.delete(prefix);
        }
      };
    },

    async dispatchAction(context: ManiaLinkActionContext): Promise<boolean> {
      const exact = exactHandlers.get(context.action);
      if (exact) {
        await exact(context);
        return true;
      }
      for (const [prefix, handler] of prefixHandlers) {
        if (context.action.startsWith(prefix)) {
          await handler(context);
          return true;
        }
      }
      return false;
    },
  };
}
