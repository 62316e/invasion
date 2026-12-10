import type { ManiaLinkNode, ResolvedTheme, WidgetPlacement } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, buildButtonHoverEvents, MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface MapInfoWidgetView {
  readonly mapName: string;
  readonly author: string;
  readonly authorTime: string;
  readonly mxWrTime?: string;
  readonly mxPageUrl?: string;
  readonly environment: string;
  readonly accentColor: string;
  readonly openMapsAction: string;
  readonly placement: WidgetPlacement;
}

export interface NextMapWidgetView {
  readonly headerTitle?: string;
  readonly icon?: "map" | "arrow-right";
  readonly mapName: string;
  readonly author: string;
  readonly authorTime: string;
  readonly environment: string;
  readonly isJukeboxed: boolean;
  readonly placement: WidgetPlacement;
}

export type MapsFilterMode = "all" | "norec" | "nodedi" | "finished" | "rated" | "jb";
export type MapsSortColumn = "index" | "name" | "author" | "at" | "karma" | "rank" | "dedi";
export type MapsSortDirection = "asc" | "desc";

export interface MapsWindowRow {
  readonly index: number;
  readonly uid: string;
  readonly name: string;
  readonly author: string;
  readonly authorTime: string;
  readonly karmaText?: string;
  readonly playerRankText?: string;
  readonly dediRankText?: string;
  readonly jukeboxAction: string;
  readonly isQueued: boolean;
}

export interface MapsWindowView {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly MapsWindowRow[];
  readonly page: number;
  readonly totalPages: number;
  readonly filter?: MapsFilterMode;
  readonly sortBy?: MapsSortColumn;
  readonly sortDir?: MapsSortDirection;
  readonly query?: string;
  readonly closeAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}

function buildMapInfoScript(posX: number, posY: number, animEpoch: number, theme: ResolvedTheme): string {
  const startX = posX < -40 ? posX - 9 : posX > 40 ? posX + 9 : posX;
  const mutedCode = theme.chat.muted;
  const textCode = theme.chat.text;
  return `
#RequireContext CTmMlScriptIngame

main() {
  declare CMlFrame Root <=> (Page.GetFirstChild("root") as CMlFrame);
  declare Integer InvHudEpoch_map_info for LocalUser = -1;
  if (Root != Null && InvHudEpoch_map_info != ${animEpoch}) {
    Root.RelativePosition_V3 = <${startX.toFixed(2)}, ${posY.toFixed(2)}>;
    AnimMgr.Add(Root, "<frame pos='${posX.toFixed(2)} ${posY.toFixed(2)}' />", 240, CAnimManager::EAnimManagerEasing::CubicOut);
  }
  InvHudEpoch_map_info = ${animEpoch};
  declare CMlLabel AuthorLabel <=> (Page.GetFirstChild("inv_map_author") as CMlLabel);
  declare CMlFrame GlowClip <=> (Page.GetFirstChild("inv_glow_clip") as CMlFrame);
  declare CMlQuad Glow <=> (Page.GetFirstChild("inv_glow") as CMlQuad);
  declare Real GlowOp = 0.;
  declare Text LastAuthor = "";
  while (True) {
    yield;
    if (AuthorLabel != Null && Map != Null && Map.AuthorNickName != "" && Map.AuthorNickName != LastAuthor) {
      LastAuthor = Map.AuthorNickName;
      AuthorLabel.SetText("${mutedCode}by ${textCode}" ^ Map.AuthorNickName);
    }
    if (GlowClip != Null && Glow != Null) {
      declare Real W = GlowClip.ClipWindowSize.X;
      declare Real H = GlowClip.ClipWindowSize.Y;
      if (W <= 0.) W = GlowClip.Size.X;
      if (H <= 0.) H = GlowClip.Size.Y;
      declare Real RelX = MouseX - GlowClip.AbsolutePosition_V3.X;
      declare Real RelY = MouseY - GlowClip.AbsolutePosition_V3.Y;
      declare Boolean Inside = W > 0. && H > 0. && RelX >= -2. && RelX <= W + 2. && RelY <= 2. && RelY >= -(H + 2.);
      if (Inside) {
        declare Real TargetX = RelX;
        if (TargetX < 2.) TargetX = 2.;
        if (TargetX > W - 2.) TargetX = W - 2.;
        declare Real TargetY = RelY;
        if (TargetY > -2.) TargetY = -2.;
        if (TargetY < -(H - 2.)) TargetY = -(H - 2.);
        declare Vec2 Cur = Glow.RelativePosition_V3;
        Glow.RelativePosition_V3 = <Cur.X + (TargetX - Cur.X) * 0.25, Cur.Y + (TargetY - Cur.Y) * 0.25>;
        GlowOp += (0.20 - GlowOp) * 0.20;
      } else {
        GlowOp += (0. - GlowOp) * 0.16;
      }
      if (GlowOp < 0.004) GlowOp = 0.;
      Glow.Opacity = GlowOp;
    }${buildButtonHoverEvents(theme)}
  }
}
`;
}

