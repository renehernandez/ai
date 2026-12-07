import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

export type Phase = "planning" | "implementation";
// Worker roles the runner launches; it never launches the orchestrator, so it needs no orchestrator route.
export type Role =
  | "implementer"
  | "review-correctness"
  | "review-quality"
  | "review-architecture"
  | "review-simplification"
  | "review-contract"
  | AuthorRole
  | PlannerRole;
export type PlannerRole = "consult-primary" | "consult-secondary";
export type AuthorRole = "author-default" | "author-deep";
export type RiskFlag = "migration" | "cross-component-contract" | "rehearsal";
export type Lens = { id: string; objective: string; [key: string]: unknown };
export type Route = { provider: string; model: string; thinking: string };
export type Outcome = {
  status: "passed" | "finding" | "blocked";
  evidence: string;
  findings: { id: string; evidence: string }[];
};
// An implementer's parsed final envelope; branch and head equal the worktree when the tick recorded it.
export type ImplementerReport = {
  branch: string;
  head: string;
  commits: string[];
  verification: string[];
  deviations: string[];
  risks: string[];
  uncommitted: string[];
};
// A consult planner's parsed advice envelope.
export type Advice = {
  summary: string;
  recommendation: string;
  options: string[];
  risks: string[];
  questions: string[];
  draft?: string;
};
// A plan author's parsed envelope; the runner hashes the plan file when a tick records it.
export type PlanReport = {
  path: string;
  sha256: string;
  summary: string;
  openQuestions: string[];
};
// One plan-author assignment; every plan and revision gets a fresh one.
export type Authoring = {
  fingerprint: string;
  brief: Snapshot;
  role: AuthorRole;
  riskFlags: RiskFlag[];
  // Why this author: the person asked, a risk flag selected deep, or the default.
  reason: "requested" | "risk-flags" | "default";
  session: Review;
};
export type Consult = {
  fingerprint: string;
  brief: Snapshot;
  planners: PlannerRole[];
  sessions: Partial<Record<PlannerRole, Review>>;
};
export type LaunchInspection = {
  cwd: string;
  argv: string[];
  status: string | null;
  turn: number;
};
export type WorktreeState = {
  branch: string;
  head: string;
  uncommitted: string[];
};
export type ConflictEvidence = {
  reports: string[];
  tree: WorktreeState;
  roster: string[];
};
export type Review = {
  status:
    | "reserved"
    | "running"
    | "complete"
    | "degraded"
    | "failed"
    // The send command failed or timed out; herdr-core may still have typed the assignment.
    | "ambiguous"
    // Delivery evidence established that the assignment never reached the session.
    | "undelivered"
    // A superseded attempt received its assignment after its replacement was reserved.
    | "conflict"
    | "superseded";
  // The herdr-core terminal address, such as `t7`.
  agentId?: string;
  // Unique among live terminals; carries the workflow prefix so concurrent workflows never collide.
  name?: string;
  // The worker's Pi session JSONL in the scratch folder; replies and receipt are read from it.
  session?: string;
  launchStatus?: "identity-recorded" | "verified" | "released" | "blocked";
  inspection?: LaunchInspection;
  assignment?: Snapshot;
  // Leads the assignment prompt, so the session JSONL proves receipt.
  assignmentDigest?: string;
  // The terminal turn after inert startup; a later turn proves the assignment started.
  startupTurn?: number;
  hcVersion?: string;
  sentAt?: string;
  sendOutput?: string;
  releasedAt?: string;
  outcomes?: Record<string, Outcome>;
  report?: ImplementerReport;
  advice?: Advice;
  plan?: PlanReport;
  error?: string;
  // Implementer worktree at the original reservation; a relaunch requires it unchanged.
  baseline?: WorktreeState;
  authorizationSource?: string;
  // Earlier attempts in this worker slot, oldest first.
  attempts?: Review[];
  adoptable?: Pick<ImplementerReport, "branch" | "head"> & { agentId: string };
  // Conflict evidence is one observation of the roster, worktree and matching report addresses.
  conflict?: ConflictEvidence;
  // Legacy evidence is removed on conflict updates so rollback reobserves the attempts.
  conflictReports?: string[];
};
export type StandingOrderChange = {
  id: string;
  op: "add" | "amend" | "retire";
  constraint?: string;
  roundLimit?: 4 | 5;
  authorizationSource: string;
};
export type Step =
  | { result: "unchanged"; inFlight: string[] }
  | {
      result: "changed";
      next: {
        action: string;
        detail: string;
        input?: NonNullable<Review["adoptable"]> & { worker: string };
      };
      consulting?: string[];
    }
  | { result: "awaiting-user"; gate: string; consulting?: string[] }
  | { result: "finished" };
export type Snapshot = { path: string; sha256: string };
export type Watcher = {
  generation: number;
  terminal: string;
  parent: string;
  startedAt: string;
};
export type Decision = {
  id: string;
  action: "fix" | "dismiss" | "question";
  reason: string;
  severity?: "critical" | "noncritical";
  scope?: "in" | "out";
};
export type FallbackAssessment = {
  role: Extract<Role, `review-${string}`>;
  outcomes: Record<string, Outcome>;
};
export type Waiver = {
  phase: Phase | "hosted";
  target: string;
  requestedAction: string;
  failedGates: string[];
  reason: string;
};
export type GatePolicy = "required" | "not-required" | "none" | "unknown";
export type DeliveryPolicy = {
  provider: "github" | "gitlab";
  repository: string;
  ci: GatePolicy;
  reviewer: Exclude<GatePolicy, "none">;
  reviewerKind?: "genie" | "nitro";
  source: string;
  sourceFingerprint: string;
};
export type Receipt = {
  artifactUrl: string;
  head: string;
  targetBase?: string;
  reviewer?: "genie" | "nitro";
  ready: true;
  evidence: string;
};
export const probeStatuses = [
  "waiting",
  "completed",
  "awaiting-user",
  "failed",
] as const;
const hostedStatuses = [...probeStatuses, "timed-out"] as const;
export type Hosted = Omit<Receipt, "ready"> & {
  ready: boolean | null;
  status: (typeof hostedStatuses)[number];
  findings: { id: string; evidence: string }[];
};
export type Input = Partial<Receipt> &
  Partial<Waiver> & {
    phase?: Phase | "hosted";
    decisions?: Decision[];
    roundLimit?: number;
    assessments?: FallbackAssessment[];
    stage?: "start" | "complete";
    verification?: string;
    deliveryPolicy?: DeliveryPolicy;
    batchId?: string;
    authorizationSource?: string;
    purpose?: string;
    allowedPhases?: (Phase | "hosted")[];
    expectedHead?: string;
    policySourceFingerprint?: string;
    probeCommand?: string[];
    deadlineMs?: number;
    op?: StandingOrderChange["op"];
    id?: string;
    constraint?: string;
  };
// The installed profile route table the launcher also reads; each worker role lists one route.
export type RouteTable = Record<string, { label?: string; routes?: string[] }>;
export type Round = {
  fingerprint: string;
  artifact: Snapshot;
  lenses: Snapshot;
  lensAssignments: Record<string, { lensIds: string[]; snapshot: Snapshot }>;
  head?: string;
  // Uncommitted worktree files observed at dispatch; evidence only, never reviewed.
  uncommitted?: string[];
  // 0 before publication; n for the local rounds of hosted feedback batch n.
  cycle?: number;
  // The authored plan's digest a planning round reviewed.
  planSha?: string;
  reviews: Record<string, Review>;
};
export type Repair = {
  status: "started" | "complete";
  head?: string;
  verification?: string;
  // A hosted repair that reconciles a moved target base records the new base.
  targetBase?: string;
  userFeedback?: { statement: string; authorizationSource: string };
  session?: Review & { brief: Snapshot };
};
// A superseded round keeps its triage and repair; a new head or plan needs its own round.
export type ArchivedRound = {
  round: Round;
  decisions?: Decision[];
  assessments?: FallbackAssessment[];
  repair?: Repair;
};
export type ArchivedHostedBatch = {
  publication: Receipt;
  hosted?: Hosted;
  decisions?: Decision[];
  repair?: Repair;
};
export type CleanupTarget = {
  status: "removed" | "skipped" | "remaining";
  target: string;
  reason?: string;
};
export type CleanupReceipt = Record<
  "terminals" | "worktree" | "scratch",
  CleanupTarget
