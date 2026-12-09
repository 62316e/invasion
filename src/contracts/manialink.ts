import type { ManiaLinkNode } from "./jsx-runtime.ts";

export interface ManiaLinkActionContext {
  readonly serverId: string;
  readonly login: string;
  readonly action: string;
  readonly entries: Readonly<Record<string, string>>;
}

export type ManiaLinkActionHandler = (context: ManiaLinkActionContext) => Promise<void> | void;

export interface ManiaLinkPageSpec {
  readonly id: string;
  readonly name?: string;
  readonly layer?: string;
  readonly node: ManiaLinkNode;
}

export interface ManiaLinkEngine {
  renderPage(page: ManiaLinkPageSpec): string;
  renderBatch(pages: readonly ManiaLinkPageSpec[]): string;
  renderHide(pageId: string): string;
  shouldSend(serverId: string, target: string, pageId: string, xml: string): boolean;
  clearCache(serverId: string, target?: string, pageId?: string): void;
  registerAction(actionId: string, handler: ManiaLinkActionHandler): () => void;
  registerActionPrefix(prefix: string, handler: ManiaLinkActionHandler): () => void;
  dispatchAction(context: ManiaLinkActionContext): Promise<boolean>;
}
