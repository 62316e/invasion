import type { ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface ChatLogRow {
  readonly time: string;
  readonly nickname: string;
  readonly text: string;
}

export interface ChatLogWindowView {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly ChatLogRow[];
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}

export function renderChatLogWindow(view: ChatLogWindowView): ManiaLinkNode {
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
          titleColorHex={theme.hex.info}
          icon="users"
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
            size="100 6"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}No chat messages logged yet.`}
            textsize={1.2}
          />
        ) : (
          view.rows.map((row, idx) => {
            const y = -(10.8 + idx * rowPitch);
            return (
              <frame pos={`2.6 ${y}`} z-index={2}>
                <label
                  pos={`1.2 ${midY}`}
                  z-index={1}
                  size="16 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.muted}${row.time}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`18 ${midY}`}
                  z-index={1}
                  size="30 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.text}${row.nickname}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`50 ${midY}`}
                  z-index={1}
                  size="79 4.0"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.text}${row.text}`}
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
