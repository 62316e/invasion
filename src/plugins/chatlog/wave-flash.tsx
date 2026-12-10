import type { ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { BRAND_UI } from "../../sdk/index.ts";

export interface WaveFlashView {
  readonly glyph: string;
  readonly theme: ResolvedTheme;
  readonly nonce?: number;
}

function buildWaveAnimScript(rootId: string, glyphId: string): string {
  return `
main() {
  declare CMlFrame WaveRoot <=> (Page.GetFirstChild("${rootId}") as CMlFrame);
  declare CMlLabel WaveGlyph <=> (Page.GetFirstChild("${glyphId}") as CMlLabel);
  if (WaveRoot != Null) {
    WaveRoot.RelativeScale = 3.15;
    AnimMgr.Add(WaveRoot, "<frame pos='0 0' scale='3.75' />", 1500, CAnimManager::EAnimManagerEasing::CubicOut);
  }
  sleep(900);
  if (WaveGlyph != Null) {
    AnimMgr.Add(WaveGlyph, "<label opacity='0.' />", 600, CAnimManager::EAnimManagerEasing::QuadIn);
  }
}
`;
}

export function renderWaveFlash(view: WaveFlashView): ManiaLinkNode {
  const suffix = view.nonce ?? 1;
  const rootId = `inv_wave_root_${suffix}`;
  const glyphId = `inv_wave_glyph_${suffix}`;
  return (
    <>
      <frame id={rootId} pos="0 0" z-index={60} scale={3.15}>
        <label
          id={glyphId}
          pos="0 0"
          size="44 22"
          halign="center"
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`$o$s${view.glyph}`}
          textsize={16}
          textcolor={view.theme.hex.text}
          textemboss={1}
          opacity={0.42}
        />
      </frame>
      <script>{buildWaveAnimScript(rootId, glyphId)}</script>
    </>
  );
}
