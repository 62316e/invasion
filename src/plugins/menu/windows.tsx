import type { ManiaLinkNode, ResolvedTheme, WidgetPlacement } from "../../contracts/index.ts";
import { ActionButton, BRAND_UI, type LucideIconName, MovableFrame, RoundedCard, RoundedHeader } from "../../sdk/index.ts";

export interface MenuBarItem {
  readonly icon: LucideIconName;
  readonly colorHex: string;
  readonly action: string;
}

export function renderMenuBarWidget(view: {
  readonly items: readonly MenuBarItem[];
  readonly placement: WidgetPlacement;
}): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const padX = 1.8;
  const padY = 0.8;
  const gap = 1.2;
  const count = Math.max(1, view.items.length);
  const btnW = (width - padX * 2 - gap * (count - 1)) / count;
  const btnH = height - padY * 2;

  return (
    <MovableFrame placement={view.placement}>
      <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl}>
        {view.items.map((item, idx) => (
          <ActionButton
            posX={padX + idx * (btnW + gap)}
            posY={-padY}
            width={btnW}
            height={btnH}
            icon={item.icon}
            iconColorHex={item.colorHex}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={item.action}
            zIndex={2}
          />
        ))}
      </RoundedCard>
    </MovableFrame>
  );
}

export interface PlayersWindowRow {
  readonly index: number;
  readonly login: string;
  readonly nickname: string;
  readonly isSpectator: boolean;
  readonly specAction?: string;
  readonly muteAction?: string;
  readonly kickAction?: string;
}

