import type { ResolvedTheme } from "./theme.ts";

export interface WidgetPlacement {
  readonly posX: number;
  readonly posY: number;
  readonly zIndex?: number;
  readonly width: number;
  readonly height: number;
  readonly moveMode: boolean;
  readonly savePositionAction: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly animEpoch?: number;
}

export interface RecordRowView {
  readonly rank: number;
  readonly login: string;
  readonly displayName: string;
  readonly formattedTime: string;
  readonly isCurrentPlayer: boolean;
  readonly rowAction?: string;
  readonly ghostAction?: string;
}

export interface RecordsWidgetView {
  readonly widgetId: string;
  readonly title: string;
  readonly accentColor: string;
  readonly highlightColor: string;
  readonly rows: readonly RecordRowView[];
  readonly emptyText?: string;
  readonly openWindowAction?: string;
  readonly placement: WidgetPlacement;
}

export interface PodiumRowView {
  readonly rank: number;
  readonly displayName: string;
  readonly formattedValue: string;
  readonly isCurrentPlayer: boolean;
}

export interface PodiumRankingWidgetView {
  readonly title: string;
  readonly icon: "award" | "clock" | "coins";
  readonly accentColor: string;
  readonly highlightColor: string;
  readonly emptyLabel: string;
  readonly rows: readonly PodiumRowView[];
  readonly placement: WidgetPlacement;
}

export interface RecordsWindowView {
  readonly title: string;
  readonly headerColor: string;
  readonly highlightColor: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly RecordRowView[];
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
  readonly externalUrl?: string;
  readonly externalUrlLabel?: string;
}
