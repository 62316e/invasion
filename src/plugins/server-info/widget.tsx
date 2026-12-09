import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { BrandIcon, MovableFrame, RoundedCard } from "../../sdk/index.ts";

export interface ServerInfoWidgetView {
  readonly serverName: string;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly spectatorCount: number;
  readonly maxSpectators: number;
  readonly initialClock: string;
  readonly placement: WidgetPlacement;
}

const CLOCK_SCRIPT = `
#Include "TextLib" as TL

main() {
  declare CMlLabel ClockLabel <=> (Page.GetFirstChild("inv_clock") as CMlLabel);
  declare Integer LastTick = 0;
  while (True) {
    yield;
    if (Now - LastTick >= 1000) {
      LastTick = Now;
      if (ClockLabel != Null && TL::Length(CurrentLocalDateText) >= 19) {
        ClockLabel.Value = TL::SubString(CurrentLocalDateText, 11, 8);
      }
    }
  }
}
`;

export function renderServerInfoWidget(view: ServerInfoWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl, moveMode } = view.placement;

  return (
    <MovableFrame placement={view.placement}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        <BrandIcon
          name="server"
          pos="2.6 -3.4"
          size={2.6}
          colorHex={theme.hex.primary}
          assetsBaseUrl={assetsBaseUrl}
          halign="left"
          valign="center"
          zIndex={2}
        />
        <label
          pos="6.2 -3.4"
          z-index={2}
          size="22 3.4"
          valign="center2"
          text={view.serverName}
          textsize={1.1}
          textcolor={theme.hex.text}
          textfont="RajdhaniMono"
          textemboss={1}
        />
        <BrandIcon
          name="clock"
          pos="29.4 -3.4"
          size={2.3}
          colorHex={theme.hex.muted}
          assetsBaseUrl={assetsBaseUrl}
          halign="left"
          valign="center"
          zIndex={2}
        />
        <label
          id="inv_clock"
          pos="32.8 -3.4"
          z-index={2}
          size="11.2 3.4"
          halign="left"
          valign="center2"
          text={view.initialClock}
          textsize={1.0}
          textcolor={theme.hex.muted}
          textfont="RajdhaniMono"
        />
        <BrandIcon
          name="users"
          pos="2.6 -8.2"
          size={2.4}
          colorHex={theme.hex.accent}
          assetsBaseUrl={assetsBaseUrl}
          halign="left"
          valign="center"
          zIndex={2}
        />
        <label
          pos="6.0 -8.2"
          z-index={2}
          size="21 3.2"
          valign="center2"
          text={`${theme.chat.text}${view.playerCount}${theme.chat.muted}/${view.maxPlayers}`}
          textsize={1.0}
          textfont="RajdhaniMono"
        />
        <BrandIcon
          name="eye"
          pos="29.4 -8.2"
          size={2.3}
          colorHex={theme.hex.info}
          assetsBaseUrl={assetsBaseUrl}
          halign="left"
          valign="center"
          zIndex={2}
        />
        <label
          pos="32.8 -8.2"
          z-index={2}
          size="11.2 3.2"
          halign="left"
          valign="center2"
          text={`${theme.chat.text}${view.spectatorCount}${theme.chat.muted}/${view.maxSpectators}`}
          textsize={1.0}
          textfont="RajdhaniMono"
        />
      </RoundedCard>
      {moveMode ? null : <script>{CLOCK_SCRIPT}</script>}
    </MovableFrame>
  );
}
