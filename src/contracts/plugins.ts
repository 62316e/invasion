import type { MatchPhase } from "./match-state.ts";
import type { ManiaLinkNode } from "./jsx-runtime.ts";
import type { ResolvedTheme } from "./theme.ts";
import type { WidgetPlacement } from "./widgets.ts";

export interface WidgetRenderInput<TRuntime = unknown> {
  readonly runtime: TRuntime;
  readonly login: string;
  readonly placement: WidgetPlacement;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
}

export interface PluginWidgetDescriptor<TRuntime = unknown> {
  readonly id: string;
  readonly pageId: string;
  readonly title: string;
  readonly phases: readonly MatchPhase[];
  readonly layer?: "normal" | "scorestable";
  readonly managedByHudStore: boolean;
  readonly fixedLayout?: {
    readonly posX: number;
    readonly posY: number;
    readonly width: number;
    readonly height: number;
  };
  render(input: WidgetRenderInput<TRuntime>): ManiaLinkNode | null;
}

export interface InvasionPlugin<TContext = unknown> {
  readonly name: string;
  register(ctx: TContext): void;
}