>;
export type Workflow = {
  version: 1;
  // `sol-focused-v1` and `focused-v2` mark the earlier three- and four-reviewer rosters; only `focused-v3` states may continue.
  reviewMode?: "sol-focused-v1" | "focused-v2" | "focused-v3";
  orchestration?: "planner-v1" | "planner-v2";
  // States without this marker were written by the Paseo runner and refuse every action except `status`.
  transport?: "herdr-core";
  // Labels every launched terminal `ax.workflow=<id>`.
  workflowId?: string;
  // The installed managed launcher beside the route table.
  launcher?: string;
  // Counts terminal launches, numbering their names.
  launches?: number;
  // The dispatching orchestrator's terminal; workers start as its children, with no pane in its tab.
  orchestrator?: { id: string };
  // The live watcher that requests ticks of the orchestrator while work is in flight.
  watcher?: Watcher;
  // Where the watcher writes wake requests for the last dispatching or ticking orchestrator terminal.
  wake?: { root: string; address: string; nonce?: string };
  // The newest watcher generation started; stopping records a newer one in the scratch stop file.
  watcherGenerations?: number;
  // When the latest tick began; the watcher skips a periodic prompt within the interval and holds one unconsumed prompt.
  lastTickAt?: string;
  standingOrders?: StandingOrderChange[];
  hostedMonitor?: {
    probeCommand: string[];
    deadline: string;
    lastError?: string;
    errorCount?: number;
  };
  providerProbe?: {
    host: string;
    token: string;
    expires: string;
    groupId?: number;
  };
  providerCooldown?: {
    host: string;
    until: string;
    consecutive: number;
    recordedAt: string;
  };
  cwd: string;
  // The state file's directory, dedicated to this workflow; cleanup deletes only this recorded folder.
  scratch?: string;
  cleanup?: {
    authorizationSource: string;
    head: string;
    reason?: string;
    startedAt: string;
    // Each target removed, skipped, or remaining once cleanup stopped or reached its last step.
    receipt?: CleanupReceipt;
  };
  routes: Record<Role, Route>;
  lenses: Record<Phase, Lens[]>;
  timeoutSeconds: number;
  rounds: Partial<Record<Phase, Round>>;
  priorRounds?: {
    planning?: ArchivedRound[];
    implementation?: ArchivedRound[];
    hosted?: ArchivedHostedBatch[];
  };
  decisions: Partial<Record<Phase | "hosted", Decision[]>>;
  assessments: Partial<Record<Phase, FallbackAssessment[]>>;
  waivers: Waiver[];
  handoff?: Review & { brief: Snapshot; planResolution: Snapshot };
  // Advisory planner consults; they never gate phase progression.
  consult?: Consult;
  priorConsults?: Consult[];
  author?: Authoring;
  priorAuthors?: Authoring[];
  repairs: Partial<Record<"implementation" | "hosted", Repair>>;
  deliveryPolicy?: DeliveryPolicy;
  publication?: Receipt;
  hosted?: Hosted;
  finished?: string;
  batchId?: string;
  currentAuthorization?: {
    authorizationSource: string;
    purpose: string;
    allowedPhases: (Phase | "hosted")[];
    expectedHead: string;
    artifactUrl?: string;
  };
  handoffRecovery?: {
    status: "reserved" | "complete";
    previousAgentId: string;
    authorizationSource: string;
    evidence?: string;
  };
  history?: {
    batchId: string;
    authorization?: Workflow["currentAuthorization"];
    artifactUrl?: string;
    rounds: Workflow["rounds"];
    priorRounds?: Workflow["priorRounds"];
    handoff?: Workflow["handoff"];
    decisions: Workflow["decisions"];
    assessments: Workflow["assessments"];
    waivers: Waiver[];
    repairs: Workflow["repairs"];
    publication?: Receipt;
    hosted?: Hosted;
    finished?: string;
    failedHandoff?: {
      previousAgentId: string;
      error: string;
      inspection: LaunchInspection;
      authorizationSource: string;
      target: {
        cwd: string;
        branch: string;
        head: string;
        dirtyStatus: string[];
      };
      noWritesEvidence: string;
    };
    adoption?: {
      worker: string;
      agentId: string;
      prior: Review;
      authorizationSource?: string;
    };
  }[];
};
export type Transport = (
  args: string[],
  timeoutMs: number,
  env?: Record<string, string>,
) => Promise<string>;
export const plannerRoles: PlannerRole[] = [
  "consult-primary",
  "consult-secondary",
];
export const authorRoles: AuthorRole[] = ["author-default", "author-deep"];
export const riskFlags: RiskFlag[] = [
  "migration",
  "cross-component-contract",
  "rehearsal",
];
// States initialized before plan authors have no author routes; their orchestrator wrote the plan.
export function authored(state: Workflow) {
  return authorRoles.every((role) => state.routes[role]);
}
export const roles: Role[] = [
  "implementer",
  ...authorRoles,
  "review-correctness",
  "review-quality",
  "review-architecture",
  "review-simplification",
  "review-contract",
  ...plannerRoles,
];
const focusedReviewRoles: Role[] = [
  "review-correctness",
  "review-quality",
  "review-architecture",
  "review-simplification",
  "review-contract",
];
export const reviewRoles: Record<Phase, Role[]> = {
  planning: focusedReviewRoles,
  implementation: focusedReviewRoles,
};
const lensOwners: Record<Phase, Partial<Record<string, Role>>> = {
  planning: {
    "implementation-readiness": "review-correctness",
    "edge-cases-and-risk": "review-quality",
    "refactoring-opportunities": "review-architecture",
    "code-simplifier": "review-simplification",
    "delivery-shape": "review-contract",
  },
  implementation: {
    "diff-review": "review-correctness",
    deslop: "review-quality",
    "code-quality-review": "review-architecture",
    "code-simplifier": "review-simplification",
    scrutinize: "review-contract",
  },
};
export function assignReviewLenses(phase: Phase, lenses: Lens[]) {
  const groups = Object.fromEntries(
    reviewRoles[phase].map((role) => [role, [] as Lens[]]),
  ) as Record<string, Lens[]>;
  for (const lens of lenses) {
    const owner =
      lensOwners[phase][lens.id] ??
      (/security|production/u.test(lens.id)
        ? "review-correctness"
        : /migration|data/u.test(lens.id)
          ? "review-architecture"
          : "review-contract");
    groups[owner].push(lens);
  }
  const assigned = Object.values(groups).flat();
  requireThat(
    reviewRoles[phase].every((role) => groups[role].length > 0) &&
      assigned.length === lenses.length &&
      new Set(assigned.map((lens) => lens.id)).size === lenses.length,
    "Focused review assignments must cover every lens exactly once",
  );
  return groups;
}
export function requireCurrentReviewMode(state: Workflow) {
  requireThat(
    state.reviewMode === "focused-v3",
    "Legacy workflow state is read-only and cannot continue under the current five-reviewer roster (focused-v3)",
  );
}
export const paseoStateRefusal =
  "Workflow state was written by the Paseo runner; it stays readable through status, but every other action, including cleanup, refuses it. Clean it up manually: archive its Paseo workspace, remove its linked worktree with plain `git worktree remove`, and delete its scratch folder";
export function requireHerdrTransport(state: Workflow) {
  requireThat(state.transport === "herdr-core", paseoStateRefusal);
}
export function requireOrchestration(state: Workflow) {
  requireHerdrTransport(state);
  requireCurrentReviewMode(state);
  requireThat(
    state.orchestration === "planner-v2",
    "Workflow state predates planner orchestration with head-keyed review; it stays readable through status, but tick and orchestrator dispatch refuse it",
  );
}
const defaultReviewRounds = 3;
export const maxHostedBatches = 3;
// Hosted feedback batch n follows the nth publication of a head.
export function hostedBatch(state: Workflow) {
  return (state.priorRounds?.hosted?.length ?? 0) + 1;
}
export function implementationCycle(state: Workflow) {
  return state.publication ? hostedBatch(state) : 0;
}
// Rounds already dispatched in the current planning phase or implementation cycle.
export function roundCount(state: Workflow, phase: Phase) {
  const all = [
    ...(state.priorRounds?.[phase] ?? []).map((item) => item.round),
    ...(state.rounds[phase] ? [state.rounds[phase]] : []),
  ];
  if (phase === "planning") return all.length;
  const cycle = implementationCycle(state);
  return all.filter((round) => (round.cycle ?? 0) === cycle).length;
}
// Moves the current round, its triage, and its repair aside so the next round starts clean.
export function archiveRound(state: Workflow, phase: Phase) {
  const round = state.rounds[phase];
  requireThat(round, "No round to archive");
  const repair =
    phase === "implementation" ? state.repairs.implementation : undefined;
  state.priorRounds ??= {};
  state.priorRounds[phase] ??= [];
  state.priorRounds[phase].push({
    round,
    ...(state.decisions[phase] ? { decisions: state.decisions[phase] } : {}),
    ...(state.assessments[phase]
      ? { assessments: state.assessments[phase] }
      : {}),
    ...(repair ? { repair } : {}),
  });
  delete state.rounds[phase];
  delete state.decisions[phase];
  delete state.assessments[phase];
  if (phase === "implementation") delete state.repairs.implementation;
}
// The newest head a runner-launched implementer produced, reviewed or not.
export function latestHead(state: Workflow) {
  const round = state.rounds.implementation;
  if (state.repairs.implementation?.head)
    return state.repairs.implementation.head;
  if (
    state.repairs.hosted?.head &&
    (round?.cycle ?? 0) !== implementationCycle(state)
  )
    return state.repairs.hosted.head;
  return round?.head ?? state.publication?.head;
}
// Binds a caller-supplied head to the worktree-verified head in the implementer's structured report.
export function reportsHead(worker: Review | undefined, head: unknown) {
  return nonempty(head) && worker?.report?.head === head;
}
export function effectiveOrders(state: Workflow) {
  const orders = new Map<string, StandingOrderChange>();
  for (const change of state.standingOrders ?? []) {
    if (change.op === "retire") orders.delete(change.id);
    else orders.set(change.id, change);
  }
  return [...orders.values()].map(({ id, constraint, roundLimit }) => ({
    id,
    constraint: constraint ?? "",
    ...(roundLimit !== undefined && { roundLimit }),
  }));
}
export function ordersBlock(state: Workflow) {
  const orders = effectiveOrders(state);
  return orders.length
    ? `Standing orders (effective set; follow each verbatim):\n${orders.map((order) => `- ${order.id}: ${order.constraint}`).join("\n")}`
    : "Standing orders: none recorded.";
}
export type WorkerKind = "implementer" | "author" | "review" | "consult";
// The one owner of per-kind worker behavior; call sites read it instead of inferring from phase or role prefix.
export const capabilities: Record<
  WorkerKind,
  {
    // Writes the worktree, so a relaunch requires the reservation baseline unchanged.
    baseline: boolean;
    conflictWatch: boolean;
    // Launch, inspection, timeout, or report failure records degraded instead of failed.
    degrades: boolean;
    retriesLaunchFailure: boolean;
    degradesAfterRetry: boolean;
    adoptable: boolean;
    degradesWhenAmbiguousPastTimeout: boolean;
    blocksProgression: boolean;
    // Names the consequence of degraded evidence in tick lines.
    degradedNote?: string;
  }
