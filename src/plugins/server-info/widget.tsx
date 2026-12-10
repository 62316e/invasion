import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { BRAND_UI, BrandIcon, MovableFrame, RoundedCard } from "../../sdk/index.ts";

export interface ServerInfoWidgetView {
  readonly serverName: string;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly spectatorCount: number;
  readonly maxSpectators: number;
  readonly initialClock: string;
  readonly placement: WidgetPlacement;
}

function buildClockScript(posX: number, posY: number, animEpoch: number): string {
  const startX = posX < -40 ? posX - 9 : posX > 40 ? posX + 9 : posX;
  return `
#Include "TextLib" as TL

main() {
  declare CMlFrame Root <=> (Page.GetFirstChild("root") as CMlFrame);
  declare Integer InvHudEpoch_server_info for LocalUser = -1;
  if (Root != Null && InvHudEpoch_server_info != ${animEpoch}) {
    Root.RelativePosition_V3 = <${startX.toFixed(2)}, ${posY.toFixed(2)}>;
    AnimMgr.Add(Root, "<frame pos='${posX.toFixed(2)} ${posY.toFixed(2)}' />", 240, CAnimManager::EAnimManagerEasing::CubicOut);
  }
  InvHudEpoch_server_info = ${animEpoch};
  declare CMlLabel ClockLabel <=> (Page.GetFirstChild("inv_clock") as CMlLabel);
  declare CMlFrame GlowClip <=> (Page.GetFirstChild("inv_glow_clip") as CMlFrame);
  declare CMlQuad Glow <=> (Page.GetFirstChild("inv_glow") as CMlQuad);
  declare Real GlowOp = 0.;
  declare Integer LastTick = 0;
  while (True) {
    yield;
    if (GlowClip != Null && Glow != Null) {
      declare Real W = GlowClip.ClipWindowSize.X;
      declare Real H = GlowClip.ClipWindowSize.Y;
      if (W <= 0.) W = GlowClip.Size.X;
      if (H <= 0.) H = GlowClip.Size.Y;
      declare Real RelX = MouseX - GlowClip.AbsolutePosition_V3.X;
      declare Real RelY = MouseY - GlowClip.AbsolutePosition_V3.Y;
      declare Boolean Inside = W > 0. && H > 0. && RelX >= -2. && RelX <= W + 2. && RelY <= 2. && RelY >= -(H + 2.);
      if (Inside) {
        declare Real TargetX = RelX;
        if (TargetX < 2.) TargetX = 2.;
        if (TargetX > W - 2.) TargetX = W - 2.;
        declare Real TargetY = RelY;
        if (TargetY > -2.) TargetY = -2.;
        if (TargetY < -(H - 2.)) TargetY = -(H - 2.);
        declare Vec2 Cur = Glow.RelativePosition_V3;
        Glow.RelativePosition_V3 = <Cur.X + (TargetX - Cur.X) * 0.25, Cur.Y + (TargetY - Cur.Y) * 0.25>;
        GlowOp += (0.20 - GlowOp) * 0.20;
      } else {
        GlowOp += (0. - GlowOp) * 0.16;
      }
      if (GlowOp < 0.004) GlowOp = 0.;
      Glow.Opacity = GlowOp;
    }
    if (Now - LastTick >= 1000) {
      LastTick = Now;
      if (ClockLabel != Null && TL::Length(CurrentLocalDateText) >= 19) {
        ClockLabel.Value = TL::SubString(CurrentLocalDateText, 11, 8);
      }
    }
  }
}
`;
}

export function renderServerInfoWidget(view: ServerInfoWidgetView): ManiaLinkNode {
  const { posX, posY, width, height, theme, assetsBaseUrl, moveMode, animEpoch = 1 } = view.placement;
  const apiBaseUrl = assetsBaseUrl ? assetsBaseUrl.replace(/\/assets\/?$/, "") : "";

  return (
    <MovableFrame placement={view.placement} hasCustomScript>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        {apiBaseUrl ? <label id="inv_api_url" pos="0 0" size="1 1" hidden={1} text={`inv_api:${apiBaseUrl}`} /> : null}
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
          style={BRAND_UI.fontStyle}
          text={view.serverName}
          textsize={BRAND_UI.headerTextSize}
          textcolor={theme.hex.text}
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
          style={BRAND_UI.fontStyle}
          text={view.initialClock}
          textsize={BRAND_UI.bodyTextSize}
          textcolor={theme.hex.muted}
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
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.text}${view.playerCount}${theme.chat.muted}/${view.maxPlayers}`}
          textsize={BRAND_UI.bodyTextSize}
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
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.text}${view.spectatorCount}${theme.chat.muted}/${view.maxSpectators}`}
          textsize={BRAND_UI.bodyTextSize}
        />
      </RoundedCard>
      {moveMode ? null : <script>{buildClockScript(posX, posY, animEpoch)}</script>}
    </MovableFrame>
  );
}
