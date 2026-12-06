// charter-contracts: pi-hosted
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classifyRead,
  type Command,
  type ProbeOptions,
  probeHosted,
  ReadFailure,
  snapshotCommand,
} from "../../skills/finish/scripts/hosted-probe.ts";

test("native Node workflow CLI prints usage without a TypeScript loader", () => {
  const script = fileURLToPath(
    new URL(
      "../../skills/herdr-orchestration/scripts/workflow.ts",
      import.meta.url,
    ),
  );
  const { error, status, stderr } = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
  });
  assert.ifError(error);
  assert.equal(status, 1, stderr);
  assert.equal(stderr, "Usage: workflow.ts STATE ACTION [INPUT.json]\n");
});

const head = "a".repeat(40);
const options: ProbeOptions = {
  artifactUrl: "https://github.com/owner/repo/pull/1",
  head,
  ciPolicy: "required",
  reviewer: "genie",
  botLogin: "configured-genie[bot]",
  policyEvidence: "fixture policy",
};
const bot = { login: options.botLogin, type: "Bot", id: 22 };

function github(
  overrides: {
    completion?: boolean;
    stale?: boolean;
    partial?: boolean;
    pending?: boolean;
    human?: boolean;
    checks?: unknown[] | string;
  } = {},
): Command {
  let reads = 0;
  return (program, args) => {
    assert.equal(program, "gh");
    assert.ok(!args.includes("--method"));
    if (args[0] === "pr")
      if (overrides.checks !== undefined)
        return typeof overrides.checks === "string"
          ? overrides.checks
          : JSON.stringify(overrides.checks);
    if (args[0] === "pr")
      return JSON.stringify([
        { name: "unit", bucket: overrides.pending ? "pending" : "pass" },
      ]);
    const path = args.at(-1) ?? "";
    if (path.endsWith("pulls/1"))
      return JSON.stringify({
        head: { sha: overrides.stale && reads++ > 0 ? "b".repeat(40) : head },
        draft: false,
        state: "open",
      });
    if (path.startsWith("users/"))
      return JSON.stringify({ ...bot, type: overrides.human ? "User" : "Bot" });
    if (path.includes("/reviews?"))
      return JSON.stringify([
        [
          {
            id: 1,
            body: `<!-- genie-run:123 -->\n\n## Genie review\n\nA defect needs semantic assessment\n\nReviewed \`${head}\` · production`,
            user: bot,
            commit_id: overrides.completion === false ? "b".repeat(40) : head,
            state: "COMMENTED",
            submitted_at: "2026-09-14T12:00:00Z",
          },
        ],
      ]);
    if (path.includes("/comments?")) return JSON.stringify([[], []]);
    if (args.includes("graphql")) {
      if (overrides.partial)
        return JSON.stringify({ data: {}, errors: [{ message: "partial" }] });
      if (args.some((arg) => arg.startsWith("id="))) {
        const second = args.includes("cursor=next");
        return JSON.stringify({
          data: {
            node: {
              comments: {
                nodes: [
                  {
                    id: second ? "c2" : "c1",
                    body: "Finding",
                    author: { login: options.botLogin },
                  },
                ],
                pageInfo: {
                  hasNextPage: !second,
                  endCursor: second ? null : "next",
                },
              },
            },
          },
        });
      }
      return JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [{ id: "thread", isResolved: false }],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        },
      });
    }
    throw new Error(`Unexpected command ${args.join(" ")}`);
  };
}

test("GREEN pi-hosted: collects complete exact-head feedback for semantic triage", () => {
  const result = probeHosted(options, github());
  assert.equal(result.status, "completed");
  assert.equal(result.ready, true);
  assert.equal(result.artifactRead, true);
  assert.match(result.evidence, /c2/);
  assert.equal(result.findings.length, 2);
  assert.ok(result.findings.every((finding) => finding.id && finding.evidence));
});

