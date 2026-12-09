import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { realpathSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { array, assertArtifact, github, object } from "./github-feedback.ts";

export type RecordValue = Record<string, unknown>;
export type ProbeOptions = {
  artifactUrl: string;
  head: string;
  ciPolicy: "required" | "not-required" | "none";
  reviewer?: "genie" | "nitro";
  botLogin?: string;
  policyEvidence: string;
  classification?: "standard" | "removal-only";
  draft?: boolean;
};
export type Command = (
  program: string,
  args: string[],
  input?: string,
) => string;
export type ProbeResult = {
  status: "waiting" | "completed" | "awaiting-user" | "failed";
  head: string;
  artifactUrl: string;
  reviewer?: "genie" | "nitro";
  ready: boolean | null;
  evidence: string;
  findings: RecordValue[];
  artifactRead: boolean;
  lightweight?: LightState;
  transient?: Transient;
};

type Transient = {
  kind:
    | "read-failed"
    | "rate-limited"
    | "pipeline-missing"
    | "pipeline-changed";
  retryAt?: string;
};
class ProbeError extends Error {
  readonly transient?: Transient;

  constructor(message: string, transient?: Transient) {
    super(message);
    this.transient = transient;
  }
}
export class ReadFailure extends ProbeError {
  readonly code: string | undefined;
  readonly exitStatus: number | null;
  readonly httpStatus: number | undefined;

  constructor(
    message: string,
    transient: Transient | undefined,
    code: string | undefined,
    exitStatus: number | null,
    httpStatus: number | undefined,
  ) {
    super(message, transient);
    this.code = code;
    this.exitStatus = exitStatus;
    this.httpStatus = httpStatus;
  }
}

type CommandResult = Pick<
  SpawnSyncReturns<string>,
  "error" | "status" | "signal" | "stdout" | "stderr"
>;
// Leave room for the runner's 60-second safety buffer within the Date range.
const maxRetryAtMs = 8.64e15 - 60_000;

function resetTime(output: string, now: number) {
  const deadlines = Array.from(
    output.matchAll(
      /^(RateLimit-ResetTime|RateLimit-Reset|Retry-After):[ \t]*([^\r\n]+)/gim,
    ),
    ([, header, value]) => {
      const text = value.trim();
      if (!/^\d+$/.test(text))
        return /\d{1,2}:\d{2}:\d{2}/.test(text) ? Date.parse(text) : NaN;
      const seconds = Number(text) * 1000;
      return header.toLowerCase() === "retry-after" ? now + seconds : seconds;
    },
  ).filter(
    (time) => Number.isFinite(new Date(time).getTime()) && time <= maxRetryAtMs,
  );
  return deadlines.length
    ? new Date(Math.max(...deadlines)).toISOString()
    : undefined;
}

export function classifyRead(
  program: string,
  args: string[],
  result: CommandResult,
  now: number,
): string | ReadFailure {
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
  const provider = program === "gh" || program === "glab";
  const fail = (transient?: Transient, httpStatus?: number) =>
    new ReadFailure(
      `${args.includes("POST") ? "Nitro request command" : "Read-only command"} failed: ${program} ${args.slice(0, 2).join(" ")}; ${result.error?.message || result.stderr?.trim() || result.signal || `exit ${result.status}`}`,
      transient,
      code,
      result.status,
      httpStatus,
    );
  const readFailed = { kind: "read-failed" } as const;
  if (result.error || result.signal) {
    if (code === "ETIMEDOUT" || result.signal) return fail(readFailed);
    return fail(
      provider && !["ENOENT", "EACCES", "EPERM", "ENOEXEC"].includes(code ?? "")
        ? readFailed
        : undefined,
    );
  }
  if (result.status === 0) return result.stdout;
  if (!provider) return fail();
  const marker =
    /\(HTTP (\d{3})\)/.exec(result.stderr) ??
    (program === "glab" ? /^glab: HTTP (\d{3})\b/m.exec(result.stderr) : null);
  const http = marker ? Number(marker[1]) : undefined;
  if (http === 429) {
    // A reset time needs response headers from the failed read.
    const retryAt = resetTime(`${result.stdout}\n${result.stderr}`, now);
    return fail(
      { kind: "rate-limited", ...(retryAt ? { retryAt } : {}) },
      http,
    );
  }
  if (http === 408 || (http !== undefined && http >= 500 && http < 600))
    return fail(readFailed, http);
  if (
    http === 401 ||
    http === 403 ||
    http === 404 ||
    (program === "gh" && result.status === 4)
  )
    return fail(undefined, http);
  // gh pr checks deliberately uses nonzero exit codes for pending/failed CI.
  if (
    program === "gh" &&
    args[0] === "pr" &&
    args[1] === "checks" &&
    (result.status === 1 || result.status === 8)
  )
    return result.stdout;
  return fail(readFailed, http);
}

export const snapshotBudgetMs = 20_000;
export function snapshotCommand(budget = snapshotBudgetMs): Command {
  const deadline = performance.now() + budget;
  return (program, args, input) => {
    const timeout = Math.floor(deadline - performance.now());
    const result =
      timeout > 0
        ? spawnSync(program, args, {
            encoding: "utf8",
            input,
            timeout,
            killSignal: "SIGKILL",
            maxBuffer: 32 * 1024 * 1024,
          })
        : {
            error: Object.assign(new Error("Hosted snapshot budget elapsed"), {
              code: "ETIMEDOUT",
            }),
            status: null,
            signal: null,
            stdout: "",
            stderr: "",
          };
    const output = classifyRead(program, args, result, Date.now());
    if (output instanceof ReadFailure) throw output;
    return output;
  };
}

/** One read-only snapshot. `completed` means collected, never semantically approved. */
export function probeHosted(
  options: ProbeOptions,
  run: Command = snapshotCommand(),
): ProbeResult {
  const result: ProbeResult = {
    status: "awaiting-user",
    head: options.head,
    artifactUrl: options.artifactUrl,
    ...(options.reviewer ? { reviewer: options.reviewer } : {}),
    ready: null,
    artifactRead: false,
    evidence: "",
    findings: [],
  };
  try {
    if (
      !/^[a-f0-9]{40,64}$/.test(options.head) ||
      !options.policyEvidence.trim() ||
      (options.reviewer && !options.botLogin)
    )
      throw new Error(
        "Explicit full head, policy evidence, and configured reviewer identity are required",
      );
    const url = new URL(options.artifactUrl);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("Invalid artifact URL");
    if (options.ciPolicy === "none" && options.reviewer !== "nitro")
      throw new Error("CI policy `none` requires Nitro on Fullscript GitLab");
    if (
      options.reviewer === "nitro" ||
      (!options.reviewer && url.pathname.includes("/-/merge_requests/"))
    )
      gitlab(options, url, run, result);
    else if (url.hostname === "github.com") github(options, url, run, result);
    else throw new Error("Unknown provider or reviewer policy");
  } catch (error) {
    const transient = error instanceof ProbeError && error.transient;
    if (transient) {
      result.transient = transient;
      result.findings = [];
    }
    result.status = transient ? "waiting" : "awaiting-user";
    result.evidence = error instanceof Error ? error.message : String(error);
  }
  result.findings = result.findings.map((finding, index) => ({
    id: `${finding.kind}:${finding.id ?? index}:${index}`,
    evidence: JSON.stringify(finding),
  }));
  return result;
}

function gitlabEndpoint(
  options: ProbeOptions,
  url: URL,
  nitro = options.reviewer === "nitro",
) {
  const match = url.pathname.match(/^\/(.+)\/-\/merge_requests\/(\d+)\/?$/);
  if (
    !match ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(options.head) ||
    (nitro &&
      (url.hostname !== "git.fullscript.io" ||
        options.reviewer !== "nitro" ||
        options.botLogin !== "nitro" ||
        !["required", "none"].includes(options.ciPolicy)))
  )
    throw new Error(
      nitro
        ? "Nitro requires explicit Fullscript GitLab policy and exact nitro identity"
        : "Invalid GitLab artifact or head",
    );
  const project = encodeURIComponent(match[1]);
  return {
    project,
    endpoint: `projects/${project}/merge_requests/${match[2]}`,
  };
}

type LightState = {
  head: unknown;
  pipelineStatus: unknown;
  noteCount: unknown;
  updatedAt: unknown;
};
function lightState(mr: RecordValue): LightState {
  return {
    head: mr.sha,
    pipelineStatus: mr.head_pipeline ? object(mr.head_pipeline).status : null,
    noteCount: mr.user_notes_count,
    updatedAt: mr.updated_at,
  };
}

function includedJson(output: string): unknown {
  return JSON.parse(
    output.startsWith("HTTP/")
      ? output.replace(/^HTTP\/[^]*?\r?\n\r?\n/u, "")
      : output,
  );
}

function providerError(error: unknown) {
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof ProbeError && error.transient
      ? { transient: error.transient }
      : {}),
  };
}