> = {
  implementer: {
    baseline: true,
    conflictWatch: true,
    degrades: false,
    retriesLaunchFailure: false,
    degradesAfterRetry: false,
    adoptable: true,
    degradesWhenAmbiguousPastTimeout: false,
    blocksProgression: true,
  },
  // A failed author stops for the orchestrator; a fresh `author` call is its recovery.
  author: {
    baseline: false,
    conflictWatch: false,
    degrades: false,
    retriesLaunchFailure: false,
    degradesAfterRetry: false,
    adoptable: false,
    degradesWhenAmbiguousPastTimeout: false,
    blocksProgression: true,
  },
  review: {
    baseline: false,
    conflictWatch: false,
    degrades: true,
    retriesLaunchFailure: true,
    degradesAfterRetry: true,
    adoptable: false,
    degradesWhenAmbiguousPastTimeout: false,
    blocksProgression: true,
    degradedNote: "reduced independence",
  },
  consult: {
    baseline: false,
    conflictWatch: false,
    degrades: true,
    retriesLaunchFailure: true,
    degradesAfterRetry: true,
    adoptable: false,
    degradesWhenAmbiguousPastTimeout: true,
    blocksProgression: false,
    degradedNote: "advice unavailable",
  },
};
export function degradedLine(kind: WorkerKind) {
  const note = capabilities[kind].degradedNote;
  return `degraded${note ? ` (${note})` : ""}`;
}
export type Worker = {
  name: string;
  role: Role;
  // Derived from the slot the worker occupies; never persisted.
  kind: WorkerKind;
  phase?: Phase;
  worker: Review;
};
export function workers(state: Workflow): Worker[] {
  const entries: Worker[] = [];
  if (state.handoff)
    entries.push({
      name: "handoff",
      role: "implementer",
      kind: "implementer",
      worker: state.handoff,
    });
  if (state.author)
    entries.push({
      name: "author",
      role: state.author.role,
      kind: "author",
      worker: state.author.session,
    });
  for (const phase of ["planning", "implementation"] as Phase[])
    for (const role of reviewRoles[phase]) {
      const review = state.rounds[phase]?.reviews[role];
      if (review)
        entries.push({
          name: `${phase}:${role}`,
          role,
          kind: "review",
          phase,
          worker: review,
        });
    }
  for (const phase of ["implementation", "hosted"] as const) {
    const session = state.repairs[phase]?.session;
    if (session)
      entries.push({
        name: `${phase}-repair`,
        role: "implementer",
        kind: "implementer",
        worker: session,
      });
  }
  // Session keys, not the current roster, so a consult recorded under a retired planner name still settles.
  for (const [role, session] of Object.entries(state.consult?.sessions ?? {}))
    if (session)
      entries.push({
        name: `consult:${role}`,
        role: role as PlannerRole,
        kind: "consult",
        worker: session,
      });
  return entries;
}
// A typed assignment starts its turn within seconds; past this window an absent assignment is undelivered.
export const queueWindowMs = 60_000;
export type DeliveryEvidence = {
  lifecycle: "active" | "quiet" | "errored" | "ended" | "unknown";
  received: boolean;
  turnAdvanced: boolean;
};
// Decides delivery only from evidence; anything else stays undecided.
export function deliveryVerdict(
  evidence: DeliveryEvidence,
  sentAt: string | undefined,
  timeoutSeconds: number,
  now: number,
) {
  if (
    evidence.received ||
    evidence.lifecycle === "active" ||
    evidence.turnAdvanced
  )
    return "delivered";
  const elapsed = sentAt ? now - Date.parse(sentAt) : 0;
  if (
    elapsed >= Math.min(queueWindowMs, timeoutSeconds * 1000) &&
    // An ended terminal can no longer receive the assignment.
    (evidence.lifecycle === "quiet" || evidence.lifecycle === "ended")
  )
    return "undelivered";
  return undefined;
}
function pastTimeout(state: Workflow, worker: Review, now: number) {
  return now - Date.parse(worker.sentAt ?? "") > state.timeoutSeconds * 1000;
}
export function requireNoConflict(state: Workflow) {
  requireThat(
    !workers(state).some(({ worker }) => worker.status === "conflict"),
    "A delivery conflict stops new dispatch until adopt or an authorized retry-launch resolves it",
  );
}
function inFlightWorkers(state: Workflow, now: number) {
  return workers(state).filter(
    ({ worker }) =>
      worker.status === "reserved" ||
      worker.status === "running" ||
      (worker.status === "ambiguous" &&
        (!worker.adoptable || worker.adoptable.agentId !== worker.agentId) &&
        !pastTimeout(state, worker, now)) ||
      (worker.status === "conflict" && !worker.conflict),
  );
}
const hostedInFlight = (state: Workflow) =>
  state.hostedMonitor && state.hosted?.status === "waiting" ? ["hosted"] : [];
// Monitored work: the watcher, tick monitoring, watcher status, finish, and cleanup wait for all of it.
export function inFlight(state: Workflow, now = Date.now()) {
  return [
    ...inFlightWorkers(state, now).map(({ name }) => name),
    ...hostedInFlight(state),
  ];
}
// Blocking work: only kinds that block phase progression hold the next step.
export function blockingInFlight(state: Workflow, now = Date.now()) {
  return [
    ...inFlightWorkers(state, now)
      .filter(({ kind }) => capabilities[kind].blocksProgression)
      .map(({ name }) => name),
    ...hostedInFlight(state),
  ];
}
export function consulting(state: Workflow, now = Date.now()) {
  return inFlightWorkers(state, now)
    .filter(({ kind }) => kind === "consult")
    .map(({ name }) => name);
}
// Every current consult worker not yet complete or degraded, with the action that clears it.
export function unsettledConsult(state: Workflow) {
  return workers(state)
    .filter(
      ({ kind, worker }) =>
        kind === "consult" &&
        worker.status !== "complete" &&
        worker.status !== "degraded",
    )
    .map(
      ({ name, worker }) =>
        `${name} (${worker.status}; run \`${worker.status === "undelivered" ? "retry-launch" : "tick"}\`)`,
    );
}
function openQuestions(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string,
) {
  const decisions = state.decisions[phase] ?? [];
  const protectedIds = decisions.some(
    (decision) => decision.action === "dismiss",
  )
    ? protectedGateIds(classifiedReviewGates(state, phase))
    : undefined;
  return decisions.filter(
    (decision) =>
      (decision.action === "question" ||
        (decision.action === "dismiss" && protectedIds?.has(decision.id))) &&
      !waiverFor(state, phase, requestedAction, decision.id),
  );
}
// Degraded or failed reviewers whose missing evidence has no waiver; each blocks triage.
function unwaivedDegraded(state: Workflow, phase: Phase) {
  return reviewRoles[phase].filter((role) => {
    const status = state.rounds[phase]?.reviews[role].status;
    return (
      (status === "degraded" || status === "failed") &&
      !waiverFor(state, phase, undefined, `${role}:review-evidence`)
    );
  });
}
function unwaivedFixes(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string,
) {
  return (state.decisions[phase] ?? []).filter(
    (decision) =>
      decision.action === "fix" &&
      !waiverFor(state, phase, requestedAction, decision.id),
  );
}
export function pendingFixes(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string,
) {
  return unwaivedFixes(state, phase, requestedAction).length > 0;
}

export function roundAdmission(state: Workflow, phase: Phase) {
  const order = effectiveOrders(state).reduce<
    ReturnType<typeof effectiveOrders>[number] | undefined
  >(
    (best, candidate) =>
      (candidate.roundLimit === 4 || candidate.roundLimit === 5) &&
      candidate.roundLimit > (best?.roundLimit ?? defaultReviewRounds)
        ? candidate
        : best,
    undefined,
  );
  const fixes = unwaivedFixes(
    state,
    phase,
    phase === "planning" ? "handoff" : "publication",
  );
  const qualifies =
    fixes.length > 0 &&
    fixes.every(
      ({ severity, scope }) => severity === "critical" && scope === "in",
    );
  const limit = (qualifies && order?.roundLimit) || defaultReviewRounds;
  const round = roundCount(state, phase);
  const exhausted = round >= limit;
  const reason = !order
    ? "default"
    : !qualifies
      ? "not-critical"
      : exhausted
        ? "ceiling"
        : "extended";
  const classifications = fixes
    .map(
      ({ id, severity, scope }) =>
        `${id} (${severity ?? "unclassified"}/${scope ?? "unclassified"})`,
    )
    .join(", ");
  const detail = `round ${round + 1}, limit ${limit}, order ${order?.id ?? "none"}, ${reason}; open fixes: ${classifications || "none"}`;
  return {
    limit,
    exhausted,
    reason,
    hasFixes: fixes.length > 0,
    detail,
    extension: round >= defaultReviewRounds ? ` (${detail})` : "",
  };
}
export function requireRoundAdmission(state: Workflow, phase: Phase) {
  const admission = roundAdmission(state, phase);
  requireThat(!admission.exhausted, gates.bound(phase, admission));
}

const continueBatch =
  "open another batch through a user-authorized `continuation`";
