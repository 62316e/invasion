import { extractGbxAuthorNick, extractGbxMapInfo, type GbxMapHeader } from "../../sdk/index.ts";

function extractAttr(tag: string, attr: string): string {
  const pattern = new RegExp(`\\b${attr}="([^"]*)"`, "i");
  const match = pattern.exec(tag);
  return match?.[1] ?? "";
}

function extractTag(xml: string, tagName: string): string {
  const pattern = new RegExp(`<${tagName}\\b[^>]*>`, "i");
  return pattern.exec(xml)?.[0] ?? "";
}

function toInt(value: string): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseGbxHeader(data: Uint8Array): GbxMapHeader | null {
  if (data.length < 16) {
    return null;
  }
  const magic = Buffer.from(data.subarray(0, 3)).toString("ascii");
  if (magic !== "GBX") {
    return null;
  }

  const maxScan = Math.min(data.length, 262144);
  const text = Buffer.from(data.subarray(0, maxScan)).toString("utf8");
  const start = text.indexOf("<header");
  if (start === -1) {
    return null;
  }
  const end = text.indexOf("</header>", start);
  if (end === -1) {
    return null;
  }

  const xml = text.slice(start, end + 9);
  const ident = extractTag(xml, "ident");
  const desc = extractTag(xml, "desc");
  const times = extractTag(xml, "times");

  const uid = extractAttr(ident, "uid");
  if (!uid) {
    return null;
  }

  const authorTime = toInt(extractAttr(times, "authortime"));
  const binaryInfo = extractGbxMapInfo(data);
  const nbLaps = binaryInfo && binaryInfo.nbLaps > 0 ? binaryInfo.nbLaps : toInt(extractAttr(desc, "nblaps"));
  const nbCheckpoints = binaryInfo ? binaryInfo.nbCheckpoints : toInt(extractAttr(desc, "nbcheckpoints"));
  const authorNick = extractGbxAuthorNick(data);

  return {
    uid,
    name: extractAttr(ident, "name"),
    author: extractAttr(ident, "author"),
    authorNick: authorNick || undefined,
    environment: extractAttr(desc, "envir"),
    mood: extractAttr(desc, "mood"),
    bronzeTime: toInt(extractAttr(times, "bronze")),
    silverTime: toInt(extractAttr(times, "silver")),
    goldTime: toInt(extractAttr(times, "gold")),
    authorTime,
    copperPrice: toInt(extractAttr(desc, "price")),
    lapRace: nbLaps > 1 || extractAttr(desc, "type").toLowerCase() === "race",
    nbLaps,
    nbCheckpoints,
    validated: authorTime > 0,
  };
}
