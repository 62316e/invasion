import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { BRAND_UI, MovableFrame } from "../../sdk/index.ts";

export interface BestCheckpointItem {
  readonly index: number;
  readonly formattedTime: string;
  readonly holderName: string;
}

export interface BestCheckpointsWidgetView {
  readonly items: readonly BestCheckpointItem[];
  readonly placement: WidgetPlacement;
}

export interface SplitsWidgetView {
  readonly totalCheckpoints: number;
  readonly lapRace: boolean;
  readonly pbCheckpoints: readonly number[];
  readonly targetCheckpoints: readonly number[];
  readonly targetLabel: string;
  readonly placement: WidgetPlacement;
}

export function renderBestCheckpointsWidget(view: BestCheckpointsWidgetView): ManiaLinkNode {
  const { theme } = view.placement;
  const visible = view.items.slice(0, 12);
  const pillW = 35;
  const pillH = 5;
  const midY = -pillH / 2;
  const stepX = 35;
  const stepY = 5;

  return (
    <MovableFrame placement={view.placement} disableEntrance>
      {visible.length === 0 ? (
        <frame>
          <quad
            pos="0 0"
            z-index={0}
            size={`${pillW} ${pillH}`}
            style={BRAND_UI.surfaceStyle}
            substyle={BRAND_UI.surfaceSubstyle}
            colorize={theme.hex.surface}
            opacity={BRAND_UI.cardOpacity}
          />
          <label
            pos={`${pillW / 2} ${midY}`}
            z-index={1}
            size={`${pillW - 2} 4`}
            halign="center"
            valign="center2"
            style={BRAND_UI.fontStyle}
            text={`${theme.chat.muted}Best Checkpoints`}
            textsize={BRAND_UI.bodyTextSize}
          />
        </frame>
      ) : (
        visible.map((item, idx) => {
          const x = (idx % 6) * stepX;
          const y = -Math.floor(idx / 6) * stepY;
          return (
            <frame pos={`${x} ${y}`} z-index={1}>
              <quad
                pos="0 0"
                z-index={0}
                size={`${pillW} ${pillH}`}
                style={BRAND_UI.surfaceStyle}
                substyle={BRAND_UI.surfaceSubstyle}
                colorize={theme.hex.surface}
                opacity={BRAND_UI.cardOpacity}
              />
              <label
                pos={`4.0 ${midY}`}
                z-index={1}
                size="3 4"
                halign="right"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.muted}${item.index}.`}
                textsize={BRAND_UI.bodyTextSize}
              />
              <label
                pos={`4.5 ${midY}`}
                z-index={1}
                size="9 4"
                halign="left"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.text}${item.formattedTime}`}
                textsize={BRAND_UI.bodyTextSize}
              />
              <label
                pos={`14.0 ${midY}`}
                z-index={1}
                size="20 4"
                halign="left"
                valign="center2"
                style={BRAND_UI.fontStyle}
                text={`${theme.chat.text}${item.holderName}`}
                textsize={BRAND_UI.bodyTextSize}
              />
            </frame>
          );
        })
      )}
    </MovableFrame>
  );
}

function toMsIntArray(values: readonly number[]): string {
  if (values.length === 0) {
    return "Integer[]";
  }
  return `[${values.map((v) => Math.floor(v)).join(", ")}]`;
}

