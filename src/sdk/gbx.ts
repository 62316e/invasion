const GBX_CLASS_CHALLENGE_TMF = 0x03043000;
const GBX_CLASS_CHALLENGE_TM = 0x24003000;
const GBX_CHUNK_AUTHOR = 0x03043008;
const GBX_CHUNK_INFO_IDS = [0x03043002, 0x24003002] as const;

export interface GbxChunkRange {
  readonly offset: number;
  readonly size: number;
}

export interface GbxMapInfoChunk {
  readonly nbCheckpoints: number;
  readonly nbLaps: number;
}

function findGbxChunk(headerBytes: Uint8Array, chunkIds: readonly number[]): GbxChunkRange | null {
  if (headerBytes.length < 21) {
    return null;
  }
  if (headerBytes[0] !== 0x47 || headerBytes[1] !== 0x42 || headerBytes[2] !== 0x58) {
    return null;
  }
  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const version = view.getUint16(3, true);
  if (version !== 6) {
    return null;
  }
  const mainClass = view.getUint32(9, true);
  if (mainClass !== GBX_CLASS_CHALLENGE_TMF && mainClass !== GBX_CLASS_CHALLENGE_TM) {
    return null;
  }
  const headerSize = view.getUint32(13, true);
  const numChunks = view.getUint32(17, true);
  if (headerSize === 0 || numChunks === 0 || numChunks > 64) {
    return null;
  }
  const tableEnd = 21 + numChunks * 8;
  if (headerBytes.length < tableEnd) {
    return null;
  }
  let chunkOffset = tableEnd;
  for (let i = 0; i < numChunks; i++) {
    const entryPos = 21 + i * 8;
    const chunkId = view.getUint32(entryPos, true);
    const chunkSize = view.getUint32(entryPos + 4, true) & 0x7fffffff;
    if (chunkIds.includes(chunkId)) {
      return { offset: chunkOffset, size: chunkSize };
    }
    chunkOffset += chunkSize;
  }
  return null;
}

export function findGbxAuthorChunk(headerBytes: Uint8Array): GbxChunkRange | null {
  return findGbxChunk(headerBytes, [GBX_CHUNK_AUTHOR]);
}

export function extractGbxMapInfo(data: Uint8Array): GbxMapInfoChunk | null {
  const range = findGbxChunk(data, GBX_CHUNK_INFO_IDS);
  if (!range || range.size < 1 || range.offset + range.size > data.length) {
    return null;
  }
  const view = new DataView(data.buffer, data.byteOffset + range.offset, range.size);
  const version = view.getUint8(0);
  if (version < 13) {
    return null;
  }
  const offset = 1 + 4 + 16 + 4 + 4 + 4 + 4 + 4 + 4 + 4;
  if (offset + 8 > range.size) {
    return null;
  }
  return { nbCheckpoints: view.getInt32(offset, true), nbLaps: view.getInt32(offset + 4, true) };
}

export function parseGbxAuthorChunk(chunkBytes: Uint8Array): string {
  if (chunkBytes.length < 16) {
    return "";
  }
  const view = new DataView(chunkBytes.buffer, chunkBytes.byteOffset, chunkBytes.byteLength);
  let offset = 8;
  const loginLen = view.getUint32(offset, true) & 0x7fffffff;
  offset += 4;
  if (loginLen > 0x10000 || offset + loginLen + 4 > chunkBytes.length) {
    return "";
  }
  offset += loginLen;
  const nickLen = view.getUint32(offset, true) & 0x7fffffff;
  offset += 4;
  if (nickLen === 0 || nickLen > 0x10000 || offset + nickLen > chunkBytes.length) {
    return "";
  }
  const raw = new TextDecoder("utf-8").decode(chunkBytes.subarray(offset, offset + nickLen));
  return raw.replaceAll("\ufeff", "").trim();
}

export function extractGbxAuthorNick(data: Uint8Array): string {
  const range = findGbxAuthorChunk(data);
  if (!range || range.size === 0 || range.offset + range.size > data.length) {
    return "";
  }
  return parseGbxAuthorChunk(data.subarray(range.offset, range.offset + range.size));
}
