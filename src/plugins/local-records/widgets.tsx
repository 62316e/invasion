import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { BRAND_UI, MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface PersonalBestWidgetView {
  readonly localRank: number | null;
  readonly localTime: string;
  readonly avgTime: string;
  readonly finishes: number;
  readonly dediRank: number | null;
  readonly accentColor: string;
  readonly placement: WidgetPlacement;
}

export function renderPersonalBestWidget(view: PersonalBestWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const titleHex = view.accentColor.slice(0, 6);
  const rankText = view.localRank !== null ? `${theme.chat.muted}${view.localRank}.` : `${theme.chat.muted}-`;
  const dediText =
    view.dediRank !== null
      ? `${theme.chat.recordDedi}Dedi ${view.dediRank}.`
      : `${theme.chat.muted}No Dedi`;

  return (
    <MovableFrame placement={view.placement}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <RoundedHeader
          width={width}
          height={5.4}
          title="PERSONAL BEST"
          titleColorHex={titleHex}
          icon="timer"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <label
          pos="2.6 -9.0"
          z-index={2}
          size={`${width - 5.2} 3.4`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${rankText}  ${theme.chat.text}${view.localTime}  ${dediText}`}
          textsize={BRAND_UI.bodyTextSize}
        />
        <label
          pos="2.6 -13.2"
          z-index={2}
          size={`${width - 5.2} 3.0`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.muted}Finishes: ${theme.chat.text}${view.finishes}`}
          textsize={BRAND_UI.smallTextSize}
        />
      </RoundedCard>
    </MovableFrame>
  );
}
