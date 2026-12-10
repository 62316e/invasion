import type { CommandHelpInfo, ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export type HelpFilterTab = "all" | "player" | "admin";

export interface HelpWindowView {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly CommandHelpInfo[];
  readonly activeTab: HelpFilterTab;
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly tabActionPrefix: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}

export function renderHelpWindow(view: HelpWindowView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 136;
  const h = 94;
  const left = -w / 2;
  const top = h / 2;
  const rowH = 5.2;
  const rowPitch = 5.8;
  const midY = -rowH / 2;

  const tabs: ReadonlyArray<{ readonly id: HelpFilterTab; readonly label: string }> = [
    { id: "all", label: "ALL" },
    { id: "player", label: "PLAYER" },
    { id: "admin", label: "ADMIN" },
  ];

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.accent}
          icon="shield"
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
        <frame pos="2.6 -10.4" z-index={3}>
          {tabs.map((tab, idx) => (
            <ActionButton
              posX={idx * 22}
              posY={0}
              width={20.5}
              height={5.0}
              label={tab.label}
              labelColorHex={view.activeTab === tab.id ? theme.hex.accent : theme.hex.text}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={`${view.tabActionPrefix}${tab.id}`}
              active={view.activeTab === tab.id}
              textSize={0.95}
              zIndex={3}
            />
          ))}
          <label
            pos={`${w - 5.6} -2.5`}
            z-index={2}
            size="64 4.2"
            halign="right"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={`${theme.chat.muted}Tip: type ${theme.chat.accent}/<cmd> help${theme.chat.muted} or ${theme.chat.accent}/help <cmd>`}
            textsize={BRAND_UI.smallTextSize}
          />
        </frame>
        {view.rows.length === 0 ? (
          <label
            pos={`${w / 2} ${-h / 2}`}
            z-index={2}
            size={`${w - 10} 5`}
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={`${theme.chat.muted}No commands in this category.`}
            textsize={BRAND_UI.bodyTextSize}
          />
        ) : (
          view.rows.map((item, idx) => {
            const y = -(17.0 + idx * rowPitch);
            const aliasTag = item.aliases.length > 0 ? ` ${theme.chat.muted}(${item.aliases.slice(0, 2).join(", ")})` : "";
            const usageText = item.usage
              ? `${theme.chat.info}${item.usage}`
              : `${theme.chat.muted}No parameters`;
            return (
              <frame pos={`2.6 ${y}`} z-index={2}>
                <quad
                  pos="0 0"
                  z-index={0}
                  size={`${w - 5.2} ${rowH}`}
                  bgcolor={idx % 2 === 0 ? `${theme.hex.surface}33` : `${theme.hex.surface}14`}
                />
                <label
                  pos={`1.6 ${midY}`}
                  z-index={1}
                  size="28 4.4"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${item.isAdmin ? theme.chat.warning : theme.chat.accent}${item.displayName}${aliasTag}`}
                  textsize={BRAND_UI.smallTextSize}
                />
                <label
                  pos={`30.5 ${midY}`}
                  z-index={1}
                  size="46 4.4"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={usageText}
                  textsize={BRAND_UI.smallTextSize}
                />
                <label
                  pos={`78.0 ${midY}`}
                  z-index={1}
                  size="51 4.4"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={`${theme.chat.text}${item.summary}`}
                  textsize={BRAND_UI.smallTextSize}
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
            size="34 5"
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={`${theme.chat.muted}Page ${view.page} / ${view.totalPages}`}
            textsize={1.1}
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
