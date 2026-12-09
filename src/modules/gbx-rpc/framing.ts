export const GBX_PROTOCOL = "GBXRemote 2";
export const REQUEST_HANDLE_BIT = 0x80000000;
const MAX_HANDSHAKE_BYTES = 1024;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export interface GbxFrame {
  readonly handle: number;
  readonly payload: string;
}

export function encodeHandshake(protocol = GBX_PROTOCOL): Uint8Array {
  const body = Buffer.from(protocol, "utf8");
  const packet = Buffer.allocUnsafe(4 + body.length);
  packet.writeUInt32LE(body.length, 0);
  body.copy(packet, 4);
  return packet;
}

export function encodeFrame(handle: number, payload: string): Uint8Array {
  const body = Buffer.from(payload, "utf8");
  const packet = Buffer.allocUnsafe(8 + body.length);
  packet.writeUInt32LE(body.length, 0);
  packet.writeUInt32LE(handle >>> 0, 4);
  body.copy(packet, 8);
  return packet;
}

export function isResponseHandle(handle: number): boolean {
  return (handle & REQUEST_HANDLE_BIT) !== 0;
}

export class GbxFrameDecoder {
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private handshakeComplete: boolean;

  constructor(expectHandshake: boolean) {
    this.handshakeComplete = !expectHandshake;
  }

  push(chunk: Uint8Array): { handshake?: string; frames: GbxFrame[] } {
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
    let handshake: string | undefined;
    const frames: GbxFrame[] = [];

    if (!this.handshakeComplete) {
      if (this.buffer.length < 4) {
        return { frames };
      }
      const headerLen = this.buffer.readUInt32LE(0);
      if (headerLen > MAX_HANDSHAKE_BYTES) {
        throw new Error(`GBX handshake too large: ${headerLen} bytes`);
      }
      if (this.buffer.length < 4 + headerLen) {
        return { frames };
      }
      handshake = this.buffer.subarray(4, 4 + headerLen).toString("utf8");
      this.buffer = this.buffer.subarray(4 + headerLen);
      this.handshakeComplete = true;
    }

    while (this.buffer.length >= 8) {
      const bodyLen = this.buffer.readUInt32LE(0);
      if (bodyLen > MAX_FRAME_BYTES) {
        throw new Error(`GBX frame too large: ${bodyLen} bytes`);
      }
      if (this.buffer.length < 8 + bodyLen) {
        break;
      }
      const handle = this.buffer.readUInt32LE(4);
      const payload = this.buffer.subarray(8, 8 + bodyLen).toString("utf8");
      this.buffer = this.buffer.subarray(8 + bodyLen);
      frames.push({ handle, payload });
    }

    return { handshake, frames };
  }
}
