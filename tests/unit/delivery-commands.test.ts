import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { waitHosted } from "../../hooks/pi/delivery-wait.ts";
import { main as deliveryMain } from "../../hooks/pi/delivery.ts";
import { main as parseGitLabPage } from "../../skills/nitro-review-feedback/scripts/gitlab-evidence-collect.ts";
import { cliOutput } from "../fixtures/cli.ts";

const head = "a".repeat(40);
const base = "b".repeat(40);
const artifactUrl = "https://git.fullscript.io/org/repo/-/merge_requests/1";
const policy = {
  artifactUrl,
  head,
  ciPolicy: "required",
  reviewer: "nitro",
  botLogin: "nitro",
  policyEvidence: "fixture",
} as const;
test("the delivery CLI retains hosted wait and rejects retired dispatch commands", async () => {
  const attempt = async (args: string[]) => {
    const io = cliOutput();
    assert.equal(
      await deliveryMain(args, { out: io.out, err: io.err, env: {} }),
      1,
    );
    assert.equal(io.result.stdout, "");
    return io.result.stderr;
  };
  for (const command of ["start", "follow-up", "cleanup"])
    assert.match(await attempt([command]), /node delivery\.ts wait/u);
  const argv = ["wait", artifactUrl, head, "none", "--policy", "fixture"];
  assert.match(await attempt(argv), /--deadline <ISO timestamp>/u);
  assert.match(
    await attempt([
      ...argv,
      "--deadline",
      new Date().toISOString(),
      "--target",
      "main",
    ]),
    /Target pipeline observation requires CI/u,
  );
});

test("successive 15-second slices check CI and review and never accept stale evidence", async () => {
  let time = 0;
  const reads: number[] = [];
  const observe = () =>
    waitHosted(
      { ...policy, deadline: 240_000 },
      {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
        line: () => {},
        snapshot: () => {
          reads.push(time);
          time += 3000;
          return {
            head,
            status: reads.length < 3 ? "waiting" : "completed",
            evidence: "receipt",
            findings: [],
          };
        },
      },
    );
  assert.equal((await observe()).status, "waiting");
  assert.equal((await observe()).status, "waiting");
  const result = await observe();
  assert.equal(result.status, "completed");
  assert.equal(result.head, head);
  assert.deepEqual(reads, [0, 15_000, 30_000]);
  const stale = await waitHosted(
    { ...policy, deadline: 60_000 },
    {
      now: () => 0,
      line: () => {},
      snapshot: () => ({
        head: base,
        status: "completed",
        evidence: "stale",
        findings: [],
      }),
    },
  );
  assert.equal(stale.status, "not-passed");
});

test("wait returns after one short slice so the caller can answer the user", async () => {
  let time = 0;
  const light = { head, pipelineStatus: "running", updatedAt: "now" };
  const result = await waitHosted(
    { ...policy, deadline: 40 * 60_000 },
    {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      line: () => {},
      snapshot: (budget) => {
        assert.equal(budget, 20_000);
        return {
          head,
          status: "waiting",
          evidence: "pending",
          findings: [],
          lightweight: light,
        };
      },
      lightweight: () => ({ lightweight: light }),
    },
  );
  assert.equal(result.status, "waiting");
  assert.match(result.next ?? "", /call wait again with the same deadline/);
  assert.equal(result.deadline, new Date(40 * 60_000).toISOString());
  assert.equal(time, 15_000);
});

test("wait emits rate-limit resume and status without more provider reads", async () => {
  let time = 0;
  let reads = 0;
  const lines: string[] = [];
  const result = await waitHosted(
    { ...policy, deadline: 12_000 },
    {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      line: (line) => lines.push(line),
      snapshot: () => {
        reads++;
        return {
          head,
          status: "waiting",
          evidence: "429",
          findings: [],
          transient: { kind: "rate-limited" },
        };
      },
    },
  );
  assert.equal(reads, 1);
  assert.equal(lines.length, 2);
  assert.equal(time, 12_000);
  assert.equal(result.status, "not-passed");
  assert.equal(
    "resumeAt" in result && result.resumeAt,
    "1970-01-01T00:15:00.000Z",
  );
});

