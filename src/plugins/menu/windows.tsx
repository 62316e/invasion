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
  readonly isMuted?: boolean;
  readonly specAction?: string;
  readonly muteAction?: string;
  readonly warnAction?: string;
  readonly kickAction?: string;
  readonly banAction?: string;
}

export function renderPlayersWindow(view: {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly rows: readonly PlayersWindowRow[];
  readonly page: number;
  readonly totalPages: number;
  readonly closeAction: string;
  readonly backAction?: string;
  readonly prevAction?: string;
  readonly nextAction?: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 152;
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
                pos={`4.6 ${midY}`}
                z-index={1}
                size="4.4 4.0"
                halign="right"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.muted}${row.index}.`}
                textsize={BRAND_UI.bodyTextSize}
              />
              <label
                pos={`6.2 ${midY}`}
                z-index={1}
                size="35.8 4.0"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.text}${row.nickname}`}
                textsize={BRAND_UI.bodyTextSize}
              />
              <label
                pos={`43 ${midY}`}
                z-index={1}
                size="24 4.0"
                valign="center2"
                text={`${theme.chat.muted}${row.login}`}
                textsize={0.95}
                style={BRAND_UI.fontStyle}
              />
              <label
                pos={`68 ${midY}`}
                z-index={1}
                size="10 4.0"
                valign="center2"
                text={row.isSpectator ? `${theme.chat.info}SPEC` : `${theme.chat.success}PLAY`}
                textsize={0.95}
                style={BRAND_UI.fontStyle}
              />
              {row.specAction ? (
                <ActionButton
                  posX={80}
                  posY={0}
                  width={12.4}
                  height={rowH}
                  label={row.isSpectator ? "PLAY" : "SPEC"}
                  labelColorHex={row.isSpectator ? theme.hex.success : theme.hex.info}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.specAction}
                  textSize={0.9}
                  zIndex={3}
                />
              ) : null}
              {row.muteAction ? (
                <ActionButton
                  posX={93.4}
                  posY={0}
                  width={12.4}
                  height={rowH}
                  label={row.isMuted ? "UNMUTE" : "MUTE"}
                  labelColorHex={row.isMuted ? theme.hex.success : theme.hex.warning}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.muteAction}
                  textSize={0.9}
                  zIndex={3}
                />
              ) : null}
              {row.warnAction ? (
                <ActionButton
                  posX={106.8}
                  posY={0}
                  width={12.4}
                  height={rowH}
                  label="WARN"
                  labelColorHex={theme.hex.recordDedi}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.warnAction}
                  textSize={0.9}
                  zIndex={3}
                />
              ) : null}
              {row.kickAction ? (
                <ActionButton
                  posX={120.2}
                  posY={0}
                  width={12.4}
                  height={rowH}
                  label="KICK"
                  labelColorHex={theme.hex.error}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.kickAction}
                  textSize={0.9}
                  zIndex={3}
                />
              ) : null}
              {row.banAction ? (
                <ActionButton
                  posX={133.6}
                  posY={0}
                  width={12.4}
                  height={rowH}
                  label="BAN"
                  labelColorHex={theme.hex.error}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={row.banAction}
                  textSize={0.9}
                  zIndex={3}
                />
              ) : null}
            </frame>
          );
        })}
        <frame pos={`0 ${-(h - 8.6)}`} z-index={3}>
          {view.backAction ? (
            <ActionButton
              posX={2.8}
              posY={-1.0}
              width={22}
              height={5.8}
              label="ADMIN"
              icon="chevron-left"
              iconColorHex={theme.hex.primary}
              theme={theme}
              assetsBaseUrl={assetsBaseUrl}
              action={view.backAction}
              textSize={1.05}
            />
          ) : view.prevAction ? (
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
  const cols = 2;
  const rowsCount = Math.max(1, Math.ceil(view.buttons.length / cols));
  const w = 112;
  const padX = 4.0;
  const gapX = 3.0;
  const btnW = (w - padX * 2 - gapX) / cols;
  const btnH = 6.8;
  const gapY = 1.8;
  const h = Math.max(66, 15.5 + rowsCount * (btnH + gapY));
  const left = -w / 2;
  const top = h / 2;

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
              textSize={1.05}
              zIndex={3}
            />
          );
        })}
      </RoundedCard>
    </frame>
  );
}

