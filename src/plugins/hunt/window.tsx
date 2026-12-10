import type { ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface HuntWindowRow {
  readonly index: number;
  readonly uid: string;
  readonly name: string;
  readonly author: string;
  readonly authorTime: string;
  readonly isQueued: boolean;
  readonly inPool: boolean;
  readonly jukeboxAction: string;
  readonly removeAction: string;
}

export interface HuntWindowView {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly HuntWindowRow[];
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly addCurrentAction?: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}

export function renderHuntWindow(view: HuntWindowView): ManiaLinkNode {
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
          titleColorHex={theme.hex.accent}
          icon="timer"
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
            text={`${theme.chat.muted}Your hunt list is empty. Use ${theme.chat.accent}/hunt add ${theme.chat.muted}or click ADD CURRENT below.`}
            textsize={1.2}
          />
        ) : (
          view.rows.map((row, idx) => {
            const y = -(10.8 + idx * rowPitch);
            const quadH = row.isQueued ? selectedRowH : rowH;
            const quadY = row.isQueued ? selectedOffset : 0;
            const rowBg = row.isQueued ? `${theme.hex.success}44` : `${theme.hex.surface}00`;
            return (
              <frame pos={`2.6 ${y}`} z-index={2}>
                <quad
                  pos={`0 ${quadY}`}
                  z-index={0}
                  size={`${w - 13.0} ${quadH}`}
                  bgcolor={rowBg}
                  bgcolorfocus={row.inPool && !row.isQueued ? accentFocus : undefined}
                  action={row.inPool && !row.isQueued ? row.jukeboxAction : undefined}
                />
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
                  size="61 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={row.name}
                  textsize={BRAND_UI.bodyTextSize}
                  textcolor={row.inPool ? theme.hex.text : theme.hex.muted}
                />
                <label
                  pos={`70 ${midY}`}
                  z-index={1}
                  size="28 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.muted}${row.author}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`100 ${midY}`}
                  z-index={1}
                  size="14 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.success}${row.authorTime}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`121 ${midY}`}
                  z-index={1}
                  size="7 4.0"
                  halign="right"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={
                    !row.inPool
                      ? `${theme.chat.muted}—`
                      : row.isQueued
                        ? `${theme.chat.success}JB`
                        : `${theme.chat.accent}+`
                  }
                  textsize={BRAND_UI.bodyTextSize}
                />
                <ActionButton
                  posX={w - 11.4}
                  posY={0}
                  width={6.0}
                  height={rowH}
                  icon="x"
                  iconColorHex={theme.hex.error}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.removeAction}
                  zIndex={3}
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
          {view.addCurrentAction ? (
            <ActionButton
              posX={28}
              posY={-1.0}
              width={28}
              height={5.8}
              label="ADD CURRENT"
              labelColorHex={theme.hex.success}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.addCurrentAction}
              textSize={1.05}
            />
          ) : null}
          <label
            pos={`${w / 2 + 12} -3.9`}
            z-index={1}
            size="30 5"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}Page ${view.page} / ${view.totalPages}`}
            textsize={1.15}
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