export function probeLightweight(
  options: ProbeOptions,
  run: Command = snapshotCommand(),
) {
  try {
    const url = new URL(options.artifactUrl);
    const { endpoint } = gitlabEndpoint(options, url);
    const lightweight = lightState(
      object(
        includedJson(
          run("glab", [
            "api",
            "--hostname",
            url.hostname,
            "--include",
            endpoint,
          ]),
        ),
      ),
    );
    if (
      typeof lightweight.head !== "string" ||
      typeof lightweight.updatedAt !== "string" ||
      !Number.isSafeInteger(lightweight.noteCount) ||
      (lightweight.pipelineStatus !== null &&
        typeof lightweight.pipelineStatus !== "string")
    )
      throw new Error("Incomplete lightweight GitLab MR evidence");
    return { lightweight };
  } catch (error) {
    return providerError(error);
  }
}

export const nitroVersionWaitMs = 60_000;
export async function requestNitro(
  options: ProbeOptions,
  run: Command = snapshotCommand(nitroVersionWaitMs + snapshotBudgetMs),
  now = () => performance.now(),
  wait = delay,
) {
  try {
    const url = new URL(options.artifactUrl);
    const { endpoint } = gitlabEndpoint(options, url, true);
    const args = ["api", "--hostname", url.hostname, "--include"];
    const { head } = options;
    const policyScript = fileURLToPath(
      new URL(
        "../../nitro-review-feedback/scripts/nitro-request-policy.ts",
        import.meta.url,
      ),
    );
    const deadline = now() + nitroVersionWaitMs;
    while (now() < deadline) {
      const [version] = array(
        includedJson(run("glab", [...args, `${endpoint}/versions?per_page=1`])),
      );
      // The target tip can advance without changing the published source head.
      if (version?.head_commit_sha === head && now() < deadline) {
        const mr = object(includedJson(run("glab", [...args, endpoint])));
        if (
          mr.sha !== head ||
          mr.draft !== (options.draft === true) ||
          mr.state !== "opened"
        )
          throw new Error(
            "Published head or draft state differs from the requested open MR",
          );
        const files =
          mr.changes_count === "1000+"
            ? 1001
            : /^\d+$/u.test(String(mr.changes_count))
              ? Number(mr.changes_count)
              : NaN;
        const body = run(process.execPath, [
          ...process.execArgv,
          policyScript,
          "final_implementation",
          options.classification ?? "standard",
          String(files),
        ]).trim();
        if (!body || body.includes("\n"))
          throw new Error("Nitro request policy returned no single note body");
        run("glab", [
          ...args,
          "--method",
          "POST",
          `${endpoint}/notes`,
          "--raw-field",
          `body=${body}`,
        ]);
        return { posted: true };
      }
      const remaining = deadline - now();
      if (remaining > 0) await wait(Math.min(2_000, remaining));
    }
    throw new Error(
      "Latest GitLab diff version did not show the published head within 60 seconds",
    );
  } catch (error) {
    return providerError(error);
  }
}

