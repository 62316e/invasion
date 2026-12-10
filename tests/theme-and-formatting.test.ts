import { describe, expect, test } from "bun:test";
import { createLogger } from "../src/modules/logger/index.ts";
import { createThemeProvider, DARK_PALETTE } from "../src/modules/theme/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { safeDisplayName, sanitizeManiaText } from "../src/sdk/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";
import { INVASION_VERSION } from "../src/version.ts";

const silentLogger = createLogger({ sink: () => {} });

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await Bun.sleep(15);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe("theme module (dark palette)", () => {
  test("resolves named palette colors, hex overrides, alpha channels, and ManiaPlanet chat codes", () => {
    const provider = createThemeProvider();
    expect(DARK_PALETTE.blue).toBe("0091ff");
    expect(DARK_PALETTE.green).toBe("30d158");
    expect(DARK_PALETTE.red).toBe("ff4245");

    expect(provider.parseColorToHex("mint")).toBe("00dac3");
    expect(provider.parseColorToHex("#FF9230")).toBe("ff9230");
    expect(provider.parseColorToHex("f0a")).toBe("ff00aa");
    expect(provider.parseColorToHex("not-a-color")).toBeNull();
    expect(provider.withAlpha("0091ff", "dd")).toBe("0091ffdd");
    expect(provider.hexToChatCode("0091ff")).toBe("$09f");

    const resolved = provider.resolve({ primary: "purple", success: "#30d158" });
    expect(resolved.hex.primary).toBe("db34f2");
    expect(resolved.hex.success).toBe("30d158");
    expect(resolved.prefix).toContain(">");
    expect(resolved.prefix).not.toContain(":");
    expect(resolved.prefix).not.toContain("Invasion");

    const customPlain = provider.resolve({ prefix: ">>" });
    expect(customPlain.prefix).toContain(">>");
    expect(customPlain.prefix).not.toContain(":");

    const customTemplate = provider.resolve({ primary: "blue", prefix: "{primary}$o>$z$s {text}" });
    expect(customTemplate.prefix).toBe("$09f$o>$z$s $eef");
  });
});

describe("version boot announcement, player nickname formatting, and /theme command", () => {
  test("prints version on boot, formats nicknames instead of raw logins, and updates theme live", async () => {
    const server = new MockDedicatedServer({
      serverLogin: "----------",
      serverName: "Invasion",
      initialPlayers: [
        { Login: "----------", NickName: "$o$i$s$w$62f〜$fff", PlayerId: 0, TeamId: -1, SpectatorStatus: 0 },
      ],
    });
    server.onMethod("GetSystemInfo", () => ({
      PublishedIp: "127.0.0.1",
      Port: 2351,
      P2PPort: 0,
      TitleId: "TMValley@nadeo",
      ServerLogin: "----------",
      ServerPlayerId: 0,
      IsServer: true,
      IsDedicated: false,
    }));
    const port = await server.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        superAdmins: ["----------"],
        servers: [
          {
            id: "inv",
            host: "127.0.0.1",
            port,
            login: "SuperAdmin",
            password: "SuperAdmin",
          },
        ],
      },
      { logger: silentLogger }
    );

    try {
      await orchestrator.start();
      await waitFor(() =>
        server.calls.some(
          (c) => c.method === "ChatSendServerMessage" && String(c.params[0]).includes(`v${INVASION_VERSION}`)
        )
      );

      server.emitCallback("ManiaPlanet.PlayerChat", [0, "----------", "/jb test", true]);
      await waitFor(() =>
        server.calls.some(
          (c) => c.method === "ChatSendServerMessage" && String(c.params[0]).includes("jukeboxed")
        )
      );

      const jbMsg = String(
        server.calls.find(
          (c) => c.method === "ChatSendServerMessage" && String(c.params[0]).includes("jukeboxed")
        )?.params[0] ?? ""
      );
      expect(jbMsg).toContain("〜");
      expect(jbMsg).not.toContain("----------");

      server.emitCallback("ManiaPlanet.PlayerChat", [0, "----------", "/theme set primary pink", true]);
      await waitFor(() => orchestrator.settings.get<string>("inv", "theme", "primary", "") === "ff375f");
    } finally {
      await orchestrator.stop();
      await server.stop();
    }
  });

  test("sanitizes unclosed link and scope codes in nicknames without stripping normal colors", () => {
    expect(safeDisplayName("$l[$z$<$l[$z$<$l[$z", "skorlok")).toBe("skorlok");
    expect(safeDisplayName("$l[http://evil.test]Click$l", "alice")).toBe("Click");
    expect(safeDisplayName("$00F>!$f00MAD$00f!<$fff/$069lanman", "lanman")).toBe("$00F>!$f00MAD$00f!<$fff/$069lanman");
    expect(sanitizeManiaText("Nick$")).toBe("Nick");
    expect(sanitizeManiaText("Nick$$")).toBe("Nick$$");
    expect(sanitizeManiaText("Nick$f")).toBe("Nick$f00");
    expect(sanitizeManiaText("Nick$f1")).toBe("Nick$f10");
  });
});