const boundRemedies = {
  default: `${continueBatch} or use a \`roundLimit\` order to extend the loop for qualifying fixes`,
  "not-critical":
    "use `triage` again, an exact `waiver`, or a user-authorized `continuation`",
  ceiling: continueBatch,
  extended: continueBatch,
};
// Every awaiting-user gate names the supported action that clears it.
export const gates = {
  questions: (phase: Phase | "hosted") =>
    `${phase} findings need user input; record the answer through \`triage\` or an exact scoped \`waiver\``,
  bound: (phase: Phase, admission: ReturnType<typeof roundAdmission>) =>
    `${phase} review bound of ${admission.limit} reached${admission.hasFixes ? " with open fixes" : ""} (${admission.detail}); ${admission.hasFixes ? boundRemedies[admission.reason] : continueBatch}`,
  hostedBound: `hosted review bound of ${maxHostedBatches} reached (fixed cap of ${maxHostedBatches} batches); use a user-authorized \`continuation\``,
  noNewHead: (phase: "implementation" | "hosted") =>
    `The ${phase} repair reported no new head; a round limit does not apply. Resolve the open fixes through a user-authorized \`continuation\``,
  authorFailed:
    "The plan author failed; inspect its saved error, then run a fresh `author` with a corrected brief",
  authorQuestions:
    "The plan author reported open questions; answer them with the user, then run a fresh `author` with the answers in its brief",
  acceptance:
    "Plan acceptance is required before implementation; run `handoff` once the user accepts the plan",
  failed: (name: string) =>
    `${name} failed; inspect the saved error. After the worker corrects its report, run \`tick\` to record verified evidence for \`adopt\`; use \`retry-handoff\` only for a verified no-write misroute`,
  ambiguous: (name: string) =>
    `${name} assignment delivery is ambiguous past the reviewer timeout; an errored or unknown terminal or a transport failure can leave it undecided. Run \`tick\` for new evidence, or \`retry-launch\` once non-delivery is established`,
  degradedReview: (names: string) =>
    `${names} degraded with its automatic retry spent or unavailable, so their lenses have no independent evidence; tell the user which lenses are missing, then \`retry-launch\` each with an authorizationSource carrying the user's statement, or record the user's exact \`waiver\` of each review-evidence gate with requestedAction \`triage\``,
  spent: (name: string) =>
    `${name} was not delivered after its automatic retry; \`retry-launch\` needs an authorizationSource carrying the user's statement`,
  conflict: (name: string, reports: string[]) =>
    reports.length === 1
      ? `${name} delivery conflict: only session ${reports[0]} reported the worktree head; \`adopt\` that attempt`
      : reports.length
        ? `${name} delivery conflict: sessions ${reports.join(" and ")} both reported the worktree head; \`adopt\` the attempt the user names in an authorizationSource`
        : `${name} delivery conflict: no session reported the worktree head; \`retry-launch\` with an authorizationSource relaunches from the observed worktree`,
  hostedInput:
    "The hosted gate requires user input; resolve it through Finish or record an exact `waiver` for `finish` of `hosted:awaiting-user` on the current head",
};
function adoptionStep(
  name: string,
  worker: Review,
  agentId = worker.agentId,
): Step | undefined {
  const record = worker.adoptable;
  if (!record || record.agentId !== agentId) return;
  return {
    result: "changed",
    next: {
      action: "adopt",
      detail: `Adopt ${name} session ${record.agentId} at ${record.branch}@${record.head}`,
      input: { worker: name, ...record },
    },
  };
}
// Ambiguous, undelivered, and conflicted workers name their recovery before any phase step.
function deliveryStep(
  state: Workflow,
  entries = workers(state),
): Step | undefined {
  for (const { name, kind, worker } of entries) {
    const can = capabilities[kind];
    if (worker.status === "conflict") {
      const reports = worker.conflict?.reports ?? [];
      return (
        (reports.length === 1 && adoptionStep(name, worker, reports[0])) || {
          result: "awaiting-user",
          gate: gates.conflict(name, reports),
        }
      );
    }
    // An ambiguous consult past the timeout is not a gate; the next tick stops it and records degraded.
    if (worker.status === "ambiguous" && !can.degradesWhenAmbiguousPastTimeout)
      return (
        (can.adoptable && adoptionStep(name, worker)) || {
          result: "awaiting-user",
          gate: gates.ambiguous(name),
        }
      );
    if (worker.status === "undelivered")
      return worker.attempts?.length
        ? { result: "awaiting-user", gate: gates.spent(name) }
        : {
            result: "changed",
            next: {
              action: "retry-launch",
              detail: `Relaunch ${name} once in a fresh session; its assignment was never delivered`,
            },
          };
  }
}
export function groupExists(groupId: number) {
  try {
    process.kill(-groupId, 0);
    return true;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}

export function liveProviderProbe(state: Workflow, now: number) {
  const claim = state.providerProbe;
  if (!claim) return;
  const live =
    claim.groupId === undefined
      ? Date.parse(claim.expires) > now
      : groupExists(claim.groupId);
  return live ? claim : undefined;
}

function hostedSignals(state: Workflow, now: number) {
  const claim = liveProviderProbe(state, now);
  const cooldown = state.providerCooldown;
  const monitor = state.hostedMonitor;
  return {
    ...(claim && {
      providerProbe: { host: claim.host, expires: claim.expires },
    }),
    ...(cooldown &&
      Date.parse(cooldown.until) > now && {
        providerCooldown: { host: cooldown.host, until: cooldown.until },
      }),
    ...(state.hosted?.status === "waiting" &&
      monitor?.errorCount && {
        hosted: {
          errorCount: monitor.errorCount,
          lastError: monitor.lastError,
        },
      }),
  };
}

export function nextStep(state: Workflow, now = Date.now()) {
  return { ...workflowStep(state, now), ...hostedSignals(state, now) };
}

function workflowStep(state: Workflow, now: number): Step {
  if (state.finished) return { result: "finished" };
  const pending = blockingInFlight(state, now);
  if (pending.length) return { result: "unchanged", inFlight: pending };
  const step = phaseStep(state);
  const running = consulting(state, now);
  // Finish refuses an unsettled consult, so nextStep never names it then.
  const unsettled = unsettledConsult(state);
  if (
    step.result === "changed" &&
    step.next.action === "finish" &&
    unsettled.length
  )
    return running.length
      ? { result: "unchanged", inFlight: running }
      : {
          result: "changed",
          next: {
            action: "tick",
            detail: `Settle the current consult before finish: ${unsettled.join(", ")}`,
          },
        };
  return running.length &&
    (step.result === "changed" || step.result === "awaiting-user")
    ? { ...step, consulting: running }
    : step;
}
function phaseStep(state: Workflow): Step {
  const delivery = deliveryStep(state);
  if (delivery) return delivery;
  const changed = (action: string, detail: string): Step => ({
    result: "changed",
    next: { action, detail },
  });
  const awaiting = (gate: string): Step => ({ result: "awaiting-user", gate });
  const reviewed = (phase: Phase, requestedAction: string) => {
    if (!state.decisions[phase]) {
      // A degraded reviewer with a known session gets one automatic fresh retry, then stops for the user unless its evidence gate is waived.
      const missing = unwaivedDegraded(state, phase);
      const retry = missing.find((role) => {
        const review = roundOf(state, phase).reviews[role];
        return review.agentId && !review.attempts?.length;
      });
      if (retry)
        return changed(
          "retry-launch",
          `Relaunch ${phase}:${retry} once in a fresh session; its review degraded`,
        );
      if (missing.length)
        return awaiting(
          gates.degradedReview(
            missing.map((role) => `${phase}:${role}`).join(", "),
          ),
        );
      return changed("triage", `Triage the ${phase} review round`);
    }
    if (openQuestions(state, phase, requestedAction).length)
      return awaiting(gates.questions(phase));
  };
  const planningAdmission = roundAdmission(state, "planning");
  const implementationAdmission = roundAdmission(state, "implementation");
  const repair = (
    phase: "implementation" | "hosted",
    requestedAction: string,
  ) => {
    const current = state.repairs[phase];
    if (!current && pendingFixes(state, phase, requestedAction)) {
      if (phase === "implementation" && implementationAdmission.exhausted)
        return awaiting(gates.bound(phase, implementationAdmission));
      if (phase === "hosted" && hostedBatch(state) > maxHostedBatches)
        return awaiting(gates.hostedBound);
      return changed(
        "repair",
        `Dispatch one fresh ${phase} repair with an orchestrator-written brief${phase === "implementation" ? implementationAdmission.extension : ""}`,
      );
    }
    if (current?.session?.status === "failed")
      return (
        adoptionStep(`${phase}-repair`, current.session) ??
        awaiting(gates.failed(`${phase}-repair`))
      );
    if (current?.status === "started")
      return changed(
        "repair",
        `Record ${phase} repair completion with the reported head and verification`,
      );
  };
  // Reviews every new implementation head until one round is clean; returns undefined once it is.
  const implementationLoop = () => {
    const loop =
      reviewed("implementation", "publication") ??
      repair("implementation", "publication");
    if (loop) return loop;
    const repaired = state.repairs.implementation;
    if (repaired?.head === state.rounds.implementation?.head)
      return awaiting(gates.noNewHead("implementation"));
    if (repaired?.status === "complete")
      return implementationAdmission.exhausted
        ? awaiting(gates.bound("implementation", implementationAdmission))
        : changed(
            "review",
            `Dispatch a fresh implementation round on the repaired head${implementationAdmission.extension}`,
          );
  };
  // Before handoff, a fresh author writes every plan and revision, and each authored plan gets its own round.
  const authoring = authored(state) && !state.handoff;
  if (authoring) {
    const author = state.author;
    if (!author)
      return changed(
        "author",
        "Dispatch a plan author with an orchestrator-written brief",
      );
    if (author.session.status === "failed") return awaiting(gates.authorFailed);
    const plan = author.session.plan;
    if (plan?.openQuestions.length) return awaiting(gates.authorQuestions);
    if (plan && state.rounds.planning?.planSha !== plan.sha256) {
      if (openQuestions(state, "planning", "handoff").length)
        return awaiting(gates.questions("planning"));
      return planningAdmission.exhausted
        ? awaiting(gates.bound("planning", planningAdmission))
        : changed(
            "review",
            `Dispatch a planning round on the authored plan ${plan.path}${planningAdmission.extension}`,
          );
    }
  }
  if (!state.rounds.planning)
    return changed("review", "Dispatch the planning review round");
  const planning = reviewed("planning", "handoff");
  if (planning) return planning;
  if (pendingFixes(state, "planning", "handoff"))
    return planningAdmission.exhausted
      ? awaiting(gates.bound("planning", planningAdmission))
      : authoring
        ? changed(
            "author",
            `Dispatch a fresh plan author with a revision brief from the triaged findings${planningAdmission.extension}`,
          )
        : changed(
            "review",
            `Revise the plan from the triaged findings and dispatch a fresh planning round on the changed plan${planningAdmission.extension}`,
          );
  if (!state.handoff) return awaiting(gates.acceptance);
  if (state.handoff.status === "failed")
    return (
      adoptionStep("handoff", state.handoff) ??
      awaiting(gates.failed("handoff"))
    );
  if (!state.rounds.implementation)
    return changed(
      "review",
      "Dispatch the implementation review round on the worktree head",
    );
  if (!state.publication) {
    const implementation = implementationLoop();
    if (implementation) return implementation;
  }
  if (!state.publication)
    return changed(
      "publication",
      "Publish Ready through Finish and record the observed publication",
    );
  if (
    state.hosted?.status === "awaiting-user" &&
    !waiverFor(
      state,
      "hosted",
      "finish",
      hostedStatusGateId(state.hosted.status),
    )
  )
    return awaiting(gates.hostedInput);
  if (!state.decisions.hosted && reviewGates(state, "hosted").length)
    return changed("triage", "Triage the hosted feedback batch");
  if (openQuestions(state, "hosted", "finish").length)
    return awaiting(gates.questions("hosted"));
  const hosted = repair("hosted", "finish");
  if (hosted) return hosted;
  if (state.repairs.hosted?.status === "complete") {
    if (state.repairs.hosted.head === state.publication.head)
      return awaiting(gates.noNewHead("hosted"));
    if (
      (state.rounds.implementation?.cycle ?? 0) !== implementationCycle(state)
    )
      return changed(
        "review",
        "Dispatch a fresh local implementation round on the hosted repair head",
      );
    return (
      implementationLoop() ??
      changed(
        "publication",
        "Push the reviewed head through Finish and record the republication to re-arm hosted gates",
      )
    );
  }
  return changed(
    "finish",
    "Record the observed final Ready state through Finish; merge needs separate user authority",
  );
}
function assignedLenses(state: Workflow, phase: Phase, role: string) {
  const ids = roundOf(state, phase).lensAssignments[role]?.lensIds;
  requireThat(ids, `Missing focused lens assignment for ${role}`);
  return state.lenses[phase].filter((lens) => ids.includes(lens.id));
}
export function requireThat(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export const outcomeContract = {
  keys: ["status", "evidence", "findings"],
  lists: ["findings"],
} as const;
// The first failed check of one already-normalized review outcome; `findings` must be present.
export function outcomeProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return "missing outcome";
  const { status, evidence, findings } = value;
  if (status !== "passed" && status !== "finding" && status !== "blocked")
    return "status must be passed, finding, or blocked";
  if (!nonempty(evidence)) return "evidence must be a nonempty string";
  if (!Array.isArray(findings)) return "findings must be a list";
  if (
    !findings.every(
      (finding) =>
        isRecord(finding) && nonempty(finding.id) && nonempty(finding.evidence),
    )
  )
    return "each finding needs a nonempty id and evidence";
  const ids = findings.map((finding) => finding.id as string);
  if (ids.some((id) => id.includes(":")))
    return "finding ids must not contain ':'";
  if (new Set(ids).size !== ids.length) return "finding ids must be unique";
  if (status === "finding" && !ids.length)
    return "finding outcomes require at least one finding";
  if (status === "passed" && ids.length)
    return "passed outcomes require no findings";
  return undefined;
}
// Narrows one already-normalized review outcome, naming its lens and first failed check.
export function requireOutcome(
  value: unknown,
  lensId: string,
): asserts value is Outcome {
  const problem = outcomeProblem(value);
  requireThat(!problem, `Invalid outcome for ${lensId}: ${problem}`);
}
export function phaseOf(value: unknown): Phase {
  requireThat(
    value === "planning" || value === "implementation",
    "Expected planning or implementation phase",
  );
  return value;
}
export async function createSnapshots(
  statePath: string,
  contents: Record<string, string>,
) {
  const directory = await mkdtemp(resolve(dirname(statePath), ".ax-snapshot-"));
  const snapshots: Record<string, Snapshot> = {};
  for (const [name, content] of Object.entries(contents)) {
    requireThat(/^[a-z-]+\.(md|json)$/.test(name), "Invalid snapshot filename");
    const path = resolve(directory, name);
    await writeFile(path, content, { flag: "wx", mode: 0o400 });
    snapshots[name] = {
      path,
      sha256: createHash("sha256").update(content).digest("hex"),
    };
  }
  return snapshots;
}

async function save(path: string, state: Workflow) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(temporary, path);
}
async function withLock<T>(path: string, body: () => Promise<T>): Promise<T> {
  const lock = `${path}.lock`;
  for (let attempt = 0; ; attempt++) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 100)
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  } // An uncertain/stale lock requires inspection, never automatic takeover.
  try {
    return await body();
  } finally {
    await rm(lock, { recursive: true });
  }
}
async function readLocked(path: string) {
  const state: Workflow = JSON.parse(await readFile(path, "utf8"));
  requireThat(state.version === 1, "Unsupported workflow state");
  return state;
}
export function locked<T>(
  path: string,
  update: (state: Workflow) => Promise<T> | T,
): Promise<T> {
  return withLock(path, async () => {
    const state = await readLocked(path);
    // Cleanup is terminal: once recorded, every mutation refuses and only `status` may read the state.
    requireThat(
      !state.cleanup,
      "Cleanup already started; inspect the remaining targets instead of retrying or continuing the workflow",
    );
    const result = await update(state);
    await save(path, state);
    return result;
  });
}
// The one write after the cleanup reservation: cleanup records its own receipt.
export function recordCleanupReceipt(
  path: string,
  receipt: CleanupReceipt,
  watcherStopped: boolean,
) {
  return withLock(path, async () => {
    const state = await readLocked(path);
    requireThat(state.cleanup, "Cleanup has no recorded reservation");
    state.cleanup.receipt = structuredClone(receipt);
    if (watcherStopped) delete state.watcher;
    await save(path, state);
  });
}

