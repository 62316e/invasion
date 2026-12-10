import type { ManiaLinkNode, ResolvedTheme } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface GifPickerTile {
  readonly index: number;
  readonly title: string;
  readonly previewUrl: string;
  readonly selectAction: string;
}

export interface GifPickerWindowView {
  readonly query: string;
  readonly page: number;
  readonly hasNext: boolean;
  readonly muted: boolean;
  readonly tiles: readonly GifPickerTile[];
  readonly statusMessage?: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly searchAction: string;
  readonly trendingAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
  readonly toggleMuteAction: string;
  readonly closeAction: string;
}

export function renderGifPickerWindow(view: GifPickerWindowView): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const width = 148;
  const height = 98;
  const posX = -width / 2;
  const posY = height / 2 + 2;
  const cols = 3;
  const tileW = 44;
  const tileH = 29;
  const gapX = 3.5;
  const gapY = 4.5;
  const startX = 4.5;
  const startY = -17.5;

  return (
    <frame pos={`${posX} ${posY}`} z-index={50}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={width - 8}
          height={6.8}
          title={view.query ? `GIF Picker — "${view.query}"` : "GIF Picker — Trending"}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          titleColorHex={theme.hex.accent}
          icon="eye"
        />
        <ActionButton
          posX={width - 7.6}
          posY={-1.6}
          width={6}
          height={6}
          icon="x"
          iconColorHex={theme.hex.error}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.closeAction}
          zIndex={5}
        />

        <quad
          pos="4.5 -9.5"
          z-index={1}
          size="82 5.4"
          style={BRAND_UI.surfaceStyle}
          substyle={BRAND_UI.surfaceSubstyle}
          colorize={theme.hex.surfaceAlt}
          opacity={0.78}
        />
        <entry
          id="gif_query"
          name="gif_query"
          pos="6.2 -12.2"
          z-index={3}
          size="78.5 4.4"
          valign="center2"
          default={view.query}
          textsize={BRAND_UI.bodyTextSize}
          textcolor={theme.hex.text}
        />
        <ActionButton
          posX={88}
          posY={-9.5}
          width={18}
          height={5.4}
          label="SEARCH"
          labelColorHex={theme.hex.accent}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.searchAction}
        />
        <ActionButton
          posX={107.5}
          posY={-9.5}
          width={18}
          height={5.4}
          label="TREND"
          labelColorHex={theme.hex.info}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.trendingAction}
        />
        <ActionButton
          posX={127}
          posY={-9.5}
          width={16.5}
          height={5.4}
          label={view.muted ? "MUTED" : "SHOWN"}
          labelColorHex={view.muted ? theme.hex.warning : theme.hex.success}
          active={view.muted}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.toggleMuteAction}
        />

        {view.tiles.length === 0 ? (
          <label
            pos={`${width / 2} -48`}
            z-index={2}
            size={`${width - 12} 6`}
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={view.statusMessage ?? `${theme.chat.muted}No GIFs found. Try another search.`}
            textsize={BRAND_UI.headerTextSize}
            textcolor={theme.hex.muted}
          />
        ) : (
          view.tiles.slice(0, 6).map((tile, idx) => {
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            const x = startX + col * (tileW + gapX);
            const y = startY - row * (tileH + gapY);
            return (
              <frame pos={`${x} ${y}`} z-index={2}>
                <quad
                  pos="0 0"
                  z-index={0}
                  size={`${tileW} ${tileH}`}
                  bgcolor={`${theme.hex.surface}cc`}
                />
                <quad
                  pos={`${tileW / 2} ${-tileH / 2}`}
                  z-index={1}
                  halign="center"
                  valign="center"
                  size={`${tileW} ${tileH}`}
                  keepratio="Fit"
                  image={tile.previewUrl}
                />
                <quad
                  pos="0 0"
                  z-index={2}
                  size={`${tileW} ${tileH}`}
                  bgcolor={`${theme.hex.surface}00`}
                  bgcolorfocus={`${theme.hex.accent}55`}
                  action={tile.selectAction}
                  scriptevents={1}
                />
                <quad
                  pos={`0 ${-tileH + 4.4}`}
                  z-index={3}
                  size={`${tileW} 4.4`}
                  bgcolor={`${theme.hex.surface}aa`}
                />
                <label
                  pos={`1.2 ${-tileH + 2.2}`}
                  z-index={4}
                  size={`${tileW - 2.4} 3.6`}
                  halign="left"
                  valign="center2"
                  style={BRAND_UI.fontStyle}
                  text={tile.title}
                  textsize={BRAND_UI.smallTextSize}
                  textcolor={theme.hex.text}
                />
              </frame>
            );
          })
        )}

        <ActionButton
          posX={4.5}
          posY={-(height - 7.8)}
          width={18}
          height={5.4}
          icon="chevron-left"
          label="PREV"
          labelColorHex={view.prevAction ? theme.hex.text : theme.hex.muted}
          iconColorHex={view.prevAction ? theme.hex.accent : theme.hex.muted}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.prevAction}
        />
        <label
          pos={`${width / 2} ${-(height - 5.1)}`}
          z-index={2}
          size="70 4"
          halign="center"
          valign="center2"
          style={BRAND_UI.fontStyle}
          text={`${theme.chat.muted}Page ${view.page}  |  Click any GIF to play on screen`}
          textsize={BRAND_UI.smallTextSize}
          textcolor={theme.hex.muted}
        />
        <ActionButton
          posX={width - 22.5}
          posY={-(height - 7.8)}
          width={18}
          height={5.4}
          label="NEXT"
          icon="chevron-right"
          labelColorHex={view.nextAction ? theme.hex.text : theme.hex.muted}
          iconColorHex={view.nextAction ? theme.hex.accent : theme.hex.muted}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.nextAction}
        />
      </RoundedCard>
    </frame>
  );
}