export interface AdminGroupListItem {
  readonly id: number;
  readonly name: string;
  readonly scope: string;
  readonly memberCount: number;
  readonly permissionCount: number;
  readonly openAction: string;
  readonly deleteAction: string;
}

export function renderAdminGroupsWindow(view: {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly groups: readonly AdminGroupListItem[];
  readonly createAction: string;
  readonly backAction: string;
  readonly closeAction: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 132;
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
        <frame pos="3.5 -11.2" z-index={3}>
          <quad
            pos="0 0"
            z-index={0}
            size="78 6.0"
            style={BRAND_UI.surfaceStyle}
            substyle={BRAND_UI.surfaceSubstyle}
            colorize={theme.hex.surfaceAlt}
            opacity={BRAND_UI.buttonActiveOpacity}
          />
          <entry
            pos="2 -3.0"
            z-index={2}
            size="74 4.8"
            valign="center2"
            name="group_name"
            default=""
            textsize={1.2}
            textcolor={theme.hex.text}
          />
          <ActionButton
            posX={80}
            posY={0}
            width={44}
            height={6.0}
            label="+ CREATE GROUP"
            labelColorHex={theme.hex.success}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={view.createAction}
            textSize={1.05}
            zIndex={3}
          />
        </frame>
        {view.groups.length === 0 ? (
          <label
            pos={`${w / 2} -44`}
            z-index={2}
            size="100 5"
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}No admin groups in database yet. Enter a name above to create one.`}
            textsize={1.15}
          />
        ) : (
          view.groups.slice(0, 11).map((group, idx) => {
            const y = -(19.5 + idx * rowPitch);
            return (
              <frame pos={`3.5 ${y}`} z-index={2}>
                <label
                  pos={`1.2 ${midY}`}
                  z-index={1}
                  size="34 4.0"
                  valign="center2"
                  text={`${theme.chat.accent}${group.name}`}
                  textsize={1.15}
                />
                <label
                  pos={`37 ${midY}`}
                  z-index={1}
                  size="22 4.0"
                  valign="center2"
                  text={`${theme.chat.muted}${group.scope}`}
                  textsize={1.0}
                  style={BRAND_UI.fontStyle}
                />
                <label
                  pos={`61 ${midY}`}
                  z-index={1}
                  size="30 4.0"
                  valign="center2"
                  text={`${theme.chat.text}${group.memberCount} members ${theme.chat.muted}| ${group.permissionCount} perms`}
                  textsize={1.0}
                />
                <ActionButton
                  posX={93}
                  posY={0}
                  width={18}
                  height={rowH}
                  label="MANAGE"
                  labelColorHex={theme.hex.primary}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={group.openAction}
                  textSize={0.95}
                  zIndex={3}
                />
                <ActionButton
                  posX={112.4}
                  posY={0}
                  width={12}
                  height={rowH}
                  label="DEL"
                  labelColorHex={theme.hex.error}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                  action={group.deleteAction}
                  textSize={0.95}
                  zIndex={3}
                />
              </frame>
            );
          })
        )}
        <frame pos={`0 ${-(h - 8.6)}`} z-index={3}>
          <ActionButton
            posX={3.5}
            posY={-1.0}
            width={24}
            height={5.8}
            label="BACK"
            icon="chevron-left"
            iconColorHex={theme.hex.text}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={view.backAction}
            textSize={1.05}
          />
        </frame>
      </RoundedCard>
    </frame>
  );
}

export interface AdminGroupPermissionToggle {
  readonly permission: string;
  readonly enabled: boolean;
  readonly toggleAction: string;
}

export function renderAdminGroupDetailWindow(view: {
  readonly groupName: string;
  readonly scope: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly members: readonly { readonly login: string; readonly nickname: string; readonly removeAction: string }[];
  readonly permissions: readonly AdminGroupPermissionToggle[];
  readonly addMemberAction: string;
  readonly backAction: string;
  readonly deleteAction: string;
  readonly closeAction: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 148;
  const h = 92;
  const left = -w / 2;
  const top = h / 2;

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={`Group: ${view.groupName} (${view.scope})`}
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
        <frame pos="3.5 -10.8" z-index={2}>
          <label
            pos="0 -1.5"
            z-index={1}
            size="54 3.5"
            valign="center2"
            text={`MEMBERS (${view.members.length})`}
            textsize={1.1}
            textcolor={theme.hex.accent}
            style={BRAND_UI.fontStyle}
          />
          <quad
            pos="0 -4.2"
            z-index={0}
            size="38 5.4"
            style={BRAND_UI.surfaceStyle}
            substyle={BRAND_UI.surfaceSubstyle}
            colorize={theme.hex.surfaceAlt}
            opacity={BRAND_UI.buttonActiveOpacity}
          />
          <entry
            pos="1.5 -6.9"
            z-index={2}
            size="35 4.4"
            valign="center2"
            name="member_login"
            default=""
            textsize={1.05}
            textcolor={theme.hex.text}
          />
          <ActionButton
            posX={39.4}
            posY={-4.2}
            width={16}
            height={5.4}
            label="+ ADD"
            labelColorHex={theme.hex.success}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={view.addMemberAction}
            textSize={0.95}
            zIndex={3}
          />
          {view.members.slice(0, 12).map((m, idx) => (
            <frame pos={`0 ${-(11.2 + idx * 5.0)}`} z-index={2}>
              <label
                pos="0.8 -2.2"
                z-index={1}
                size="41 4.0"
                valign="center2"
                text={`${theme.chat.text}${m.nickname}$z$s ${theme.chat.muted}(${m.login})`}
                textsize={0.95}
              />
              <ActionButton
                posX={43}
                posY={0}
                width={12.4}
                height={4.2}
                label="REM"
                labelColorHex={theme.hex.error}
                theme={theme}
                assetsBaseUrl={assetsBaseUrl}
                action={m.removeAction}
                textSize={0.85}
                zIndex={3}
              />
            </frame>
          ))}
        </frame>

        <frame pos="63 -10.8" z-index={2}>
          <label
            pos="0 -1.5"
            z-index={1}
            size="80 3.5"
            valign="center2"
            text="PERMISSIONS / ROLES (CLICK TO TOGGLE)"
            textsize={1.1}
            textcolor={theme.hex.recordDedi}
            style={BRAND_UI.fontStyle}
          />
          {view.permissions.map((perm, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const x = col * 41.2;
            const y = -(4.4 + row * 6.0);
            return (
              <ActionButton
                posX={x}
                posY={y}
                width={39.6}
                height={5.2}
                label={`${perm.enabled ? "[ON]" : "[OFF]"} ${perm.permission}`}
                labelColorHex={perm.enabled ? theme.hex.success : theme.hex.muted}
                theme={theme}
                assetsBaseUrl={assetsBaseUrl}
                action={perm.toggleAction}
                textSize={0.9}
                zIndex={3}
              />
            );
          })}
        </frame>

        <frame pos={`0 ${-(h - 8.6)}`} z-index={3}>
          <ActionButton
            posX={3.5}
            posY={-1.0}
            width={24}
            height={5.8}
            label="GROUPS"
            icon="chevron-left"
            iconColorHex={theme.hex.text}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={view.backAction}
            textSize={1.05}
          />
          <ActionButton
            posX={w - 31.5}
            posY={-1.0}
            width={28}
            height={5.8}
            label="DELETE GROUP"
            labelColorHex={theme.hex.error}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={view.deleteAction}
            textSize={1.0}
          />
        </frame>
      </RoundedCard>
    </frame>
  );
}

export interface ModListColumn {
  readonly title: string;
  readonly accentHex: string;
  readonly entries: readonly { readonly login: string; readonly removeAction?: string; readonly removeLabel: string }[];
}

export function renderModListsWindow(view: {
  readonly title: string;
  readonly theme: ResolvedTheme;
  readonly assetsBaseUrl?: string;
  readonly columns: readonly ModListColumn[];
  readonly backAction: string;
  readonly closeAction: string;
}): ManiaLinkNode {
  const { theme, assetsBaseUrl } = view;
  const w = 144;
  const h = 86;
  const left = -w / 2;
  const top = h / 2;
  const colW = (w - 11) / Math.max(1, view.columns.length);

  return (
    <frame pos={`${left} ${top}`} z-index={30}>
      <RoundedCard width={w} height={h} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={BRAND_UI.windowOpacity}>
        <RoundedHeader
          width={w - 8.5}
          height={7.6}
          title={view.title}
          titleColorHex={theme.hex.warning}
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
        {view.columns.map((col, colIdx) => {
          const baseX = 3.5 + colIdx * (colW + 2.0);
          return (
            <frame pos={`${baseX} -11.0`} z-index={2}>
              <label
                pos="0.5 -1.8"
                z-index={1}
                size={`${colW - 1} 3.6`}
                valign="center2"
                text={`${col.title} (${col.entries.length})`}
                textsize={1.1}
                textcolor={col.accentHex}
                style={BRAND_UI.fontStyle}
              />
              {col.entries.length === 0 ? (
                <label
                  pos="0.5 -7.5"
                  z-index={1}
                  size={`${colW - 1} 4`}
                  valign="center2"
                  text={`${theme.chat.muted}Empty`}
                  textsize={1.0}
                />
              ) : (
                col.entries.slice(0, 12).map((item, idx) => (
                  <frame pos={`0 ${-(5.2 + idx * 5.0)}`} z-index={1}>
                    <label
                      pos="0.6 -2.2"
                      z-index={1}
                      size={`${colW - 16} 3.8`}
                      valign="center2"
                      text={`${theme.chat.text}${item.login}`}
                      textsize={0.95}
                      style={BRAND_UI.fontStyle}
                    />
                    {item.removeAction ? (
                      <ActionButton
                        posX={colW - 14.5}
                        posY={0}
                        width={14}
                        height={4.2}
                        label={item.removeLabel}
                        labelColorHex={theme.hex.success}
                        theme={theme}
                        assetsBaseUrl={assetsBaseUrl}
                        action={item.removeAction}
                        textSize={0.8}
                        zIndex={3}
                      />
                    ) : null}
                  </frame>
                ))
              )}
            </frame>
          );
        })}
        <frame pos={`0 ${-(h - 8.6)}`} z-index={3}>
          <ActionButton
            posX={3.5}
            posY={-1.0}
            width={24}
            height={5.8}
            label="BACK"
            icon="chevron-left"
            iconColorHex={theme.hex.text}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
            action={view.backAction}
            textSize={1.05}
          />
        </frame>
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
                style={BRAND_UI.fontStyle}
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
                      pos={`3.8 ${midY}`}
                      z-index={1}
                      size="3.8 3.8"
                      halign="right"
                      valign="center2"
                      style={BRAND_UI.fontStyle}
                      text={`${theme.chat.muted}${row.rank}.`}
                      textsize={BRAND_UI.bodyTextSize}
                    />
                    <label
                      pos={`4.8 ${midY}`}
                      z-index={1}
                      size="12.0 3.8"
                      valign="center2"
                      text={`${theme.chat.text}${row.value}`}
                      textsize={BRAND_UI.bodyTextSize}
                      style={BRAND_UI.fontStyle}
                    />
                    <label
                      pos={`17.4 ${midY}`}
                      z-index={1}
                      size={`${colW - 18.4} 3.8`}
                      valign="center2"
                      style={BRAND_UI.fontStyle}
                      text={`${theme.chat.text}${row.name}`}
                      textsize={BRAND_UI.bodyTextSize}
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