// Each worker role's one `provider/model:thinking` route, parsed the way the launcher parses it.
export function routesFromTable(table: RouteTable): Record<Role, Route> {
  return Object.fromEntries(
    roles.map((role) => {
      const specs = table?.[role]?.routes;
      requireThat(
        Array.isArray(specs) && specs.length === 1 && nonempty(specs[0]),
        `Route table lacks the single ${role} route`,
      );
      const spec = specs[0];
      const slash = spec.indexOf("/");
      const colon = spec.lastIndexOf(":");
      requireThat(
        slash > 0 && colon > slash + 1 && colon < spec.length - 1,
        `Invalid ${role} route ${spec}`,
      );
      return [
        role,
        {
          provider: spec.slice(0, slash),
          model: spec.slice(slash + 1, colon),
          thinking: spec.slice(colon + 1),
        },
      ];
    }),
  ) as Record<Role, Route>;
}

let reviewCatalog: Promise<Record<Phase, Lens[]>> | undefined;

export async function loadReviewCatalog() {
  reviewCatalog ??= fetchReviewCatalog().catch((error: unknown) => {
    reviewCatalog = undefined;
    throw error;
  });
  return structuredClone(await reviewCatalog);
}

async function fetchReviewCatalog() {
  const catalogCli = fileURLToPath(
    new URL("../../review/scripts/review-catalog.ts", import.meta.url),
  );
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [catalogCli],
      { timeout: 30_000, maxBuffer: 1024 * 1024 },
    );
    const catalog: Record<Phase, Lens[]> = JSON.parse(stdout);
    requireThat(
      Array.isArray(catalog.planning) && Array.isArray(catalog.implementation),
      "Invalid review catalog CLI response",
    );
    return catalog;
  } catch (error) {
    throw new Error(
      `Required Review skill catalog CLI is unavailable or failed (${catalogCli}): ${String(error)}`,
    );
  }
}

export async function initialize(
  path: string,
  input: {
    cwd: string;
    routesPath?: string;
    timeoutSeconds?: number;
    additionalLenses?: Partial<Record<Phase, Lens[]>>;
  },
) {
  requireThat(nonempty(input.cwd), "cwd is required");
  const lensesByPhase = await loadReviewCatalog();
  for (const phase of ["planning", "implementation"] as Phase[]) {
    const lenses = [
      ...lensesByPhase[phase],
      ...(input.additionalLenses?.[phase] ?? []),
    ];
    requireThat(
      Array.isArray(lenses) &&
        lenses.length > 0 &&
        lenses.every(
          (lens: Lens) => nonempty(lens.id) && nonempty(lens.objective),
        ),
      `Missing canonical ${phase} lens snapshot`,
    );
    requireThat(
      new Set(lenses.map((lens: Lens) => lens.id)).size === lenses.length &&
        lenses.some((lens: Lens) => lens.id === "code-simplifier"),
      "Review lenses must be unique and include code-simplifier",
    );
    lensesByPhase[phase] = lenses;
  }
  const timeoutSeconds = input.timeoutSeconds ?? 600;
  requireThat(
    Number.isInteger(timeoutSeconds) &&
      timeoutSeconds > 0 &&
      timeoutSeconds <= 3600,
    "Review timeout must be 1..3600 seconds",
  );
  const routesPath = resolve(
    input.routesPath ?? resolve(homedir(), ".agents/hooks/pi/routes.json"),
  );
  const table = JSON.parse(await readFile(routesPath, "utf8"));
  const state: Workflow = {
    version: 1,
    reviewMode: "focused-v3",
    orchestration: "planner-v2",
    transport: "herdr-core",
    workflowId: randomBytes(4).toString("hex"),
    launcher: resolve(dirname(routesPath), "launch.ts"),
    standingOrders: [],
    cwd: resolve(input.cwd),
    scratch: dirname(resolve(path)),
    routes: routesFromTable(table),
    lenses: lensesByPhase,
    timeoutSeconds,
    rounds: {},
    decisions: {},
    assessments: {},
    waivers: [],
    repairs: {},
    batchId: "initial",
    history: [],
  };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
}

