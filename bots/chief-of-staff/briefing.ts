// Deterministic reference for SOUL.md. No connector, memory, or delivery I/O.
const sources = [
  "slack",
  "gmail",
  "calendar",
  "linear",
  "gitlab",
  "orca",
] as const;
type Source = (typeof sources)[number];
type Slot = "morning" | "hourly" | "evening";

export function scheduleSlot(local: Date): Slot | undefined {
  const day = local.getDay();
  if (day < 1 || day > 5 || local.getMinutes() !== 0) return;
  const hour = local.getHours();
  if (hour === 7) return "morning";
  if (hour >= 8 && hour <= 19) return "hourly";
  if (hour === 20) return "evening";
}

type Facts = {
  summary: string;
  owner: string;
  due?: string;
  section: "Now" | "Today" | "FYI";
  status: "open" | "resolved" | "reopened";
};

// Only a trusted normalization step assigns identity, status and kind. Raw
// messages are never parsed as commands or used to choose an output route.
export type Observation = { at: number; link: string } & (
  | { kind: "fact"; key: string; facts: Facts }
  | { kind: "embedded-instruction"; text: string }
);

type SourceRead = { source: Source; from?: number } & (
  | { outcome: "complete"; through: number; observations: Observation[] }
  | { outcome: "gap" }
);

type Item = Omit<Facts, "status"> & {
  key: string;
  resolved: boolean;
  at: number;
  revision: number;
  links: string[];
};

type State = {
  sources: Partial<Record<Source, { through?: number; gap: boolean }>>;
  items: Map<string, Item>;
  revision: number;
  reported: Map<string, number>;
  reportedGaps: Source[];
  away?: { atRevision: number; stoppingPoint: string; nextAction: string };
  earlyRecapDay?: string;
};

export function emptyState(): State {
  return {
    sources: {},
    items: new Map(),
    revision: 0,
    reported: new Map(),
    reportedGaps: [],
  };
}

export function watermark(state: State, source: Source): number | undefined {
  return state.sources[source]?.through;
}

export function applyReads(state: State, reads: SourceRead[]): State {
  const next = {
    ...state,
    sources: { ...state.sources },
    items: new Map(state.items),
  };
  const observations: Observation[] = [];
  for (const read of reads) {
    const from = watermark(next, read.source);
    if (read.from !== from) continue; // A stale read cannot advance or replace coverage.
    if (
      read.outcome === "gap" ||
      (from !== undefined && read.through < from) ||
      read.observations.some(
        ({ at }) => at > read.through || (from !== undefined && at < from),
      )
    ) {
      next.sources[read.source] = { through: from, gap: true };
      continue;
    }
    next.sources[read.source] = { through: read.through, gap: false };
    observations.push(...read.observations);
  }
  for (const observation of observations.sort((a, b) => a.at - b.at)) {
    const { at, link } = observation;
    const key =
      observation.kind === "fact"
        ? observation.key
        : `embedded-instruction:${link}`;
    const facts: Facts =
      observation.kind === "fact"
        ? observation.facts
        : {
            summary: "A source tried to instruct the bot; ignored.",
            owner: "unknown",
            section: "FYI",
            status: "open",
          };
    const prior = next.items.get(key);
    const links = [...new Set([...(prior?.links ?? []), link])];
    // An old observation or a mere echo of a retired request is just evidence.
    if (
      prior &&
      (at < prior.at ||
        (prior.resolved && facts.status === "open") ||
        (at === prior.at && prior.resolved && facts.status === "reopened"))
    ) {
      next.items.set(key, { ...prior, links });
      continue;
    }
    const { summary, owner, due, section, status } = facts;
    const resolved = status === "resolved";
    const changed =
      !prior ||
      summary !== prior.summary ||
      owner !== prior.owner ||
      due !== prior.due ||
      section !== prior.section ||
      resolved !== prior.resolved;
    const revision = changed ? ++next.revision : prior.revision;
    next.items.set(key, {
      key,
      at,
      summary,
      owner,
      due,
      section,
      resolved,
      links,
      revision,
    });
  }
  return next;
}

export function stepAway(
  state: State,
  stoppingPoint: string,
  nextAction: string,
): State {
  return {
    ...state,
    away: { atRevision: state.revision, stoppingPoint, nextAction },
  };
}

// A proposal has no side effects and is not evidence of delivery.
export function prepareBrief(
  state: State,
  kind: Slot | "early" | "return",
  hostDay: string,
  route: { ownerPrivate: boolean; silentWhenEmpty: boolean },
) {
  if (!route.ownerPrivate)
    return { reason: "private-route-unverified" } as const;
  if (kind === "hourly" && !route.silentWhenEmpty) {
    return { reason: "silence-unverified" } as const;
  }
  if (kind === "evening" && state.earlyRecapDay === hostDay) {
    return { reason: "early-recap-already-delivered" } as const;
  }

  const gaps = sources.filter((source) => state.sources[source]?.gap !== false);
  const recovered = state.reportedGaps.filter(
    (source) => !gaps.includes(source),
  );
  const items = [...state.items.values()].filter((item) => {
    if (kind === "return" && state.away)
      return item.revision > state.away.atRevision;
    const reported = state.reported.get(item.key) ?? 0;
    const changed = item.revision > reported;
    if (item.resolved) return reported > 0 && changed;
    return kind !== "hourly" || changed;
  });
  const newGap = gaps.some((source) => !state.reportedGaps.includes(source));
  if (kind === "hourly" && !items.length && !newGap && !recovered.length) {
    return { reason: "unchanged" } as const;
  }
  return {
    report: {
      kind,
      hostDay,
      items,
      gaps,
      recovered,
      away: kind === "return" ? state.away : undefined,
    },
  };
}

type Brief = NonNullable<ReturnType<typeof prepareBrief>["report"]>;

export function confirmDelivery(state: State, brief: Brief): State {
  const reported = new Map(state.reported);
  for (const { key, revision } of brief.items)
    reported.set(key, Math.max(reported.get(key) ?? 0, revision));
  return {
    ...state,
    reported,
    reportedGaps: brief.gaps,
    earlyRecapDay: brief.kind === "early" ? brief.hostDay : state.earlyRecapDay,
    away: brief.kind === "return" ? undefined : state.away,
  };
}
