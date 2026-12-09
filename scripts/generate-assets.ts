import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Segment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, payload.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payload, 8);
  const crc = crc32(out.subarray(4, 8 + payload.length));
  view.setUint32(8 + payload.length, crc, false);
  return out;
}

function encodePngRgba(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });

  const chunks = [signature, makeChunk("IHDR", ihdr), makeChunk("IDAT", idat), makeChunk("IEND", new Uint8Array(0))];
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function arcToSegments(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number
): Segment[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) {
    return [{ x1, y1, x2, y2 }];
  }

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(den === 0 ? 0 : num / den);
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angleBetween = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len === 0 ? 1 : Math.max(-1, Math.min(1, dot / len));
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const vx1 = (x1p - cxp) / rx;
  const vy1 = (y1p - cyp) / ry;
  const vx2 = (-x1p - cxp) / rx;
  const vy2 = (-y1p - cyp) / ry;

  const theta1 = angleBetween(1, 0, vx1, vy1);
  let deltaTheta = angleBetween(vx1, vy1, vx2, vy2);
  if (sweepFlag === 0 && deltaTheta > 0) {
    deltaTheta -= Math.PI * 2;
  } else if (sweepFlag === 1 && deltaTheta < 0) {
    deltaTheta += Math.PI * 2;
  }

  const steps = Math.max(12, Math.ceil((Math.abs(deltaTheta) * Math.max(rx, ry)) / 0.25));
  const segs: Segment[] = [];
  let prevX = x1;
  let prevY = y1;
  for (let i = 1; i <= steps; i++) {
    const t = theta1 + (deltaTheta * i) / steps;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const px = cosPhi * rx * ct - sinPhi * ry * st + cx;
    const py = sinPhi * rx * ct + cosPhi * ry * st + cy;
    segs.push({ x1: prevX, y1: prevY, x2: px, y2: py });
    prevX = px;
    prevY = py;
  }
  return segs;
}

function parseSvgPath(d: string): Segment[] {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  const segs: Segment[] = [];
  let idx = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const nextNum = (): number => Number.parseFloat(tokens[idx++] ?? "0");
  const isCmd = (tok: string | undefined): boolean => tok !== undefined && /^[a-zA-Z]$/.test(tok);

  while (idx < tokens.length) {
    if (isCmd(tokens[idx])) {
      cmd = tokens[idx++]!;
    }
    switch (cmd) {
      case "M":
      case "m": {
        const rel = cmd === "m";
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        cx = x;
        cy = y;
        sx = x;
        sy = y;
        cmd = rel ? "l" : "L";
        break;
      }
      case "L":
      case "l": {
        const rel = cmd === "l";
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        segs.push({ x1: cx, y1: cy, x2: x, y2: y });
        cx = x;
        cy = y;
        break;
      }
      case "H":
      case "h": {
        const rel = cmd === "h";
        const x = nextNum() + (rel ? cx : 0);
        segs.push({ x1: cx, y1: cy, x2: x, y2: cy });
        cx = x;
        break;
      }
      case "V":
      case "v": {
        const rel = cmd === "v";
        const y = nextNum() + (rel ? cy : 0);
        segs.push({ x1: cx, y1: cy, x2: cx, y2: y });
        cy = y;
        break;
      }
      case "C":
      case "c": {
        const rel = cmd === "c";
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const steps = 16;
        let px = cx;
        let py = cy;
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const mt = 1 - t;
          const nx = mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x;
          const ny = mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y;
          segs.push({ x1: px, y1: py, x2: nx, y2: ny });
          px = nx;
          py = ny;
        }
        cx = x;
        cy = y;
        break;
      }
      case "A":
      case "a": {
        const rel = cmd === "a";
        const rx = nextNum();
        const ry = nextNum();
        const rot = nextNum();
        const largeArc = nextNum();
        const sweep = nextNum();
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        segs.push(...arcToSegments(cx, cy, rx, ry, rot, largeArc, sweep, x, y));
        cx = x;
        cy = y;
        break;
      }
      case "Z":
      case "z": {
        if (cx !== sx || cy !== sy) {
          segs.push({ x1: cx, y1: cy, x2: sx, y2: sy });
          cx = sx;
          cy = sy;
        }
        break;
      }
      default:
        idx++;
        break;
    }
  }
  return segs;
}

function roundedRectToSegments(x: number, y: number, w: number, h: number, r: number): Segment[] {
  const rx = Math.min(r, w / 2, h / 2);
  return parseSvgPath(
    `M${x + rx} ${y}H${x + w - rx}A${rx} ${rx} 0 0 1 ${x + w} ${y + rx}V${y + h - rx}A${rx} ${rx} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${rx} 0 0 1 ${x} ${y + h - rx}V${y + rx}A${rx} ${rx} 0 0 1 ${x + rx} ${y}Z`
  );
}