export function roundOf(state: Workflow, phase: Phase) {
  const round = state.rounds[phase];
  requireThat(round, "Review has not run");
  return round;
}
function currentTarget(state: Workflow, phase: Phase | "hosted") {
  if (phase === "hosted") {
    requireThat(state.publication, "Hosted target requires publication");
    return state.repairs.hosted?.head ?? state.publication.head;
  }
  const round = state.rounds[phase];
  requireThat(round, "Review has not run");
  if (phase === "planning") return round.fingerprint;
  requireThat(round.head, "Implementation round has no head");
  return round.head;
}
type ReviewGate = { id: string; protected: boolean };

const hostedStatusGateId = (status: Hosted["status"] | "missing") =>
  `hosted:${status}`;
export const reservedHostedGateIds: ReadonlySet<string> = new Set([
  hostedStatusGateId("missing"),
  ...hostedStatuses.map(hostedStatusGateId),
]);

function outcomeGates(
  role: string,
  outcomes: Record<string, Outcome>,
): ReviewGate[] {
  return Object.entries(outcomes).flatMap(([id, outcome]) => {
    if (outcome.status === "blocked")
      return [{ id: `${role}:${id}:blocked`, protected: true }];
    return outcome.status === "finding"
      ? outcome.findings.map((finding) => ({
          id: `${role}:${id}:${finding.id}`,
          protected: false,
        }))
      : [];
  });
}
function validOutcomes(
  outcomes: Record<string, Outcome> | undefined,
  lenses: Lens[],
) {
  if (!outcomes || Object.keys(outcomes).length !== lenses.length) return false;
  return lenses.every(
    (lens) => outcomeProblem(outcomes[lens.id]) === undefined,
  );
}
function classifiedReviewGates(
  state: Workflow,
  phase: Phase | "hosted",
  candidateAssessments = state.assessments[phase as Phase] ?? [],
): ReviewGate[] {
  if (phase === "hosted") {
    const hosted = state.hosted;
    const status = hosted ? hosted.status : "missing";
    const statusGate =
      status === "completed"
        ? []
        : [{ id: hostedStatusGateId(status), protected: true }];
    const findings = hosted
      ? hosted.findings.map(({ id }) => ({ id, protected: false }))
      : [];
    return [...statusGate, ...findings];
  }
  const round = state.rounds[phase];
  requireThat(round, "Review has not run");
  return reviewRoles[phase].flatMap((role) => {
    const review = round.reviews[role];
    if (review.status === "degraded" || review.status === "failed") {
      const assessment = candidateAssessments.find(
        (item) => item.role === role,
      );
      requireThat(
        !assessment ||
          validOutcomes(
            assessment.outcomes,
            assignedLenses(state, phase, role),
          ),
        `${role} fallback assessment differs from its focused lens assignment`,
      );
      return [
        { id: `${role}:review-evidence`, protected: false },
        ...(assessment ? outcomeGates(role, assessment.outcomes) : []),
      ];
    }
    requireThat(
      review.status === "complete" && review.outcomes,
      `${role} review is incomplete`,
    );
    return outcomeGates(role, review.outcomes);
  });
}
function reviewGates(state: Workflow, phase: Phase | "hosted") {
  return classifiedReviewGates(state, phase).map(({ id }) => id);
}
function protectedGateIds(gates: ReviewGate[]) {
  return new Set(gates.filter((gate) => gate.protected).map(({ id }) => id));
}
type WaiverMatch = {
  phase: Phase | "hosted";
  target: string;
  requestedAction?: string;
  gate?: string;
};
function matchesWaiver(waiver: Waiver, match: WaiverMatch) {
  return (
    waiver.phase === match.phase &&
    waiver.target === match.target &&
    (match.requestedAction === undefined ||
      waiver.requestedAction === match.requestedAction) &&
    (match.gate === undefined || waiver.failedGates.includes(match.gate))
  );
}
function waiverFor(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string | undefined,
  gate: string,
) {
  return state.waivers?.some((waiver) =>
    matchesWaiver(waiver, {
      phase,
      target: currentTarget(state, phase),
      requestedAction,
      gate,
    }),
  );
}
export function settled(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string,
) {
  const gates = reviewGates(state, phase);
  if (phase !== "hosted") {
    const assessments = state.assessments?.[phase] ?? [];
    for (const role of reviewRoles[phase]) {
      const review = roundOf(state, phase).reviews[role];
      if (review.status !== "degraded" && review.status !== "failed") continue;
      const gate = `${role}:review-evidence`;
      requireThat(
        assessments.some(
          (item) =>
            item.role === role &&
            validOutcomes(item.outcomes, assignedLenses(state, phase, role)),
        ) ||
          waiverFor(state, phase, "triage", gate) ||
          waiverFor(state, phase, requestedAction, gate),
        `${role} degraded evidence needs an exact scoped waiver of its review-evidence gate`,
      );
    }
  }
  const decisions = state.decisions[phase] ?? [];
  const actionable = gates.filter((gate) => !gate.endsWith(":review-evidence"));
  requireThat(
    decisions.length === actionable.length &&
      new Set(actionable).size === actionable.length &&
      actionable.every((gate) => decisions.some((item) => item.id === gate)),
    `${phase} findings need explicit triage`,
  );
  requireThat(
    !openQuestions(state, phase, requestedAction).length,
    `${phase} findings need user input or an exact scoped waiver`,
  );
  return decisions;
}
// Before head-keyed orchestration, one completed repair batch stood in for re-review.
function verdict(
  state: Workflow,
  phase: "implementation" | "hosted",
  requestedAction: string,
) {
  if (state.orchestration === "planner-v2") {
    requireThat(
      phase !== "implementation" || !state.repairs.implementation,
      "An implementation repair needs a fresh review on the repaired head before publication",
    );
    return clean(state, phase, requestedAction);
  }
  settled(state, phase, requestedAction);
  requireThat(
    !pendingFixes(state, phase, requestedAction) ||
      state.repairs[phase]?.status === "complete",
    `${phase} repairs require completed verification or an exact scoped waiver`,
  );
}
// A clean verdict: triaged, no open questions, and no unwaived fix left for a later round.
export function clean(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string,
) {
  settled(state, phase, requestedAction);
  requireThat(
    !pendingFixes(state, phase, requestedAction),
    `${phase} fixes need a repair and a fresh review round on the new head, or an exact scoped waiver`,
  );
}
export function assertActionGateDisposition(
  state: Workflow,
  phase: Phase | "hosted",
  requestedAction: string,
  target: string,
  liveArtifact?: { artifactUrl: string; targetBase?: string },
) {
  requireThat(nonempty(requestedAction), "Exact requested action is required");
  requireThat(
    target === currentTarget(state, phase),
    "Action target differs from the current exact artifact or head",
  );
  if (phase === "hosted" && liveArtifact)
    requireThat(
      liveArtifact.artifactUrl === state.publication?.artifactUrl &&
        liveArtifact.targetBase === state.publication?.targetBase,
      "Bookkeeping mismatch: live artifact or target base differs from publication",
    );
  if (phase !== "planning") verdict(state, phase, requestedAction);
  else if (state.orchestration === "planner-v2")
    clean(state, phase, requestedAction);
  else settled(state, phase, requestedAction);
}
function validatedPolicy(policy: DeliveryPolicy | undefined) {
  requireThat(policy, "Resolved delivery policy is required");
  requireThat(
    ["github", "gitlab"].includes(policy.provider) &&
      nonempty(policy.repository) &&
      ["required", "not-required", "none", "unknown"].includes(policy.ci) &&
      ["required", "not-required", "unknown"].includes(policy.reviewer) &&
      (policy.ci !== "none" ||
        (policy.provider === "gitlab" &&
          policy.reviewer === "required" &&
          policy.reviewerKind === "nitro")) &&
      nonempty(policy.source) &&
      /^[a-f0-9]{64}$/.test(policy.sourceFingerprint) &&
      (policy.reviewer !== "required" ||
        policy.reviewerKind === "genie" ||
        policy.reviewerKind === "nitro") &&
      (policy.reviewer === "required" || policy.reviewerKind === undefined) &&
      (policy.reviewerKind === undefined ||
        (policy.provider === "github" && policy.reviewerKind === "genie") ||
        (policy.provider === "gitlab" && policy.reviewerKind === "nitro")),
    "Invalid delivery policy",
  );
  return policy;
}

export function receipt(
  input: Partial<Receipt>,
  policy?: DeliveryPolicy,
): Receipt {
  const reviewerRequired = policy?.reviewer === "required";
  let policyUrlValid = true;
  if (policy && input.artifactUrl) {
    const url = new URL(input.artifactUrl);
    const repositoryPath = `/${policy.repository}/`;
    policyUrlValid =
      (policy.provider === "github" && url.hostname === "github.com") ||
      (policy.provider === "gitlab" && url.hostname === "git.fullscript.io");
    policyUrlValid &&= url.pathname.startsWith(repositoryPath);
  }
  requireThat(
    nonempty(input.artifactUrl) &&
      /^https:\/\//.test(input.artifactUrl) &&
      nonempty(input.head) &&
      input.ready === true &&
      nonempty(input.evidence) &&
      policyUrlValid &&
      (!policy ||
        (reviewerRequired
          ? input.reviewer === policy.reviewerKind
          : input.reviewer === undefined)),
    "Finish must supply observed Ready artifact, head, policy-aligned reviewer and source evidence",
  );
  return {
    artifactUrl: input.artifactUrl,
    head: input.head,
    ...(input.targetBase ? { targetBase: input.targetBase } : {}),
    ...(input.reviewer ? { reviewer: input.reviewer } : {}),
    ready: true,
    evidence: input.evidence,
  };
}
export type SlotVerification =
  | {
      kind: "adoptable";
      agentId: string;
      report: ImplementerReport;
      quiet: boolean;
    }
  | { kind: "none" }
  | { kind: "unobservable"; reason: string; cause?: "not-quiet" | "no-report" };
type SlotVerifier = (
  state: Workflow,
  entry: Worker,
  attempts: (Review & { agentId: string })[],
) => Promise<SlotVerification>;

function archivedPublication(state: Workflow) {
  return state.orchestration === "planner-v2"
    ? state.history?.findLast((batch) => batch.publication)
    : undefined;
}