test("RED pi-hosted: stale bot review and pending required CI cannot complete", () => {
  assert.equal(
    probeHosted(options, github({ completion: false })).status,
    "waiting",
  );
  assert.equal(
    probeHosted(options, github({ pending: true })).status,
    "waiting",
  );
});

test("GREEN pi-hosted: all CI and reviewer policy combinations stay independent", () => {
  for (const ciPolicy of ["required", "not-required"] as const)
    for (const reviewer of ["genie", undefined] as const) {
      const result = probeHosted(
        {
          ...options,
          ciPolicy,
          reviewer,
          botLogin: reviewer ? options.botLogin : undefined,
        },
        github(),
      );
      assert.equal(result.status, "completed");
      assert.equal(JSON.parse(result.evidence).ciPolicy, ciPolicy);
    }
});

test("RED pi-hosted: required CI rejects empty or malformed command evidence", () => {
  for (const checks of [[], "", [{ name: "unit", bucket: "skipping" }]])
    assert.equal(
      probeHosted(options, github({ checks })).status,
      "awaiting-user",
    );
});

test("partial GraphQL, changed source, and unverified bot fail closed", () => {
  for (const override of [{ partial: true }, { stale: true }, { human: true }])
    assert.equal(
      probeHosted(options, github(override)).status,
      "awaiting-user",
    );
});

test("requires explicit reviewer bot identity and restricts Nitro policy host", () => {
  const noCall: Command = () => {
    throw new Error("Must not invoke provider");
  };
  assert.equal(
    probeHosted({ ...options, botLogin: "" }, noCall).status,
    "awaiting-user",
  );
  assert.equal(
    probeHosted({ ...options, reviewer: "nitro", botLogin: "nitro" }, noCall)
      .status,
    "awaiting-user",
  );
});

test("Nitro delegates chronology to canonical evidence validator and retrieves all CI graph pages", () => {
  const calls: string[] = [];
  let race: "missing" | "changed" | "helper" | undefined;
  const nitro: ProbeOptions = {
    artifactUrl: "https://git.fullscript.io/team/repo/-/merge_requests/1",
    head,
    ciPolicy: "required",
    reviewer: "nitro",
    botLogin: "nitro",
    policyEvidence: "Fullscript work policy",
  };
  const run: Command = (program, args, input) => {
    if (program !== "glab") {
      if (args.includes("--parse-page")) {
        if (race === "helper")
          return classifyOutput(program, args, {
            stderr: "Broken page parser",
          });
        assert.ok(
          args.some((arg) => arg.endsWith("gitlab-evidence-collect.ts")),
        );
        return execFileSync(program, args, {
          input,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        });
      }
      assert.ok(args.some((arg) => arg.endsWith("nitro-feedback-gate.ts")));
      assert.ok(args.includes("validate-gitlab-evidence"));
      const raw = JSON.parse(input ?? "");
      assert.equal(raw.note_pages.length, 2);
      assert.equal(raw.mr.sha, head);
      return JSON.stringify({ completion_received: true });
    }
    const path = args.at(-1) ?? "";
    calls.push(path);
    if (path.endsWith("merge_requests/1"))
      return JSON.stringify({
        sha: head,
        draft: false,
        state: "opened",
        head_pipeline:
          race === "missing"
            ? null
            : {
                id:
                  race === "changed" &&
                  calls.includes("projects/team%2Frepo/pipelines/2")
                    ? 3
                    : 2,
                sha: head,
              },
      });
    if (path.endsWith("pipelines/2"))
      return JSON.stringify({ id: 2, status: "success" });
    const second = path.endsWith("page=2");
    const notes = path.includes("/notes?");
    const items = notes
      ? [
          {
            id: second ? 2 : 1,
            body: "Complete review text",
            author: { username: "nitro" },
          },
        ]
      : [];
    return `HTTP/2 200\nx-page: ${second ? 2 : 1}\nx-next-page: ${notes && !second ? "2" : ""}\n\n${JSON.stringify(items)}`;
  };
  const result = probeHosted(nitro, run);
  assert.equal(result.status, "completed");
  assert.equal(result.findings.length, 2);
  assert.ok(calls.some((call) => call.includes("/bridges?")));
  for (const kind of ["missing", "changed", "helper"] as const) {
    calls.length = 0;
    race = kind;
    const observation = probeHosted(nitro, run);
    assert.equal(observation.artifactRead, true);
    assert.equal(observation.ready, true);
    assert.equal(
      observation.status,
      kind === "helper" ? "awaiting-user" : "waiting",
    );
    assert.equal(
      observation.transient?.kind,
      kind === "helper" ? undefined : `pipeline-${kind}`,
    );
    assert.deepEqual(observation.findings, []);
  }
});

