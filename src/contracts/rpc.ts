export type XmlRpcValue =
  | string
  | number
  | boolean
  | Date
  | Uint8Array
  | XmlRpcValue[]
  | XmlRpcStruct;

export interface XmlRpcStruct {
  [key: string]: XmlRpcValue;
}

export interface XmlRpcFault {
  readonly faultCode: number;
  readonly faultString: string;
}

export type DecodedXmlRpcMessage =
  | { readonly kind: "call"; readonly method: string; readonly params: XmlRpcValue[] }
  | { readonly kind: "response"; readonly value: XmlRpcValue }
  | { readonly kind: "fault"; readonly fault: XmlRpcFault };

export interface XmlRpcCodec {
  encodeMethodCall(method: string, params?: readonly XmlRpcValue[]): string;
  encodeMethodResponse(value: XmlRpcValue): string;
  encodeFault(faultCode: number, faultString: string): string;
  decodeMessage(xml: string): DecodedXmlRpcMessage;
}

export interface DedicatedPlayerInfo {
  readonly login: string;
  readonly nickName: string;
  readonly playerId: number;
  readonly teamId: number;
  readonly isSpectator: boolean;
  readonly flags: number;
}

export interface DedicatedMapInfo {
  readonly uid: string;
  readonly name: string;
  readonly fileName: string;
  readonly author: string;
  readonly authorNick?: string;
  readonly environment: string;
  readonly mood: string;
  readonly bronzeTime: number;
  readonly silverTime: number;
  readonly goldTime: number;
  readonly authorTime: number;
  readonly lapRace: boolean;
  readonly nbLaps: number;
  readonly nbCheckpoints: number;
}

export interface DedicatedCallback {
  readonly method: string;
  readonly params: readonly XmlRpcValue[];
}

export type RpcClientState = "disconnected" | "connecting" | "connected" | "stopped";

export type CallbackListener = (callback: DedicatedCallback) => void;
export type StateListener = (state: RpcClientState, reason?: string) => void;

export interface RpcClient {
  readonly state: RpcClientState;
  start(): Promise<void>;
  stop(): Promise<void>;
  call<T extends XmlRpcValue = XmlRpcValue>(method: string, ...params: XmlRpcValue[]): Promise<T>;
  multicall(calls: readonly { readonly method: string; readonly params?: readonly XmlRpcValue[] }[]): Promise<XmlRpcValue[]>;
  onCallback(listener: CallbackListener): () => void;
  onStateChange(listener: StateListener): () => void;
}
