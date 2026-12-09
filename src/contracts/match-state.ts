export type MatchPhase = "disconnected" | "race" | "podium";

export type MatchEvent =
  | "server_synced"
  | "begin_map"
  | "begin_match"
  | "end_match"
  | "podium_start"
  | "end_map"
  | "disconnected";

export interface MatchTransition {
  readonly from: MatchPhase;
  readonly to: MatchPhase;
  readonly event: MatchEvent;
  readonly changed: boolean;
}

export interface MatchStateMachine {
  readonly phase: MatchPhase;
  dispatch(event: MatchEvent): MatchTransition;
  isActiveIn(phases: readonly MatchPhase[]): boolean;
  onTransition(listener: (transition: MatchTransition) => void): () => void;
}