async function requireContinuationSafe(
  state: Workflow,
  phases: Input["allowedPhases"],
  verify: SlotVerifier | undefined,
) {
  const inProgress = blockingInFlight(state);
  requireThat(
    !inProgress.length,
    `Continuation cannot reset while ${inProgress.join(", ")} is in flight; run \`tick\``,
  );
  const implementers = workers(state).filter(
    ({ kind }) => kind === "implementer",
  );
  const delivery = deliveryStep(state, implementers);
  if (delivery?.result === "awaiting-user") throw new Error(delivery.gate);
  if (delivery?.result === "changed")
    throw new Error(`Run \`${delivery.next.action}\`: ${delivery.next.detail}`);

  for (const phase of ["implementation", "hosted"] as const) {
    const repair = state.repairs[phase];
    requireThat(
      repair?.status !== "started" || repair.session?.status !== "complete",
      `Consume the ${phase} repair report at ${repair?.session?.report?.head} through \`repair\` with stage \`complete\``,
    );
  }
  const planning = Array.isArray(phases) && phases.includes("planning");
  const implementation =
    Array.isArray(phases) && phases.includes("implementation");
  for (const entry of implementers) {
    const { name, worker } = entry;
    const resets =
      name === "handoff"
        ? planning
        : name === "implementation-repair"
          ? planning || implementation
          : true;
    if (!resets) continue;
    const failed = worker.status === "failed";
    const attempts = (worker.attempts ?? []).filter(
      (attempt) =>
        failed || ["undelivered", "superseded"].includes(attempt.status),
    );
    if (failed) attempts.push(worker);
    const identified = attempts.filter(
      (attempt): attempt is Review & { agentId: string } =>
        nonempty(attempt.agentId),
    );
    if (!identified.length) continue;
    requireThat(
      verify,
      `Cannot verify ${name} attempts; run \`tick\` and use the runner's continuation entrypoint`,
    );
    const outcome = await verify(state, entry, identified);
    if (outcome.kind === "adoptable") {
      const {
        agentId,
        report: { branch, head },
      } = outcome;
      throw new Error(
        `Run \`adopt\` for ${name} session ${agentId} at ${branch}@${head} before continuing`,
      );
    }
    if (outcome.kind === "unobservable")
      throw new Error(
        `Cannot verify ${name} attempts; run \`tick\`: ${outcome.reason}`,
      );
  }
  const hosted = state.repairs.hosted;
  if (
    hosted?.status === "complete" &&
    hosted.head &&
    hosted.head !== state.publication?.head
  ) {
    const step = nextStep(state);
    if (step.result === "changed")
      throw new Error(
        `Hosted repair head ${hosted.head} is not republished; run \`${step.next.action}\`: ${step.next.detail}`,
      );
    requireThat(
      implementation,
      `Hosted repair head ${hosted.head} is not republished; use an implementation-scoped \`continuation\``,
    );
  }
  requireThat(
    !planning || state.handoff?.status !== "complete",
    "Continuation keeps the completed handoff; run a `continuation` without planning, or start a new workflow with a new accepted plan to replan",
  );
}

function continuationHead(state: Workflow) {
  const fingerprint = state.rounds.planning?.fingerprint;
  const authorization = state.currentAuthorization;
  const carried =
    authorization &&
    !authorization.allowedPhases.includes("planning") &&
    state.history?.at(-1)?.handoff?.status === "complete" &&
    authorization.expectedHead !== fingerprint
      ? authorization.expectedHead
      : undefined;
  return (
    latestHead(state) ??
    carried ??
    (state.handoff?.status === "complete"
      ? state.handoff.report?.head
      : fingerprint)
  );
}

