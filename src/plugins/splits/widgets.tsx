import type { ManiaLinkNode, WidgetPlacement } from "../../contracts/index.ts";
import { MovableFrame, RoundedCard } from "../../sdk/index.ts";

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
  const pillW = 34;
  const pillH = 6.0;
  const stepX = 35.5;
  const stepY = 7.4;

  return (
    <MovableFrame placement={view.placement}>
      {visible.length === 0 ? (
        <frame>
          <quad
            pos="0 0"
            z-index={0}
            size={`${pillW} ${pillH}`}
            style="BgsPlayerCard"
            substyle="BgCardSystem"
            colorize={theme.hex.surface}
            opacity={0.62}
          />
          <label
            pos={`${pillW / 2} ${-pillH / 2}`}
            z-index={1}
            size={`${pillW - 2} 4`}
            halign="center"
            valign="center2"
            text={`${theme.chat.muted}Best Checkpoints`}
            textsize={0.95}
            textfont="RajdhaniMono"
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
                style="BgsPlayerCard"
                substyle="BgCardSystem"
                colorize={theme.hex.surface}
                opacity={0.64}
              />
              <label
                pos="1.6 -3.0"
                z-index={1}
                size="4 4"
                valign="center2"
                text={`${theme.chat.accent}${item.index}.`}
                textsize={0.95}
                textfont="RajdhaniMono"
              />
              <label
                pos="5.8 -3.0"
                z-index={1}
                size="10.5 4"
                valign="center2"
                text={`${theme.chat.text}${item.formattedTime}`}
                textsize={0.95}
                textfont="RajdhaniMono"
              />
              <label
                pos="16.8 -3.0"
                z-index={1}
                size="15.8 4"
                valign="center2"
                text={`${theme.chat.text}${item.holderName}`}
                textsize={0.9}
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

function escapeMsString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\r", " ").replaceAll("\n", " ");
}

function buildSplitsScript(view: SplitsWidgetView): string {
  const { theme } = view.placement;
  const totalCp = Math.max(1, view.totalCheckpoints);
  const pbArr = toMsIntArray(view.pbCheckpoints);
  const targetArr = toMsIntArray(view.targetCheckpoints);
  const targetLabel = escapeMsString(view.targetLabel);
  const isLap = view.lapRace ? "True" : "False";

  return `
#RequireContext CTmMlScriptIngame

Text FormatDelta(Integer _Diff) {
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
  declare Text MsStr = "" ^ Ms;
  if (Ms < 10) MsStr = "00" ^ Ms;
  else if (Ms < 100) MsStr = "0" ^ Ms;
  if (Mins > 0) {
    declare Text SecStr = "" ^ Secs;
    if (Secs < 10) SecStr = "0" ^ Secs;
    return Sign ^ Mins ^ ":" ^ SecStr ^ "." ^ MsStr;
  }
  return Sign ^ Secs ^ "." ^ MsStr;
}

Text FormatTime(Integer _Time) {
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
  declare CMlLabel CpLabel <=> (Page.GetFirstChild("splits_cp") as CMlLabel);
  declare CMlLabel PbLabel <=> (Page.GetFirstChild("splits_pb") as CMlLabel);
  declare CMlLabel TargetLabel <=> (Page.GetFirstChild("splits_target") as CMlLabel);
  declare Integer TotalCp = ${totalCp};
  declare Boolean IsLap = ${isLap};
  declare Integer[] PbCps = ${pbArr};
  declare Integer[] TargetCps = ${targetArr};
  declare Text TargetName = "${targetLabel}";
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
      if (Panel != Null) Panel.Hide();
      continue;
    }

    if (Panel != Null) Panel.Show();
    declare Integer CpNum = Count % TotalCp;
    if (CpNum == 0) CpNum = TotalCp;
    declare Integer Idx = Count - 1;
    declare Integer CurTime = Active.CurRace.Checkpoints[Idx];

    if (CpLabel != Null) {
      if (IsLap) {
        CpLabel.Value = "${theme.chat.accent}L" ^ (Active.CurrentNbLaps + 1) ^ " CP " ^ CpNum ^ "/" ^ TotalCp;
      } else {
        CpLabel.Value = "${theme.chat.accent}CP " ^ CpNum ^ "/" ^ TotalCp;
      }
    }

    if (PbLabel != Null) {
      if (PbCps.count > Idx && PbCps[Idx] > 0) {
        declare Integer Diff = CurTime - PbCps[Idx];
        declare Text Color = "${theme.chat.error}";
        if (Diff < 0) Color = "${theme.chat.primary}";
        else if (Diff == 0) Color = "${theme.chat.success}";
        PbLabel.Value = "${theme.chat.muted}PB " ^ Color ^ FormatDelta(Diff);
      } else {
        PbLabel.Value = "${theme.chat.text}" ^ FormatTime(CurTime);
      }
    }

    if (TargetLabel != Null) {
      if (TargetCps.count > Idx && TargetCps[Idx] > 0 && TargetName != "") {
        declare Integer TDiff = CurTime - TargetCps[Idx];
        declare Text TColor = "${theme.chat.error}";
        if (TDiff < 0) TColor = "${theme.chat.success}";
        else if (TDiff == 0) TColor = "${theme.chat.recordDedi}";
        TargetLabel.Value = "${theme.chat.recordDedi}" ^ TargetName ^ " " ^ TColor ^ FormatDelta(TDiff);
      } else {
        TargetLabel.Value = "";
      }
    }

    if (Count == TotalCp) {
      if (PbCps.count < TotalCp || PbCps[TotalCp - 1] <= 0 || CurTime < PbCps[TotalCp - 1]) {
        PbCps.clear();
        for (I, 0, TotalCp - 1) {
          if (Active.CurRace.Checkpoints.existskey(I)) {
            PbCps.add(Active.CurRace.Checkpoints[I]);
          }
        }
      }
    }
  }
}
`;
}

export function renderSplitsWidget(view: SplitsWidgetView): ManiaLinkNode {
  const { width, height, theme, assetsBaseUrl } = view.placement;
  const midY = -height / 2;

  return (
    <MovableFrame placement={view.placement}>
      <frame id="splits_panel" hidden={view.placement.moveMode ? 0 : 1}>
        <RoundedCard width={width} height={height} theme={theme} assetsBaseUrl={assetsBaseUrl} opacity={0.58}>
          <label
            id="splits_cp"
            pos={`3 ${midY}`}
            z-index={2}
            size="17 5"
            valign="center2"
            text={`${theme.chat.accent}CP 0/0`}
            textsize={1.5}
            textfont="RajdhaniMono"
            textemboss={1}
          />
          <label
            id="splits_pb"
            pos={`22 ${midY}`}
            z-index={2}
            size="27 5.5"
            valign="center2"
            text={`${theme.chat.primary}-0.000`}
            textsize={2.1}
            textfont="RajdhaniMono"
            textemboss={1}
          />
          <label
            id="splits_target"
            pos={`50 ${midY}`}
            z-index={2}
            size="28 5"
            valign="center2"
            text=""
            textsize={1.6}
            textfont="RajdhaniMono"
            textemboss={1}
          />
        </RoundedCard>
      </frame>
      {view.placement.moveMode ? null : <script>{buildSplitsScript(view)}</script>}
    </MovableFrame>
  );
}
