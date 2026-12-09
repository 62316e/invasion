import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { XmlRpcStruct, XmlRpcValue } from "../contracts/index.ts";
import { xmlRpcCodec } from "../modules/gbx-rpc/index.ts";

export interface RecordedDedimaniaCall {
  readonly method: string;
  readonly params: readonly XmlRpcValue[];
}

export class MockDedimaniaServer {
  readonly calls: RecordedDedimaniaCall[] = [];
  failMode = false;

  private server: ReturnType<typeof Bun.serve> | null = null;
  private recordsByUid = new Map<string, XmlRpcStruct[]>();
  private sessionId = "dedi_session_001";
  private maxRank = 30;

  get url(): string {
    if (!this.server) {
      throw new Error("MockDedimaniaServer not started");
    }
    return `http://127.0.0.1:${this.server.port}/Dedimania`;
  }

  seedRecords(uid: string, records: XmlRpcStruct[]): void {
    this.recordsByUid.set(uid, records);
  }

  start(): string {
    if (this.server) {
      return this.url;
    }

    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        if (this.failMode) {
          return new Response("Service Unavailable", { status: 503 });
        }
        const raw = new Uint8Array(await req.arrayBuffer());
        let xml: string;
        try {
          xml = inflateRawSync(raw).toString("utf8");
        } catch (inflateError) {
          if (inflateError instanceof Error) {
            xml = Buffer.from(raw).toString("utf8");
          } else {
            throw inflateError;
          }
        }

        const decoded = xmlRpcCodec.decodeMessage(xml);
        if (decoded.kind !== "call" || decoded.method !== "system.multicall") {
          const fault = deflateRawSync(Buffer.from(xmlRpcCodec.encodeFault(-500, "Expected multicall"), "utf8"));
          return new Response(fault, { status: 200, headers: { "Content-Type": "text/xml" } });
        }

        const subCalls = (decoded.params[0] as XmlRpcStruct[]) ?? [];
        const results: XmlRpcValue[] = [];
        for (const sub of subCalls) {
          const method = String(sub.methodName ?? "");
          const params = Array.isArray(sub.params) ? sub.params : [];
          this.calls.push({ method, params });
          results.push([this.handleSubCall(method, params)]);
        }

        const responseXml = xmlRpcCodec.encodeMethodResponse(results);
        const compressed = deflateRawSync(Buffer.from(responseXml, "utf8"));
        return new Response(compressed, {
          status: 200,
          headers: {
            "Content-Type": "text/xml; charset=UTF-8",
            "Content-Encoding": "deflate",
          },
        });
      },
    });

    return this.url;
  }

  stop(): void {
    if (this.server) {
      this.server.stop(true);
      this.server = null;
    }
  }

  private handleSubCall(method: string, params: readonly XmlRpcValue[]): XmlRpcValue {
    switch (method) {
      case "dedimania.OpenSession":
        return { SessionId: this.sessionId, MaxRank: this.maxRank };
      case "dedimania.CheckSession":
        return params[0] === this.sessionId;
      case "dedimania.GetChallengeRecords": {
        const map = (params[1] as XmlRpcStruct) ?? {};
        const uid = String(map.UId ?? "");
        const records = this.recordsByUid.get(uid) ?? [];
        return {
          UId: uid,
          ServerMaxRank: this.maxRank,
          AllowedGameModes: "TA,Rounds",
          Records: records,
          Players: [],
        };
      }
      case "dedimania.PlayerConnect": {
        const login = String(params[1] ?? "");
        return { Login: login, MaxRank: this.maxRank, Banned: false, OptionsEnabled: false, ToolOption: "" };
      }
      case "dedimania.PlayerDisconnect":
      case "dedimania.UpdateServerPlayers":
        return true;
      case "dedimania.SetChallengeTimes": {
        const map = (params[1] as XmlRpcStruct) ?? {};
        const uid = String(map.UId ?? "");
        const submitted = (params[3] as XmlRpcStruct[]) ?? [];
        const existing = [...(this.recordsByUid.get(uid) ?? [])];
        for (const entry of submitted) {
          const login = String(entry.Login ?? "");
          const best = Number(entry.Best ?? 0);
          const checks = String(entry.Checks ?? "");
          const idx = existing.findIndex((r) => r.Login === login);
          if (idx >= 0) {
            if (best < Number(existing[idx]?.Best ?? Number.MAX_SAFE_INTEGER)) {
              existing[idx] = { Login: login, NickName: login, Best: best, Rank: 1, MaxRank: this.maxRank, Checks: checks };
            }
          } else {
            existing.push({ Login: login, NickName: login, Best: best, Rank: 1, MaxRank: this.maxRank, Checks: checks });
          }
        }
        existing.sort((a, b) => Number(a.Best) - Number(b.Best));
        const ranked = existing.map((rec, i) => ({ ...rec, Rank: i + 1 }));
        this.recordsByUid.set(uid, ranked);
        return { UId: uid, Records: ranked };
      }
      case "dedimania.WarningsAndTTR2":
        return { globalTTR: 0.01, methods: [] };
      default:
        return { faultCode: -506, faultString: `Unknown Dedimania method: ${method}` };
    }
  }
}
