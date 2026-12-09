import { describe, expect, test } from "bun:test";
import { createHudStore } from "../src/modules/hud/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { createManiaLinkEngine } from "../src/modules/manialink/index.ts";
import { openSqliteDatabase } from "../src/modules/sqlite/index.ts";
import { createThemeProvider } from "../src/modules/theme/index.ts";
import { createInvasionOrchestrator } from "../src/orchestrator/index.ts";
import { renderMapInfoWidget, renderMapsWindow } from "../src/plugins/maps/index.ts";
import { renderBestCheckpointsWidget } from "../src/plugins/splits/index.ts";
import { renderRecordsCard, renderRecordsWindow, selectVisibleRecords } from "../src/sdk/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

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

describe("manialink engine", () => {
  test("renders escaped TSX XML, batches pages, tracks dirty hashes, and dispatches actions", async () => {
    const engine = createManiaLinkEngine();
    const xml = engine.renderPage({
      id: "demo",
      node: (
        <frame pos="10 20">
          <label text={`Hello <"World"> & Friends`} />
          <script>{"main() { yield; }"}</script>
        </frame>
      ),
    });

    expect(xml).toContain(`version="3"`);
    expect(xml).toContain(`Hello &lt;&quot;World&quot;&gt; &amp; Friends`);
    expect(xml).toContain(`<script><![CDATA[main() { yield; }]]></script>`);

    expect(engine.shouldSend("s1", "alice", "demo", xml)).toBe(true);
    expect(engine.shouldSend("s1", "alice", "demo", xml)).toBe(false);
    engine.clearCache("s1", "alice");
    expect(engine.shouldSend("s1", "alice", "demo", xml)).toBe(true);

    const seen: string[] = [];
    engine.registerActionPrefix("inv:test:", (ctx) => {
      seen.push(`${ctx.action}:${ctx.entries.pos_x}`);
    });

    const dispatched = await engine.dispatchAction({
      serverId: "s1",
      login: "alice",
      action: "inv:test:1",
      entries: { pos_x: "42" },
    });
    expect(dispatched).toBe(true);
    expect(seen).toEqual(["inv:test:1:42"]);
  });
});