test("rejects truncated GitLab pagination", () => {
  const nitro: ProbeOptions = {
    artifactUrl: "https://git.fullscript.io/team/repo/-/merge_requests/1",
    head,
    ciPolicy: "required",
    reviewer: "nitro",
    botLogin: "nitro",
    policyEvidence: "Fullscript work policy",
  };
  const result = probeHosted(nitro, (program, args, input) =>
    args.includes("--parse-page")
      ? execFileSync(program, args, {
          input,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        })
      : args.includes("--include")
        ? "HTTP/2 200\n\n[]"
        : JSON.stringify({
            sha: head,
            draft: false,
            state: "opened",
            head_pipeline: { id: 2, sha: head },
          }),
  );
  assert.equal(result.status, "awaiting-user");
  assert.match(result.evidence, /pagination/);
});

test("native Node probe CLI emits structured evidence without a TypeScript loader", () => {
  const script = fileURLToPath(
    new URL("../../skills/finish/scripts/hosted-probe.ts", import.meta.url),
  );
  const output = execFileSync(
    process.execPath,
    [
      script,
      "--artifact-url",
      options.artifactUrl,
      "--head",
      "invalid",
      "--ci-policy",
      "required",
      "--reviewer",
      "none",
      "--policy-evidence",
      "fixture",
    ],
    { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } },
  );
  const result = JSON.parse(output);
  assert.equal(result.status, "awaiting-user");
  assert.equal(result.artifactRead, false);
  assert.equal(result.ready, null);
});

const clock = Date.parse("2026-09-14T12:00:00Z");
const spawnResult = { status: 1, signal: null, stderr: "", stdout: "" };
type SpawnOverride = Partial<Parameters<typeof classifyRead>[2]>;
function classifyOutput(
  program: string,
  args: string[],
  override: SpawnOverride,
) {
  const value = classifyRead(
    program,
    args,
    { ...spawnResult, ...override },
    clock,
  );
  if (value instanceof ReadFailure) throw value;
  return value;
}

// Captured separately on stderr from the installed CLIs; none returned headers.
const ghNotFound = "gh: Not Found (HTTP 404)\n";
const glabNotFound = "glab: HTTP 404\n";
const ghChecksNotFound =
  "GraphQL: Could not resolve to a Repository with the name 'renehernandez/ax-a1b-nonexistent-repo'. (repository)\n";
const rateLimit403 = "gh: API rate limit exceeded (HTTP 403)\n";