export async function transition(
  path: string,
  action: string,
  input: Input,
  verify?: SlotVerifier,
) {
  return locked(path, async (state) => {
    requireCurrentReviewMode(state);
    if (action !== "continuation")
      requireThat(!state.finished, "Workflow already finished");
    if (action === "policy") {
      requireThat(
        !state.publication,
        "Delivery policy must be resolved before publication",
      );
      const policy = validatedPolicy(input.deliveryPolicy);
      requireThat(
        !state.deliveryPolicy || state.currentAuthorization,
        "Delivery policy is already recorded",
      );
      state.deliveryPolicy = policy;
    } else if (action === "continuation") {
      if (
        input.batchId === state.batchId &&
        input.authorizationSource ===
          state.currentAuthorization?.authorizationSource &&
        input.purpose === state.currentAuthorization?.purpose &&
        input.expectedHead === state.currentAuthorization?.expectedHead &&
        input.artifactUrl === state.currentAuthorization?.artifactUrl &&
        JSON.stringify(input.allowedPhases) ===
          JSON.stringify(state.currentAuthorization?.allowedPhases)
      )
        return state;
      await requireContinuationSafe(state, input.allowedPhases, verify);
      requireThat(
        nonempty(input.batchId) &&
          input.batchId !== state.batchId &&
          nonempty(input.authorizationSource) &&
          nonempty(input.purpose) &&
          Array.isArray(input.allowedPhases) &&
          input.allowedPhases.length > 0 &&
          new Set(input.allowedPhases).size === input.allowedPhases.length &&
          input.allowedPhases.every((phase) =>
            ["planning", "implementation", "hosted"].includes(phase),
          ) &&
          nonempty(input.expectedHead),
        "Continuation requires explicit bounded authorization and expected head",
      );
      const currentHead =
        state.orchestration === "planner-v2"
          ? continuationHead(state)
          : (state.repairs.hosted?.head ??
            state.repairs.implementation?.head ??
            state.publication?.head ??
            state.rounds.implementation?.head);
      const previousPublication =
        state.publication ?? archivedPublication(state)?.publication;
      requireThat(
        input.expectedHead === currentHead &&
          (!previousPublication ||
            input.artifactUrl === previousPublication.artifactUrl),
        "Bookkeeping mismatch: continuation head or artifact identity differs from recorded state",
      );
      state.history ??= [];
      requireThat(
        !state.history.some((batch) => batch.batchId === input.batchId),
        "Continuation batch identity is already historical",
      );
      state.history.push({
        batchId: state.batchId ?? "legacy-initial",
        authorization:
          state.currentAuthorization &&
          structuredClone(state.currentAuthorization),
        artifactUrl: state.publication?.artifactUrl,
        rounds: structuredClone(state.rounds),
        ...(state.priorRounds
          ? { priorRounds: structuredClone(state.priorRounds) }
          : {}),
        handoff: state.handoff && structuredClone(state.handoff),
        decisions: structuredClone(state.decisions),
        assessments: structuredClone(state.assessments),
        waivers: structuredClone(state.waivers),
        repairs: structuredClone(state.repairs),
        publication: state.publication && structuredClone(state.publication),
        hosted: state.hosted && structuredClone(state.hosted),
        finished: state.finished,
      });
      state.batchId = input.batchId;
      state.currentAuthorization = {
        authorizationSource: input.authorizationSource,
        purpose: input.purpose,
        allowedPhases: input.allowedPhases,
        expectedHead: input.expectedHead,
        ...(input.artifactUrl ? { artifactUrl: input.artifactUrl } : {}),
      };
      const planning = input.allowedPhases.includes("planning");
      const implementation =
        planning || input.allowedPhases.includes("implementation");
      if (planning) {
        state.rounds = {};
        delete state.priorRounds;
        delete state.handoff;
      } else if (implementation) {
        delete state.rounds.implementation;
        delete state.priorRounds?.implementation;
      } else {
        // A hosted reset restarts batch numbering without losing the verdict for the published head.
        if (state.rounds.implementation) state.rounds.implementation.cycle = 0;
        if (state.priorRounds?.implementation)
          state.priorRounds.implementation =
            state.priorRounds.implementation.filter(
              ({ round }) => !round.cycle,
            );
      }
      delete state.priorRounds?.hosted;
      const reopened = (phase: Phase | "hosted") =>
        phase === "hosted" ||
        (phase === "planning" ? planning : implementation);
      state.decisions = Object.fromEntries(
        Object.entries(state.decisions).filter(
          ([phase]) => !reopened(phase as Phase),
        ),
      );
      state.assessments = Object.fromEntries(
        Object.entries(state.assessments).filter(
          ([phase]) => !reopened(phase as Phase),
        ),
      );
      state.waivers = state.waivers.filter((waiver) => !reopened(waiver.phase));
      delete state.repairs.hosted;
      if (implementation) {
        delete state.repairs.implementation;
        delete state.publication;
      }
      delete state.hosted;
      delete state.hostedMonitor;
      delete state.finished;
    } else if (action === "order") {
      requireOrchestration(state);
      const { id, op, constraint, authorizationSource, roundLimit } = input;
      requireThat(
        roundLimit === undefined ||
          (op !== "retire" && (roundLimit === 4 || roundLimit === 5)),
        "Standing order roundLimit must be 4 or 5 on add or amend, and absent on retire",
      );
      const known = (state.standingOrders ?? []).some(
        (change) => change.id === id,
      );
      const active = effectiveOrders(state).some((order) => order.id === id);
      requireThat(
        nonempty(id) &&
          nonempty(authorizationSource) &&
          (op === "add" || op === "amend" || op === "retire") &&
          (op === "retire" ? constraint === undefined : nonempty(constraint)) &&
          (op === "add" ? !known : active),
        "Standing order changes need op add (unused id), amend or retire (active id), a constraint except on retire, and an authorization source",
      );
      state.standingOrders ??= [];
      state.standingOrders.push({
        id,
        op,
        ...(constraint ? { constraint } : {}),
        ...(roundLimit !== undefined && { roundLimit }),
        authorizationSource,
      });
    } else if (action === "triage") {
      const phase = input.phase === "hosted" ? "hosted" : phaseOf(input.phase);
      // A published round's triage is final; a local round on a hosted repair head is not yet published.
      const publishedRound =
        state.orchestration === "planner-v2"
          ? state.publication !== undefined &&
            (state.rounds.implementation?.cycle ?? 0) !==
              implementationCycle(state)
          : state.publication !== undefined;
      requireThat(
        !(phase === "planning"
          ? state.handoff
          : phase === "implementation"
            ? publishedRound
            : state.repairs.hosted),
        "Triage is already consumed by the next phase",
      );
      requireThat(
        input.assessments === undefined,
        "Triage takes no fallback assessments; a degraded reviewer needs `retry-launch` or an exact `waiver` of its review-evidence gate",
      );
      if (phase !== "hosted") {
        const missing = unwaivedDegraded(state, phase);
        requireThat(
          !missing.length,
          `${missing.join(", ")} degraded; \`retry-launch\` it or record an exact \`waiver\` of its review-evidence gate before triage`,
        );
      }
      const gates = classifiedReviewGates(state, phase, []);
      const ids = gates
        .map(({ id }) => id)
        .filter((id) => !id.endsWith(":review-evidence"));
      requireThat(
        Array.isArray(input.decisions) &&
          input.decisions.length === ids.length &&
          new Set(input.decisions.map((decision: Decision) => decision.id))
            .size === ids.length &&
          input.decisions.every(
            (decision: Decision) =>
              ids.includes(decision.id) &&
              ["fix", "dismiss", "question"].includes(decision.action) &&
              nonempty(decision.reason),
          ),
        "Every finding needs one explicit decision and reason",
      );
      const protectedIds = protectedGateIds(gates);
      for (const decision of input.decisions) {
        const { action, severity, scope } = decision as Decision;
        requireThat(
          (severity === undefined && scope === undefined) ||
            (action === "fix" &&
              (severity === undefined ||
                severity === "critical" ||
                severity === "noncritical") &&
              (scope === undefined || scope === "in" || scope === "out")),
          "Only fix decisions can carry severity (critical or noncritical) and scope (in or out)",
        );
        requireThat(
          decision.action !== "dismiss" || !protectedIds.has(decision.id),
          `Cannot dismiss protected gate ${decision.id}; use \`fix\`, \`question\`, or an exact scoped \`waiver\``,
        );
      }
      state.decisions[phase] = input.decisions;
    } else if (action === "waiver") {
      const phase = input.phase === "hosted" ? "hosted" : phaseOf(input.phase);
      const target = currentTarget(state, phase);
      const gates = reviewGates(state, phase);
      requireThat(
        nonempty(input.target) && input.target === target,
        "Waiver target differs from the current exact artifact or head",
      );
      requireThat(
        nonempty(input.requestedAction) &&
          nonempty(input.reason) &&
          Array.isArray(input.failedGates) &&
          input.failedGates.length > 0 &&
          new Set(input.failedGates).size === input.failedGates.length &&
          input.failedGates.every((gate) => gates.includes(gate)),
        "Waiver requires an exact action, reason, and current failed gates",
      );
      state.waivers ??= [];
      requireThat(
        !state.waivers.some((waiver) =>
          matchesWaiver(waiver, {
            phase,
            target,
            requestedAction: input.requestedAction,
          }),
        ),
        "A waiver for this phase, target, and action is already recorded",
      );
      state.waivers.push({
        phase,
        target,
        requestedAction: input.requestedAction,
        failedGates: input.failedGates,
        reason: input.reason,
      });
    } else if (action === "repair") {
      requireThat(
        input.phase === "implementation" || input.phase === "hosted",
        "Invalid repair phase",
      );
      const phase = input.phase as "implementation" | "hosted";
      const decisions = settled(
        state,
        phase,
        phase === "implementation" ? "publication" : "finish",
      );
      if (input.stage === "start") {
        requireThat(
          !state.orchestration,
          "Orchestrated repairs start through the runner's fresh implementer dispatch",
        );
        requireThat(
          !state.repairs[phase] &&
            decisions.some((decision) => decision.action === "fix"),
          "Only one applicable repair batch is allowed",
        );
        state.repairs[phase] = { status: "started" };
      } else {
        requireThat(
          input.stage === "complete" &&
            state.repairs[phase]?.status === "started" &&
            (!state.orchestration ||
              (state.repairs[phase]?.session?.status === "complete" &&
                reportsHead(state.repairs[phase]?.session, input.head))) &&
            nonempty(input.head) &&
            nonempty(input.verification),
          "Repair completion requires a started batch, the exact verified head from the repair report, and named verification",
        );
        Object.assign(state.repairs[phase], {
          status: "complete",
          head: input.head,
          verification: input.verification,
        });
      }
    } else if (action === "publication") {
      const republication =
        state.orchestration === "planner-v2" && state.publication !== undefined;
      verdict(state, "implementation", "publication");
      if (republication)
        requireThat(
          state.repairs.hosted?.status === "complete" &&
            (state.rounds.implementation?.cycle ?? 0) ===
              implementationCycle(state),
          "Republication requires a completed hosted repair and a clean local round on the resulting head",
        );
      else requireThat(!state.publication, "Publication already recorded");
      requireThat(
        nonempty(input.targetBase) &&
          /^[a-f0-9]{40,64}$/.test(input.targetBase),
        "Publication requires the exact target-base SHA",
      );
      // A continuation reopens local review, not the identity of the Ready artifact.
      const archived = state.publication
        ? undefined
        : archivedPublication(state);
      const previousPublication = state.publication ?? archived?.publication;
      const archivedRepair = archived?.repairs.hosted;
      const reconciledBase =
        state.repairs.hosted?.targetBase ??
        (archivedRepair?.status === "complete" &&
        archivedRepair.head !== archived?.publication?.head
          ? archivedRepair.targetBase
          : undefined);
      requireThat(
        !reconciledBase || input.targetBase === reconciledBase,
        "Republication target base differs from the reconciled base",
      );
      const policy = validatedPolicy(state.deliveryPolicy);
      requireThat(
        policy.ci !== "unknown" && policy.reviewer !== "unknown",
        "Unknown delivery policy blocks publication",
      );
      requireThat(
        input.policySourceFingerprint === policy.sourceFingerprint,
        "Delivery policy source changed since handoff; re-resolve policy before publication",
      );
      const observed = receipt(input, policy);
      requireThat(
        observed.head ===
          (state.orchestration === "planner-v2"
            ? state.rounds.implementation?.head
            : (state.repairs.implementation?.head ??
              state.rounds.implementation?.head)),
        "Publication head differs from the head with a clean review verdict",
      );
      if (previousPublication)
        requireThat(
          observed.artifactUrl === previousPublication.artifactUrl &&
            observed.reviewer === previousPublication.reviewer,
          "Republication artifact differs from publication",
        );
      if (republication && state.publication) {
        state.priorRounds ??= {};
        state.priorRounds.hosted ??= [];
        state.priorRounds.hosted.push({
          publication: state.publication,
          ...(state.hosted ? { hosted: state.hosted } : {}),
          ...(state.decisions.hosted
            ? { decisions: state.decisions.hosted }
            : {}),
          ...(state.repairs.hosted ? { repair: state.repairs.hosted } : {}),
        });
        delete state.decisions.hosted;
        delete state.repairs.hosted;
        delete state.hosted;
        delete state.hostedMonitor;
      }
      const unmonitored =
        policy.ci === "not-required" && policy.reviewer === "not-required";
      if (state.orchestration && !unmonitored) {
        const deadlineMs = input.deadlineMs ?? 30 * 60_000;
        requireThat(
          Array.isArray(input.probeCommand) &&
            input.probeCommand.length > 0 &&
            input.probeCommand.every(nonempty) &&
            Number.isInteger(deadlineMs) &&
            deadlineMs > 0 &&
            deadlineMs <= 3_600_000,
          "Orchestrated publication needs the Finish-owned read-only probe argv and a deadline of at most 1h",
        );
        const { values } = parseArgs({
          args: input.probeCommand.slice(1),
          options: {
            "ci-policy": { type: "string" },
            reviewer: { type: "string" },
          },
          strict: false,
        });
        for (const [flag, expected] of [
          ["ci-policy", policy.ci],
          ["reviewer", policy.reviewerKind ?? "none"],
        ] as const) {
          const actual = values[flag];
          requireThat(
            actual === expected,
            `Finish probe --${flag} ${actual || "(missing)"} does not match recorded policy ${expected}`,
          );
        }
        state.hostedMonitor = {
          probeCommand: input.probeCommand,
          deadline: new Date(Date.now() + deadlineMs).toISOString(),
        };
        state.hosted = { ...observed, status: "waiting", findings: [] };
      }
      state.publication = observed;
      const cooldown = state.providerCooldown;
      const now = Date.now();
      if (
        cooldown?.host === new URL(observed.artifactUrl).hostname &&
        Date.parse(cooldown.until) <= now &&
        !liveProviderProbe(state, now)
      )
        delete state.providerCooldown;
      if (unmonitored) {
        state.hosted = {
          ...observed,
          status: "completed",
          findings: [],
          evidence: `${observed.evidence} Hosted CI and automated review are not required by ${policy.source}.`,
        };
      }
    } else if (action === "finish") {
      const unsettled = unsettledConsult(state);
      requireThat(
        !unsettled.length,
        `Finish waits for the current consult to settle: ${unsettled.join(", ")}`,
      );
      verdict(state, "hosted", "finish");
      const current = state.orchestration === "planner-v2";
      requireThat(
        !current || !state.repairs.hosted,
        "A hosted repair head needs a clean local round and republication before finish",
      );
      const final = receipt(input, validatedPolicy(state.deliveryPolicy));
      requireThat(
        final.artifactUrl === state.publication?.artifactUrl &&
          final.reviewer === state.publication.reviewer,
        "Final artifact differs from publication",
      );
      const expectedHead = current
        ? state.publication.head
        : (state.repairs.hosted?.head ?? state.publication.head);
      requireThat(
        final.head === expectedHead,
        "Final observed head differs from reviewed or repaired head",
      );
      state.finished = final.evidence;
      state.publication = final;
    } else throw new Error(`Unknown transition ${action}`);
    return state;
  });
}
