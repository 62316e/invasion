import type { AdminGroup, AdminGroupStore, DatabaseHandle } from "../../contracts/index.ts";
import { ADMIN_GROUPS_MIGRATIONS, PERMISSIONS } from "./schema.ts";

interface GroupRow extends Record<string, unknown> {
  id: number;
  name: string;
  scope: string;
}

interface PermissionRow extends Record<string, unknown> {
  permission: string;
}

interface MemberRow extends Record<string, unknown> {
  player_login: string;
}

const GLOBAL_SCOPE = "global";

export function createAdminGroupStore(db: DatabaseHandle): AdminGroupStore {
  db.runMigrations("admin-groups", ADMIN_GROUPS_MIGRATIONS);

  const hydrateGroup = (row: GroupRow): AdminGroup => {
    const permissions = db
      .query<PermissionRow>("SELECT permission FROM admin_group_permissions WHERE group_id = ? ORDER BY permission", [
        row.id,
      ])
      .map((r) => r.permission);
    const members = db
      .query<MemberRow>("SELECT player_login FROM admin_group_members WHERE group_id = ? ORDER BY player_login", [
        row.id,
      ])
      .map((r) => r.player_login);
    return {
      id: row.id,
      name: row.name,
      scope: row.scope,
      permissions,
      members,
    };
  };

  const findGroupRow = (name: string, scope: string): GroupRow | null => {
    return db.queryOne<GroupRow>("SELECT id, name, scope FROM admin_groups WHERE scope = ? AND name = ?", [
      scope,
      name,
    ]);
  };

  return {
    createGroup(name: string, scope = GLOBAL_SCOPE): AdminGroup {
      db.execute("INSERT OR IGNORE INTO admin_groups (name, scope) VALUES (?, ?)", [name, scope]);
      const row = findGroupRow(name, scope);
      if (!row) {
        throw new Error(`Failed to create admin group ${name}`);
      }
      return hydrateGroup(row);
    },

    deleteGroup(name: string, scope = GLOBAL_SCOPE): boolean {
      const result = db.execute("DELETE FROM admin_groups WHERE scope = ? AND name = ?", [scope, name]);
      return result.changes > 0;
    },

    getGroup(name: string, scope = GLOBAL_SCOPE): AdminGroup | null {
      const row = findGroupRow(name, scope);
      return row ? hydrateGroup(row) : null;
    },

    listGroups(scope?: string): AdminGroup[] {
      const rows =
        scope !== undefined
          ? db.query<GroupRow>("SELECT id, name, scope FROM admin_groups WHERE scope = ? ORDER BY name", [scope])
          : db.query<GroupRow>("SELECT id, name, scope FROM admin_groups ORDER BY scope, name");
      return rows.map(hydrateGroup);
    },

    grantPermission(groupName: string, permission: string, scope = GLOBAL_SCOPE): boolean {
      const row = findGroupRow(groupName, scope);
      if (!row) {
        return false;
      }
      const res = db.execute("INSERT OR IGNORE INTO admin_group_permissions (group_id, permission) VALUES (?, ?)", [
        row.id,
        permission,
      ]);
      return res.changes > 0;
    },

    revokePermission(groupName: string, permission: string, scope = GLOBAL_SCOPE): boolean {
      const row = findGroupRow(groupName, scope);
      if (!row) {
        return false;
      }
      const res = db.execute("DELETE FROM admin_group_permissions WHERE group_id = ? AND permission = ?", [
        row.id,
        permission,
      ]);
      return res.changes > 0;
    },

    addMember(groupName: string, playerLogin: string, scope = GLOBAL_SCOPE): boolean {
      const row = findGroupRow(groupName, scope);
      if (!row) {
        return false;
      }
      const res = db.execute("INSERT OR IGNORE INTO admin_group_members (group_id, player_login) VALUES (?, ?)", [
        row.id,
        playerLogin,
      ]);
      return res.changes > 0;
    },

    removeMember(groupName: string, playerLogin: string, scope = GLOBAL_SCOPE): boolean {
      const row = findGroupRow(groupName, scope);
      if (!row) {
        return false;
      }
      const res = db.execute("DELETE FROM admin_group_members WHERE group_id = ? AND player_login = ?", [
        row.id,
        playerLogin,
      ]);
      return res.changes > 0;
    },

    hasPermission(serverId: string, playerLogin: string, permission: string): boolean {
      const row = db.queryOne<{ hit: number }>(
        `SELECT 1 AS hit
         FROM admin_group_members m
         JOIN admin_groups g ON g.id = m.group_id
         JOIN admin_group_permissions p ON p.group_id = g.id
         WHERE m.player_login = ?
           AND g.scope IN (?, ?)
           AND p.permission IN (?, ?)
         LIMIT 1`,
        [playerLogin, GLOBAL_SCOPE, serverId, permission, PERMISSIONS.ALL]
      );
      return row !== null;
    },

    getPlayerPermissions(serverId: string, playerLogin: string): string[] {
      const rows = db.query<PermissionRow>(
        `SELECT DISTINCT p.permission
         FROM admin_group_members m
         JOIN admin_groups g ON g.id = m.group_id
         JOIN admin_group_permissions p ON p.group_id = g.id
         WHERE m.player_login = ?
           AND g.scope IN (?, ?)
         ORDER BY p.permission`,
        [playerLogin, GLOBAL_SCOPE, serverId]
      );
      return rows.map((r) => r.permission);
    },

    getPlayerGroups(serverId: string, playerLogin: string): AdminGroup[] {
      const rows = db.query<GroupRow>(
        `SELECT g.id, g.name, g.scope
         FROM admin_group_members m
         JOIN admin_groups g ON g.id = m.group_id
         WHERE m.player_login = ?
           AND g.scope IN (?, ?)
         ORDER BY g.scope, g.name`,
        [playerLogin, GLOBAL_SCOPE, serverId]
      );
      return rows.map(hydrateGroup);
    },
  };
}