function hexToMsVec3(hex: string): string {
  const clean = hex.replace(/^#/, "").slice(0, 6);
  const r = (Number.parseInt(clean.slice(0, 2), 16) / 255).toFixed(3);
  const g = (Number.parseInt(clean.slice(2, 4), 16) / 255).toFixed(3);
  const b = (Number.parseInt(clean.slice(4, 6), 16) / 255).toFixed(3);
  return `<${r}, ${g}, ${b}>`;
}

function buildSplitsScript(view: SplitsWidgetView): string {
  const { theme } = view.placement;
  const targetArr = toMsIntArray(view.targetCheckpoints);
  const fastVec = hexToMsVec3(theme.hex.splitFaster);
  const slowVec = hexToMsVec3(theme.hex.splitSlower);
  const tieVec = hexToMsVec3(theme.hex.splitEqual);

  return `
#RequireContext CTmMlScriptIngame

Text FormatTmDelta(Integer _Diff) {
  declare Integer AbsDiff = _Diff;
  declare Text Sign = "+";
  if (AbsDiff < 0) {
    AbsDiff = -AbsDiff;
    Sign = "-";
  } else if (AbsDiff == 0) {
    Sign = "";
  }
  declare Integer Mins = AbsDiff / 60000;
  declare Integer Secs = (AbsDiff % 60000) / 1000;
  declare Integer Ms = AbsDiff % 1000;
  declare Text SecStr = "" ^ Secs;
  if (Secs < 10) SecStr = "0" ^ Secs;
  declare Text MsStr = "" ^ Ms;
  if (Ms < 10) MsStr = "00" ^ Ms;
  else if (Ms < 100) MsStr = "0" ^ Ms;
  return Sign ^ Mins ^ ":" ^ SecStr ^ "." ^ MsStr;
}

Text FormatTmTime(Integer _Time) {
  declare Integer Mins = _Time / 60000;
  declare Integer Secs = (_Time % 60000) / 1000;
  declare Integer Ms = _Time % 1000;
  declare Text SecStr = "" ^ Secs;
  if (Secs < 10) SecStr = "0" ^ Secs;
  declare Text MsStr = "" ^ Ms;
  if (Ms < 10) MsStr = "00" ^ Ms;
  else if (Ms < 100) MsStr = "0" ^ Ms;
  return Mins ^ ":" ^ SecStr ^ "." ^ MsStr;
}

main() {
  declare CMlFrame Panel <=> (Page.GetFirstChild("splits_panel") as CMlFrame);
  declare CMlQuad BgQuad <=> (Page.GetFirstChild("splits_bg") as CMlQuad);
  declare CMlLabel MainLabel <=> (Page.GetFirstChild("splits_target") as CMlLabel);
  declare CMlLabel CpLabel <=> (Page.GetFirstChild("splits_cp") as CMlLabel);
  declare Integer TotalCps = ${Math.max(0, view.totalCheckpoints - 1)};
  declare Integer[] TargetCps = ${targetArr};
  declare Integer[] CurRunCps = Integer[];
  declare Integer[] PrevRunCps = Integer[];
  declare Vec3 FastColor = ${fastVec};
  declare Vec3 SlowColor = ${slowVec};
  declare Vec3 TieColor = ${tieVec};
  declare Integer PrevCount = -1;

  while (True) {
    yield;
    declare CTmMlPlayer Active <=> GUIPlayer;
    if (Active == Null) Active <=> InputPlayer;
    if (Active == Null) continue;

    declare Integer Count = Active.CurRace.Checkpoints.count;
    if (Count == PrevCount) continue;
    PrevCount = Count;

    if (Count <= 0) {
      if (CurRunCps.count > 0) {
        PrevRunCps.clear();
        foreach (T in CurRunCps) {
          PrevRunCps.add(T);
        }
        CurRunCps.clear();
      }
      if (Panel != Null) Panel.Hide();
      continue;
    }

    declare Integer Idx = Count - 1;
    declare Integer CurTime = Active.CurRace.Checkpoints[Idx];
    CurRunCps.clear();
    for (I, 0, Idx) {
      if (Active.CurRace.Checkpoints.existskey(I)) {
        CurRunCps.add(Active.CurRace.Checkpoints[I]);
      }
    }

    declare Boolean HasServerTarget = TargetCps.count > Idx && TargetCps[Idx] > 0;
    declare Boolean HasPrevTarget = !HasServerTarget && PrevRunCps.count > Idx && PrevRunCps[Idx] > 0;

    if (Panel != Null) {
      Panel.Show();
    }
    if (CpLabel != Null) {
      if (TotalCps > 0 && Count > TotalCps) {
        CpLabel.Value = "$sFIN";
      } else if (TotalCps > 0) {
        CpLabel.Value = "$sCP " ^ Count ^ "/" ^ TotalCps;
      } else {
        CpLabel.Value = "$sCP " ^ Count;
      }
    }

    if (HasServerTarget || HasPrevTarget) {
      declare Integer RefTime = 0;
      if (HasServerTarget) RefTime = TargetCps[Idx];
      else RefTime = PrevRunCps[Idx];
      declare Integer TDiff = CurTime - RefTime;

      if (BgQuad != Null) {
        if (TDiff < 0) BgQuad.BgColor = FastColor;
        else if (TDiff > 0) BgQuad.BgColor = SlowColor;
        else BgQuad.BgColor = TieColor;
      }

      if (MainLabel != Null) {
        MainLabel.Value = "$s" ^ FormatTmDelta(TDiff);
      }
    } else {
      if (BgQuad != Null) {
        BgQuad.BgColor = TieColor;
      }
      if (MainLabel != Null) {
        MainLabel.Value = "$s" ^ FormatTmTime(CurTime);
      }
    }
  }
}
`;
}

export function renderSplitsWidget(view: SplitsWidgetView): ManiaLinkNode {
  const { width, height, theme } = view.placement;
  const halfH = height / 2;

  return (
    <MovableFrame placement={view.placement} hasCustomScript disableEntrance>
      <frame id="splits_panel" pos={`0 ${-halfH}`} hidden={view.placement.moveMode ? 0 : 1}>
        <quad
          id="splits_bg"
          pos={`0 ${halfH}`}
          z-index={1}
          size={`${width} ${height}`}
          bgcolor={theme.hex.splitFaster}
          opacity={0.5}
        />
        <label
          id="splits_target"
          pos={`${width / 2} 0`}
          z-index={2}
          size={`${width - 2} ${height}`}
          halign="center"
          valign="center2"
          text="$s-0:00.000"
          textcolor={theme.hex.text}
          textsize={3.0}
          textfont="OswaldMono"
        />
        <label
          id="splits_cp"
          pos={`${width / 2} ${-halfH - 0.6}`}
          z-index={2}
          size={`${width} 2.8`}
          halign="center"
          valign="top"
          style={BRAND_UI.fontStyle}
          text={view.totalCheckpoints > 1 ? `$sCP 0/${view.totalCheckpoints - 1}` : "$sCP 0"}
          textcolor={theme.hex.muted}
          textsize={BRAND_UI.smallTextSize}
        />
      </frame>
      {view.placement.moveMode ? null : <script>{buildSplitsScript(view)}</script>}
    </MovableFrame>
  );
}