test("wait revalidates the MR with a lightweight read after a cooldown before another snapshot", async () => {
  let time = 0;
  const reads: [string, number][] = [];
  // Each call is one slice; the caller passes the returned resume time back.
  let resumeAt: number | undefined;
  const observe = () =>
    waitHosted(
      { ...policy, deadline: 1_500_000, resumeAt },
      {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
        line: () => {},
        snapshot: () => {
          reads.push(["full", time]);
          return time === 0
            ? {
                head,
                status: "waiting",
                evidence: "429",
                findings: [],
                transient: { kind: "rate-limited" },
              }
            : { head, status: "completed", evidence: "settled", findings: [] };
        },
        lightweight: () => {
          reads.push(["light", time]);
          return time === 900_000
            ? {
                error: "transport unavailable",
                transient: { kind: "read-failed" },
              }
            : {
                lightweight: {
                  head,
                  pipelineStatus: "success",
                  updatedAt: "now",
                  noteCount: 1,
                },
              };
        },
      },
    );
  let result = await observe();
  assert.equal(time, 15_000);
  while (result.status === "waiting") {
    assert.match(result.next ?? "", /--resume-at/);
    resumeAt = Date.parse(result.resumeAt ?? "");
    result = await observe();
  }
  assert.equal(result.status, "completed");
  assert.deepEqual(reads, [
    ["full", 0],
    ["light", 900_000],
    ["light", 915_000],
    ["full", 915_000],
  ]);
});

test("target wait uses exact GitLab pipeline and finds failed paginated jobs downstream of a green parent", async () => {
  const calls: string[] = [];
  const result = await waitHosted(
    {
      ...policy,
      reviewer: undefined,
      botLogin: undefined,
      target: "main",
      deadline: 60_000,
    },
    {
      now: () => 0,
      line: () => {},
      command: () => (program, args, input) => {
        if (program === process.execPath) {
          assert.match(args.at(-2) ?? "", /gitlab-evidence-collect\.ts$/u);
          assert.equal(args.at(-1), "--parse-page");
          const io = cliOutput();
          parseGitLabPage(["--parse-page"], {
            out: io.out,
            readStdin: () => input ?? "",
          });
          return io.result.stdout;
        }
        assert.equal(program, "glab");
        const path = args.at(-1) ?? "";
        calls.push(path);
        if (path.includes("/pipelines?")) {
          assert.match(path, new RegExp(`sha=${head}&ref=main`));
          return JSON.stringify([
            { id: 10, sha: head, ref: "main", status: "success" },
          ]);
        }
        if (path.endsWith("/pipelines/10"))
          return JSON.stringify({ id: 10, status: "success" });
        if (path.endsWith("/pipelines/20"))
          return JSON.stringify({ id: 20, status: "failed" });
        const jobs = path.includes("/pipelines/20/jobs");
        const second = path.endsWith("page=2");
        const items = path.includes("/pipelines/10/bridges")
          ? [
              {
                status: "success",
                downstream_pipeline: { id: 20, project_id: 2 },
              },
            ]
          : jobs && second
            ? [{ id: 30, name: "downstream integration", status: "failed" }]
            : [];
        return `HTTP/2 200\r\nX-Page: ${second ? 2 : 1}\r\nX-Next-Page: ${jobs && !second ? "2" : ""}\r\n\r\n${JSON.stringify(items)}`;
      },
    },
  );
  assert.equal(result.status, "failed");
  assert.ok(
    result.findings.some(
      (finding) => finding.name === "downstream integration",
    ),
  );
  assert.ok(
    calls.some(
      (path) => path === "projects/2/pipelines/20/jobs?per_page=100&page=2",
    ),
  );
});

test("problem reports append one physical line under the AX state root", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "delivery-problem-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const report = async (message: string) => {
    const io = cliOutput();
    assert.equal(
      await deliveryMain(["problem", message], {
        out: io.out,
        err: io.err,
        env: { XDG_STATE_HOME: dir },
      }),
      0,
      io.result.stderr,
    );
    return JSON.parse(io.result.stdout).logged;
  };
  const logged = await report("transport error\ncontinued safely");
  assert.equal(await report("another problem"), logged);
  assert.equal(logged, join(dir, "ax", "problems.log"));
  assert.match(
    await readFile(logged, "utf8"),
    /^\S+ transport error continued safely\n\S+ another problem\n$/u,
  );
});
