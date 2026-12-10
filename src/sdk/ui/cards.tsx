import type {
  ManiaLinkNode,
  PodiumRankingWidgetView,
  RecordsWidgetView,
  RecordsWindowView,
} from "../../contracts/index.ts";
import { MovableFrame } from "./movable-wrapper.tsx";
import { ActionButton, BRAND_UI, RoundedCard, RoundedHeader } from "./primitives.tsx";

export function renderRecordsCard(view: RecordsWidgetView): ManiaLinkNode {
  const { width, theme, assetsBaseUrl } = view.placement;
  const headerH = 6.2;
  const rowH = BRAND_UI.tableRowHeight;
  const selectedRowH = BRAND_UI.tableSelectedRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;
  const selectedOffset = (selectedRowH - rowH) / 2;
  const gapDividerExtra = 1.6;
  let dividerCount = 0;
  for (let i = 1; i < view.rows.length; i++) {
    const prev = view.rows[i - 1];
    const curr = view.rows[i];
    if (prev && curr && curr.rank > prev.rank + 1) {
      dividerCount++;
    }
  }
  const contentHeight =
    view.rows.length === 0 ? 15.5 : headerH + 2.8 + view.rows.length * rowPitch + dividerCount * gapDividerExtra + 2.2;
  const placement = { ...view.placement, height: contentHeight };
  const titleHex = view.accentColor.slice(0, 6);
  const icon = view.widgetId === "dedimania" ? "globe" : "trophy";

  let extraOffset = 0;

  return (
    <MovableFrame placement={placement}>
      <RoundedCard width={width} height={contentHeight} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <RoundedHeader
          width={width}
          height={headerH}
          title={view.title}
          titleColorHex={titleHex}
          icon={icon}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.openWindowAction}
        />
        {view.rows.length === 0 ? (
          <label
            pos={`${width / 2} ${-headerH - 4.8}`}
            z-index={2}
            size={`${width - 4} 4`}
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={`${theme.chat.muted}${view.emptyText ?? "No records yet"}`}
            textsize={BRAND_UI.bodyTextSize}
          />
        ) : (
          view.rows.map((row, idx) => {
            const prev = idx > 0 ? view.rows[idx - 1] : undefined;
            const hasJump = Boolean(prev && row.rank > prev.rank + 1);
            const dividerY = -(headerH + 2.4 + idx * rowPitch + extraOffset + 0.35);
            if (hasJump) {
              extraOffset += gapDividerExtra;
            }
            const y = -(headerH + 2.4 + idx * rowPitch + extraOffset);
            return (
              <>
                {hasJump ? (
                  <quad
                    pos={`2.6 ${dividerY}`}
                    z-index={2}
                    size={`${width - 5.2} 0.25`}
                    bgcolor={`${theme.hex.muted}55`}
                  />
                ) : null}
                <frame pos={`1.8 ${y}`} z-index={2}>
                  {row.isCurrentPlayer || row.rowAction ? (
                    <quad
                      pos={`0 ${selectedOffset}`}
                      z-index={0}
                      size={`${width - 3.6} ${selectedRowH}`}
                      bgcolor={row.isCurrentPlayer ? view.highlightColor : `${theme.hex.surface}00`}
                      bgcolorfocus={row.rowAction ? `${theme.hex.accent}55` : undefined}
                      action={row.rowAction}
                    />
                  ) : null}
                  <label
                    pos={`4.2 ${midY}`}
                    z-index={1}
                    size="4.0 3.8"
                    halign="right"
                    valign="center2"
                    style={BRAND_UI.fontStyle}
                    text={`${theme.chat.muted}${row.rank}.`}
                    textsize={BRAND_UI.bodyTextSize}
                  />
                  <label
                    pos={`5.2 ${midY}`}
                    z-index={1}
                    size="11.4 3.8"
                    valign="center2"
                    style={BRAND_UI.fontStyle}
                    text={`${theme.chat.text}${row.formattedTime}`}
                    textsize={BRAND_UI.bodyTextSize}
                  />
                  <label
                    pos={`17.2 ${midY}`}
                    z-index={1}
                    size={`${width - 21.0} 3.8`}
                    valign="center2"
                    style={BRAND_UI.fontStyle}
                    text={`${theme.chat.text}${row.displayName}`}
                    textsize={BRAND_UI.bodyTextSize}
                  />
                </frame>
              </>
            );
          })
        )}
      </RoundedCard>
    </MovableFrame>
  );
}

