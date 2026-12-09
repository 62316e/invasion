import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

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
  const rankText = view.localRank !== null ? `#${view.localRank}` : "-";
  const dediText =
    view.dediRank !== null
      ? `${theme.chat.recordDedi}Dedi #${view.dediRank}`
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
          text={`${theme.chat.accent}${rankText}  ${theme.chat.text}${view.localTime}  ${dediText}`}
          textsize={1.1}
          textfont="RajdhaniMono"
        />
        <label
          pos="2.6 -13.2"
          z-index={2}
          size={`${width - 5.2} 3.0`}
          valign="center2"
          text={`${theme.chat.muted}Avg ${theme.chat.text}${view.avgTime}  ${theme.chat.muted}(${view.finishes} fin)`}
          textsize={0.95}
        />
      </RoundedCard>
    </MovableFrame>
  );
}