function circleToSegments(cx: number, cy: number, r: number, steps = 48): Segment[] {
  const segs: Segment[] = [];
  for (let i = 0; i < steps; i++) {
    const a1 = (i / steps) * Math.PI * 2;
    const a2 = ((i + 1) / steps) * Math.PI * 2;
    segs.push({
      x1: cx + Math.cos(a1) * r,
      y1: cy + Math.sin(a1) * r,
      x2: cx + Math.cos(a2) * r,
      y2: cy + Math.sin(a2) * r,
    });
  }
  return segs;
}

function distToSegment(px: number, py: number, s: Segment): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) {
    return Math.hypot(px - s.x1, py - s.y1);
  }
  const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2));
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

function pointInSegments(px: number, py: number, segments: readonly Segment[]): boolean {
  let inside = false;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    if ((s.y1 > py) !== (s.y2 > py)) {
      const xIntersect = s.x1 + ((py - s.y1) * (s.x2 - s.x1)) / (s.y2 - s.y1);
      if (px < xIntersect) {
        inside = !inside;
      }
    }
  }
  return inside;
}

function renderFilledLucideIconPng(
  fillSegments: readonly Segment[],
  cutoutSegments: readonly Segment[],
  size = 64,
  strokeWidth = 1.6,
  cutoutWidth = 1.5
): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const halfStroke = strokeWidth / 2;
  const halfCut = cutoutWidth / 2;
  const samples = 4;
  const invSamples2 = 1 / (samples * samples);
  const scale = 24 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < samples; sy++) {
        const vy = (py + (sy + 0.5) / samples) * scale;
        for (let sx = 0; sx < samples; sx++) {
          const vx = (px + (sx + 0.5) / samples) * scale;
          let cut = false;
          for (let c = 0; c < cutoutSegments.length; c++) {
            if (distToSegment(vx, vy, cutoutSegments[c]!) <= halfCut) {
              cut = true;
              break;
            }
          }
          if (cut) continue;
          let filled = pointInSegments(vx, vy, fillSegments);
          if (!filled) {
            for (let i = 0; i < fillSegments.length; i++) {
              if (distToSegment(vx, vy, fillSegments[i]!) <= halfStroke) {
                filled = true;
                break;
              }
            }
          }
          if (filled) {
            hits++;
          }
        }
      }
      if (hits > 0) {
        const idx = (py * size + px) * 4;
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = Math.round(hits * invSamples2 * 255);
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

function renderLucideIconPng(segments: readonly Segment[], size = 64, strokeWidth = 2.1): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const halfStroke = strokeWidth / 2;
  const samples = 4;
  const invSamples2 = 1 / (samples * samples);
  const scale = 24 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < samples; sy++) {
        const vy = (py + (sy + 0.5) / samples) * scale;
        for (let sx = 0; sx < samples; sx++) {
          const vx = (px + (sx + 0.5) / samples) * scale;
          let minD = Number.POSITIVE_INFINITY;
          for (let i = 0; i < segments.length; i++) {
            const d = distToSegment(vx, vy, segments[i]!);
            if (d < minD) {
              minD = d;
              if (minD <= halfStroke) {
                break;
              }
            }
          }
          if (minD <= halfStroke) {
            hits++;
          }
        }
      }
      if (hits > 0) {
        const idx = (py * size + px) * 4;
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = Math.round(hits * invSamples2 * 255);
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

function renderRadialGlowPng(size = 128): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let py = 0; py < size; py++) {
    const dy = (py + 0.5 - half) / half;
    for (let px = 0; px < size; px++) {
      const dx = (px + 0.5 - half) / half;
      const r2 = dx * dx + dy * dy;
      if (r2 >= 1) continue;
      const falloff = Math.exp(-4.0 * r2) * (1 - r2);
      const alpha = Math.max(0, Math.min(255, Math.round(falloff * 255)));
      if (alpha > 0) {
        const idx = (py * size + px) * 4;
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = alpha;
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

function renderCornerPng(corner: "tl" | "tr" | "bl" | "br", size = 128): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const samples = 4;
  const invSamples2 = 1 / (samples * samples);
  const center: Point =
    corner === "tl"
      ? { x: size, y: size }
      : corner === "tr"
        ? { x: 0, y: size }
        : corner === "bl"
          ? { x: size, y: 0 }
          : { x: 0, y: 0 };

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < samples; sy++) {
        const y = py + (sy + 0.5) / samples;
        for (let sx = 0; sx < samples; sx++) {
          const x = px + (sx + 0.5) / samples;
          if (Math.hypot(x - center.x, y - center.y) <= size) {
            hits++;
          }
        }
      }
      if (hits > 0) {
        const idx = (py * size + px) * 4;
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = Math.round(hits * invSamples2 * 255);
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

const LUCIDE_ICONS: Record<string, readonly Segment[]> = {
  trophy: [
    ...parseSvgPath("M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"),
    ...parseSvgPath("M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"),
    ...parseSvgPath("M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"),
    ...parseSvgPath("M4 22h16"),
    ...parseSvgPath("M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"),
    ...parseSvgPath("M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"),
  ],
  globe: [
    ...circleToSegments(12, 12, 10),
    ...parseSvgPath("M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"),
    ...parseSvgPath("M2 12h20"),
  ],
  map: [
    ...parseSvgPath(
      "M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"
    ),
    ...parseSvgPath("M15 5.764v15"),
    ...parseSvgPath("M9 3.236v15"),
  ],
  timer: [
    { x1: 10, y1: 2, x2: 14, y2: 2 },
    { x1: 12, y1: 14, x2: 15, y2: 11 },
    ...circleToSegments(12, 14, 8),
  ],
  x: [...parseSvgPath("M18 6 6 18"), ...parseSvgPath("m6 6 12 12")],
  "chevron-left": [...parseSvgPath("m15 18-6-6 6-6")],
  "chevron-right": [...parseSvgPath("m9 18 6-6-6-6")],
  "thumbs-up": [
    ...parseSvgPath(
      "M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88"
    ),
    ...parseSvgPath("M7 10v12"),
  ],
  "thumbs-down": [
    ...parseSvgPath(
      "M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88"
    ),
    ...parseSvgPath("M17 14V2"),
  ],
  clock: [...circleToSegments(12, 12, 10), ...parseSvgPath("M12 6v6l4 2")],
  server: [
    ...roundedRectToSegments(2, 2, 20, 8, 2),
    ...roundedRectToSegments(2, 14, 20, 8, 2),
    { x1: 6, y1: 6, x2: 6.01, y2: 6 },
    { x1: 6, y1: 18, x2: 6.01, y2: 18 },
  ],
  users: [
    ...parseSvgPath("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"),
    ...parseSvgPath("M16 3.128a4 4 0 0 1 0 7.744"),
    ...parseSvgPath("M22 21v-2a4 4 0 0 0-3-3.87"),
    ...circleToSegments(9, 7, 4),
  ],
  eye: [
    ...parseSvgPath(
      "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"
    ),
    ...circleToSegments(12, 12, 3),
  ],
  coins: [
    ...parseSvgPath("M13.744 17.736a6 6 0 1 1-7.48-7.48"),
    ...parseSvgPath("M15 6h1v4"),
    ...parseSvgPath("m6.134 14.768.866-.5 2 3.464"),
    ...circleToSegments(16, 8, 6),
  ],
  award: [
    ...parseSvgPath(
      "m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"
    ),
    ...circleToSegments(12, 8, 6),
  ],
  "arrow-right": [...parseSvgPath("M5 12h14"), ...parseSvgPath("m12 5 7 7-7 7")],
  shield: [
    ...parseSvgPath(
      "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
    ),
  ],
};

const iconsDir = join(import.meta.dir, "..", "assets", "icons");
const uiDir = join(import.meta.dir, "..", "assets", "ui");
mkdirSync(iconsDir, { recursive: true });
mkdirSync(uiDir, { recursive: true });

for (const [name, segments] of Object.entries(LUCIDE_ICONS)) {
  const png = renderLucideIconPng(segments, 64, 2.2);
  writeFileSync(join(iconsDir, `${name}.png`), png);
  console.log(`Generated assets/icons/${name}.png (${png.length} bytes)`);
}

const FILLED_ICONS: Record<string, { readonly fill: readonly Segment[]; readonly cutout: readonly Segment[] }> = {
  "thumbs-up-filled": {
    fill: parseSvgPath(
      "M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"
    ),
    cutout: parseSvgPath("M7.2 10v12"),
  },
  "thumbs-down-filled": {
    fill: parseSvgPath(
      "M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"
    ),
    cutout: parseSvgPath("M16.8 14V2"),
  },
};

for (const [name, spec] of Object.entries(FILLED_ICONS)) {
  const png = renderFilledLucideIconPng(spec.fill, spec.cutout, 64, 1.4, 1.4);
  writeFileSync(join(iconsDir, `${name}.png`), png);
  console.log(`Generated assets/icons/${name}.png (${png.length} bytes)`);
}

for (const corner of ["tl", "tr", "bl", "br"] as const) {
  const png = renderCornerPng(corner, 128);
  writeFileSync(join(uiDir, `corner-${corner}.png`), png);
  console.log(`Generated assets/ui/corner-${corner}.png (${png.length} bytes)`);
}

const glowPng = renderRadialGlowPng(128);
writeFileSync(join(uiDir, "glow.png"), glowPng);
console.log(`Generated assets/ui/glow.png (${glowPng.length} bytes)`);
