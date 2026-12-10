import type { ManiaLinkChild, ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";

function buildDragScript(saveAction: string): string {
  return `
main() {
  declare CMlFrame Root <=> (Page.GetFirstChild("root") as CMlFrame);
  declare CMlLabel Coords <=> (Page.GetFirstChild("move_coords") as CMlLabel);
  declare CMlEntry EntryX <=> (Page.GetFirstChild("entry_x") as CMlEntry);
  declare CMlEntry EntryY <=> (Page.GetFirstChild("entry_y") as CMlEntry);
  declare Boolean Hovered = False;
  declare Boolean Dragging = False;
  declare Boolean WasDown = False;
  declare Vec2 Offset = <0., 0.>;
  while (True) {
    yield;
    foreach (Event in PendingEvents) {
      if (Event.Type == CMlScriptEvent::Type::MouseOver && Event.ControlId == "move_handle") {
        Hovered = True;
      } else if (Event.Type == CMlScriptEvent::Type::MouseOut && Event.ControlId == "move_handle") {
        Hovered = False;
      }
    }
    if (!Dragging && Hovered && MouseLeftButton && !WasDown) {
      Dragging = True;
      Offset = <Root.RelativePosition_V3.X - MouseX, Root.RelativePosition_V3.Y - MouseY>;
    }
    if (Dragging) {
      if (MouseLeftButton) {
        declare Real NextX = MouseX + Offset.X;
        declare Real NextY = MouseY + Offset.Y;
        Root.RelativePosition_V3 = <NextX, NextY>;
        if (Coords != Null) {
          Coords.Value = "" ^ NextX ^ " / " ^ NextY;
        }
      } else {
        Dragging = False;
        if (EntryX != Null) {
          EntryX.Value = "" ^ Root.RelativePosition_V3.X;
        }
        if (EntryY != Null) {
          EntryY.Value = "" ^ Root.RelativePosition_V3.Y;
        }
        TriggerPageAction("${saveAction}");
      }
    }
    WasDown = MouseLeftButton;
  }
}
`;
}

function buildHudAnimScript(
  posX: number,
  posY: number,
  animId: string,
  animEpoch: number,
  animateEntrance: boolean
): string {
  const safeId = animId.replace(/[^a-zA-Z0-9_]/g, "_");
  const startX = posX < -40 ? posX - 9 : posX > 40 ? posX + 9 : posX;
  const startY = posX >= -40 && posX <= 40 ? posY + 4 : posY;
  const entranceBlock = animateEntrance
    ? `
  declare CMlFrame Root <=> (Page.GetFirstChild("root") as CMlFrame);
  declare Integer InvHudEpoch_${safeId} for LocalUser = -1;
  if (Root != Null && InvHudEpoch_${safeId} != ${animEpoch}) {
    Root.RelativePosition_V3 = <${startX.toFixed(2)}, ${startY.toFixed(2)}>;
    AnimMgr.Add(Root, "<frame pos='${posX.toFixed(2)} ${posY.toFixed(2)}' />", 240, CAnimManager::EAnimManagerEasing::CubicOut);
  }
  InvHudEpoch_${safeId} = ${animEpoch};`
    : "";

  return `
main() {${entranceBlock}
  declare CMlFrame GlowClip <=> (Page.GetFirstChild("inv_glow_clip") as CMlFrame);
  declare CMlQuad Glow <=> (Page.GetFirstChild("inv_glow") as CMlQuad);
  declare Real GlowOp = 0.;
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
    foreach (Event in PendingEvents) {
      if (Event.Control != Null && Event.Control.HasClass("inv_btn")) {
        if (Event.Type == CMlScriptEvent::Type::MouseOver) {
          AnimMgr.Add(Event.Control, "<quad opacity='0.95' />", 100, CAnimManager::EAnimManagerEasing::QuadOut);
        } else if (Event.Type == CMlScriptEvent::Type::MouseOut) {
          AnimMgr.Add(Event.Control, "<quad opacity='0.56' />", 120, CAnimManager::EAnimManagerEasing::QuadOut);
        }
      }
    }
  }
}
`;
}

export function MovableFrame(props: {
  readonly placement: WidgetPlacement;
  readonly hasCustomScript?: boolean;
  readonly disableEntrance?: boolean;
  readonly children: ManiaLinkChild;
}): ManiaLinkNode {
  const { placement, hasCustomScript = false, disableEntrance = false, children } = props;
  const { posX, posY, zIndex, width, height, moveMode, savePositionAction, theme, animEpoch = 1 } = placement;
  const isScorestable = zIndex === 20;

  return (
    <frame id="root" pos={`${posX} ${posY}`} z-index={zIndex}>
      {children}
      {moveMode ? (
        <>
          <quad
            id="move_handle"
            pos="0 0"
            z-index={40}
            size={`${width} ${height}`}
            bgcolor={`${theme.hex.accent}77`}
            bgcolorfocus={`${theme.hex.accent}ee`}
            scriptevents={1}
          />
          <label
            id="move_coords"
            pos={`${width / 2} ${-height / 2}`}
            z-index={41}
            size={`${width} 5`}
            halign="center"
            valign="center"
            text={`DRAG (${posX}, ${posY})`}
            textsize={1.2}
            textcolor={theme.hex.text}
          />
          <entry id="entry_x" name="pos_x" pos="-500 -500" size="1 1" default={String(posX)} hidden={1} />
          <entry id="entry_y" name="pos_y" pos="-500 -500" size="1 1" default={String(posY)} hidden={1} />
          <script>{buildDragScript(saveActionOrEmpty(savePositionAction))}</script>
        </>
      ) : !hasCustomScript ? (
        <script>{buildHudAnimScript(posX, posY, savePositionAction || "hud", animEpoch, !isScorestable && !disableEntrance)}</script>
      ) : null}
    </frame>
  );
}

function saveActionOrEmpty(action: string): string {
  return action;
}