function gitlab(
  options: ProbeOptions,
  url: URL,
  run: Command,
  result: ProbeResult,
): void {
  const { endpoint, project } = gitlabEndpoint(options, url);
  const noCi = options.ciPolicy === "none";
  const nitro = options.reviewer === "nitro";
  const api = (path: string, first = false) => {
    const output = run("glab", ["api", "--hostname", url.hostname, path]);
    if (first) result.artifactRead = true;
    return object(JSON.parse(output));
  };
  const collectorPath = fileURLToPath(
    new URL(
      "../../nitro-review-feedback/scripts/gitlab-evidence-collect.ts",
      import.meta.url,
    ),
  );
  const pages = (path: string) => {
    const collected: {
      page: number;
      next_page: string;
      items: RecordValue[];
    }[] = [];
    for (let page = 1; page <= 1000; page++) {
      const rawPage = run("glab", [
        "api",
        "--hostname",
        url.hostname,
        "--include",
        `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
      ]);
      const response = object(
        JSON.parse(
          run(
            process.execPath,
            [...process.execArgv, collectorPath, "--parse-page"],
            rawPage,
          ),
        ),
      );
      if (
        response.page !== page ||
        typeof response.next_page !== "string" ||
        !["", String(page + 1)].includes(response.next_page)
      )
        throw new Error("Incomplete GitLab pagination");
      collected.push({
        page,
        next_page: response.next_page,
        items: array(response.items),
      });
      if (!response.next_page) return collected;
    }
    throw new Error("GitLab pagination limit exceeded");
  };
  const expectedPipeline = (read: RecordValue, previous?: RecordValue) => {
    const raw = read.head_pipeline;
    if (options.ciPolicy === "not-required") return undefined;
    if (noCi) {
      if (raw !== null && raw !== undefined)
        throw new Error(
          "CI policy is `none` but the MR has a head pipeline; re-resolve policy as `required`",
        );
      return undefined;
    }
    const pipeline = raw && object(raw);
    if (
      !pipeline ||
      pipeline.sha !== options.head ||
      (previous && pipeline.id !== previous.id)
    )
      throw previous
        ? new ProbeError("Pipeline changed during snapshot", {
            kind: "pipeline-changed",
          })
        : new ProbeError("No exact-head GitLab pipeline", {
            kind: "pipeline-missing",
          });
    return pipeline;
  };
  const mr = api(endpoint, true);
  result.lightweight = lightState(mr);
  assertArtifact(mr.sha, mr.draft, mr.state === "opened", options, result);
  const headPipeline = expectedPipeline(mr);
  const notePages = nitro ? pages(`${endpoint}/notes`) : [];
  const discussionPages = nitro ? pages(`${endpoint}/discussions`) : [];
  const versionPages = nitro ? pages(`${endpoint}/versions`) : [];
  const raw = {
    context: {
      artifact_lifecycle: "final_implementation",
      artifact_classification: options.classification ?? "standard",
    },
    mr,
    note_pages: notePages,
    discussion_pages: discussionPages,
    version_pages: versionPages,
  };
  const gatePath = fileURLToPath(
    new URL(
      "../../nitro-review-feedback/scripts/nitro-feedback-gate.ts",
      import.meta.url,
    ),
  );
  const receipt = nitro
    ? object(
        JSON.parse(
          run(
            process.execPath,
            [...process.execArgv, gatePath, "validate-gitlab-evidence"],
            JSON.stringify(raw),
          ),
        ),
      )
    : { completion_received: true, unresolved_nitro_discussions: [] };
  const ci: RecordValue[] = [];
  const seen = new Set<string>();
  const pipeline = (projectId: string | number, id: number): void => {
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !projectId ||
      projectId === "undefined"
    )
      throw new Error("Incomplete pipeline graph identity");
    const key = `${projectId}/${id}`;
    if (seen.has(key)) return;
    if (seen.size > 100) throw new Error("Pipeline graph limit exceeded");
    seen.add(key);
    const path = `projects/${projectId}/pipelines/${id}`;
    const info = api(path);
    ci.push({ kind: "pipeline", ...info });
    ci.push(
      ...pages(`${path}/jobs`)
        .flatMap((page) => page.items)
        .map((job) => ({ kind: "job", ...job })),
    );
    for (const bridge of pages(`${path}/bridges`).flatMap(
      (page) => page.items,
    )) {
      ci.push({ kind: "bridge", ...bridge });
      if (bridge.downstream_pipeline)
        pipeline(
          String(object(bridge.downstream_pipeline).project_id),
          Number(object(bridge.downstream_pipeline).id),
        );
    }
  };
  if (headPipeline) pipeline(project, Number(headPipeline.id));
  const final = api(endpoint);
  assertArtifact(
    final.sha,
    final.draft,
    final.state === "opened",
    options,
    result,
  );
  expectedPipeline(final, headPipeline);
  const notes = notePages.flatMap((page) => page.items);
  const request = notes.find((note) => note.id === receipt.request_note_id);
  const requestAt = Date.parse(String(request?.created_at));
  const currentReviewNote = (note: RecordValue) =>
    object(note.author).username === "nitro" &&
    Date.parse(String(note.created_at)) > requestAt &&
    (!note.position || object(note.position).head_sha === options.head);
  const unresolvedIds = receipt.unresolved_nitro_discussions;
  if (!Array.isArray(unresolvedIds))
    throw new Error("Incomplete Nitro discussion receipt");
  const unresolvedDiscussions = new Set(unresolvedIds);
  result.findings = notes.filter(currentReviewNote).map((note) => ({
    kind: "review-feedback",
    ...note,
    semanticTriageRequired: true,
  }));
  result.findings.push(
    ...discussionPages
      .flatMap((page) => page.items)
      .filter(
        (discussion) =>
          unresolvedDiscussions.has(discussion.id) ||
          array(discussion.notes).some(currentReviewNote),
      )
      .map((discussion) => ({
        ...discussion,
        kind: array(discussion.notes).some(currentReviewNote)
          ? "review-thread"
          : "stale-review-thread",
        semanticTriageRequired: true,
      })),
  );
  result.findings.push(
    ...ci.filter(
      (entry) =>
        entry.allow_failure !== true &&
        ["failed", "canceled"].includes(String(entry.status)),
    ),
  );
  const required = ci.filter((entry) => entry.allow_failure !== true);
  if (
    required.some(
      (entry) =>
        ![
          "success",
          "failed",
          "canceled",
          "created",
          "waiting_for_resource",
          "preparing",
          "pending",
          "running",
          "scheduled",
        ].includes(String(entry.status)),
    )
  )
    throw new Error(
      "Manual, skipped, or unknown GitLab CI state needs policy disposition",
    );
  result.status =
    !receipt.completion_received ||
    required.some((entry) =>
      [
        "created",
        "waiting_for_resource",
        "preparing",
        "pending",
        "running",
        "scheduled",
      ].includes(String(entry.status)),
    )
      ? "waiting"
      : "completed";
  result.evidence = JSON.stringify({
    raw,
    receipt,
    ci: noCi ? "none" : ci,
    paginationComplete: true,
    meaning: "Full raw feedback for semantic triage; not merge readiness",
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "artifact-url": { type: "string" },
      head: { type: "string" },
      reviewer: { type: "string" },
      "bot-login": { type: "string" },
      classification: { type: "string" },
      "ci-policy": { type: "string" },
      "policy-evidence": { type: "string" },
      lightweight: { type: "boolean" },
      "request-nitro": { type: "boolean" },
      draft: { type: "boolean" },
    },
    strict: true,
  });
  if (
    !values["artifact-url"] ||
    !values.head ||
    !["required", "not-required", "none"].includes(values["ci-policy"] ?? "") ||
    !["none", "genie", "nitro"].includes(values.reviewer ?? "") ||
    !values["policy-evidence"] ||
    (values.reviewer !== "none" && !values["bot-login"]) ||
    (values.classification &&
      !["standard", "removal-only"].includes(values.classification))
  )
    throw new Error(
      "Required: --artifact-url URL --head SHA --ci-policy required|not-required|none --reviewer none|genie|nitro --policy-evidence SOURCE [--bot-login POLICY_LOGIN] [--classification standard|removal-only] [--request-nitro]",
    );
  if (values.lightweight && values["request-nitro"])
    throw new Error("Choose only one probe mode");
  const options: ProbeOptions = {
    artifactUrl: values["artifact-url"],
    head: values.head,
    ciPolicy: values["ci-policy"] as ProbeOptions["ciPolicy"],
    ...(values.reviewer === "none"
      ? {}
      : { reviewer: values.reviewer as ProbeOptions["reviewer"] }),
    ...(values["bot-login"] ? { botLogin: values["bot-login"] } : {}),
    policyEvidence: values["policy-evidence"],
    classification: values.classification as ProbeOptions["classification"],
    draft: values.draft,
  };
  const result = values.lightweight
    ? probeLightweight(options)
    : values["request-nitro"]
      ? await requestNitro(options)
      : probeHosted(options);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
