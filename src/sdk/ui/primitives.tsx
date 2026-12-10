import type { ManiaLinkChild, ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";

export type LucideIconName =
  | "trophy"
  | "globe"
  | "map"
  | "timer"
  | "x"
  | "chevron-left"
  | "chevron-right"
  | "thumbs-up"
  | "thumbs-up-filled"
  | "thumbs-down"
  | "thumbs-down-filled"
  | "clock"
  | "server"
  | "users"
  | "eye"
  | "coins"
  | "award"
  | "arrow-right"
  | "shield";

export const BRAND_UI = {
  surfaceStyle: "BgsPlayerCard",
  surfaceSubstyle: "BgCardSystem",
  fontStyle: "TextStaticSmall",
  headerTextSize: 1.0,
  bodyTextSize: 1.0,
  smallTextSize: 0.92,
  buttonTextSize: 1.0,
  panelCornerRadius: 2.0,
  glowSize: 34,
  cardOpacity: 0.48,
  windowOpacity: 0.58,
  headerOpacity: 0.56,
  buttonOpacity: 0.64,
  buttonActiveOpacity: 0.88,
  railWidth: 46,
  tableRowHeight: 4.6,
  tableSelectedRowHeight: 5.0,
  tableRowGap: 0.6,
  fallbackIcons: {
    x: { style: "Icons128x32_1", substyle: "Close" },
    trophy: { style: "Icons128x128_1", substyle: "Rankings" },
    globe: { style: "Icons128x128_1", substyle: "Rankings" },
    map: { style: "Icons64x64_1", substyle: "TrackInfo" },
    timer: { style: "Icons64x64_1", substyle: "OfficialRace" },
    "chevron-left": { style: "Icons64x64_1", substyle: "ArrowPrev" },
    "chevron-right": { style: "Icons64x64_1", substyle: "ArrowNext" },
    "thumbs-up": { style: "Icons64x64_1", substyle: "Add" },
    "thumbs-up-filled": { style: "Icons64x64_1", substyle: "Add" },
    "thumbs-down": { style: "Icons64x64_1", substyle: "Sub" },
    "thumbs-down-filled": { style: "Icons64x64_1", substyle: "Sub" },
    clock: { style: "Icons64x64_1", substyle: "TrackInfo" },
    server: { style: "Icons128x128_1", substyle: "Lan" },
    users: { style: "Icons128x128_1", substyle: "Buddies" },
    eye: { style: "Icons64x64_1", substyle: "TV" },
    coins: { style: "Icons128x128_1", substyle: "Coppers" },
    award: { style: "Icons128x128_1", substyle: "Rankings" },
    "arrow-right": { style: "Icons64x64_1", substyle: "ArrowNext" },
    shield: { style: "Icons128x128_1", substyle: "Options" },
  },
} as const;

function opacityToAlphaHex(opacity: number): string {
  const clamped = Math.max(0, Math.min(1, opacity));
  return Math.round(clamped * 255)
    .toString(16)
    .padStart(2, "0");
}

function mixHexColors(hexA: string, hexB: string, ratioB: number): string {
  const a = hexA.replace(/^#/, "").padEnd(6, "0").slice(0, 6);
  const b = hexB.replace(/^#/, "").padEnd(6, "0").slice(0, 6);
  const t = Math.max(0, Math.min(1, ratioB));
  const mix = (idx: number): string => {
    const va = Number.parseInt(a.slice(idx, idx + 2), 16) || 0;
    const vb = Number.parseInt(b.slice(idx, idx + 2), 16) || 0;
    return Math.round(va + (vb - va) * t)
      .toString(16)
      .padStart(2, "0");
  };
  return `${mix(0)}${mix(2)}${mix(4)}`;
}

function hexToManiaVec3(hex: string): string {
  const h = hex.replace(/^#/, "").padEnd(6, "0").slice(0, 6);
  const r = ((Number.parseInt(h.slice(0, 2), 16) || 0) / 255).toFixed(3);
  const g = ((Number.parseInt(h.slice(2, 4), 16) || 0) / 255).toFixed(3);
  const b = ((Number.parseInt(h.slice(4, 6), 16) || 0) / 255).toFixed(3);
  return `<${r}, ${g}, ${b}>`;
}

export function buildButtonHoverEvents(theme: ResolvedTheme): string {
  const baseVec = hexToManiaVec3(theme.hex.surfaceAlt);
  const hoverVec = hexToManiaVec3(mixHexColors(theme.hex.surfaceAlt, theme.hex.accent, 0.52));
  const baseOp = BRAND_UI.buttonOpacity.toFixed(2);
  return `
    foreach (Event in PendingEvents) {
      if (Event.Control != Null && Event.Control.HasClass("inv_btn")) {
        declare CMlQuad BtnQuad <=> (Event.Control as CMlQuad);
        if (Event.Type == CMlScriptEvent::Type::MouseOver) {
          if (BtnQuad != Null) BtnQuad.Colorize = ${hoverVec};
          AnimMgr.Add(Event.Control, "<quad opacity='0.98' />", 90, CAnimManager::EAnimManagerEasing::QuadOut);
        } else if (Event.Type == CMlScriptEvent::Type::MouseOut) {
          if (BtnQuad != Null) BtnQuad.Colorize = ${baseVec};
          AnimMgr.Add(Event.Control, "<quad opacity='${baseOp}' />", 110, CAnimManager::EAnimManagerEasing::QuadOut);
        }
      }
    }`;
}

export function BrandIcon(props: {
  readonly name: LucideIconName;
  readonly pos: string;
  readonly size: number;
  readonly colorHex: string;
  readonly assetsBaseUrl?: string;
  readonly halign?: "left" | "center" | "right";
  readonly valign?: "top" | "center" | "bottom";
  readonly zIndex?: number;
}): ManiaLinkNode {
  const { name, pos, size, colorHex, assetsBaseUrl, halign = "left", valign = "center", zIndex = 2 } = props;
  if (assetsBaseUrl) {
    return (
      <quad
        pos={pos}
        z-index={zIndex}
        size={`${size} ${size}`}
        halign={halign}
        valign={valign}
        image={`${assetsBaseUrl}/icons/${name}.png`}
        modulatecolor={colorHex}
      />
    );
  }
  const fb = BRAND_UI.fallbackIcons[name];
  return (
    <quad
      pos={pos}
      z-index={zIndex}
      size={`${size} ${size}`}
      halign={halign}
      valign={valign}
      style={fb.style}
      substyle={fb.substyle}
    />
  );
}

export function RoundedCard(props: {
  readonly width: number;
  readonly height: number;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly opacity?: number;
  readonly action?: string;
  readonly glow?: boolean;
  readonly children?: ManiaLinkChild;
}): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl, opacity = BRAND_UI.cardOpacity, action, glow = true, children } = props;
  const r = Math.min(BRAND_UI.panelCornerRadius, width / 3, height / 3);
  const clipInset = Math.min(1.6, r * 0.5);
  const clipW = Math.max(2, width - clipInset * 2);
  const clipH = Math.max(2, height - clipInset * 2);
  const glowSize = BRAND_UI.glowSize;

  const glowLayer =
    glow && assetsBaseUrl ? (
      <frame
        id="inv_glow_clip"
        pos={`${clipInset} ${-clipInset}`}
        size={`${clipW} ${clipH}`}
        z-index={1}
        clip={1}
        clipsizen={`${clipW.toFixed(2)} ${clipH.toFixed(2)}`}
        clipposn={`${(clipW / 2).toFixed(2)} ${(-clipH / 2).toFixed(2)}`}
      >
        <quad
          id="inv_glow"
          pos={`${clipW / 2} ${-clipH / 2}`}
          z-index={1}
          halign="center"
          valign="center"
          size={`${glowSize} ${glowSize}`}
          image={`${assetsBaseUrl}/ui/glow.png`}
          modulatecolor={theme.hex.accent}
          opacity={0}
        />
      </frame>
    ) : null;

  if (!assetsBaseUrl) {
    return (
      <frame>
        <quad
          pos="0 0"
          z-index={0}
          size={`${width} ${height}`}
          style={BRAND_UI.surfaceStyle}
          substyle={BRAND_UI.surfaceSubstyle}
          colorize={theme.hex.surface}
          opacity={opacity}
          action={action}
          scriptevents={action ? 1 : undefined}
        />
        {glowLayer}
        {children}
      </frame>
    );
  }

  const innerW = Math.max(0, width - r * 2);
  const innerH = Math.max(0, height - r * 2);
  const bg = `${theme.hex.surface}${opacityToAlphaHex(opacity)}`;

  return (
    <frame>
      <quad
        pos="0 0"
        z-index={0}
        size={`${r} ${r}`}
        image={`${assetsBaseUrl}/ui/corner-tl.png`}
        modulatecolor={theme.hex.surface}
        opacity={opacity}
      />
      <quad
        pos={`${width - r} 0`}
        z-index={0}
        size={`${r} ${r}`}
        image={`${assetsBaseUrl}/ui/corner-tr.png`}
        modulatecolor={theme.hex.surface}
        opacity={opacity}
      />
      <quad
        pos={`0 ${-(height - r)}`}
        z-index={0}
        size={`${r} ${r}`}
        image={`${assetsBaseUrl}/ui/corner-bl.png`}
        modulatecolor={theme.hex.surface}
        opacity={opacity}
      />
      <quad
        pos={`${width - r} ${-(height - r)}`}
        z-index={0}
        size={`${r} ${r}`}
        image={`${assetsBaseUrl}/ui/corner-br.png`}
        modulatecolor={theme.hex.surface}
        opacity={opacity}
      />
      {innerW > 0 ? <quad pos={`${r} 0`} z-index={0} size={`${innerW} ${r}`} bgcolor={bg} /> : null}
      {innerH > 0 ? (
        <quad
          pos={`0 ${-r}`}
          z-index={0}
          size={`${width} ${innerH}`}
          bgcolor={bg}
          action={action}
          scriptevents={action ? 1 : undefined}
        />
      ) : null}
      {innerW > 0 ? <quad pos={`${r} ${-(height - r)}`} z-index={0} size={`${innerW} ${r}`} bgcolor={bg} /> : null}
      {glowLayer}
      {children}
    </frame>
  );
}

export function RoundedHeader(props: {
  readonly width: number;
  readonly height?: number;
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly titleColorHex?: string;
  readonly icon?: LucideIconName;
  readonly action?: string;
}): ManiaLinkNode {
  const { width, height = 5.8, title, theme, assetsBaseUrl, titleColorHex, icon, action } = props;
  const inset = 1.6;
  const innerW = Math.max(4, width - inset * 2);
  const innerH = Math.max(3.4, height - 0.8);
  const iconSize = Math.min(2.8, innerH - 1.6);
  const textX = icon ? 2.0 + iconSize + 1.4 : 2.2;
  const accentHex = titleColorHex ?? theme.hex.text;

  return (
    <frame pos={`${inset} ${-inset}`} z-index={1}>
      <quad
        class={action ? "inv_btn" : undefined}
        pos="0 0"
        z-index={0}
        size={`${innerW} ${innerH}`}
        style={BRAND_UI.surfaceStyle}
        substyle={BRAND_UI.surfaceSubstyle}
        colorize={action ? theme.hex.surfaceAlt : theme.hex.surface}
        opacity={action ? BRAND_UI.buttonOpacity : BRAND_UI.headerOpacity}
        action={action}
        scriptevents={action ? 1 : undefined}
      />
      {icon ? (
        <BrandIcon
          name={icon}
          pos={`1.8 ${-innerH / 2}`}
          size={iconSize}
          colorHex={accentHex}
          assetsBaseUrl={assetsBaseUrl}
          halign="left"
          valign="center"
          zIndex={3}
        />
      ) : null}
      <label
        pos={`${textX} ${-innerH / 2}`}
        z-index={3}
        size={`${innerW - textX - 1.8} ${innerH - 0.6}`}
        valign="center2"
        style={BRAND_UI.fontStyle}
        text={`$o$n${title}`}
        textsize={BRAND_UI.headerTextSize}
        textcolor={accentHex}
        textemboss={1}
      />
    </frame>
  );
}

export function ActionButton(props: {
  readonly posX: number;
  readonly posY: number;
  readonly width: number;
  readonly height: number;
  readonly label?: string;
  readonly labelColorHex?: string;
  readonly icon?: LucideIconName;
  readonly iconColorHex?: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly action?: string;
  readonly url?: string;
  readonly active?: boolean;
  readonly textSize?: number;
  readonly zIndex?: number;
}): ManiaLinkNode {
  const {
    posX,
    posY,
    width,
    height,
    label,
    labelColorHex,
    icon,
    iconColorHex,
    theme,
    assetsBaseUrl,
    action,
    url,
    active = false,
    textSize = BRAND_UI.buttonTextSize,
    zIndex = 2,
  } = props;
  const iconSize = label ? Math.min(2.8, height - 1.8) : Math.min(3.4, height - 2.0);
  const fgHex = iconColorHex ?? labelColorHex ?? theme.hex.text;

  return (
    <frame pos={`${posX} ${posY}`} z-index={zIndex}>
      <quad
        class={active || (!action && !url) ? "inv_btn_active" : "inv_btn"}
        pos="0 0"
        z-index={0}
        size={`${width} ${height}`}
        style={BRAND_UI.surfaceStyle}
        substyle={BRAND_UI.surfaceSubstyle}
        colorize={active ? mixHexColors(theme.hex.surfaceAlt, theme.hex.accent, 0.38) : theme.hex.surfaceAlt}
        opacity={active ? BRAND_UI.buttonActiveOpacity : BRAND_UI.buttonOpacity}
        action={action}
        url={url}
        scriptevents={action || url ? 1 : undefined}
      />
      {icon && !label ? (
        <BrandIcon
          name={icon}
          pos={`${width / 2} ${-height / 2}`}
          size={iconSize}
          colorHex={fgHex}
          assetsBaseUrl={assetsBaseUrl}
          halign="center"
          valign="center"
          zIndex={3}
        />
      ) : null}
      {icon && label ? (
        <>
          <BrandIcon
            name={icon}
            pos={`2.0 ${-height / 2}`}
            size={iconSize}
            colorHex={fgHex}
            assetsBaseUrl={assetsBaseUrl}
            halign="left"
            valign="center"
            zIndex={3}
          />
          <label
            pos={`${2.0 + iconSize + 1.2 + Math.max(2, width - (2.0 + iconSize + 1.2) - 1.4) / 2} ${-height / 2}`}
            z-index={3}
            size={`${Math.max(4, width - (2.0 + iconSize + 1.2) - 1.6)} ${height - 0.6}`}
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={label}
            textsize={textSize}
            textcolor={labelColorHex ?? theme.hex.text}
            textemboss={1}
          />
        </>
      ) : null}
      {!icon && label ? (
        <label
          pos={`${width / 2} ${-height / 2}`}
          z-index={3}
          size={`${width - 1.5} ${height - 0.6}`}
          halign="center"
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={label}
          textsize={textSize}
          textcolor={labelColorHex ?? theme.hex.text}
          textemboss={1}
        />
      ) : null}
    </frame>
  );
}
