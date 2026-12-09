import type { MatchEvent, MatchPhase, MatchStateMachine, MatchTransition } from "../../contracts/index.ts";

const TRANSITION_TABLE: Readonly<Record<MatchPhase, Readonly<Partial<Record<MatchEvent, MatchPhase>>>>> = {
  disconnected: {
    server_synced: "race",
    begin_map: "race",
    begin_match: "race",
  },
  race: {
    end_match: "podium",
    podium_start: "podium",
    end_map: "podium",
    disconnected: "disconnected",
  },
  podium: {
    begin_map: "race",
    begin_match: "race",
    server_synced: "race",
    disconnected: "disconnected",
  },
};

export function createMatchStateMachine(initial: MatchPhase = "disconnected"): MatchStateMachine {
  let current: MatchPhase = initial;
  const listeners = new Set<(transition: MatchTransition) => void>();

  return {
    get phase(): MatchPhase {
      return current;
    },

    dispatch(event: MatchEvent): MatchTransition {
      const next = TRANSITION_TABLE[current][event] ?? current;
      const transition: MatchTransition = {
        from: current,
        to: next,
        event,
        changed: next !== current,
      };
      if (transition.changed) {
        current = next;
        for (const listener of listeners) {
          listener(transition);
        }
      }
      return transition;
    },

    isActiveIn(phases: readonly MatchPhase[]): boolean {
      return phases.includes(current);
    },

    onTransition(listener: (transition: MatchTransition) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
