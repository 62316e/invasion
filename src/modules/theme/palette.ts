import type { PaletteColorName, ResolvedTheme, ThemeProvider, ThemeToken } from "../../contracts/index.ts";

export const DARK_PALETTE: Readonly<Record<PaletteColorName, string>> = {
  red: "ff4245",
  orange: "ff9230",
  yellow: "ffd600",
  green: "30d158",
  mint: "00dac3",
  teal: "00d2e0",
  cyan: "3cd3fe",
  blue: "0091ff",
  indigo: "6d7cff",
  purple: "db34f2",
  pink: "ff375f",
  brown: "b78a66",
};

export const DEFAULT_THEME_COLORS: Readonly<Record<ThemeToken, string>> = {
  primary: DARK_PALETTE.blue,
  accent: DARK_PALETTE.cyan,
  success: DARK_PALETTE.green,
  warning: DARK_PALETTE.orange,
  error: DARK_PALETTE.red,
  info: DARK_PALETTE.teal,
  recordLocal: DARK_PALETTE.blue,
  recordDedi: DARK_PALETTE.yellow,
  mapAccent: DARK_PALETTE.mint,
  voteRes: DARK_PALETTE.indigo,
  voteSkip: DARK_PALETTE.orange,
  splitFaster: "0c1ef2",
  splitSlower: "f01418",
  splitEqual: "1a1d2c",
  surface: "0a0a0c",
  surfaceAlt: "18181b",
  text: "f2f2f7",
  muted: "aeaeb2",
};

const HEX6_PATTERN = new RegExp("^[0-9a-f]{6}$");
const HEX3_PATTERN = new RegExp("^[0-9a-f]{3}$");

export function parseColorToHex(input: string): string | null {
  const cleaned = input.trim().toLowerCase().replace(/^#/, "").replace(/^\$/, "");
  if (cleaned in DARK_PALETTE) {
    return DARK_PALETTE[cleaned as PaletteColorName];
  }
  if (HEX6_PATTERN.test(cleaned)) {
    return cleaned;
  }
  if (HEX3_PATTERN.test(cleaned)) {
    return `${cleaned[0]}${cleaned[0]}${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}`;
  }
  return null;
}

export function hexToChatCode(hex: string): string {
  const normalized = parseColorToHex(hex) ?? "ffffff";
  const r = Math.round((Number.parseInt(normalized.slice(0, 2), 16) / 255) * 15);
  const g = Math.round((Number.parseInt(normalized.slice(2, 4), 16) / 255) * 15);
  const b = Math.round((Number.parseInt(normalized.slice(4, 6), 16) / 255) * 15);
  return `$${r.toString(16)}${g.toString(16)}${b.toString(16)}`;
}

export function withAlpha(hex: string, alphaHex: string): string {
  const normalized = parseColorToHex(hex) ?? "000000";
  const a = alphaHex.trim().toLowerCase();
  const alpha = a.length === 1 ? `${a}${a}` : a.slice(0, 2).padEnd(2, "f");
  return `${normalized}${alpha}`;
}

export function createThemeProvider(): ThemeProvider {
  const tokens = Object.keys(DEFAULT_THEME_COLORS) as ThemeToken[];

  return {
    palette: DARK_PALETTE,
    defaults: DEFAULT_THEME_COLORS,
    parseColorToHex,
    hexToChatCode,
    withAlpha,

    resolve(overrides?: Readonly<Record<string, unknown>>): ResolvedTheme {
      const hex = {} as Record<ThemeToken, string>;
      const chat = {} as Record<ThemeToken, string>;

      for (const token of tokens) {
        const raw = overrides?.[token];
        const parsed = typeof raw === "string" ? parseColorToHex(raw) : null;
        const finalHex = parsed ?? DEFAULT_THEME_COLORS[token];
        hex[token] = finalHex;
        chat[token] = hexToChatCode(finalHex);
      }

      const customPrefix = typeof overrides?.prefix === "string" ? overrides.prefix : null;
      const prefix = customPrefix ?? `${chat.primary}$oInvasion$z$s${chat.muted}: ${chat.text}`;

      return { hex, chat, prefix };
    },
  };
}