export function renderRankingCard(view: PodiumRankingWidgetView): ManiaLinkNode {
  const { width, theme, assetsBaseUrl } = view.placement;
  const headerH = 6.2;
  const rowH = BRAND_UI.tableRowHeight;
  const selectedRowH = BRAND_UI.tableSelectedRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;
  const selectedOffset = (selectedRowH - rowH) / 2;
  const contentHeight = view.rows.length === 0 ? 15.5 : headerH + 2.8 + view.rows.length * rowPitch + 2.2;
  const placement = { ...view.placement, height: contentHeight };
  const titleHex = view.accentColor.slice(0, 6);

  return (
    <MovableFrame placement={placement}>
      <RoundedCard width={width} height={contentHeight} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <RoundedHeader
          width={width}
          height={headerH}
          title={view.title}
          titleColorHex={titleHex}
          icon={view.icon}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        {view.rows.length === 0 ? (
          <label
            pos={`${width / 2} ${-headerH - 4.8}`}
            z-index={2}
            size={`${width - 4} 4`}
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={`${theme.chat.muted}${view.emptyLabel}`}
            textsize={BRAND_UI.bodyTextSize}
          />
        ) : (
          view.rows.map((row, idx) => {
            const y = -(headerH + 2.4 + idx * rowPitch);
            return (
              <frame pos={`1.8 ${y}`} z-index={2}>
                {row.isCurrentPlayer ? (
                  <quad
                    pos={`0 ${selectedOffset}`}
                    z-index={0}
                    size={`${width - 3.6} ${selectedRowH}`}
                    bgcolor={view.highlightColor}
                  />
                ) : null}
                <label
                  pos={`4.2 ${midY}`}
                  z-index={1}
                  size="4.0 3.8"
                  halign="right"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.muted}${row.rank}.`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`5.2 ${midY}`}
                  z-index={1}
                  size="12.0 3.8"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.text}${row.formattedValue}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
                <label
                  pos={`17.8 ${midY}`}
                  z-index={1}
                  size={`${width - 21.6} 3.8`}
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.text}${row.displayName}`}
                  textsize={BRAND_UI.bodyTextSize}
                />
              </frame>
            );
          })
        )}
      </RoundedCard>
    </MovableFrame>
  );
}

export function renderRecordsWindow(view: RecordsWindowView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 112;
  const h = 88;
  const left = -w / 2;
  const top = h / 2;
  const rowH = BRAND_UI.tableRowHeight;
  const selectedRowH = BRAND_UI.tableSelectedRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;
  const selectedOffset = (selectedRowH - rowH) / 2;
  const titleHex = view.headerColor.slice(0, 6);
  const icon = view.title.toLowerCase().includes("dedimania") ? "globe" : "trophy";

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={view.externalUrl ? w - 34.5 : w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={titleHex}
          icon={icon}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        {view.externalUrl ? (
          <ActionButton
            posX={w - 34.2}
            posY={-1.6}
            width={24.8}
            height={6.8}
            label={view.externalUrlLabel ?? "OPEN WEB"}
            labelColorHex={titleHex}
            icon="globe"
            iconColorHex={titleHex}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            url={view.externalUrl}
            textSize={0.9}
            zIndex={4}
          />
        ) : null}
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
          return (
            <frame pos={`2.6 ${y}`} z-index={2}>
              {row.isCurrentPlayer || row.rowAction ? (
                <quad
                  pos={`0 ${selectedOffset}`}
                  z-index={0}
                  size={`${row.ghostAction ? w - 24.4 : w - 5.2} ${selectedRowH}`}
                  bgcolor={row.isCurrentPlayer ? view.highlightColor : `${theme.hex.surface}00`}
                  bgcolorfocus={row.rowAction ? `${theme.hex.accent}55` : undefined}
                  action={row.rowAction}
                />
              ) : null}
              <label
                pos={`6.0 ${midY}`}
                z-index={1}
                size="5.5 4.0"
                halign="right"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.muted}${row.rank}.`}
                textsize={BRAND_UI.bodyTextSize}
              />
              <label
                pos={`7.5 ${midY}`}
                z-index={1}
                size="16 4.0"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.text}${row.formattedTime}`}
                textsize={BRAND_UI.bodyTextSize}
              />
              <label
                pos={`25 ${midY}`}
                z-index={1}
                size={`${row.ghostAction ? 62 : 81} 4.0`}
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.text}${row.displayName}`}
                textsize={BRAND_UI.bodyTextSize}
              />
              {row.ghostAction ? (
                <ActionButton
                  posX={w - 23.0}
                  posY={0}
                  width={17.6}
                  height={rowH}
                  label="REPLAY"
                  labelColorHex={theme.hex.accent}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.ghostAction}
                  textSize={0.9}
                  zIndex={3}
                />
              ) : null}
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
