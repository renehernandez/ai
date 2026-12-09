// charter-contracts: pi-hosted
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { waitHosted } from "../../hooks/pi/delivery-wait.ts";
import {
  classifyRead,
  type Command,
  type ProbeOptions,
  probeHosted,
  probeLightweight,
  ReadFailure,
  requestNitro,
  snapshotCommand,
} from "../../skills/finish/scripts/hosted-probe.ts";
import { parseIncludedJsonPage } from "../../skills/nitro-review-feedback/scripts/gitlab-evidence-collect.ts";
import { runNitroGate } from "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts";
import { nitroNotes } from "../fixtures/nitro-review-notes.ts";

test("the hosted probe prints structured JSON through a symlink", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "probe-link-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, "probe.ts");
  symlinkSync(
    fileURLToPath(
      new URL("../../skills/finish/scripts/hosted-probe.ts", import.meta.url),
    ),
    link,
  );
  const result = spawnSync(
    process.execPath,
    [
      link,
      "--artifact-url",
      "https://example.invalid/pull/1",
      "--head",
      head,
      "--ci-policy",
      "required",
      "--reviewer",
      "none",
      "--policy-evidence",
      "fixture",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, "awaiting-user");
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

test("lightweight GitLab mode uses one MR read and reports the change fields", () => {
  const calls: string[][] = [];
  const mr = {
    sha: head,
    head_pipeline: { status: "running" },
    user_notes_count: 2,
    updated_at: "2026-09-14T12:00:00Z",
  };
  const result = probeLightweight(nitroOptions, (program, args) => {
    calls.push([program, ...args]);
    return `HTTP/2 200\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(mr)}`;
  });
  assert.deepEqual(calls, [
    [
      "glab",
      "api",
      "--hostname",
      "git.fullscript.io",
      "--include",
      "projects/team%2Frepo/merge_requests/1",
    ],
  ]);
  assert.deepEqual(result, {
    lightweight: {
      head,
      pipelineStatus: "running",
      noteCount: 2,
      updatedAt: mr.updated_at,
    },
  });
});

test("Nitro waits for the published head and posts even if the target tip moved", async () => {
  const older = "b".repeat(40);
  const targetTip = "c".repeat(40);
  const newerTarget = "d".repeat(40);
  for (const scenario of [
    "moved-target",
    "visible",
    "timeout",
    "large",
    "no-file-count",
    "unknown",
  ] as const) {
    let now = 0;
    let reads = 0;
    const posts: { versionReads: number; body?: string }[] = [];
    const result = await requestNitro(
      nitroOptions,
      (program, args) => {
        if (program === process.execPath) {
          assert.match(args.at(-1) ?? "", /nitro-request-policy\.ts$/u);
          return execFileSync(program, args, { encoding: "utf8" });
        }
        if (program !== "glab")
          throw new Error(`Unexpected command: ${program}`);
        if (args.at(-1)?.includes("/versions")) {
          reads++;
          // A matching historical version is not enough.
          return JSON.stringify([
            {
              head_commit_sha:
                reads === 1 || scenario === "timeout" ? older : head,
              start_commit_sha:
                scenario === "moved-target" ? newerTarget : targetTip,
              base_commit_sha: older,
            },
            { head_commit_sha: head, start_commit_sha: targetTip },
          ]);
        }
        if (args.includes("POST")) {
          posts.push({ versionReads: reads, body: args.at(-1) });
          if (scenario === "unknown") throw new Error("Connection lost");
          return "{}";
        }
        return JSON.stringify({
          sha: head,
          draft: false,
          state: "opened",
          changes_count:
            scenario === "no-file-count"
              ? undefined
              : scenario === "large"
                ? "1000+"
                : 3,
        });
      },
      () => now,
      async (ms) => {
        now += ms;
      },
    );
    const shouldPost = scenario !== "timeout" && scenario !== "unknown";
    assert.deepEqual(
      posts,
      shouldPost || scenario === "unknown"
        ? [{ versionReads: 2, body: "body=/request_review @nitro" }]
        : [],
      scenario,
    );
    if (shouldPost) assert.deepEqual(result, { posted: true });
    else
      assert.match(
        "error" in result ? result.error : "",
        /60 seconds|Connection lost/u,
      );
  }
});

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

test("GREEN pi-hosted: GitHub required and not-required CI policies stay independent of reviewer policy", () => {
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

test("RED pi-hosted: no-CI policy rejects GitHub with or without Genie before reading", () => {
  for (const reviewer of ["genie", undefined] as const) {
    const result = probeHosted(
      {
        ...options,
        ciPolicy: "none",
        reviewer,
        botLogin: reviewer ? options.botLogin : undefined,
      },
      () => {
        throw new Error("Must not invoke provider");
      },
    );
    assert.equal(result.status, "awaiting-user");
    assert.equal(result.artifactRead, false);
    assert.match(result.evidence, /CI policy `none` requires Nitro/);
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

const nitroMr = "projects/team%2Frepo/merge_requests/1";
function nitroFixture(
  race?:
    | "missing"
    | "changed"
    | "helper"
    | "other-head"
    | "appears"
    | "disappears"
    | "moved",
  completion = true,
  discussions: unknown[] = [],
  reviewNotes = () =>
    Array.from({ length: 2 }, (_, index) => ({
      id: index + 1,
      body: completion ? "Complete review text" : "Preparing to review",
      created_at: `2026-09-14T12:00:0${index + 2}Z`,
      author: { username: "nitro" },
    })),
  updatedAt = () => "2026-09-14T12:00:03Z",
) {
  const calls: string[] = [];
  const run: Command = (program, args, input) => {
    if (program !== "glab") {
      assert.equal(program, process.execPath);
      assert.ok(input);
      const [script, command] = args.slice(-2);
      if (command === "--parse-page") {
        if (race === "helper")
          return classifyOutput(program, args, {
            stderr: "Broken page parser",
          });
        assert.match(script, /gitlab-evidence-collect\.ts$/u);
        return `${JSON.stringify(parseIncludedJsonPage(input))}\n`;
      }
      assert.match(script, /nitro-feedback-gate\.ts$/u);
      assert.equal(command, "validate-gitlab-evidence");
      const raw = JSON.parse(input);
      assert.equal(raw.note_pages.length, 2);
      assert.equal(raw.mr.sha, head);
      return classifyOutput(program, args, runNitroGate(command, input));
    }
    const path = args.at(-1) ?? "";
    calls.push(path);
    if (path === nitroMr) {
      const reread = calls.filter((call) => call === nitroMr).length === 2;
      return JSON.stringify({
        web_url: nitroOptions.artifactUrl,
        changes_count: "3",
        user_notes_count: 1 + reviewNotes().length,
        updated_at: updatedAt(),
        sha: race === "moved" && reread ? "b".repeat(40) : head,
        draft: false,
        state: "opened",
        head_pipeline:
          race === "missing" ||
          race === "moved" ||
          (race === "appears" && !reread) ||
          (race === "disappears" && reread)
            ? null
            : {
                id: race === "changed" && reread ? 3 : 2,
                sha: race === "other-head" ? "b".repeat(40) : head,
              },
      });
    }
    if (path.endsWith("pipelines/2"))
      return JSON.stringify({ id: 2, status: "success" });
    const second = path.endsWith("page=2");
    const notes = path.includes("/notes?");
    const items = notes
      ? [
          ...(!second
            ? [
                {
                  id: 3,
                  system: true,
                  body: nitroNotes.request,
                  created_at: "2026-09-14T12:00:01Z",
                  author: { username: "requester" },
                },
              ]
            : []),
          ...(second ? reviewNotes().slice(1) : reviewNotes().slice(0, 1)),
        ]
      : path.includes("/versions?")
        ? [{ id: 1, head_commit_sha: head, created_at: "2026-09-14T12:00:00Z" }]
        : path.includes("/discussions?")
          ? discussions
          : [];
    return `HTTP/2 200\nx-page: ${second ? 2 : 1}\nx-next-page: ${notes && !second ? "2" : ""}\n\n${JSON.stringify(items)}`;
  };
  return { run, calls };
}

test("GREEN pi-hosted: Nitro binds the full snapshot to the first lightweight fingerprint and retrieves all CI graph pages", () => {
  const { run, calls } = nitroFixture();
  const result = probeHosted(nitroOptions, run);
  assert.equal(result.status, "completed");
  assert.equal(result.findings.length, 2);
  assert.equal(result.lightweight?.head, head);
  assert.equal(result.lightweight?.noteCount, 3);
  assert.ok(calls.some((call) => call.includes("/bridges?")));
  for (const kind of ["missing", "changed", "helper"] as const) {
    const observation = probeHosted(nitroOptions, nitroFixture(kind).run);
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

test("Nitro surfaces stale feedback unresolved at the discussion level for triage", () => {
  const discussion = {
    id: "older-thread",
    resolvable: true,
    resolved: false,
    notes: [
      { author: { username: "nitro" }, created_at: "2026-09-14T12:00:00Z" },
    ],
  };
  const { run } = nitroFixture(undefined, true, [discussion]);
  const result = probeHosted(nitroOptions, run);
  assert.equal(result.status, "completed", result.evidence); // Collected, not approved.
  assert.equal(JSON.parse(result.evidence).receipt.gate_outcome, "blocked");
  const stale = result.findings.find(({ id }) =>
    String(id).startsWith("stale-review-thread:"),
  );
  assert.ok(stale);
  assert.equal(JSON.parse(String(stale.evidence)).id, discussion.id);
});

test("GREEN pi-hosted: Nitro with required CI treats a pipeline lost on the final read as changed", () => {
  const { run, calls } = nitroFixture("disappears");
  const result = probeHosted(nitroOptions, run);
  assert.equal(result.status, "waiting");
  assert.equal(result.transient?.kind, "pipeline-changed");
  assert.deepEqual(result.findings, []);
  assert.equal(calls.filter((call) => call === nitroMr).length, 2);
});

test("GREEN pi-hosted: Nitro accepts explicit no-CI policy and waits only for the review receipt", () => {
  for (const completion of [true, false]) {
    const { run, calls } = nitroFixture("missing", completion);
    const result = probeHosted({ ...nitroOptions, ciPolicy: "none" }, run);
    assert.equal(
      result.status,
      completion ? "completed" : "waiting",
      result.evidence,
    );
    assert.equal(result.artifactRead, true);
    assert.equal(result.ready, true);
    assert.equal(result.reviewer, "nitro");
    assert.equal(result.transient, undefined);
    assert.equal(result.findings.length, completion ? 2 : 0);
    assert.equal(JSON.parse(result.evidence).ci, "none");
    assert.deepEqual(calls, [
      nitroMr,
      `${nitroMr}/notes?per_page=100&page=1`,
      `${nitroMr}/notes?per_page=100&page=2`,
      `${nitroMr}/discussions?per_page=100&page=1`,
      `${nitroMr}/versions?per_page=100&page=1`,
      nitroMr,
    ]);
  }
});

test("Nitro wait stays pending until the progress note is edited into a finished review", async () => {
  const minute = 60_000;
  let time = 0;
  const reviewBodies = [
    nitroNotes.inProgress,
    nitroNotes.finalizing,
    nitroNotes.finished,
  ];
  const { run } = nitroFixture(
    "missing",
    false,
    [],
    () => {
      const step = time / minute;
      return [
        nitroNotes.preparing,
        nitroNotes.sizeWarning,
        reviewBodies[Math.max(0, step - 3)],
      ]
        .slice(0, step)
        .map((body, index) => ({
          id: 4 + index,
          body,
          created_at: `2026-09-14T12:00:0${index + 2}Z`,
          author: { username: "nitro" },
        }));
    },
    () => `2026-09-14T12:01:0${time / minute}Z`,
  );
  const noCi = { ...nitroOptions, ciPolicy: "none" } as const;
  const observed: string[] = [];
  // One call observes for a five-minute slice; the caller calls again while it is waiting.
  const observe = () =>
    waitHosted(
      { ...noCi, deadline: 6 * minute },
      {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
        line: () => {},
        snapshot: () => {
          const snapshot = probeHosted(noCi, run);
          observed.push(snapshot.status);
          if (snapshot.status === "waiting")
            assert.deepEqual(snapshot.findings, []);
          return snapshot;
        },
        command: () => run,
      },
    );
  const first = await observe();
  assert.equal(first.status, "waiting");
  const result = await observe();
  assert.deepEqual(observed, [
    "waiting",
    "waiting",
    "waiting",
    "waiting",
    "waiting",
    "completed",
  ]);
  assert.equal(result.status, "completed");
  assert.equal(JSON.parse(result.evidence).receipt.completion_note_id, 6);
  assert.deepEqual(
    result.findings.map(({ id }) => id),
    ["review-feedback:6:0"],
  );
});

test("Nitro without CI rejects any head pipeline on either MR read", () => {
  for (const race of [undefined, "other-head", "appears"] as const) {
    const { run, calls } = nitroFixture(race);
    const result = probeHosted({ ...nitroOptions, ciPolicy: "none" }, run);
    assert.equal(result.status, "awaiting-user");
    assert.equal(result.transient, undefined);
    assert.deepEqual(result.findings, []);
    assert.equal(result.artifactRead, true);
    assert.match(
      result.evidence,
      /CI policy is `none` but the MR has a head pipeline; re-resolve policy as `required`/,
    );
    if (race === "appears") {
      assert.equal(calls.filter((call) => call === nitroMr).length, 2);
      assert.ok(!calls.some((call) => call.includes("/pipelines/")));
    } else assert.deepEqual(calls, [nitroMr]);
  }
});

test("RED pi-hosted: Nitro cannot complete from an earlier lightweight fingerprint after the source head moves", () => {
  const { run, calls } = nitroFixture("moved");
  const result = probeHosted({ ...nitroOptions, ciPolicy: "none" }, run);
  assert.equal(result.status, "awaiting-user");
  assert.equal(result.lightweight?.head, head);
  assert.equal(result.transient, undefined);
  assert.deepEqual(result.findings, []);
  assert.equal(calls.filter((call) => call === nitroMr).length, 2);
});

test("RED pi-hosted: Nitro rejects not-required CI and no-CI outside Fullscript before reading", () => {
  for (const override of [
    { ciPolicy: "not-required" },
    {
      ciPolicy: "none",
      artifactUrl: "https://gitlab.com/team/repo/-/merge_requests/1",
    },
  ] as const) {
    const { run, calls } = nitroFixture();
    const result = probeHosted({ ...nitroOptions, ...override }, run);
    assert.equal(result.status, "awaiting-user");
    assert.equal(result.artifactRead, false);
    assert.match(result.evidence, /explicit Fullscript GitLab policy/);
    assert.deepEqual(calls, []);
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
  const run = (ciPolicy: string) =>
    spawnSync(
      process.execPath,
      [
        script,
        "--artifact-url",
        options.artifactUrl,
        "--head",
        ciPolicy === "none" ? head : "invalid",
        "--ci-policy",
        ciPolicy,
        "--reviewer",
        "none",
        "--policy-evidence",
        "fixture",
      ],
      { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", PATH: "" } },
    );
  for (const ciPolicy of ["required", "none"]) {
    const { status, stderr, stdout } = run(ciPolicy);
    assert.equal(status, 0, stderr);
    const result = JSON.parse(stdout);
    assert.equal(result.status, "awaiting-user");
    assert.equal(result.artifactRead, false);
    assert.equal(result.ready, null);
    if (ciPolicy === "none")
      assert.match(result.evidence, /CI policy `none` requires Nitro/);
  }
  const { status, stderr } = run("unexpected");
  assert.equal(status, 1);
  assert.match(stderr, /--ci-policy required\|not-required\|none/);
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