export function renderPlayersWindow(view: {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly PlayersWindowRow[];
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 136;
  const h = 88;
  const left = -w / 2;
  const top = h / 2;
  const rowH = BRAND_UI.tableRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.accent}
          icon="users"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <ActionButton
          posX={w - 8.4}
          posY={-1.6}
          width={6.8}
          height={6.8}
          icon="x"
          iconColorHex={theme.hex.text}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.closeAction}
          zIndex={4}
        />
        {view.rows.map((row, idx) => {
          const y = -(10.8 + idx * rowPitch);
          return (
            <frame pos={`2.6 ${y}`} z-index={2}>
              <label
                pos={`1.6 ${midY}`}
                z-index={1}
                size="8 4.0"
                valign="center2"
                text={`${theme.chat.accent}${row.index}.`}
                textsize={1.1}
              />
              <label
                pos={`10 ${midY}`}
                z-index={1}
                size="38 4.0"
                valign="center2"
                text={`$fff${row.nickname}`}
                textsize={1.1}
              />
              <label
                pos={`50 ${midY}`}
                z-index={1}
                size="26 4.0"
                valign="center2"
                text={`${theme.chat.muted}${row.login}`}
                textsize={1.0}
                textfont="RajdhaniMono"
              />
              <label
                pos={`78 ${midY}`}
                z-index={1}
                size="12 4.0"
                valign="center2"
                text={row.isSpectator ? `${theme.chat.info}SPEC` : `${theme.chat.success}PLAY`}
                textsize={1.0}
                textfont="RajdhaniMono"
              />
              {row.specAction ? (
                <ActionButton
                  posX={92}
                  posY={0}
                  width={12}
                  height={rowH}
                  label="SPEC"
                  labelColorHex={theme.hex.info}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.specAction}
                  textSize={0.95}
                  zIndex={3}
                />
              ) : null}
              {row.muteAction ? (
                <ActionButton
                  posX={105.2}
                  posY={0}
                  width={12}
                  height={rowH}
                  label="MUTE"
                  labelColorHex={theme.hex.warning}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.muteAction}
                  textSize={0.95}
                  zIndex={3}
                />
              ) : null}
              {row.kickAction ? (
                <ActionButton
                  posX={118.4}
                  posY={0}
                  width={12}
                  height={rowH}
                  label="KICK"
                  labelColorHex={theme.hex.error}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.kickAction}
                  textSize={0.95}
                  zIndex={3}
                />
              ) : null}
            </frame>
          );
        })}
        <frame pos={`0 ${-(h - 8.6)}`} z-index={3}>
          {view.prevAction ? (
            <ActionButton
              posX={2.8}
              posY={-1.0}
              width={22}
              height={5.8}
              label="PREV"
              icon="chevron-left"
              iconColorHex={theme.hex.text}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.prevAction}
              textSize={1.1}
            />
          ) : null}
          <label
            pos={`${w / 2} -3.9`}
            z-index={1}
            size="30 5"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}Page ${view.page} / ${view.totalPages}`}
            textsize={1.2}
          />
          {view.nextAction ? (
            <ActionButton
              posX={w - 24.8}
              posY={-1.0}
              width={22}
              height={5.8}
              label="NEXT"
              icon="chevron-right"
              iconColorHex={theme.hex.text}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.nextAction}
              textSize={1.1}
            />
          ) : null}
        </frame>
      </RoundedCard>
    </frame>
  );
}

export interface AdminPanelButton {
  readonly label: string;
  readonly colorHex: string;
  readonly action: string;
}

export function renderAdminPanelWindow(view: {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly buttons: readonly AdminPanelButton[];
  readonly closeAction: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 104;
  const h = 68;
  const left = -w / 2;
  const top = h / 2;
  const cols = 2;
  const padX = 4.0;
  const gapX = 3.0;
  const btnW = (w - padX * 2 - gapX) / cols;
  const btnH = 7.2;
  const gapY = 2.0;

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.primary}
          icon="shield"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <ActionButton
          posX={w - 8.4}
          posY={-1.6}
          width={6.8}
          height={6.8}
          icon="x"
          iconColorHex={theme.hex.text}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.closeAction}
          zIndex={4}
        />
        {view.buttons.map((btn, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = padX + col * (btnW + gapX);
          const y = -(11.5 + row * (btnH + gapY));
          return (
            <ActionButton
              posX={x}
              posY={y}
              width={btnW}
              height={btnH}
              label={btn.label}
              labelColorHex={btn.colorHex}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={btn.action}
              textSize={1.1}
              zIndex={3}
            />
          );
        })}
      </RoundedCard>
    </frame>
  );
}

export interface StatsColumn {
  readonly title: string;
  readonly accentHex: string;
  readonly rows: readonly { readonly rank: number; readonly name: string; readonly value: string }[];
}

export function renderStatsWindow(view: {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly columns: readonly StatsColumn[];
  readonly closeAction: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 136;
  const h = 84;
  const left = -w / 2;
  const top = h / 2;
  const colW = (w - 10) / Math.max(1, view.columns.length);
  const rowH = BRAND_UI.tableRowHeight;
  const rowPitch = rowH + BRAND_UI.tableRowGap;
  const midY = -rowH / 2;

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.primary}
          icon="award"
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
        <ActionButton
          posX={w - 8.4}
          posY={-1.6}
          width={6.8}
          height={6.8}
          icon="x"
          iconColorHex={theme.hex.text}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
          action={view.closeAction}
          zIndex={4}
        />
        {view.columns.map((col, colIdx) => {
          const baseX = 3.5 + colIdx * (colW + 1.5);
          return (
            <frame pos={`${baseX} -11.0`} z-index={2}>
              <label
                pos="1 -1.8"
                z-index={1}
                size={`${colW - 2} 3.6`}
                valign="center2"
                text={col.title}
                textsize={1.15}
                textcolor={col.accentHex}
                textfont="RajdhaniMono"
                textemboss={1}
              />
              {col.rows.length === 0 ? (
                <label
                  pos="1 -8"
                  z-index={1}
                  size={`${colW - 2} 4`}
                  valign="center2"
                  text={`${theme.chat.muted}No data yet`}
                  textsize={1.0}
                />
              ) : (
                col.rows.slice(0, 12).map((row, idx) => (
                  <frame pos={`0 ${-(5.2 + idx * rowPitch)}`} z-index={1}>
                    <label
                      pos={`0.6 ${midY}`}
                      z-index={1}
                      size="5.0 3.8"
                      valign="center2"
                      text={`${theme.chat.accent}${row.rank}.`}
                      textsize={1.0}
                    />
                    <label
                      pos={`5.8 ${midY}`}
                      z-index={1}
                      size="12.5 3.8"
                      valign="center2"
                      text={`${theme.chat.text}${row.value}`}
                      textsize={0.95}
                      textfont="RajdhaniMono"
                    />
                    <label
                      pos={`18.8 ${midY}`}
                      z-index={1}
                      size={`${colW - 20} 3.8`}
                      valign="center2"
                      text={`${theme.chat.text}${row.name}`}
                      textsize={1.0}
                    />
                  </frame>
                ))
              )}
            </frame>
          );
        })}
      </RoundedCard>
    </frame>
  );
}
