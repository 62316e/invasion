import type {
  DatabaseHandle,
  HudStore,
  ResolvedWidgetLayout,
  WidgetDefaultLayout,
  WidgetPosition,
} from "../../contracts/index.ts";
import { HUD_MIGRATIONS } from "./schema.ts";

interface WidgetPositionRow extends Record<string, unknown> {
  player_login: string;
  game_mode: string;
  widget_id: string;
  pos_x: number;
  pos_y: number;
  visible: number;
  updated_at: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(Math.max(min, Math.min(max, value)) * 100) / 100;
}

function toPosition(row: WidgetPositionRow): WidgetPosition {
  return {
    playerLogin: row.player_login,
    gameMode: row.game_mode,
    widgetId: row.widget_id,
    posX: row.pos_x,
    posY: row.pos_y,
    visible: row.visible !== 0,
    updatedAt: row.updated_at,
  };
}

export function createHudStore(db: DatabaseHandle): HudStore {
  db.runMigrations("hud", HUD_MIGRATIONS);

  const defaults = new Map<string, WidgetDefaultLayout>();
  const moveModeKeys = new Set<string>();

  const moveKey = (serverId: string, playerLogin: string): string => `${serverId}\0${playerLogin}`;

  return {
    registerDefault(layout: WidgetDefaultLayout): void {
      defaults.set(layout.widgetId, layout);
    },

    listDefaults(): readonly WidgetDefaultLayout[] {
      return [...defaults.values()];
    },

    getLayout(playerLogin: string, gameMode: string, widgetId: string): ResolvedWidgetLayout | null {
      const def = defaults.get(widgetId);
      if (!def) {
        return null;
      }
      const saved = db.queryOne<WidgetPositionRow>(
        "SELECT * FROM widget_positions WHERE player_login = ? AND game_mode = ? AND widget_id = ?",
        [playerLogin, gameMode, widgetId]
      );
      return {
        widgetId: def.widgetId,
        title: def.title,
        posX: saved ? saved.pos_x : def.posX,
        posY: saved ? saved.pos_y : def.posY,
        width: def.width,
        height: def.height,
        visible: saved ? saved.visible !== 0 : (def.visible ?? true),
      };
    },

    getAllLayouts(playerLogin: string, gameMode: string): ResolvedWidgetLayout[] {
      const rows = db.query<WidgetPositionRow>(
        "SELECT * FROM widget_positions WHERE player_login = ? AND game_mode = ?",
        [playerLogin, gameMode]
      );
      const savedByWidget = new Map<string, WidgetPositionRow>();
      for (const row of rows) {
        savedByWidget.set(row.widget_id, row);
      }

      const resolved: ResolvedWidgetLayout[] = [];
      for (const def of defaults.values()) {
        const saved = savedByWidget.get(def.widgetId);
        resolved.push({
          widgetId: def.widgetId,
          title: def.title,
          posX: saved ? saved.pos_x : def.posX,
          posY: saved ? saved.pos_y : def.posY,
          width: def.width,
          height: def.height,
          visible: saved ? saved.visible !== 0 : (def.visible ?? true),
        });
      }
      return resolved;
    },

    savePosition(input): WidgetPosition {
      const posX = clamp(input.posX, -160, 160);
      const posY = clamp(input.posY, -90, 90);
      const visible = input.visible ?? true;
      const now = input.now ?? Math.floor(Date.now() / 1000);

      db.execute(
        `INSERT INTO widget_positions (player_login, game_mode, widget_id, pos_x, pos_y, visible, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (player_login, game_mode, widget_id) DO UPDATE SET
           pos_x = excluded.pos_x,
           pos_y = excluded.pos_y,
           visible = excluded.visible,
           updated_at = excluded.updated_at`,
        [input.playerLogin, input.gameMode, input.widgetId, posX, posY, visible ? 1 : 0, now]
      );

      const row = db.queryOne<WidgetPositionRow>(
        "SELECT * FROM widget_positions WHERE player_login = ? AND game_mode = ? AND widget_id = ?",
        [input.playerLogin, input.gameMode, input.widgetId]
      );
      if (!row) {
        throw new Error(`Failed to save widget position for ${input.widgetId}`);
      }
      return toPosition(row);
    },

    setVisibility(playerLogin: string, gameMode: string, widgetId: string, visible: boolean, now?: number): boolean {
      const def = defaults.get(widgetId);
      if (!def) {
        return false;
      }
      const existing = db.queryOne<WidgetPositionRow>(
        "SELECT * FROM widget_positions WHERE player_login = ? AND game_mode = ? AND widget_id = ?",
        [playerLogin, gameMode, widgetId]
      );
      const ts = now ?? Math.floor(Date.now() / 1000);
      db.execute(
        `INSERT INTO widget_positions (player_login, game_mode, widget_id, pos_x, pos_y, visible, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (player_login, game_mode, widget_id) DO UPDATE SET
           visible = excluded.visible,
           updated_at = excluded.updated_at`,
        [
          playerLogin,
          gameMode,
          widgetId,
          existing ? existing.pos_x : def.posX,
          existing ? existing.pos_y : def.posY,
          visible ? 1 : 0,
          ts,
        ]
      );
      return true;
    },

    resetPlayer(playerLogin: string, gameMode?: string): number {
      const res =
        gameMode !== undefined
          ? db.execute("DELETE FROM widget_positions WHERE player_login = ? AND game_mode = ?", [
              playerLogin,
              gameMode,
            ])
          : db.execute("DELETE FROM widget_positions WHERE player_login = ?", [playerLogin]);
      return res.changes;
    },

    isMoveMode(serverId: string, playerLogin: string): boolean {
      return moveModeKeys.has(moveKey(serverId, playerLogin));
    },

    setMoveMode(serverId: string, playerLogin: string, enabled: boolean): void {
      const key = moveKey(serverId, playerLogin);
      if (enabled) {
        moveModeKeys.add(key);
      } else {
        moveModeKeys.delete(key);
      }
    },
  };
}
