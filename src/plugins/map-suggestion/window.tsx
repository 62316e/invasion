import type { ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface WishWindowRow {
  readonly index: number;
  readonly id: number;
  readonly mxId: number;
  readonly mapName: string;
  readonly author: string;
  readonly requestedBy: string;
  readonly approveAction?: string;
  readonly rejectAction?: string;
}

export interface WishWindowView {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly WishWindowRow[];
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}

export function renderWishesWindow(view: WishWindowView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 136;
  const h = 88;
  const left = -w / 2;
  const top = h / 2;
  const rowH = BRAND_UI.tableRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.mapAccent}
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
        {view.rows.length === 0 ? (
          <label
            pos={`${w / 2} ${-h / 2}`}
            z-index={2}
            size="110 8"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}No pending map wishes. Suggest an MX map with ${theme.chat.accent}/wish <mxId>`}
            textsize={1.2}
          />
        ) : (
          view.rows.map((row, idx) => {
            const y = -(10.8 + idx * rowPitch);
            return (
              <frame pos={`2.6 ${y}`} z-index={2}>
                <label
                  pos={`5.4 ${midY}`}
                  z-index={1}
                  size="5.0 4.0"
                  halign="right"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.muted}${row.index}.`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`7.0 ${midY}`}
                  z-index={1}
                  size="14 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.info}#${row.mxId}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`22 ${midY}`}
                  z-index={1}
                  size="47 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.mapName}
                  textsize={BRAND_UI.bodyTextSize}
                  textcolor={theme.hex.text}
                />
                <label
                  pos={`71 ${midY}`}
                  z-index={1}
                  size="24 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.muted}${row.requestedBy}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                {row.approveAction ? (
                  <ActionButton
                    posX={100}
                    posY={0}
                    width={14}
                    height={rowH}
                    label="ADD"
                    labelColorHex={theme.hex.success}
                    theme={theme}
                    assetsBaseUrl={assetsBaseUrl}
                    action={row.approveAction}
                    textSize={1.0}
                    zIndex={3}
                  />
                ) : null}
                {row.rejectAction ? (
                  <ActionButton
                    posX={115.6}
                    posY={0}
                    width={14}
                    height={rowH}
                    label="DROP"
                    labelColorHex={theme.hex.error}
                    theme={theme}
                    assetsBaseUrl={assetsBaseUrl}
                    action={row.rejectAction}
                    textSize={1.0}
                    zIndex={3}
                  />
                ) : null}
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
