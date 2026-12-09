import type { ActiveVote, VoteCastResult, VoteManager, VoteResolution } from "../../sdk/index.ts";

interface MutableVote {
  readonly id: string;
  readonly serverId: string;
  readonly kind: ActiveVote["kind"];
  readonly label: string;
  readonly startedBy: string;
  readonly ratio: number;
  readonly startedAt: number;
  readonly expiresAt: number;
  readonly yes: Set<string>;
  readonly no: Set<string>;
}

function snapshot(vote: MutableVote): ActiveVote {
  return {
    id: vote.id,
    serverId: vote.serverId,
    kind: vote.kind,
    label: vote.label,
    startedBy: vote.startedBy,
    ratio: vote.ratio,
    startedAt: vote.startedAt,
    expiresAt: vote.expiresAt,
    yesLogins: [...vote.yes],
    noLogins: [...vote.no],
  };
}

function evaluateVote(vote: MutableVote, eligibleVoters: number): VoteResolution | undefined {
  const total = Math.max(1, eligibleVoters);
  const requiredYes = Math.max(1, Math.ceil(total * vote.ratio));
  if (vote.yes.size >= requiredYes) {
    return "passed";
  }
  const remaining = Math.max(0, total - vote.yes.size - vote.no.size);
  if (vote.yes.size + remaining < requiredYes) {
    return "failed";
  }
  return undefined;
}

export function createVoteManager(): VoteManager {
  const activeByServer = new Map<string, MutableVote>();
  let seq = 1;

  return {
    startVote(input) {
      const now = input.now ?? Date.now();
      const existing = activeByServer.get(input.serverId);
      if (existing && existing.expiresAt > now) {
        return {
          started: false,
          reason: "A vote is already in progress",
          vote: snapshot(existing),
        };
      }

      const ratio = input.ratio ?? 0.55;
      const durationMs = input.durationMs ?? 30000;
      const vote: MutableVote = {
        id: `vote_${seq++}`,
        serverId: input.serverId,
        kind: input.kind,
        label: input.label,
        startedBy: input.startedBy,
        ratio,
        startedAt: now,
        expiresAt: now + durationMs,
        yes: new Set([input.startedBy]),
        no: new Set(),
      };

      const resolution = evaluateVote(vote, input.eligibleVoters);
      if (resolution) {
        activeByServer.delete(input.serverId);
        return {
          started: true,
          vote: snapshot(vote),
          resolution,
        };
      }

      activeByServer.set(input.serverId, vote);
      return {
        started: true,
        vote: snapshot(vote),
      };
    },

    castVote(serverId, login, choice, eligibleVoters, now = Date.now()): VoteCastResult {
      const vote = activeByServer.get(serverId);
      if (!vote) {
        return { accepted: false, reason: "No active vote", vote: null };
      }
      if (vote.expiresAt <= now) {
        activeByServer.delete(serverId);
        return { accepted: false, reason: "Vote expired", vote: snapshot(vote), resolution: "expired" };
      }

      if (choice === "yes") {
        vote.no.delete(login);
        vote.yes.add(login);
      } else {
        vote.yes.delete(login);
        vote.no.add(login);
      }

      const resolution = evaluateVote(vote, eligibleVoters);
      const snap = snapshot(vote);
      if (resolution) {
        activeByServer.delete(serverId);
      }
      return { accepted: true, vote: snap, resolution };
    },

    cancelVote(serverId): ActiveVote | null {
      const vote = activeByServer.get(serverId);
      if (!vote) {
        return null;
      }
      activeByServer.delete(serverId);
      return snapshot(vote);
    },

    passVote(serverId): ActiveVote | null {
      const vote = activeByServer.get(serverId);
      if (!vote) {
        return null;
      }
      activeByServer.delete(serverId);
      return snapshot(vote);
    },

    getActiveVote(serverId): ActiveVote | null {
      const vote = activeByServer.get(serverId);
      return vote ? snapshot(vote) : null;
    },

    expireIfNeeded(serverId, now = Date.now()): ActiveVote | null {
      const vote = activeByServer.get(serverId);
      if (!vote || vote.expiresAt > now) {
        return null;
      }
      activeByServer.delete(serverId);
      return snapshot(vote);
    },
  };
}
