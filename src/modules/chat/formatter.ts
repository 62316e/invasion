const LINK_PATTERN = new RegExp("\\$[hlHL](?:\\[[^\\]]*\\])?", "g");
const STYLE_PATTERN = new RegExp("\\$(?:[0-9a-fA-F]{1,3}|[iIoOsSwWnNtTmMgGzZ<>])", "g");

export function stripFormatting(text: string): string {
  const placeholder = "\u0000";
  return text
    .replaceAll("$$", placeholder)
    .replace(LINK_PATTERN, "")
    .replace(STYLE_PATTERN, "")
    .replaceAll(placeholder, "$");
}
