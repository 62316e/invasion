import type {
  CallbackListener,
  Logger,
  RpcClient,
  RpcClientState,
  ServerConfig,
  StateListener,
  XmlRpcFault,
  XmlRpcStruct,
  XmlRpcValue,
} from "../../contracts/index.ts";
import { encodeFrame, GBX_PROTOCOL, GbxFrameDecoder, isResponseHandle, REQUEST_HANDLE_BIT } from "./framing.ts";
import { decodeXmlRpcMessage, encodeMethodCall } from "./xmlrpc.ts";

export class GbxRpcFaultError extends Error {
  readonly faultCode: number;
  readonly faultString: string;

  constructor(fault: XmlRpcFault) {
    super(`XML-RPC Fault ${fault.faultCode}: ${fault.faultString}`);
    this.name = "GbxRpcFaultError";
    this.faultCode = fault.faultCode;
    this.faultString = fault.faultString;
  }
}

interface PendingCall {
  readonly resolve: (value: XmlRpcValue) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface ActiveSocket {
  write(data: Uint8Array): number;
  end(): void;
}

export interface GbxRpcClientOptions {
  readonly callTimeoutMs?: number;
}

export function createGbxRpcClient(
  config: ServerConfig,
  logger: Logger,
  options: GbxRpcClientOptions = {}
): RpcClient {
  const apiVersion = config.apiVersion ?? "2013-04-16";
  const baseReconnectMs = config.reconnectDelayMs ?? 3000;
  const maxReconnectMs = config.maxReconnectDelayMs ?? 30000;
  const callTimeoutMs = options.callTimeoutMs ?? 15000;

  let currentState: RpcClientState = "disconnected";
  let socket: ActiveSocket | null = null;
  let decoder: GbxFrameDecoder | null = null;
  let nextHandle = (REQUEST_HANDLE_BIT + 1) >>> 0;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = true;

  const pending = new Map<number, PendingCall>();
  const callbackListeners = new Set<CallbackListener>();
  const stateListeners = new Set<StateListener>();

  const setState = (next: RpcClientState, reason?: string): void => {
    if (currentState === next) {
      return;
    }
    currentState = next;
    for (const listener of stateListeners) {
      try {
        listener(next, reason);
      } catch (error) {
        logger.error("RPC state listener failed", { error: String(error) });
      }
    }
  };

  const rejectAllPending = (reason: Error): void => {
    for (const [handle, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      pending.delete(handle);
    }
  };

  const allocateHandle = (): number => {
    const handle = nextHandle;
    nextHandle = nextHandle >= 0xfffffffe ? ((REQUEST_HANDLE_BIT + 1) >>> 0) : ((nextHandle + 1) >>> 0);
    return handle;
  };

  const sendRawCall = (method: string, params: readonly XmlRpcValue[]): Promise<XmlRpcValue> => {
    if (!socket) {
      return Promise.reject(new Error(`Cannot call ${method}: socket not connected`));
    }
    const handle = allocateHandle();
    const xml = encodeMethodCall(method, params);
    const frame = encodeFrame(handle, xml);

    return new Promise<XmlRpcValue>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(handle);
        reject(new Error(`XML-RPC call ${method} timed out after ${callTimeoutMs}ms`));
      }, callTimeoutMs);

      pending.set(handle, { resolve, reject, timer });
      try {
        socket?.write(frame);
      } catch (error) {
        clearTimeout(timer);
        pending.delete(handle);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  };

  const scheduleReconnect = (reason: string): void => {
    if (stopped || reconnectTimer) {
      return;
    }
    const delay = Math.min(maxReconnectMs, baseReconnectMs * Math.pow(2, Math.min(reconnectAttempt, 6)));
    reconnectAttempt++;
    logger.warn("Scheduling dedicated server reconnect", { delayMs: delay, attempt: reconnectAttempt, reason });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectOnce().catch((error) => {
        logger.error("Reconnect attempt failed unexpectedly", { error: String(error) });
      });
    }, delay);
  };

  const handleDisconnect = (reason: string): void => {
    const hadSocket = socket !== null;
    socket = null;
    decoder = null;
    rejectAllPending(new Error(`Dedicated server disconnected: ${reason}`));
    if (stopped) {
      setState("stopped", reason);
      return;
    }
    setState("disconnected", reason);
    if (hadSocket || !reconnectTimer) {
      scheduleReconnect(reason);
    }
  };

  const handleFrame = (handle: number, payload: string): void => {
    let decoded;
    try {
      decoded = decodeXmlRpcMessage(payload);
    } catch (error) {
      logger.error("Failed to decode XML-RPC payload", { error: String(error) });
      return;
    }

    if (isResponseHandle(handle)) {
      const entry = pending.get(handle);
      if (!entry) {
        return;
      }
      clearTimeout(entry.timer);
      pending.delete(handle);
      if (decoded.kind === "fault") {
        entry.reject(new GbxRpcFaultError(decoded.fault));
      } else if (decoded.kind === "response") {
        entry.resolve(decoded.value);
      } else {
        entry.reject(new Error(`Unexpected XML-RPC message kind ${decoded.kind} for response`));
      }
      return;
    }

    if (decoded.kind === "call") {
      const event = { method: decoded.method, params: decoded.params };
      for (const listener of callbackListeners) {
        try {
          listener(event);
        } catch (error) {
          logger.error("Dedicated callback listener failed", { method: event.method, error: String(error) });
        }
      }
    }
  };

  const connectOnce = async (): Promise<void> => {
    if (stopped) {
      return;
    }
    setState("connecting");
    decoder = new GbxFrameDecoder(true);

    let handshakeResolve: (() => void) | null = null;
    let handshakeReject: ((error: Error) => void) | null = null;

    const handshakePromise = new Promise<void>((resolve, reject) => {
      handshakeResolve = resolve;
      handshakeReject = reject;
    });

    const handshakeTimer = setTimeout(() => {
      handshakeReject?.(new Error("GBXRemote handshake timed out"));
    }, callTimeoutMs);

    try {
      const connectedSocket = await Bun.connect({
        hostname: config.host,
        port: config.port,
        socket: {
          data(_sock, chunk) {
            if (!decoder) {
              return;
            }
            const result = decoder.push(chunk);
            if (result.handshake !== undefined) {
              clearTimeout(handshakeTimer);
              if (result.handshake !== GBX_PROTOCOL) {
                handshakeReject?.(new Error(`Unsupported protocol: ${result.handshake}`));
                return;
              }
              handshakeResolve?.();
            }
            for (const frame of result.frames) {
              handleFrame(frame.handle, frame.payload);
            }
          },
          close() {
            clearTimeout(handshakeTimer);
            handshakeReject?.(new Error("Socket closed during handshake"));
            handleDisconnect("socket closed");
          },
          error(_sock, err) {
            clearTimeout(handshakeTimer);
            handshakeReject?.(err instanceof Error ? err : new Error(String(err)));
            handleDisconnect(err instanceof Error ? err.message : String(err));
          },
        },
      });

      if (stopped) {
        connectedSocket.end();
        clearTimeout(handshakeTimer);
        return;
      }

      socket = connectedSocket;
      await handshakePromise;
      await sendRawCall("SetApiVersion", [apiVersion]);
      const authOk = await sendRawCall("Authenticate", [config.login, config.password]);
      if (authOk !== true) {
        throw new Error("Dedicated server authentication rejected");
      }
      await sendRawCall("EnableCallbacks", [true]);

      reconnectAttempt = 0;
      setState("connected");
      logger.info("Connected to dedicated server", { host: config.host, port: config.port });
    } catch (error) {
      clearTimeout(handshakeTimer);
      const message = error instanceof Error ? error.message : String(error);
      if (socket) {
        try {
          socket.end();
        } catch (closeError) {
          logger.warn("Error closing failed RPC socket", { error: String(closeError) });
          socket = null;
        }
      }
      handleDisconnect(message);
    }
  };

  return {
    get state(): RpcClientState {
      return currentState;
    },

    async start(): Promise<void> {
      if (!stopped) {
        return;
      }
      stopped = false;
      reconnectAttempt = 0;
      await connectOnce();
    },

    async stop(): Promise<void> {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const active = socket;
      socket = null;
      decoder = null;
      rejectAllPending(new Error("RPC client stopped"));
      if (active) {
        try {
          active.end();
        } catch (closeError) {
          logger.warn("Error closing RPC socket during stop", { error: String(closeError) });
          setState("stopped");
        }
      }
      setState("stopped");
    },

    async call<T extends XmlRpcValue = XmlRpcValue>(method: string, ...params: XmlRpcValue[]): Promise<T> {
      return (await sendRawCall(method, params)) as T;
    },

    async multicall(
      calls: readonly { readonly method: string; readonly params?: readonly XmlRpcValue[] }[]
    ): Promise<XmlRpcValue[]> {
      if (calls.length === 0) {
        return [];
      }
      const payload: XmlRpcStruct[] = calls.map((entry) => ({
        methodName: entry.method,
        params: [...(entry.params ?? [])],
      }));
      const raw = (await sendRawCall("system.multicall", [payload])) as XmlRpcValue[];
      return raw.map((item) => {
        if (Array.isArray(item)) {
          return item[0] ?? "";
        }
        return item;
      });
    },

    onCallback(listener: CallbackListener): () => void {
      callbackListeners.add(listener);
      return () => {
        callbackListeners.delete(listener);
      };
    },

    onStateChange(listener: StateListener): () => void {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
  };
}
