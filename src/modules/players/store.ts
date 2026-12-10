import type { DatabaseHandle, OnlinePlayer, PlayerRecord, PlayerStore } from "../../contracts/index.ts";
import { safeDisplayName } from "../../sdk/index.ts";
import { PLAYERS_MIGRATIONS } from "./schema.ts";

interface PlayerRow extends Record<string, unknown> {
  login: string;
  nickname: string;
  nation: string;
  ip: string;
  wins: number;
  time_played: number;
  updated_at: number;
}

function toRecord(row: PlayerRow): PlayerRecord {
  return {
    login: row.login,
    nickname: safeDisplayName(row.nickname, row.login),
    nation: row.nation,
    ip: row.ip,
    wins: row.wins,
    timePlayed: row.time_played,
    updatedAt: row.updated_at,
  };
}

function nowSeconds(now?: number): number {
  return now ?? Math.floor(Date.now() / 1000);
}

export function createPlayerStore(db: DatabaseHandle): PlayerStore {
  db.runMigrations("players", PLAYERS_MIGRATIONS);

  const onlineByServer = new Map<string, Map<string, OnlinePlayer>>();

  const serverMap = (serverId: string): Map<string, OnlinePlayer> => {
    let map = onlineByServer.get(serverId);
    if (!map) {
      map = new Map<string, OnlinePlayer>();
      onlineByServer.set(serverId, map);
    }
    return map;
  };

  const addPlayTimeInternal = (login: string, seconds: number, now?: number): void => {
    if (seconds <= 0) {
      return;
    }
    db.execute(
      "UPDATE players SET time_played = time_played + ?, updated_at = ? WHERE login = ?",
      [Math.floor(seconds), nowSeconds(now), login]
    );
  };

  return {
    upsertConnection(input): PlayerRecord {
      const ts = nowSeconds(input.now);
      const nation = input.nation ?? "";
      const ip = input.ip ?? "";
      db.execute(
        `INSERT INTO players (login, nickname, nation, ip, wins, time_played, updated_at)
         VALUES (?, ?, ?, ?, 0, 0, ?)
         ON CONFLICT (login) DO UPDATE SET
           nickname = excluded.nickname,
           nation = CASE WHEN excluded.nation != '' THEN excluded.nation ELSE players.nation END,
           ip = CASE WHEN excluded.ip != '' THEN excluded.ip ELSE players.ip END,
           updated_at = excluded.updated_at`,
        [input.login, input.nickname, nation, ip, ts]
      );
      const row = db.queryOne<PlayerRow>(
        "SELECT login, nickname, nation, ip, wins, time_played, updated_at FROM players WHERE login = ?",
        [input.login]
      );
      if (!row) {
        throw new Error(`Failed to load upserted player ${input.login}`);
      }
      return toRecord(row);
    },

    addPlayTime(login, seconds, now): void {
      addPlayTimeInternal(login, seconds, now);
    },

    incrementWins(login, now): void {
      db.execute("UPDATE players SET wins = wins + 1, updated_at = ? WHERE login = ?", [nowSeconds(now), login]);
    },

    getByLogin(login): PlayerRecord | null {
      const row = db.queryOne<PlayerRow>(
        "SELECT login, nickname, nation, ip, wins, time_played, updated_at FROM players WHERE login = ?",
        [login]
      );
      return row ? toRecord(row) : null;
    },

    getByLogins(logins): Map<string, PlayerRecord> {
      const result = new Map<string, PlayerRecord>();
      if (logins.length === 0) {
        return result;
      }
      const placeholders = logins.map(() => "?").join(", ");
      const rows = db.query<PlayerRow>(
        `SELECT login, nickname, nation, ip, wins, time_played, updated_at FROM players WHERE login IN (${placeholders})`,
        logins
      );
      for (const row of rows) {
        result.set(row.login, toRecord(row));
      }
      return result;
    },

    getTopPlaytime(limit = 15): PlayerRecord[] {
      const rows = db.query<PlayerRow>(
        "SELECT login, nickname, nation, ip, wins, time_played, updated_at FROM players ORDER BY time_played DESC, updated_at DESC LIMIT ?",
        [Math.max(1, Math.floor(limit))]
      );
      return rows.map(toRecord);
    },

    getTopWinners(limit = 15): PlayerRecord[] {
      const rows = db.query<PlayerRow>(
        "SELECT login, nickname, nation, ip, wins, time_played, updated_at FROM players WHERE wins > 0 ORDER BY wins DESC, updated_at DESC LIMIT ?",
        [Math.max(1, Math.floor(limit))]
      );
      return rows.map(toRecord);
    },

    searchByQuery(query: string, limit = 10): PlayerRecord[] {
      const pattern = `%${query.trim().toLowerCase()}%`;
      const rows = db.query<PlayerRow>(
        "SELECT login, nickname, nation, ip, wins, time_played, updated_at FROM players WHERE LOWER(login) LIKE ? OR LOWER(nickname) LIKE ? ORDER BY updated_at DESC LIMIT ?",
        [pattern, pattern, Math.max(1, Math.floor(limit))]
      );
      return rows.map(toRecord);
    },

    trackOnline(serverId, player, now): OnlinePlayer {
      const entry: OnlinePlayer = {
        ...player,
        nickname: safeDisplayName(player.nickname, player.login),
        connectedAt: nowSeconds(now),
      };
      serverMap(serverId).set(player.login, entry);
      return entry;
    },

    trackOffline(serverId, login, now): number {
      const map = serverMap(serverId);
      const existing = map.get(login);
      if (!existing) {
        return 0;
      }
      map.delete(login);
      const elapsed = Math.max(0, nowSeconds(now) - existing.connectedAt);
      addPlayTimeInternal(login, elapsed, now);
      return elapsed;
    },

    syncOnline(serverId, players, now): void {
      const ts = nowSeconds(now);
      const map = serverMap(serverId);
      const incomingLogins = new Set(players.map((p) => p.login));

      for (const [login, existing] of map) {
        if (!incomingLogins.has(login)) {
          const elapsed = Math.max(0, ts - existing.connectedAt);
          addPlayTimeInternal(login, elapsed, ts);
          map.delete(login);
        }
      }

      for (const player of players) {
        const existing = map.get(player.login);
        map.set(player.login, {
          ...player,
          nickname: safeDisplayName(player.nickname, player.login),
          connectedAt: existing?.connectedAt ?? ts,
        });
      }
    },

    getOnline(serverId): OnlinePlayer[] {
      return [...serverMap(serverId).values()];
    },

    getOnlinePlayer(serverId, login): OnlinePlayer | null {
      return serverMap(serverId).get(login) ?? null;
    },

    flushAllPlayTime(serverId, now): void {
      const ts = nowSeconds(now);
      const map = serverMap(serverId);
      db.transaction(() => {
        for (const [login, existing] of map) {
          const elapsed = Math.max(0, ts - existing.connectedAt);
          if (elapsed > 0) {
            addPlayTimeInternal(login, elapsed, ts);
            map.set(login, { ...existing, connectedAt: ts });
          }
        }
      });
    },
  };
}