describe("hud store", () => {
  test("persists widget positions and visibility in SQLite and clamps out-of-bounds values", () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const hud = createHudStore(db);
      hud.registerDefault({ widgetId: "dedimania", title: "Dedimania", posX: -158, posY: 51, width: 46, height: 75 });
      hud.registerDefault({ widgetId: "local_records", title: "Local Records", posX: 112, posY: 51, width: 46, height: 65 });
      hud.registerDefault({ widgetId: "karma", title: "Map Karma", posX: 112, posY: 68, width: 46, height: 14.5 });

      const saved = hud.savePosition({
        playerLogin: "alice",
        gameMode: "default",
        widgetId: "local_records",
        posX: -250,
        posY: 44.5,
      });
      expect(saved.posX).toBe(-160);
      expect(saved.posY).toBe(44.5);

      hud.setVisibility("alice", "default", "karma", false);
      const local = hud.getLayout("alice", "default", "local_records");
      const dedi = hud.getLayout("alice", "default", "dedimania");
      const karma = hud.getLayout("alice", "default", "karma");
      expect(hud.getLayout("alice", "default", "res_skip")).toBeNull();
      expect(dedi?.posX).toBeLessThan(0);
      expect(dedi?.posY).toBeLessThanOrEqual(54);
      expect(local?.posY).toBe(44.5);
      expect(karma?.posX).toBeGreaterThan(100);
      expect(karma?.width).toBe(local?.width);
      expect(dedi?.width).toBe(local?.width);
      expect(local?.posX).toBe(-160);
      expect(karma?.visible).toBe(false);

      expect(hud.resetPlayer("alice")).toBe(2);
      const resetLocal = hud.getLayout("alice", "default", "local_records");
      expect(resetLocal?.posX).toBeGreaterThan(0);
      expect(resetLocal?.posY).toBe(dedi?.posY);
      expect(hud.getLayout("alice", "default", "karma")?.visible).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe("widgets and orchestrator HUD integration", () => {
  test("sends batched HUD widgets on connect, saves dragged position via PageAnswer, and handles click actions", async () => {
    const resolvedTheme = createThemeProvider().resolve();
    const mapNode = renderMapInfoWidget({
      mapName: "Track 1",
      author: "author",
      authorTime: "0:32.000",
      environment: "Valley",
      accentColor: "00dac3dd",
      openMapsAction: "inv:win:maps:1",
      placement: {
        posX: 112,
        posY: 88,
        width: 46,
        height: 14,
        moveMode: true,
        savePositionAction: "inv:hud:save:map_info",
        theme: resolvedTheme,
      },
    });
    const engine = createManiaLinkEngine();
    const mapXml = engine.renderPage({ id: "map_info", node: mapNode });
    expect(mapXml).toContain("TriggerPageAction");
    expect(mapXml).toContain("inv:hud:save:map_info");
    expect(mapXml).toContain(`style="BgsPlayerCard"`);
    expect(mapXml).toContain(`substyle="BgCardSystem"`);
    expect(mapXml).toContain(`substyle="TrackInfo"`);
    expect(mapXml).toContain("AT ");
    expect(mapXml).toContain("MX ");

    const mapsWinXml = engine.renderPage({
      id: "inv_window",
      node: renderMapsWindow({
        title: "Maps",
        theme: resolvedTheme,
        rows: [],
        page: 1,
        totalPages: 1,
        closeAction: "inv:win:close",
      }),
    });
    expect(mapsWinXml).toContain(`style="Icons128x32_1"`);
    expect(mapsWinXml).toContain(`substyle="Close"`);
    expect(mapsWinXml).not.toContain(`text="X"`);

    const recsXml = engine.renderPage({
      id: "inv_widget_dedimania",
      node: renderRecordsCard({
        widgetId: "dedimania",
        title: "DEDIMANIA",
        accentColor: "ffd600dd",
        highlightColor: "ffd60055",
        rows: [
          { rank: 1, login: "p1", displayName: "One", formattedTime: "0:28.000", isCurrentPlayer: false },
          { rank: 2, login: "p2", displayName: "Two", formattedTime: "0:28.500", isCurrentPlayer: true },
        ],
        openWindowAction: "inv:win:dedi:1",
        placement: {
          posX: -158,
          posY: 51,
          width: 46,
          height: 75,
          moveMode: false,
          savePositionAction: "inv:hud:save:dedimania",
          theme: resolvedTheme,
        },
      }),
    });
    expect(recsXml).toContain(`size="42.4 5"`);
    expect(recsXml).not.toContain(`${resolvedTheme.hex.surfaceAlt}66`);

    const allTwenty = Array.from({ length: 20 }, (_, i) => ({
      rank: i + 1,
      login: i === 17 ? "me" : `p${i + 1}`,
      displayName: i === 17 ? "Me" : `Player${i + 1}`,
      formattedTime: `0:28.${String(i).padStart(3, "0")}`,
      isCurrentPlayer: i === 17,
    }));
    const windowed = selectVisibleRecords(allTwenty, "me", 12, 3);
    expect(windowed.map((r) => r.rank)).toEqual([1, 2, 3, 12, 13, 14, 15, 16, 17, 18, 19, 20]);

    const jumpedXml = engine.renderPage({
      id: "inv_widget_dedi_jump",
      node: renderRecordsCard({
        widgetId: "dedimania",
        title: "DEDIMANIA",
        accentColor: "ffd600dd",
        highlightColor: "3cd3fe55",
        rows: windowed,
        openWindowAction: "inv:win:dedi:1",
        placement: {
          posX: -158,
          posY: 51,
          width: 46,
          height: 75,
          moveMode: false,
          savePositionAction: "inv:hud:save:dedimania",
          theme: resolvedTheme,
        },
      }),
    });
    expect(jumpedXml).toContain(`size="40.8 0.25"`);
    expect(jumpedXml).toContain(`18.`);

    const recsWinXml = engine.renderPage({
      id: "inv_window",
      node: renderRecordsWindow({
        title: "Dedimania Records (20)",
        headerColor: "ffd600dd",
        highlightColor: "3cd3fe55",
        theme: resolvedTheme,
        rows: allTwenty.slice(0, 2).map((r, i) => ({ ...r, isCurrentPlayer: i === 1 })),
        page: 1,
        totalPages: 2,
        closeAction: "inv:win:close",
      }),
    });
    expect(recsWinXml).toContain(`size="106.8 5"`);

    const assetRecsXml = engine.renderPage({
      id: "inv_widget_dedimania_assets",
      node: renderRecordsCard({
        widgetId: "dedimania",
        title: "DEDIMANIA",
        accentColor: "ffd600dd",
        highlightColor: "ffd60055",
        rows: [],
        openWindowAction: "inv:win:dedi:1",
        placement: {
          posX: -158,
          posY: 51,
          width: 46,
          height: 75,
          moveMode: false,
          savePositionAction: "inv:hud:save:dedimania",
          theme: resolvedTheme,
          assetsBaseUrl: "http://127.0.0.1:8080/assets",
        },
      }),
    });
    expect(assetRecsXml).toContain(`http://127.0.0.1:8080/assets/icons/globe.png`);
    expect(assetRecsXml).toContain(`http://127.0.0.1:8080/assets/ui/corner-tl.png`);
    expect(assetRecsXml).toContain(`modulatecolor="0a0a0c"`);

    const cpXml = engine.renderPage({
      id: "best_checkpoints",
      node: renderBestCheckpointsWidget({
        items: [
          { index: 1, formattedTime: "0:03.519", holderName: "Alice" },
          { index: 2, formattedTime: "0:10.181", holderName: "Bob" },
        ],
        placement: {
          posX: -112,
          posY: 89,
          width: 214,
          height: 14,
          moveMode: false,
          savePositionAction: "inv:hud:save:best_checkpoints",
          theme: resolvedTheme,
        },
      }),
    });
    expect(cpXml).toContain(`pos="0 0"`);
    expect(cpXml).toContain(`pos="29.6 0"`);
    expect(cpXml).toContain(`size="28.5 4.5"`);
    expect(cpXml).not.toContain(`size="214 14"`);

    const tmServer = new MockDedicatedServer({
      serverLogin: "tm_hud",
      initialPlayers: [{ Login: "alice", NickName: "$0f0Alice", PlayerId: 1, TeamId: -1, SpectatorStatus: 0 }],
    });
    const port = await tmServer.start();

    const orchestrator = createInvasionOrchestrator(
      {
        databasePath: ":memory:",
        servers: [
          {
            id: "hud_srv",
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
      await waitFor(() => tmServer.calls.some((c) => c.method === "SendDisplayManialinkPageToLogin"));

      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [
        1,
        "alice",
        "inv:hud:save:local_records",
        [
          { Name: "pos_x", Value: "-120.5" },
          { Name: "pos_y", Value: "35.25" },
        ],
      ]);

      await waitFor(() => orchestrator.hud.getLayout("alice", "default", "local_records")?.posX === -120.5);
      expect(orchestrator.hud.getLayout("alice", "default", "local_records")?.posY).toBe(35.25);

      tmServer.emitCallback("ManiaPlanet.PlayerManialinkPageAnswer", [1, "alice", "inv:win:maps:1", []]);
      await waitFor(() =>
        tmServer.calls.some(
          (c) =>
            c.method === "SendDisplayManialinkPageToLogin" && String(c.params[1]).includes("MapsWindow")
        )
      );
    } finally {
      await orchestrator.stop();
      await tmServer.stop();
    }
  });
});
