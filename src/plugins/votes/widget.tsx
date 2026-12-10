import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface ActiveVoteWidgetView {
  readonly kind: "skip" | "restart" | "extend" | "custom";
  readonly label: string;
  readonly startedByName: string;
  readonly yesCount: number;
  readonly noCount: number;
  readonly requiredYes: number;
  readonly eligibleVoters: number;
  readonly remainingSec: number;
  readonly playerChoice: "yes" | "no" | null;
  readonly canManage: boolean;
  readonly yesAction: string;
  readonly noAction: string;
  readonly passAction: string;
  readonly cancelAction: string;
  readonly placement: WidgetPlacement;
}

function buildVoteScript(
  remainingSec: number,
  yesAction: string,
  noAction: string,
  playerChoice: "yes" | "no" | null
): string {
  const sec = Math.max(0, Math.floor(remainingSec));
  const f1Line = playerChoice === "yes" ? "" : `TriggerPageAction("${yesAction}");`;
  const f2Line = playerChoice === "no" ? "" : `TriggerPageAction("${noAction}");`;
  return `
#RequireContext CTmMlScriptIngame

main() {
  declare CMlLabel TimerLabel <=> (Page.GetFirstChild("vote_timer") as CMlLabel);
  declare Integer StartMs = Now;
  declare Integer DurationMs = ${sec * 1000};
  declare Integer LastSec = -1;

  while (True) {
    yield;
    foreach (Event in PendingEvents) {
      if (Event.Type == CMlScriptEvent::Type::KeyPress) {
        if (Event.KeyName == "F1") {
          ${f1Line}
        } else if (Event.KeyName == "F2") {
          ${f2Line}
        }
      }
    }
    if (TimerLabel != Null) {
      declare Integer LeftMs = DurationMs - (Now - StartMs);
      if (LeftMs < 0) LeftMs = 0;
      declare Integer LeftSec = (LeftMs + 999) / 1000;
      if (LeftSec != LastSec) {
        LastSec = LeftSec;
        TimerLabel.Value = LeftSec ^ "s";
      }
    }
  }
}
`;
}

export function renderActiveVoteWidget(view: ActiveVoteWidgetView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view.placement;
  const width = Math.max(88, view.placement.width);
  const height = Math.max(27.5, view.placement.height);
  const placement = { ...view.placement, width, height };
  const pad = 2.6;
  const innerW = width - pad * 2;
  const headerHex =
    view.kind === "skip"
      ? theme.hex.voteSkip
      : view.kind === "restart"
        ? theme.hex.voteRes
        : view.kind === "extend"
          ? theme.hex.info
          : theme.hex.warning;

  const totalVotes = Math.max(1, view.eligibleVoters);
  const yesRatio = Math.min(1, view.yesCount / totalVotes);
  const noRatio = Math.min(1 - yesRatio, view.noCount / totalVotes);
  const yesBarW = view.yesCount > 0 ? Math.max(1.2, innerW * yesRatio) : 0;
  const noBarW = view.noCount > 0 ? Math.max(1.2, innerW * noRatio) : 0;

  const gap = 2.0;
  const adminW = view.canManage ? 15.5 : 0;
  const voteBtnArea = view.canManage ? innerW - adminW * 2 - gap * 2 : innerW;
  const voteBtnW = (voteBtnArea - gap) / 2;
  const btnY = -20.2;
  const btnH = 5.2;

  return (
    <MovableFrame placement={placement} hasCustomScript>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl} glow={false}>
        <RoundedHeader
          width={width}
          height={6.2}
          title={`VOTE: ${view.label}`}
          titleColorHex={headerHex}
          icon="award"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <label
          pos={`${pad} -10.2`}
          z-index={2}
          size={`${innerW - 14} 3.6`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.muted}Called by ${theme.chat.text}${view.startedByName}$z$s`}
          textsize={BRAND_UI.smallTextSize}
        />
        <label
          id="vote_timer"
          pos={`${width - pad} -10.2`}
          z-index={2}
          size="12 3.6"
          halign="right"
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${view.remainingSec}s`}
          textcolor={theme.hex.accent}
          textsize={BRAND_UI.bodyTextSize}
          textemboss={1}
        />
        <label
          pos={`${pad} -13.8`}
          z-index={2}
          size={`${innerW} 3.6`}
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.success}${view.yesCount} YES  ${theme.chat.muted}/  ${theme.chat.error}${view.noCount} NO  ${theme.chat.muted}(need ${view.requiredYes})`}
          textsize={BRAND_UI.smallTextSize}
        />
        <quad
          pos={`${pad} -16.6`}
          z-index={1}
          size={`${innerW} 1.8`}
          bgcolor={`${theme.hex.muted}33`}
        />
        {yesBarW > 0 ? (
          <quad
            pos={`${pad} -16.6`}
            z-index={2}
            size={`${yesBarW} 1.8`}
            bgcolor={`${theme.hex.success}ee`}
          />
        ) : null}
        {noBarW > 0 ? (
          <quad
            pos={`${pad + innerW - noBarW} -16.6`}
            z-index={2}
            size={`${noBarW} 1.8`}
            bgcolor={`${theme.hex.error}ee`}
          />
        ) : null}
        <ActionButton
          posX={pad}
          posY={btnY}
          width={voteBtnW}
          height={btnH}
          label="YES (F1)"
          labelColorHex={view.playerChoice === "no" ? theme.hex.muted : theme.hex.success}
          icon={view.playerChoice === "yes" ? "thumbs-up-filled" : "thumbs-up"}
          iconColorHex={view.playerChoice === "no" ? theme.hex.muted : theme.hex.success}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.playerChoice === "yes" ? undefined : view.yesAction}
          active={view.playerChoice === "yes"}
          textSize={0.95}
        />
        <ActionButton
          posX={pad + voteBtnW + gap}
          posY={btnY}
          width={voteBtnW}
          height={btnH}
          label="NO (F2)"
          labelColorHex={view.playerChoice === "yes" ? theme.hex.muted : theme.hex.error}
          icon={view.playerChoice === "no" ? "thumbs-down-filled" : "thumbs-down"}
          iconColorHex={view.playerChoice === "yes" ? theme.hex.muted : theme.hex.error}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.playerChoice === "no" ? undefined : view.noAction}
          active={view.playerChoice === "no"}
          textSize={0.95}
        />
        {view.canManage ? (
          <>
            <ActionButton
              posX={pad + voteBtnArea + gap}
              posY={btnY}
              width={adminW}
              height={btnH}
              label="PASS"
              labelColorHex={theme.hex.success}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.passAction}
              textSize={0.95}
            />
            <ActionButton
              posX={pad + voteBtnArea + gap * 2 + adminW}
              posY={btnY}
              width={adminW}
              height={btnH}
              label="STOP"
              labelColorHex={theme.hex.error}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.cancelAction}
              textSize={0.95}
            />
          </>
        ) : null}
      </RoundedCard>
      {view.placement.moveMode ? null : (
        <script>{buildVoteScript(view.remainingSec, view.yesAction, view.noAction, view.playerChoice)}</script>
      )}
    </MovableFrame>
  );
}
