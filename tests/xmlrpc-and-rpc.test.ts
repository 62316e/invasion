import { describe, expect, test } from "bun:test";
import {
  createGbxRpcClient,
  decodeXmlRpcMessage,
  encodeFault,
  encodeFrame,
  encodeHandshake,
  encodeMethodCall,
  encodeMethodResponse,
  GbxFrameDecoder,
  GbxRpcFaultError,
} from "../src/modules/gbx-rpc/index.ts";
import { createLogger } from "../src/modules/logger/index.ts";
import { MockDedicatedServer } from "../src/testing/mock-dedicated-server.ts";

const silentLogger = createLogger({ sink: () => {} });

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await Bun.sleep(15);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe("xml-rpc codec and framing", () => {
  test("round-trips all XML-RPC value types and special XML characters", () => {
    const sampleDate = new Date("2026-12-09T14:30:00Z");
    const binary = new Uint8Array([1, 2, 3, 255]);
    const xml = encodeMethodCall("Test.Echo", [
      `hello <world> & "quotes" 'single'`,
      42,
      3.5,
      true,
      false,
      sampleDate,
      binary,
      [1, "two", { nested: true }],
    ]);

    const decoded = decodeXmlRpcMessage(xml);
    expect(decoded.kind).toBe("call");
    if (decoded.kind !== "call") return;
    expect(decoded.method).toBe("Test.Echo");
    expect(decoded.params[0]).toBe(`hello <world> & "quotes" 'single'`);
    expect(decoded.params[1]).toBe(42);
    expect(decoded.params[2]).toBe(3.5);
    expect(decoded.params[3]).toBe(true);
    expect(decoded.params[4]).toBe(false);
    expect((decoded.params[5] as Date).toISOString()).toBe(sampleDate.toISOString());
    expect(Array.from(decoded.params[6] as Uint8Array)).toEqual([1, 2, 3, 255]);
    expect(decoded.params[7]).toEqual([1, "two", { nested: true }]);
  });

  test("decodes faults and bare string values", () => {
    const faultMsg = decodeXmlRpcMessage(encodeFault(-506, "Unknown method"));
    expect(faultMsg).toEqual({
      kind: "fault",
      fault: { faultCode: -506, faultString: "Unknown method" },
    });

    const bare = decodeXmlRpcMessage(
      `<methodResponse><params><param><value>bare text</value></param></params></methodResponse>`
    );
    expect(bare).toEqual({ kind: "response", value: "bare text" });
  });

  test("reassembles fragmented handshake and frames byte-by-byte", () => {
    const combined = Buffer.concat([
      encodeHandshake(),
      encodeFrame(0x80000001, encodeMethodResponse("ok")),
      encodeFrame(1, encodeMethodCall("ManiaPlanet.BeginMap", ["uid"])),
    ]);

    const decoder = new GbxFrameDecoder(true);
    let handshake: string | undefined;
    const frames: { handle: number; payload: string }[] = [];

    for (let i = 0; i < combined.length; i++) {
      const res = decoder.push(combined.subarray(i, i + 1));
      if (res.handshake) handshake = res.handshake;
      frames.push(...res.frames);
    }

    expect(handshake).toBe("GBXRemote 2");
    expect(frames).toHaveLength(2);
    expect(frames[0]?.handle).toBe(0x80000001);
    expect(frames[1]?.handle).toBe(1);
  });
});

describe("gbx-rpc client", () => {
  test("authenticates, executes calls and multicall, receives callbacks, and handles faults", async () => {
    const server = new MockDedicatedServer({ serverName: "Arena 1" });
    const port = await server.start();
    const client = createGbxRpcClient(
      {
        id: "srv1",
        host: "127.0.0.1",
        port,
        login: "SuperAdmin",
        password: "SuperAdmin",
        reconnectDelayMs: 50,
        maxReconnectDelayMs: 100,
      },
      silentLogger
    );

    const received: string[] = [];
    client.onCallback((cb) => received.push(cb.method));

    try {
      await client.start();
      expect(client.state).toBe("connected");

      const name = await client.call<string>("GetServerName");
      expect(name).toBe("Arena 1");

      const multi = await client.multicall([{ method: "GetServerName" }, { method: "GetPlayerList", params: [10, 0] }]);
      expect(multi[0]).toBe("Arena 1");
      expect(multi[1]).toEqual([]);

      await expect(client.call("NonExistentMethod")).rejects.toBeInstanceOf(GbxRpcFaultError);

      server.emitCallback("ManiaPlanet.PlayerConnect", ["alice", false]);
      await waitFor(() => received.includes("ManiaPlanet.PlayerConnect"));
    } finally {
      await client.stop();
      await server.stop();
    }
  });

  test("reconnects automatically when dedicated server drops connection", async () => {
    const server = new MockDedicatedServer();
    const port = await server.start();
    const client = createGbxRpcClient(
      {
        id: "srv-reconnect",
        host: "127.0.0.1",
        port,
        login: "SuperAdmin",
        password: "SuperAdmin",
        reconnectDelayMs: 30,
        maxReconnectDelayMs: 60,
      },
      silentLogger
    );

    const transitions: string[] = [];
    client.onStateChange((state) => transitions.push(state));

    try {
      await client.start();
      expect(client.state).toBe("connected");

      server.dropClients();
      await waitFor(() => transitions.includes("disconnected"));
      await waitFor(() => client.state === "connected");

      const name = await client.call<string>("GetServerName");
      expect(name).toBe("Mock TrackMania Server");
    } finally {
      await client.stop();
      await server.stop();
    }
  });
});
