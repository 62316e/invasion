export interface AdminGroup {
  readonly id: number;
  readonly name: string;
  readonly scope: string;
  readonly permissions: readonly string[];
  readonly members: readonly string[];
}

export interface AdminGroupStore {
  createGroup(name: string, scope?: string): AdminGroup;
  deleteGroup(name: string, scope?: string): boolean;
  getGroup(name: string, scope?: string): AdminGroup | null;
  listGroups(scope?: string): AdminGroup[];
  grantPermission(groupName: string, permission: string, scope?: string): boolean;
  revokePermission(groupName: string, permission: string, scope?: string): boolean;
  addMember(groupName: string, playerLogin: string, scope?: string): boolean;
  removeMember(groupName: string, playerLogin: string, scope?: string): boolean;
  hasPermission(serverId: string, playerLogin: string, permission: string): boolean;
  getPlayerPermissions(serverId: string, playerLogin: string): string[];
  getPlayerGroups(serverId: string, playerLogin: string): AdminGroup[];
}
