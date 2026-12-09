export interface WidgetPosition {
  readonly playerLogin: string;
  readonly gameMode: string;
  readonly widgetId: string;
  readonly posX: number;
  readonly posY: number;
  readonly visible: boolean;
  readonly updatedAt: number;
}

export interface WidgetDefaultLayout {
  readonly widgetId: string;
  readonly title: string;
  readonly posX: number;
  readonly posY: number;
  readonly width: number;
  readonly height: number;
  readonly visible?: boolean;
}

export interface ResolvedWidgetLayout {
  readonly widgetId: string;
  readonly title: string;
  readonly posX: number;
  readonly posY: number;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
}

export interface HudStore {
  registerDefault(layout: WidgetDefaultLayout): void;
  listDefaults(): readonly WidgetDefaultLayout[];
  getLayout(playerLogin: string, gameMode: string, widgetId: string): ResolvedWidgetLayout | null;
  getAllLayouts(playerLogin: string, gameMode: string): ResolvedWidgetLayout[];
  savePosition(input: {
    readonly playerLogin: string;
    readonly gameMode: string;
    readonly widgetId: string;
    readonly posX: number;
    readonly posY: number;
    readonly visible?: boolean;
    readonly now?: number;
  }): WidgetPosition;
  setVisibility(playerLogin: string, gameMode: string, widgetId: string, visible: boolean, now?: number): boolean;
  resetPlayer(playerLogin: string, gameMode?: string): number;
  isMoveMode(serverId: string, playerLogin: string): boolean;
  setMoveMode(serverId: string, playerLogin: string, enabled: boolean): void;
}
