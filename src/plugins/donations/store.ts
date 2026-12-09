import type { DatabaseHandle, ModuleMigration } from "../../contracts/index.ts";
import type { DonationRecord, DonationStatus, DonationStore, TopDonatorEntry } from "../../sdk/index.ts";

export const OWNED_TABLES = ["donations"] as const;

const DONATIONS_MIGRATIONS: readonly ModuleMigration[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS donations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        player_login TEXT NOT NULL,
        destination_login TEXT NOT NULL,
        amount INTEGER NOT NULL,
        bill_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_donations_bill ON donations (server_id, bill_id)`,
      `CREATE INDEX IF NOT EXISTS idx_donations_top ON donations (server_id, status, player_login)`,
    ],
  },
];

interface DonationRow extends Record<string, unknown> {
  id: number;
  server_id: string;
  player_login: string;
  destination_login: string;
  amount: number;
  bill_id: number;
  status: string;
  created_at: number;
}

interface TopDonatorRow extends Record<string, unknown> {
  player_login: string;
  total_amount: number;
  donation_count: number;
}

function toStatus(raw: string): DonationStatus {
  if (raw === "paid" || raw === "refused" || raw === "error") {
    return raw;
  }
  return "pending";
}

function toRecord(row: DonationRow): DonationRecord {
  return {
    id: row.id,
    serverId: row.server_id,
    playerLogin: row.player_login,
    destinationLogin: row.destination_login,
    amount: row.amount,
    billId: row.bill_id,
    status: toStatus(row.status),
    createdAt: row.created_at,
  };
}

export function createDonationStore(db: DatabaseHandle): DonationStore {
  db.runMigrations("donations", DONATIONS_MIGRATIONS);

  return {
    createPendingBill(input): DonationRecord {
      const ts = input.now ?? Math.floor(Date.now() / 1000);
      const res = db.execute(
        `INSERT INTO donations (server_id, player_login, destination_login, amount, bill_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        [input.serverId, input.playerLogin, input.destinationLogin, Math.floor(input.amount), input.billId, ts]
      );
      return {
        id: Number(res.lastInsertRowid),
        serverId: input.serverId,
        playerLogin: input.playerLogin,
        destinationLogin: input.destinationLogin,
        amount: Math.floor(input.amount),
        billId: input.billId,
        status: "pending",
        createdAt: ts,
      };
    },

    resolveBill(serverId, billId, status): DonationRecord | null {
      const existing = db.queryOne<DonationRow>(
        "SELECT * FROM donations WHERE server_id = ? AND bill_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1",
        [serverId, billId]
      );
      if (!existing) {
        return null;
      }
      db.execute("UPDATE donations SET status = ? WHERE id = ?", [status, existing.id]);
      return { ...toRecord(existing), status };
    },

    getTopDonators(serverId, limit = 15): TopDonatorEntry[] {
      const rows = db.query<TopDonatorRow>(
        `SELECT player_login, SUM(amount) AS total_amount, COUNT(*) AS donation_count
         FROM donations
         WHERE server_id = ? AND status = 'paid'
         GROUP BY player_login
         ORDER BY total_amount DESC, player_login ASC
         LIMIT ?`,
        [serverId, Math.max(1, Math.floor(limit))]
      );
      return rows.map((row, idx) => ({
        rank: idx + 1,
        playerLogin: row.player_login,
        totalAmount: Number(row.total_amount),
        count: Number(row.donation_count),
      }));
    },

    getPlayerTotal(serverId, playerLogin): number {
      const row = db.queryOne<{ total_amount: number | null }>(
        "SELECT SUM(amount) AS total_amount FROM donations WHERE server_id = ? AND player_login = ? AND status = 'paid'",
        [serverId, playerLogin]
      );
      return Number(row?.total_amount ?? 0);
    },
  };
}
