import type { ManiaLinkNode, ResolvedTheme, WidgetPlacement } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface MapInfoWidgetView {
  readonly mapName: string;
  readonly author: string;
  readonly authorTime: string;
  readonly mxWrTime?: string;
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

export interface MapsWindowRow {
  readonly index: number;
  readonly uid: string;
  readonly name: string;
  readonly author: string;
  readonly authorTime: string;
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
  readonly closeAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}

export function renderMapInfoWidget(view: MapInfoWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const titleHex = view.accentColor.slice(0, 6);

  return (
    <MovableFrame placement={view.placement}>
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
          pos="2.6 -9.8"
          z-index={2}
          size={`${width - 5.2} 3.4`}
          valign="center2"
          text={`${theme.chat.muted}by ${theme.chat.text}${view.author}`}
          textsize={1.05}
        />
        <label
          pos="2.6 -14.2"
          z-index={2}
          size={`${(width - 5.2) / 2} 3.4`}
          valign="center2"
          text={
            view.authorTime && view.authorTime !== "-" && view.authorTime !== "--:--.---"
              ? `${theme.chat.success}AT ${theme.chat.text}${view.authorTime}`
              : `${theme.chat.success}AT ${theme.chat.muted}-`
          }
          textsize={1.0}
          textfont="RajdhaniMono"
        />
        <label
          pos={`${width - 2.6} -14.2`}
          z-index={2}
          size={`${(width - 5.2) / 2} 3.4`}
          halign="right"
          valign="center2"
          text={
            view.mxWrTime
              ? `${theme.chat.info}MX ${theme.chat.text}${view.mxWrTime}`
              : `${theme.chat.info}MX ${theme.chat.muted}-`
          }
          textsize={1.0}
          textfont="RajdhaniMono"
        />
      </RoundedCard>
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
          text={`${theme.chat.text}${view.mapName}  ${theme.chat.muted}by ${theme.chat.text}${view.author}`}
          textsize={1.15}
        />
        <label
          pos="2.8 -13.0"
          z-index={2}
          size={`${width - 5.6} 3.0`}
          valign="center2"
          text={`${theme.chat.success}AT ${theme.chat.text}${view.authorTime}`}
          textsize={1.0}
          textfont="RajdhaniMono"
        />
      </RoundedCard>
    </MovableFrame>
  );
}

export function renderMapsWindow(view: MapsWindowView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 136;
  const h = 88;
  const left = -w / 2;
  const top = h / 2;
  const rowH = BRAND_UI.tableRowHeight;
  const selectedRowH = BRAND_UI.tableSelectedRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;
  const selectedOffset = (selectedRowH - rowH) / 2;
  const accentFocus = `${theme.hex.accent}55`;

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
        {view.rows.map((row, idx) => {
          const y = -(10.8 + idx * rowPitch);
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
                bgcolorfocus={accentFocus}
                action={row.jukeboxAction}
              />
              <label
                pos={`1.6 ${midY}`}
                z-index={1}
                size="8 4.0"
                valign="center2"
                text={`${theme.chat.accent}${row.index}.`}
                textsize={1.1}
              />
              <label
                pos={`10 ${midY}`}
                z-index={1}
                size="64 4.0"
                valign="center2"
                text={row.name}
                textsize={1.1}
                textcolor={theme.hex.text}
              />
              <label
                pos={`76 ${midY}`}
                z-index={1}
                size="30 4.0"
                valign="center2"
                text={`${theme.chat.muted}${row.author}`}
                textsize={1.05}
              />
              <label
                pos={`108 ${midY}`}
                z-index={1}
                size="16 4.0"
                valign="center2"
                text={`${theme.chat.success}${row.authorTime}`}
                textsize={1.05}
                textfont="RajdhaniMono"
              />
              <label
                pos={`126 ${midY}`}
                z-index={1}
                size="8 4.0"
                halign="right"
                valign="center2"
                text={row.isQueued ? `${theme.chat.success}JB` : `${theme.chat.accent}+`}
                textsize={1.1}
              />
            </frame>
          );
        })}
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
