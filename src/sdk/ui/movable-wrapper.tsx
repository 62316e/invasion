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

export function MovableFrame(props: {
  readonly placement: WidgetPlacement;
  readonly children: ManiaLinkChild;
}): ManiaLinkNode {
  const { placement, children } = props;
  const { posX, posY, zIndex, width, height, moveMode, savePositionAction, theme } = placement;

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
      ) : null}
    </frame>
  );
}

function saveActionOrEmpty(action: string): string {
  return action;
}
