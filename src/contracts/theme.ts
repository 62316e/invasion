export type PaletteColorName =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "mint"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "purple"
  | "pink"
  | "brown";

export type ThemeToken =
  | "primary"
  | "accent"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "recordLocal"
  | "recordDedi"
  | "mapAccent"
  | "voteRes"
  | "voteSkip"
  | "splitFaster"
  | "splitSlower"
  | "splitEqual"
  | "surface"
  | "surfaceAlt"
  | "text"
  | "muted";

export interface ResolvedTheme {
  readonly hex: Readonly<Record<ThemeToken, string>>;
  readonly chat: Readonly<Record<ThemeToken, string>>;
  readonly prefix: string;
}

export interface ThemeProvider {
  readonly palette: Readonly<Record<PaletteColorName, string>>;
  readonly defaults: Readonly<Record<ThemeToken, string>>;
  parseColorToHex(input: string): string | null;
  hexToChatCode(hex: string): string;
  withAlpha(hex: string, alphaHex: string): string;
  resolve(overrides?: Readonly<Record<string, unknown>>): ResolvedTheme;
}
