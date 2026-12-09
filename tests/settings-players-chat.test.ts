import { describe, expect, test } from "bun:test";
import { createChatRouter, stripFormatting } from "../src/modules/chat/index.ts";
import { createPlayerStore } from "../src/modules/players/index.ts";
import { createSettingsStore } from "../src/modules/settings/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";

describe("settings module", () => {
  test("resolves server override over global default and persists across restarts", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const settings = createSettingsStore(db);
      expect(settings.getEffective("srv1", "chat", "prefix", "default")).toBe("default");

      settings.set("global", "chat", "prefix", "[Global] ");
      expect(settings.getEffective("srv1", "chat", "prefix", "default")).toBe("[Global] ");

      settings.set("srv1", "chat", "prefix", "[Srv1] ");
      expect(settings.getEffective("srv1", "chat", "prefix", "default")).toBe("[Srv1] ");
      expect(settings.getEffective("srv2", "chat", "prefix", "default")).toBe("[Global] ");

      expect(settings.remove("srv1", "chat", "prefix")).toBe(true);
      expect(settings.getEffective("srv1", "chat", "prefix", "default")).toBe("[Global] ");
      expect(settings.list("global", "chat")).toEqual({ prefix: "[Global] " });
    } finally {
      db.close();
    }
  });
});

describe("players module", () => {
  test("tracks online players per server and accumulates playtime accurately", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const players = createPlayerStore(db);
      players.upsertConnection({ login: "alice", nickname: "$0f0Alice", nation: "World|France", ip: "1.2.3.4", now: 100 });
      players.upsertConnection({ login: "bob", nickname: "$f00Bob", now: 100 });

      players.trackOnline("srv1", { login: "alice", nickname: "$0f0Alice", playerId: 1, teamId: -1, isSpectator: false }, 100);
      players.trackOnline("srv2", { login: "bob", nickname: "$f00Bob", playerId: 2, teamId: -1, isSpectator: false }, 100);

      expect(players.getOnline("srv1").map((p) => p.login)).toEqual(["alice"]);
      expect(players.getOnline("srv2").map((p) => p.login)).toEqual(["bob"]);

      const elapsed = players.trackOffline("srv1", "alice", 250);
      expect(elapsed).toBe(150);
      players.incrementWins("alice", 260);

      const loaded = players.getByLogins(["alice", "bob"]);
      expect(loaded.get("alice")?.timePlayed).toBe(150);
      expect(loaded.get("alice")?.wins).toBe(1);
      expect(loaded.get("alice")?.nation).toBe("World|France");
      expect(loaded.get("bob")?.timePlayed).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("chat module", () => {
  test("parses quoted arguments, dispatches aliases, and strips ManiaPlanet color codes", async () => {
    expect(stripFormatting("$s$o$0afHello $l[https://example.com]World$z $$100")).toBe("Hello World $100");

    const chat = createChatRouter();
    const replies: string[] = [];

    chat.register({
      name: "echo",
      aliases: ["say"],
      summary: "Echo arguments",
      async execute(ctx) {
        await ctx.reply(ctx.args.join("|"));
      },
    });

    const handled = await chat.dispatch({
      serverId: "srv1",
      login: "alice",
      rawText: `/say hello "big world" 123`,
      reply: async (msg) => {
        replies.push(msg);
      },
      broadcast: async () => {},
    });

    expect(handled).toBe(true);
    expect(replies).toEqual(["hello|big world|123"]);
  });
});
