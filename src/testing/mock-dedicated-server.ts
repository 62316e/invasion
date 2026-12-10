import type { Socket, TCPSocketListener } from "bun";
import type { XmlRpcStruct, XmlRpcValue } from "../contracts/index.ts";
import {
  decodeXmlRpcMessage,
  encodeFault,
  encodeFrame,
  encodeHandshake,
  encodeMethodCall,
  encodeMethodResponse,
  GbxFrameDecoder,
} from "../modules/gbx-rpc/index.ts";

export type MockRpcHandler = (params: readonly XmlRpcValue[]) => XmlRpcValue | Promise<XmlRpcValue>;

export interface RecordedRpcCall {
  readonly method: string;
  readonly params: readonly XmlRpcValue[];
}

export interface MockServerOptions {
  readonly serverLogin?: string;
  readonly serverName?: string;
  readonly password?: string;
  readonly login?: string;
  readonly initialPlayers?: XmlRpcStruct[];
  readonly currentMap?: XmlRpcStruct;
}

interface ClientSocketData {
  decoder: GbxFrameDecoder;
}

export class MockDedicatedServer {
  readonly serverLogin: string;
  readonly serverName: string;
  readonly calls: RecordedRpcCall[] = [];

  private readonly expectedLogin: string;
  private readonly expectedPassword: string;
  private readonly handlers = new Map<string, MockRpcHandler>();
  private readonly clients = new Set<Socket<ClientSocketData>>();
  private readonly players: XmlRpcStruct[];
  private readonly modeScriptSettings: XmlRpcStruct = { S_TimeLimit: 300, S_ChatTime: 10 };
  private currentMap: XmlRpcStruct;
  private listener: TCPSocketListener<ClientSocketData> | null = null;
  private callbackCounter = 1;

  constructor(options: MockServerOptions = {}) {
    this.serverLogin = options.serverLogin ?? "mock_server";
    this.serverName = options.serverName ?? "Mock TrackMania Server";
    this.expectedLogin = options.login ?? "SuperAdmin";
    this.expectedPassword = options.password ?? "SuperAdmin";
    this.players = options.initialPlayers ? [...options.initialPlayers] : [];
    this.currentMap = options.currentMap ?? {
      UId: "mock_map_uid_001",
      Name: "$fffTest Track",
      FileName: "TestTrack.Map.Gbx",
      Author: "tester",
      Environnement: "Stadium",
      Mood: "Day",
      BronzeTime: 45000,
      SilverTime: 40000,
      GoldTime: 35000,
      AuthorTime: 32000,
      LapRace: false,
      NbLaps: 1,
      NbCheckpoints: 5,
    };

    this.registerDefaultHandlers();
  }

  get port(): number {
    if (!this.listener) {
      throw new Error("MockDedicatedServer is not started");
    }
    return this.listener.port;
  }

  onMethod(method: string, handler: MockRpcHandler): void {
    this.handlers.set(method, handler);
  }

  async start(port = 0): Promise<number> {
    if (this.listener) {
      return this.listener.port;
    }

    this.listener = Bun.listen<ClientSocketData>({
      hostname: "127.0.0.1",
      port,
      socket: {
        open: (sock) => {
          sock.data = { decoder: new GbxFrameDecoder(false) };
          this.clients.add(sock);
          sock.write(encodeHandshake());
        },
        data: (sock, chunk) => {
          const { frames } = sock.data.decoder.push(chunk);
          for (const frame of frames) {
            void this.handleClientFrame(sock, frame.handle, frame.payload);
          }
        },
        close: (sock) => {
          this.clients.delete(sock);
        },
        error: (sock) => {
          this.clients.delete(sock);
        },
      },
    });

    return this.listener.port;
  }

  async stop(): Promise<void> {
    this.dropClients();
    if (this.listener) {
      this.listener.stop(true);
      this.listener = null;
    }
  }

  dropClients(): void {
    for (const sock of this.clients) {
      try {
        sock.end();
      } catch (error) {
        if (error instanceof Error) {
          this.clients.delete(sock);
        }
      }
    }
    this.clients.clear();
  }

  emitCallback(method: string, params: readonly XmlRpcValue[]): void {
    const handle = this.callbackCounter++;
    const xml = encodeMethodCall(method, params);
    const frame = encodeFrame(handle, xml);
    for (const sock of this.clients) {
      sock.write(frame);
    }
  }

  setPlayers(players: XmlRpcStruct[]): void {
    this.players.length = 0;
    this.players.push(...players);
  }

  setCurrentMap(map: XmlRpcStruct): void {
    this.currentMap = map;
  }

