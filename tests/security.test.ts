import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { GbxFrameDecoder } from "../src/modules/gbx-rpc/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { createManiaLinkEngine } from "../src/modules/manialink/index.ts";
import { startStatusHttpServer } from "../src/modules/status-http/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

const silentLogger = createLogger({ sink: () => {} });

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await Bun.sleep(15);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe("security hardening", () => {
  test("status-http locks /shutdown behind token and blocks /assets path traversal or non-image extensions", async () => {
    let shutdownCalled = false;
    const srv = startStatusHttpServer({
      host: "127.0.0.1",
      port: 0,
      assetsDir: resolve(import.meta.dir, "../assets"),
      shutdownToken: "secret-token-123",
      getSnapshot: () => ({
        name: "Invasion",
        version: "0.1.0",
        uptimeSec: 1,
        rssMb: 30,
        servers: [],
      }),
      onShutdown: () => {
        shutdownCalled = true;
      },
    });

    try {
      const unauth = await fetch(`${srv.url}/shutdown`, { method: "POST" });
      expect(unauth.status).toBe(403);
      expect(shutdownCalled).toBe(false);

      const wrong = await fetch(`${srv.url}/shutdown`, {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
      });
      expect(wrong.status).toBe(403);
      expect(shutdownCalled).toBe(false);

      const traversal = await fetch(`${srv.url}/assets/../package.json`);
      expect(traversal.status).toBe(404);

      const encodedTraversal = await fetch(`${srv.url}/assets/..%2fpackage.json`);
      expect(encodedTraversal.status).toBe(403);

      const validIcon = await fetch(`${srv.url}/assets/icons/globe.png`);
      expect(validIcon.status).toBe(200);
      expect(validIcon.headers.get("content-type")).toBe("image/png");

      const ok = await fetch(`${srv.url}/shutdown`, {
        method: "POST",
        headers: { Authorization: "Bearer secret-token-123" },
      });
      expect(ok.status).toBe(200);
      await waitFor(() => shutdownCalled);
    } finally {
      srv.stop();
    }
  });

  test("blocks non-admins from /adminpanel, inv:menu:admin, /admin group create, and rejects unknown widget IDs", async () => {
    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_sec",
      initialPlayers: [{ Login: "guest", NickName: "Guest", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: [
          {
            id: "sec_srv",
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
      await waitFor(() => orchestrator.getServer("sec_srv")?.snapshot().onlineCount === 1);

      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "guest", "/admin group create Pwned", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerChat", [1, "guest", "/adminpanel", true]);
      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [1, "guest", "inv:menu:admin", []]);
      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [
        1,
        "guest",
        "inv:hud:save:evil_fake_widget",
        [
          { Name: "pos_x", Value: "10" },
          { Name: "pos_y", Value: "20" },
        ],
      ]);

      await waitFor(
        () =>
          tmServer.calls.filter(
            (c) =>
              c.method === "ChatSendServerMessageToLogin" &&
              c.params[1] === "guest" &&
              String(c.params[0]).includes("Permission denied")
          ).length >= 2
      );

      expect(orchestrator.adminGroups.listGroups()).toHaveLength(0);
      expect(
        tmServer.calls.some(
          (c) => c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("AdminPanelWindow")
        )
      ).toBe(false);
      expect(orchestrator.hud.getLayout("guest", "default", "evil_fake_widget")).toBeNull();
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
    }
  });

  test("escapes CDATA breakout in ManiaLink scripts and caps oversized GBX frames", () => {
    const ml = createManiaLinkEngine();
    const xml = ml.renderPage({
      id: "sec_script",
      node: {
        kind: "element",
        tag: "script",
        props: {},
        children: ['main() { declare Text S = "foo]]>bar"; }'],
      },
    });
    expect(xml).not.toContain('foo]]>bar');
    expect(xml).toContain("]]]]><![CDATA[>");

    const decoder = new GbxFrameDecoder(true);
    const badHandshake = Buffer.alloc(4);
    badHandshake.writeUInt32LE(50000, 0);
    expect(() => decoder.push(badHandshake)).toThrow("GBX handshake too large");

    const frameDecoder = new GbxFrameDecoder(false);
    const badFrame = Buffer.alloc(8);
    badFrame.writeUInt32LE(100 * 1024 * 1024, 0);
    badFrame.writeUInt32LE(0x80000001, 4);
    expect(() => frameDecoder.push(badFrame)).toThrow("GBX frame too large");
  });
});