test("provider failures use spawn, HTTP and exit signals in order", () => {
  for (const [program, notFound] of [
    ["gh", ghNotFound],
    ["glab", glabNotFound],
  ]) {
    for (const [override, kind, http] of [
      [{ stderr: notFound }, undefined, 404],
      [{ stderr: rateLimit403 }, undefined, 403],
      [{ stderr: "Unauthorized (HTTP 401)" }, undefined, 401],
      [{ stderr: "Timed out (HTTP 408)" }, "read-failed", 408],
      [{ stderr: "Unavailable (HTTP 503)" }, "read-failed", 503],
      [{ stderr: "Too Many Requests (HTTP 429)" }, "rate-limited", 429],
      [{ stderr: "connection reset" }, "read-failed", undefined],
      [{ signal: "SIGKILL", status: null }, "read-failed", undefined],
      [
        {
          error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
          stderr: notFound,
        },
        "read-failed",
        undefined,
      ],
      ...["ENOENT", "EACCES", "ENOEXEC"].map(
        (code) =>
          [
            { error: Object.assign(new Error(code), { code }) },
            undefined,
            undefined,
          ] as const,
      ),
    ] as const) {
      const result = classifyRead(
        program,
        ["api"],
        { ...spawnResult, ...override },
        clock,
      );
      assert.ok(result instanceof ReadFailure);
      assert.equal(result.transient?.kind, kind);
      assert.equal(result.httpStatus, http);
      assert.equal(
        result.exitStatus,
        "status" in override ? override.status : 1,
      );
      assert.equal(
        result.code,
        "error" in override ? override.error.code : undefined,
      );
    }
  }
});

test("gh pr checks honors HTTP failures ahead of its ordinary check statuses", () => {
  const checks = ["pr", "checks"];
  for (const status of [1, 8]) {
    for (const stdout of ["", "[]"]) {
      for (const [stderr, kind] of [
        ["Too Many Requests (HTTP 429)", "rate-limited"],
        ["Unavailable (HTTP 503)", "read-failed"],
        ["Unauthorized (HTTP 401)", undefined],
        [rateLimit403, undefined],
      ] as const) {
        const result = classifyRead(
          "gh",
          checks,
          { ...spawnResult, status, stdout, stderr },
          clock,
        );
        assert.ok(result instanceof ReadFailure);
        assert.equal(result.transient?.kind, kind);
      }
      assert.equal(classifyOutput("gh", checks, { status, stdout }), stdout);
    }
  }
  assert.equal(
    classifyOutput("gh", checks, {
      stdout: "(HTTP 429)",
      stderr: "Unrecognized (HTTP 422)",
    }),
    "(HTTP 429)",
  );
  assert.equal(classifyOutput("gh", checks, { stderr: ghChecksNotFound }), "");
  const unknown = classifyRead(
    "gh",
    checks,
    { ...spawnResult, status: 2 },
    clock,
  );
  assert.ok(unknown instanceof ReadFailure);
  assert.equal(unknown.transient?.kind, "read-failed");
  const auth = classifyRead("gh", checks, { ...spawnResult, status: 4 }, clock);
  assert.ok(auth instanceof ReadFailure);
  assert.equal(auth.transient, undefined);
});

const nitroOptions: ProbeOptions = {
  ...options,
  artifactUrl: "https://git.fullscript.io/team/repo/-/merge_requests/1",
  reviewer: "nitro",
  botLogin: "nitro",
};

test("a 429 on the first MR read stops the snapshot without a reset time", () => {
  const reads: string[][] = [];
  const result = probeHosted(nitroOptions, (program, args) => {
    reads.push(args);
    return classifyOutput(program, args, { stderr: "glab: HTTP 429" });
  });
  assert.equal(reads.length, 1);
  assert.ok(!reads[0].includes("--include"));
  assert.equal(result.artifactRead, false);
  assert.equal(result.ready, null);
  assert.equal(result.status, "waiting");
  assert.deepEqual(result.transient, { kind: "rate-limited" });
  assert.deepEqual(result.findings, []);
});

