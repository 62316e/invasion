import type { ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { BRAND_UI } from "../../sdk/index.ts";
import { SPRITE_COLS, SPRITE_FPS, SPRITE_FRAMES, SPRITE_ROWS } from "./sprite.ts";

export interface GifOverlayView {
  readonly sheetUrl: string;
  readonly senderLabel: string;
  readonly queryLabel: string;
  readonly theme: ResolvedTheme;
  readonly nonce: number;
}

const BOX_W = 54;
const BOX_H = 54;
const FRAME_MS = Math.round(1000 / SPRITE_FPS);
const TOTAL_STEPS = SPRITE_FRAMES * 2;

function buildSpriteAnimScript(sheetId: string, rootId: string): string {
  return `
main() {
  declare CMlFrame Root <=> (Page.GetFirstChild("${rootId}") as CMlFrame);
  declare CMlQuad Sheet <=> (Page.GetFirstChild("${sheetId}") as CMlQuad);
  if (Sheet == Null) return;
  declare Integer FrameIdx = 0;
  declare Integer Steps = 0;
  declare Integer LastStep = Now;
  while (Steps < ${TOTAL_STEPS}) {
    yield;
    if (Now - LastStep >= ${FRAME_MS}) {
      LastStep = Now;
      declare Integer Col = FrameIdx % ${SPRITE_COLS};
      declare Integer Row = FrameIdx / ${SPRITE_COLS};
      Sheet.RelativePosition_V3 = <-Col * ${BOX_W.toFixed(1)}, Row * ${BOX_H.toFixed(1)}>;
      FrameIdx = (FrameIdx + 1) % ${SPRITE_FRAMES};
      Steps += 1;
    }
  }
  if (Root != Null) {
    AnimMgr.Add(Sheet, "<quad opacity='0.' />", 260, CAnimManager::EAnimManagerEasing::QuadOut);
    declare Integer FadeStart = Now;
    while (Now - FadeStart < 280) {
      yield;
    }
    Root.Hide();
  }
}
`;
}

export function renderGifOverlay(view: GifOverlayView): ManiaLinkNode {
  const rootId = `inv_gif_root_${view.nonce}`;
  const sheetId = `inv_gif_sheet_${view.nonce}`;
  const caption = view.queryLabel ? `${view.senderLabel} ${view.theme.chat.muted}/gif ${view.queryLabel}` : view.senderLabel;

  return (
    <>
      <frame id={rootId} pos={`${-BOX_W / 2} -20`} z-index={45}>
        <frame
          pos="0 0"
          size={`${BOX_W} ${BOX_H}`}
          clip={1}
          clipsizen={`${BOX_W.toFixed(2)} ${BOX_H.toFixed(2)}`}
          clipposn={`${(BOX_W / 2).toFixed(2)} ${(-BOX_H / 2).toFixed(2)}`}
        >
          <quad
            id={sheetId}
            pos="0 0"
            z-index={1}
            size={`${BOX_W * SPRITE_COLS} ${BOX_H * SPRITE_ROWS}`}
            image={view.sheetUrl}
            opacity={1}
          />
        </frame>
        <label
          pos={`${BOX_W / 2} ${-BOX_H - 1.2}`}
          z-index={2}
          size={`${BOX_W} 3.2`}
          halign="center"
          valign="top"
          style={BRAND_UI.fontStyle}
          text={`$s${caption}`}
          textsize={BRAND_UI.smallTextSize}
          textcolor={view.theme.hex.text}
        />
      </frame>
      <script>{buildSpriteAnimScript(sheetId, rootId)}</script>
    </>
  );
}
