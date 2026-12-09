import type { ModuleMigration } from "../../contracts/index.ts";

export const OWNED_TABLES = [
  "admin_groups",
  "admin_group_permissions",
  "admin_group_members",
] as const;

export const PERMISSIONS = {
  ALL: "*",
  ADMIN_MANAGE: "admin.manage",
  MAP_SKIP: "map.skip",
  MAP_RESTART: "map.restart",
  MAP_EXTEND: "map.extend",
  MAP_JUKEBOX: "map.jukebox",
  MAP_ADD_MX: "map.add_mx",
  MAP_REMOVE: "map.remove",
  PLAYER_KICK: "player.kick",
  PLAYER_BAN: "player.ban",
  PLAYER_BLACKLIST: "player.blacklist",
  PLAYER_GUEST: "player.guest",
  PLAYER_WARN: "player.warn",
  PLAYER_MUTE: "player.mute",
  PLAYER_FORCE_SPEC: "player.force_spec",
  VOTE_MANAGE: "vote.manage",
  RECORDS_DELETE: "records.delete",
  SETTINGS_EDIT: "settings.edit",
  SERVER_CONTROL: "server.control",
  SERVER_PLANETS: "server.planets",
  CHAT_ADMIN: "chat.admin",
} as const;

export const ADMIN_GROUPS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS admin_groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'global',
        UNIQUE (scope, name)
      )`,
      `CREATE TABLE IF NOT EXISTS admin_group_permissions (
        group_id INTEGER NOT NULL REFERENCES admin_groups(id) ON DELETE CASCADE,
        permission TEXT NOT NULL,
        PRIMARY KEY (group_id, permission)
      )`,
      `CREATE TABLE IF NOT EXISTS admin_group_members (
        group_id INTEGER NOT NULL REFERENCES admin_groups(id) ON DELETE CASCADE,
        player_login TEXT NOT NULL,
        PRIMARY KEY (group_id, player_login)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_admin_group_members_login ON admin_group_members (player_login)`,
    ],
  },
];