test("a 429 on a paged GitLab read selects the latest valid reset header", () => {
  for (const [headers, retryAt] of [
    [
      "RateLimit-ResetTime: invalid\nRateLimit-Reset: 1789389000\nRetry-After: 4000",
      new Date(clock + 4_000_000).toISOString(),
    ],
    [
      "RateLimit-ResetTime: 2026-09-14T14:00:00Z\nRetry-After: 1",
      "2026-09-14T14:00:00.000Z",
    ],
    ["Retry-After: Mon, 14 Sep 2026 12:08:00 GMT", "2026-09-14T12:08:00.000Z"],
    ["RateLimit-Reset: invalid\nRetry-After: 0.1", undefined],
  ] as const) {
    const reads: string[][] = [];
    const result = probeHosted(nitroOptions, (program, args) => {
      reads.push(args);
      if (reads.length === 1)
        return JSON.stringify({
          sha: head,
          draft: false,
          state: "opened",
          head_pipeline: { id: 2, sha: head },
        });
      return classifyOutput(program, args, {
        stderr: "glab: HTTP 429",
        stdout: headers,
      });
    });
    assert.equal(reads.length, 2);
    assert.ok(reads[1].includes("--include"));
    assert.match(reads[1].at(-1) ?? "", /\/notes\?.*page=1$/);
    assert.equal(result.artifactRead, true);
    assert.equal(result.ready, true);
    assert.equal(result.status, "waiting");
    assert.deepEqual(result.transient, {
      kind: "rate-limited",
      ...(retryAt && { retryAt }),
    });
    assert.deepEqual(result.findings, []);
  }
});

test("GitHub later read failures keep first-read evidence, aborting before final PR read", () => {
  for (const [stderr, expected, kind] of [
    ["gh: Too Many Requests (HTTP 429)", "waiting", "rate-limited"],
    ["gh: Unavailable (HTTP 503)", "waiting", "read-failed"],
    [rateLimit403, "awaiting-user", undefined],
    [ghChecksNotFound, "awaiting-user", undefined],
  ] as const) {
    let prReads = 0;
    let checks = 0;
    const run = github();
    const result = probeHosted(options, (program, args) => {
      if (args.at(-1)?.endsWith("pulls/1")) prReads++;
      if (args[0] === "pr") {
        checks++;
        return classifyOutput(program, args, { stderr });
      }
      return run(program, args);
    });
    assert.equal(result.status, expected);
    assert.equal(result.transient?.kind, kind);
    assert.equal(result.artifactRead, true);
    assert.equal(result.ready, true);
    assert.equal(prReads, 1);
    assert.equal(checks, 1);
    if (kind) assert.doesNotMatch(result.evidence, /Empty required CI|JSON/);
  }
  const first = probeHosted(options, (program, args) =>
    classifyOutput(program, args, { stderr: rateLimit403 }),
  );
  assert.equal(first.status, "awaiting-user");
  assert.equal(first.transient, undefined);
  assert.equal(first.artifactRead, false);
  const draft = probeHosted(options, () =>
    JSON.stringify({ head: { sha: head }, draft: true, state: "open" }),
  );
  assert.equal(draft.status, "awaiting-user");
  assert.equal(draft.artifactRead, true);
  assert.equal(draft.ready, false);
  assert.equal(
    probeHosted({ ...options, botLogin: "" }, github()).artifactRead,
    false,
  );
});

test("snapshot budget kills the provider command and makes no second read", () => {
  const dir = mkdtempSync(join(tmpdir(), "hosted-probe-budget-"));
  const pids = join(dir, "pids");
  const prior = process.env.PATH;
  try {
    writeFileSync(
      join(dir, "glab"),
      `#!/bin/sh\necho $$ >> '${pids}'\nexec /bin/sleep 600\n`,
      { mode: 0o700 },
    );
    process.env.PATH = `${dir}:${prior}`;
    const start = performance.now();
    const result = probeHosted(nitroOptions, snapshotCommand(800));
    assert.ok(performance.now() - start < 3_000);
    assert.equal(result.status, "waiting");
    assert.equal(result.transient?.kind, "read-failed");
    assert.equal(result.artifactRead, false);
    const processes = readFileSync(pids, "utf8").trim().split("\n");
    assert.equal(processes.length, 1);
    assert.throws(() => process.kill(Number(processes[0]), 0), {
      code: "ESRCH",
    });
  } finally {
    if (prior === undefined) delete process.env.PATH;
    else process.env.PATH = prior;
    rmSync(dir, { recursive: true, force: true });
  }
});