  private registerDefaultHandlers(): void {
    this.handlers.set("SetApiVersion", () => true);
    this.handlers.set("Authenticate", (params) => {
      return params[0] === this.expectedLogin && params[1] === this.expectedPassword;
    });
    this.handlers.set("EnableCallbacks", () => true);
    this.handlers.set("GetSystemInfo", () => ({
      PublishedIp: "127.0.0.1",
      Port: 2350,
      P2PPort: 3450,
      TitleId: "TMStadium@nadeo",
      ServerLogin: this.serverLogin,
      ServerPlayerId: 0,
      ConnectionDownloadRate: 10000,
      ConnectionUploadRate: 10000,
    }));
    this.handlers.set("GetServerName", () => this.serverName);
    this.handlers.set("GetServerOptions", () => ({
      Name: this.serverName,
      Comment: "",
      Password: "",
      CurrentMaxPlayers: 32,
      CurrentMaxSpectators: 32,
    }));
    this.handlers.set("GetVersion", () => ({
      Name: "ManiaPlanet",
      TitleId: "TMStadium@nadeo",
      Version: "3.3.0",
      Build: "2020-01-01_00_00",
      ApiVersion: "2013-04-16",
    }));
    this.handlers.set("GetCurrentMapInfo", () => this.currentMap);
    this.handlers.set("GetNextMapInfo", () => this.currentMap);
    this.handlers.set("GetMapList", () => [this.currentMap]);
    this.handlers.set("GetModeScriptSettings", () => ({ ...this.modeScriptSettings }));
    this.handlers.set("SetModeScriptSettings", (params) => {
      const updates = params[0];
      if (typeof updates === "object" && updates !== null && !Array.isArray(updates)) {
        Object.assign(this.modeScriptSettings, updates);
      }
      return true;
    });
    this.handlers.set("TriggerModeScriptEventArray", () => true);
    this.handlers.set("NextMap", () => true);
    this.handlers.set("RestartMap", () => true);
    this.handlers.set("ChooseNextMap", () => true);
    this.handlers.set("GetMapsDirectory", () => "");
    this.handlers.set("WriteFile", () => true);
    this.handlers.set("CheckMapForCurrentServerParams", () => true);
    this.handlers.set("AddMap", () => true);
    this.handlers.set("RemoveMap", () => true);
    this.handlers.set("SaveMatchSettings", () => true);
    this.handlers.set("GetMapInfo", (params) => ({
      ...this.currentMap,
      UId: `added_${String(params[0] ?? "map")}`,
      FileName: String(params[0] ?? "Added.Map.Gbx"),
    }));
    this.handlers.set("Kick", () => true);
    this.handlers.set("Ban", () => true);
    this.handlers.set("UnBan", () => true);
    this.handlers.set("BlackList", () => true);
    this.handlers.set("UnBlackList", () => true);
    this.handlers.set("SaveBlackList", () => true);
    this.handlers.set("AddGuest", () => true);
    this.handlers.set("RemoveGuest", () => true);
    this.handlers.set("SaveGuestList", () => true);
    this.handlers.set("GetBanList", () => []);
    this.handlers.set("GetBlackList", () => []);
    this.handlers.set("GetGuestList", () => []);
    this.handlers.set("GetIgnoreList", () => []);
    this.handlers.set("CleanBanList", () => true);
    this.handlers.set("CleanBlackList", () => true);
    this.handlers.set("Ignore", () => true);
    this.handlers.set("UnIgnore", () => true);
    this.handlers.set("ForceSpectator", () => true);
    this.handlers.set("SendNoticeToLogin", () => true);
    this.handlers.set("ForceEndRound", () => true);
    this.handlers.set("AutoTeamBalance", () => true);
    this.handlers.set("GetServerPlanets", () => 5000);
    this.handlers.set("Pay", () => 202);
    this.handlers.set("SetServerName", () => true);
    this.handlers.set("SetServerComment", () => true);
    this.handlers.set("SetServerPassword", () => true);
    this.handlers.set("SetServerPasswordForSpectator", () => true);
    this.handlers.set("SetMaxPlayers", () => true);
    this.handlers.set("SetMaxSpectators", () => true);
    this.handlers.set("SetChatTime", () => true);
    this.handlers.set("GetScriptName", () => ({
      CurrentValue: "TimeAttack.Script.txt",
      NextValue: "TimeAttack.Script.txt",
    }));
    this.handlers.set("SetScriptName", () => true);
    this.handlers.set("SendBill", () => 101);
    this.handlers.set("GetValidationReplay", () => new Uint8Array([71, 66, 88, 1, 2, 3]));
    this.handlers.set("GetCurrentRanking", () => []);
    this.handlers.set("GetPlayerList", () => this.players);
    this.handlers.set("GetDetailedPlayerInfo", (params) => {
      const login = String(params[0] ?? "");
      const found = this.players.find((p) => p.Login === login);
      return (
        found ?? {
          Login: login,
          NickName: login,
          PlayerId: 1,
          TeamId: -1,
          SpectatorStatus: 0,
          Flags: 0,
          Path: "World|France",
          IPAddress: "127.0.0.1:2350",
        }
      );
    });
    this.handlers.set("ChatEnableManualRouting", () => true);
    this.handlers.set("ChatSendServerMessage", () => true);
    this.handlers.set("ChatSendServerMessageToLogin", () => true);
    this.handlers.set("SendDisplayManialinkPage", () => true);
    this.handlers.set("SendDisplayManialinkPageToLogin", () => true);
    this.handlers.set("SendHideManialinkPage", () => true);
    this.handlers.set("system.multicall", async (params) => {
      const entries = (params[0] as XmlRpcStruct[]) ?? [];
      const results: XmlRpcValue[] = [];
      for (const entry of entries) {
        const method = String(entry.methodName ?? "");
        const callParams = Array.isArray(entry.params) ? entry.params : [];
        const val = await this.invokeMethod(method, callParams);
        results.push([val]);
      }
      return results;
    });
  }

  private async invokeMethod(method: string, params: readonly XmlRpcValue[]): Promise<XmlRpcValue> {
    this.calls.push({ method, params });
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`Unknown RPC method: ${method}`);
    }
    return await handler(params);
  }

  private async handleClientFrame(sock: Socket<ClientSocketData>, handle: number, payload: string): Promise<void> {
    try {
      const decoded = decodeXmlRpcMessage(payload);
      if (decoded.kind !== "call") {
        sock.write(encodeFrame(handle, encodeFault(-500, "Expected methodCall")));
        return;
      }
      const value = await this.invokeMethod(decoded.method, decoded.params);
      sock.write(encodeFrame(handle, encodeMethodResponse(value)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sock.write(encodeFrame(handle, encodeFault(-506, message)));
    }
  }
}
