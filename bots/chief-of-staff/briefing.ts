// Deterministic reference for SOUL.md. No connector, memory, or delivery I/O.
export const sources = [
  "slack",
  "gmail",
  "calendar",
  "linear",
  "gitlab",
  "orca",
] as const;
export type Source = (typeof sources)[number];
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
  kind: Observation["kind"];
  resolved: boolean;
  at: number;
  revision: number;
  links: string[];
};

type StoppingPoint = { stoppingPoint: string; nextAction: string };

type State = {
  sources: Partial<
    Record<
      Source,
      { through?: number; status: "covered" | "gap" | "recovered" }
    >
  >;
  items: Map<string, Item>;
  revision: number;
  reported: Map<string, number>;
  reportedGaps: Source[];
  away?: { atRevision: number; context: StoppingPoint; recovered: Set<Source> };
  earlyRecapDay?: string;
};

type BriefKind = Slot | "early" | "return";

type Refusal = {
  reason:
    | "private-route-unverified"
    | "silence-unverified"
    | "early-recap-already-delivered"
    | "unchanged";
};

type Brief = {
  kind: BriefKind;
  hostDay: string;
  items: Item[];
  gaps: Source[];
  recovered: Source[];
  away?: StoppingPoint;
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
    away: state.away && {
      ...state.away,
      recovered: new Set(state.away.recovered),
    },
  };
  const observations: Observation[] = [];
  const missing = new Set(sources);
  function markGap(source: Source) {
    next.sources[source] = { through: watermark(next, source), status: "gap" };
    next.away?.recovered.delete(source);
  }
  for (const read of reads) {
    const from = watermark(next, read.source);
    if (read.outcome === "complete" && read.from !== from) continue;
    missing.delete(read.source);
    if (
      read.outcome === "gap" ||
      (from !== undefined && read.through < from) ||
      read.observations.some(
        ({ at }) => at > read.through || (from !== undefined && at < from),
      )
    ) {
      markGap(read.source);
      continue;
    }
    const prior = next.sources[read.source]?.status;
    if (prior === "gap") next.away?.recovered.add(read.source);
    next.sources[read.source] = {
      through: read.through,
      status:
        prior === "gap" || prior === "recovered" ? "recovered" : "covered",
    };
    observations.push(...read.observations);
  }
  for (const source of missing) markGap(source);
  for (const observation of observations.sort((a, b) => a.at - b.at)) {
    const { at, kind, link } = observation;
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
      resolved !== prior.resolved ||
      // A new source revision of the same warning, not another read of it.
      (kind === "embedded-instruction" && at > prior.at);
    const revision = changed ? ++next.revision : prior.revision;
    next.items.set(key, {
      key,
      kind,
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
    away: {
      atRevision: state.revision,
      context: { stoppingPoint, nextAction },
      recovered: new Set(),
    },
  };
}

function selectItems(state: State, kind: BriefKind): Item[] {
  const unreported = (item: Item) =>
    item.revision > (state.reported.get(item.key) ?? 0);
  const hourly = (item: Item) =>
    unreported(item) && (!item.resolved || state.reported.has(item.key));
  const comprehensive = (item: Item) => !item.resolved || hourly(item);
  const away = state.away;
  const select = {
    morning: comprehensive,
    hourly,
    evening: comprehensive,
    early: comprehensive,
    return: away
      ? (item: Item) => item.revision > away.atRevision
      : comprehensive,
  }[kind];
  return [...state.items.values()].filter(
    (item) =>
      (item.kind !== "embedded-instruction" || unreported(item)) &&
      select(item),
  );
}

// A proposal has no side effects and is not evidence of delivery.
export function prepareBrief(
  state: State,
  kind: BriefKind,
  hostDay: string,
  route: { ownerPrivate: boolean; silentWhenEmpty: boolean },
): Refusal | { report: Brief } {
  if (!route.ownerPrivate) return { reason: "private-route-unverified" };
  if (kind === "hourly" && !route.silentWhenEmpty) {
    return { reason: "silence-unverified" };
  }
  if (kind === "evening" && state.earlyRecapDay === hostDay) {
    return { reason: "early-recap-already-delivered" };
  }

  const away = kind === "return" ? state.away : undefined;
  const gaps = sources.filter(
    (source) => (state.sources[source]?.status ?? "gap") === "gap",
  );
  const recovered = sources.filter(
    (source) =>
      state.sources[source]?.status === "recovered" &&
      (away?.recovered.has(source) || state.reportedGaps.includes(source)),
  );
  const items = selectItems(state, kind);
  const newGap = gaps.some((source) => !state.reportedGaps.includes(source));
  if (kind === "hourly" && !items.length && !newGap && !recovered.length) {
    return { reason: "unchanged" };
  }
  return {
    report: { kind, hostDay, items, gaps, recovered, away: away?.context },
  };
}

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