export function renderMapInfoWidget(view: MapInfoWidgetView): ManiaLinkNode {
  const { posX, posY, width, height, theme, assetsBaseUrl, moveMode, animEpoch = 1 } = view.placement;
  const titleHex = view.accentColor.slice(0, 6);

  return (
    <MovableFrame placement={view.placement} hasCustomScript>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl} action={view.openMapsAction}>
        <RoundedHeader
          width={width}
          height={5.8}
          title={view.mapName}
          titleColorHex={titleHex}
          icon="map"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.openMapsAction}
        />
        <label
          id="inv_map_author"
          pos="2.6 -9.8"
          z-index={2}
          size={`${width - 5.2} 3.4`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.muted}by ${theme.chat.text}${view.author}`}
          textsize={BRAND_UI.bodyTextSize}
        />
        <label
          pos="2.6 -14.2"
          z-index={2}
          size={`${(width - 5.2) / 2} 3.4`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={
            view.authorTime && view.authorTime !== "-" && view.authorTime !== "--:--.---"
              ? `${theme.chat.success}AT ${theme.chat.text}${view.authorTime}`
              : `${theme.chat.success}AT ${theme.chat.muted}-`
          }
          textsize={BRAND_UI.bodyTextSize}
        />
        {view.mxPageUrl ? (
          <quad
            pos={`${width - 2.0} -12.2`}
            z-index={3}
            size={`${(width - 4.0) / 2} 4.0`}
            halign="right"
            bgcolor={`${theme.hex.surface}00`}
            bgcolorfocus={`${theme.hex.info}55`}
            url={view.mxPageUrl}
          />
        ) : null}
        <label
          pos={`${width - 2.6} -14.2`}
          z-index={4}
          size={`${(width - 5.2) / 2} 3.4`}
          halign="right"
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={
            view.mxWrTime
              ? `${theme.chat.info}MX ${theme.chat.text}${view.mxWrTime}`
              : `${theme.chat.info}MX ${theme.chat.muted}-`
          }
          textsize={BRAND_UI.bodyTextSize}
        />
      </RoundedCard>
      {moveMode ? null : <script>{buildMapInfoScript(posX, posY, animEpoch, theme)}</script>}
    </MovableFrame>
  );
}

export function renderNextMapWidget(view: NextMapWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const headerTitle = view.headerTitle ?? (view.isJukeboxed ? "NEXT MAP (JUKEBOX)" : "NEXT MAP");
  const icon = view.icon ?? "arrow-right";

  return (
    <MovableFrame placement={view.placement}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <RoundedHeader
          width={width}
          height={5.6}
          title={headerTitle}
          titleColorHex={theme.hex.mapAccent}
          icon={icon}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <label
          pos="2.8 -9.2"
          z-index={2}
          size={`${width - 5.6} 3.6`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.text}${view.mapName}$z$s  ${theme.chat.muted}by ${theme.chat.text}${view.author}`}
          textsize={BRAND_UI.bodyTextSize}
        />
        <label
          pos="2.8 -13.0"
          z-index={2}
          size={`${width - 5.6} 3.0`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.success}AT ${theme.chat.text}${view.authorTime}`}
          textsize={BRAND_UI.bodyTextSize}
        />
      </RoundedCard>
    </MovableFrame>
  );
}

export function renderMapsWindow(view: MapsWindowView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 156;
  const h = 94;
  const left = -w / 2;
  const top = h / 2;
  const rowH = BRAND_UI.tableRowHeight;
  const selectedRowH = BRAND_UI.tableSelectedRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;
  const selectedOffset = (selectedRowH - rowH) / 2;
  const accentFocus = `${theme.hex.accent}55`;
  const activeFilter: MapsFilterMode = view.filter ?? "all";
  const activeSort: MapsSortColumn = view.sortBy ?? "index";
  const activeDir: MapsSortDirection = view.sortDir ?? "asc";

  const filters: readonly { id: MapsFilterMode; label: string; width: number }[] = [
    { id: "all", label: "ALL", width: 13 },
    { id: "norec", label: "NO LOCAL", width: 21 },
    { id: "nodedi", label: "NO DEDI", width: 19 },
    { id: "finished", label: "FINISHED", width: 20 },
    { id: "rated", label: "RATED", width: 16 },
    { id: "jb", label: "JUKEBOX", width: 20 },
  ];

  const sortLabel = (col: MapsSortColumn, base: string): string => {
    if (activeSort !== col) {
      return `${theme.chat.muted}${base}`;
    }
    const arrow = activeDir === "asc" ? "^" : "v";
    return `${theme.chat.accent}${base} ${arrow}`;
  };

  let filterX = 2.6;
  const filterButtons = filters.map((item) => {
    const x = filterX;
    filterX += item.width + 1.4;
    return { ...item, x };
  });

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.primary}
          icon="map"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <ActionButton
          posX={w - 8.4}
          posY={-1.6}
          width={6.8}
          height={6.8}
          icon="x"
          iconColorHex={theme.hex.text}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.closeAction}
          zIndex={4}
        />
        <frame pos="0 -10.2" z-index={3}>
          {filterButtons.map((btn) => (
            <ActionButton
              posX={btn.x}
              posY={0}
              width={btn.width}
              height={4.8}
              label={btn.label}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={activeFilter === btn.id ? undefined : `inv:win:maps:filter:${btn.id}`}
              active={activeFilter === btn.id}
              textSize={0.88}
              zIndex={3}
            />
          ))}
          {view.query ? (
            <ActionButton
              posX={w - 28.6}
              posY={0}
              width={26}
              height={4.8}
              label={`X "${view.query.slice(0, 10)}"`}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action="inv:win:maps:clearq"
              textSize={0.85}
              zIndex={3}
            />
          ) : null}
        </frame>
        <frame pos="2.6 -16.2" z-index={2}>
          <quad pos="0 0" z-index={0} size={`${w - 5.2} 4.2`} bgcolor={`${theme.hex.surface}88`} />
          <label
            pos="4.8 -2.1"
            z-index={1}
            size="4.5 3.6"
            halign="right"
            valign="center2"
            text={sortLabel("index", "#")}
            textsize={0.95}
            action="inv:win:maps:sort:index"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="6.4 -2.1"
            z-index={1}
            size="51.8 3.6"
            valign="center2"
            text={sortLabel("name", "MAP")}
            textsize={0.95}
            action="inv:win:maps:sort:name"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="59.5 -2.1"
            z-index={1}
            size="24 3.6"
            valign="center2"
            text={sortLabel("author", "AUTHOR")}
            textsize={0.95}
            action="inv:win:maps:sort:author"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="84.8 -2.1"
            z-index={1}
            size="14.5 3.6"
            valign="center2"
            text={sortLabel("at", "AT")}
            textsize={0.95}
            action="inv:win:maps:sort:at"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="100.5 -2.1"
            z-index={1}
            size="12 3.6"
            valign="center2"
            text={sortLabel("karma", "KARMA")}
            textsize={0.95}
            action="inv:win:maps:sort:karma"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="113.8 -2.1"
            z-index={1}
            size="12 3.6"
            valign="center2"
            text={sortLabel("rank", "LOCAL")}
            textsize={0.95}
            action="inv:win:maps:sort:rank"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="127.0 -2.1"
            z-index={1}
            size="12 3.6"
            valign="center2"
            text={sortLabel("dedi", "DEDI")}
            textsize={0.95}
            action="inv:win:maps:sort:dedi"
            focusareacolor1={`${theme.hex.surface}00`}
            focusareacolor2={accentFocus}
          />
          <label
            pos="149.2 -2.1"
            z-index={1}
            size="7 3.6"
            halign="right"
            valign="center2"
            text={`${theme.chat.muted}JB`}
            textsize={0.95}
          />
        </frame>
        {view.rows.length === 0 ? (
          <label
            pos={`${w / 2} -48`}
            z-index={2}
            size="100 6"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}No maps match this filter.`}
            textsize={1.2}
          />
        ) : (
          view.rows.map((row, idx) => {
            const y = -(21.2 + idx * rowPitch);
            const quadH = row.isQueued ? selectedRowH : rowH;
            const quadY = row.isQueued ? selectedOffset : 0;
            const rowBg = row.isQueued ? `${theme.hex.success}44` : `${theme.hex.surface}00`;
            return (
              <frame pos={`2.6 ${y}`} z-index={2}>
                <quad
                  pos={`0 ${quadY}`}
                  z-index={0}
                  size={`${w - 5.2} ${quadH}`}
                  bgcolor={rowBg}
                  bgcolorfocus={row.isQueued ? undefined : accentFocus}
                  action={row.isQueued ? undefined : row.jukeboxAction}
                />
                <label
                  pos={`4.8 ${midY}`}
                  z-index={1}
                  size="4.5 4.0"
                  halign="right"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.muted}${row.index}.`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`6.4 ${midY}`}
                  z-index={1}
                  size="51.8 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.name}
                  textsize={BRAND_UI.bodyTextSize}
                  textcolor={theme.hex.text}
                />
                <label
                  pos={`59.5 ${midY}`}
                  z-index={1}
                  size="24 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.text}${row.author}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`84.8 ${midY}`}
                  z-index={1}
                  size="14.5 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.success}${row.authorTime}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`100.5 ${midY}`}
                  z-index={1}
                  size="12 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.karmaText ?? `${theme.chat.muted}-`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`113.8 ${midY}`}
                  z-index={1}
                  size="12 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.playerRankText ?? `${theme.chat.muted}-`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`127.0 ${midY}`}
                  z-index={1}
                  size="12 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.dediRankText ?? `${theme.chat.muted}-`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`149.2 ${midY}`}
                  z-index={1}
                  size="7 4.0"
                  halign="right"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.isQueued ? `${theme.chat.success}JB` : `${theme.chat.accent}+`}
                  textsize={BRAND_UI.bodyTextSize}
                />
              </frame>
            );
          })
        )}
        <frame pos={`0 ${-(h - 8.6)}`} z-index={3}>
          {view.prevAction ? (
            <ActionButton
              posX={2.8}
              posY={-1.0}
              width={22}
              height={5.8}
              label="PREV"
              icon="chevron-left"
              iconColorHex={theme.hex.text}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.prevAction}
              textSize={1.1}
            />
          ) : null}
          <label
            pos={`${w / 2} -3.9`}
            z-index={1}
            size="30 5"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}Page ${view.page} / ${view.totalPages}`}
            textsize={1.2}
          />
          {view.nextAction ? (
            <ActionButton
              posX={w - 24.8}
              posY={-1.0}
              width={22}
              height={5.8}
              label="NEXT"
              icon="chevron-right"
              iconColorHex={theme.hex.text}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.nextAction}
              textSize={1.1}
            />
          ) : null}
        </frame>
      </RoundedCard>
    </frame>
  );
}
