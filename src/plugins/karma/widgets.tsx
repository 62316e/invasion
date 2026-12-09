import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { ActionButton, MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface KarmaWidgetView {
  readonly positive: number;
  readonly negative: number;
  readonly total: number;
  readonly percentage: number;
  readonly playerVote: 1 | -1 | null;
  readonly upvoteAction: string;
  readonly downvoteAction: string;
  readonly placement: WidgetPlacement;
}

export interface EndMapKarmaWidgetView {
  readonly mapName: string;
  readonly upvoteAction: string;
  readonly downvoteAction: string;
  readonly placement: WidgetPlacement;
}

export function renderKarmaWidget(view: KarmaWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const pad = 2.0;
  const innerW = width - pad * 2;
  const fillWidth = view.total > 0 && view.positive > 0 ? Math.max(0.8, (innerW * view.percentage) / 100) : 0;
  const trackBg = view.total > 0 ? `${theme.hex.error}55` : `${theme.hex.muted}33`;
  const headerColorHex =
    view.total === 0 ? theme.hex.text : view.percentage >= 50 ? theme.hex.success : theme.hex.error;
  const headerTitle =
    view.total === 0 ? "KARMA" : `KARMA ${view.percentage}% (${view.positive}+/${view.negative}-)`;
  const gap = 1.6;
  const btnW = (innerW - gap) / 2;

  return (
    <MovableFrame placement={view.placement}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <RoundedHeader
          width={width}
          height={5.6}
          title={headerTitle}
          titleColorHex={headerColorHex}
          icon="thumbs-up"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <quad
          pos={`${pad} -7.6`}
          z-index={1}
          size={`${innerW} 1.4`}
          bgcolor={trackBg}
        />
        {fillWidth > 0 ? (
          <quad
            pos={`${pad} -7.6`}
            z-index={2}
            size={`${fillWidth} 1.4`}
            bgcolor={`${theme.hex.success}ee`}
          />
        ) : null}
        <ActionButton
          posX={pad}
          posY={-10.0}
          width={btnW}
          height={4.6}
          icon={view.playerVote === 1 ? "thumbs-up-filled" : "thumbs-up"}
          iconColorHex={view.playerVote === -1 ? theme.hex.muted : theme.hex.success}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.playerVote === 1 ? undefined : view.upvoteAction}
          active={view.playerVote === 1}
        />
        <ActionButton
          posX={pad + btnW + gap}
          posY={-10.0}
          width={btnW}
          height={4.6}
          icon={view.playerVote === -1 ? "thumbs-down-filled" : "thumbs-down"}
          iconColorHex={view.playerVote === 1 ? theme.hex.muted : theme.hex.error}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.playerVote === -1 ? undefined : view.downvoteAction}
          active={view.playerVote === -1}
        />
      </RoundedCard>
    </MovableFrame>
  );
}

export function renderEndMapKarmaWidget(view: EndMapKarmaWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const pad = 2.4;
  const gap = 2.0;
  const btnW = (width - pad * 2 - gap) / 2;

  return (
    <MovableFrame placement={view.placement}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <label
          pos={`${width / 2} -3.4`}
          z-index={2}
          size={`${width - 4.8} 3.4`}
          halign="center"
          valign="center2"
          text={`${theme.chat.muted}Rate ${theme.chat.text}${view.mapName}`}
          textsize={1.1}
        />
        <ActionButton
          posX={pad}
          posY={-6.4}
          width={btnW}
          height={5.2}
          label="LIKE"
          labelColorHex={theme.hex.success}
          icon="thumbs-up"
          iconColorHex={theme.hex.success}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.upvoteAction}
          textSize={1.1}
        />
        <ActionButton
          posX={pad + btnW + gap}
          posY={-6.4}
          width={btnW}
          height={5.2}
          label="DISLIKE"
          labelColorHex={theme.hex.error}
          icon="thumbs-down"
          iconColorHex={theme.hex.error}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.downvoteAction}
          textSize={1.1}
        />
      </RoundedCard>
    </MovableFrame>
  );
}
