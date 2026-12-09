import { setTimeout as delay } from "node:timers/promises";
import {
  type Command,
  gitlabPipeline,
  probeHosted,
  probeLightweight,
  type ProbeOptions,
  type ProbeResult,
  snapshotCommand,
  summarizeGitLabCI,
} from "../../skills/finish/scripts/hosted-probe.ts";
import { isOid, requireThat } from "./delivery-session.ts";

const minute = 60_000;
export const maxWait = 45 * minute;
const snapshotInterval = 5 * minute;
// One call blocks its caller, so it observes for a short slice and the caller calls again.
const callSlice = 5 * minute;
type Observation = Pick<
  ProbeResult,
  "status" | "evidence" | "findings" | "transient" | "lightweight"
> & { head: string; artifactRead?: boolean };
type Light = ReturnType<typeof probeLightweight>;
type Options = ProbeOptions & {
  deadline: number;
  // The rate-limit resume time a previous call returned.
  resumeAt?: number;
  target?: string;
  draft?: boolean;
};
export function cooldownUntil(
  now: number,
  consecutive: number,
  retryAt?: string,
): number {
  const reset = retryAt ? Date.parse(retryAt) : NaN;
  return Number.isFinite(reset)
    ? Math.max(reset + minute, now + 5 * minute)
    : now + Math.min(60, 15 * 2 ** (consecutive - 1)) * minute;
}

// After merge, observe the target commit, not the old artifact's source pipeline.
function targetProbe(options: Options, run: Command): Observation {
  const { artifactUrl, head, target } = options;
  const url = new URL(artifactUrl);
  const pending = (evidence: string): Observation => ({
    head,
    status: "waiting",
    evidence,
    findings: [],
  });
  try {
    const [repository, githubNumber] = url.pathname.split("/pull/");
    if (url.hostname === "github.com" && /^\d+\/?$/u.test(githubNumber ?? "")) {
      requireThat(target, "Missing target branch");
      const checks = JSON.parse(
        run("gh", [
          "api",
          "--paginate",
          "--slurp",
          `repos${repository}/actions/runs?branch=${encodeURIComponent(target)}&head_sha=${head}&per_page=100`,
        ]),
      )
        .flatMap((page: { workflow_runs: unknown[] }) => page.workflow_runs)
        .filter(
          (check: { head_sha: string; head_branch: string }) =>
            check.head_sha === head && check.head_branch === target,
        );
      if (!checks.length)
        return pending("No exact-head target-branch workflow runs observed");
      const settled = checks.every(
        (check: { status: string }) => check.status === "completed",
      );
      const failed = checks.filter(
        (check: { status: string; conclusion: string }) =>
          check.status === "completed" &&
          !["success", "neutral", "skipped"].includes(check.conclusion),
      );
      const findings = failed.flatMap((check: { id: number }) => {
        requireThat(
          Number.isSafeInteger(check.id),
          "Failed workflow run ID missing",
        );
        const jobs = JSON.parse(
          run("gh", [
            "api",
            "--paginate",
            "--slurp",
            `repos${repository}/actions/runs/${check.id}/jobs?filter=latest&per_page=100`,
          ]),
        )
          .flatMap((page: { jobs: unknown[] }) => page.jobs)
          .filter(
            (job: { conclusion: string }) =>
              !["success", "neutral", "skipped"].includes(job.conclusion),
          );
        return jobs.length ? jobs : [check];
      });
      return {
        head,
        status: settled
          ? findings.length
            ? "failed"
            : "completed"
          : "waiting",
        evidence: `${target} checks: ${checks.map((check: { name: string; status: string; conclusion: string }) => `${check.name}: ${check.conclusion ?? check.status}`).join(", ")}`,
        findings,
      };
    }
    const mr = url.pathname.match(/^\/(.+)\/-\/merge_requests\/\d+\/?$/u);
    requireThat(mr && target, "Unsupported target pipeline artifact");
    const project = encodeURIComponent(mr[1]);
    const api = (path: string) =>
      JSON.parse(run("glab", ["api", "--hostname", url.hostname, path]));
    const [pipeline] = api(
      `projects/${project}/pipelines?sha=${head}&ref=${encodeURIComponent(target)}&per_page=1&order_by=id&sort=desc`,
    );
    if (!pipeline || pipeline.sha !== head || pipeline.ref !== target)
      return pending("No exact-head target-branch pipeline observed");
    const ci = gitlabPipeline(run, url.hostname, project, pipeline.id);
    const { pending: running, findings } = summarizeGitLabCI(ci);
    const status = running
      ? "waiting"
      : findings.length
        ? "failed"
        : "completed";
    return {
      head,
      status,
      evidence: `${target} pipeline ${pipeline.id} and downstream CI: ${status}`,
      findings,
    };
  } catch (error) {
    const transient = (error as { transient?: ProbeResult["transient"] })
      .transient;
    return {
      head,
      status: transient ? "waiting" : "awaiting-user",
      evidence: String(error),
      findings: [],
      transient,
    };
  }
}

export async function waitHosted(
  options: Options,
  io: {
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
    line: (text: string) => void;
    snapshot?: (budget: number) => Observation;
    lightweight?: (budget: number) => Light;
    command?: (budget: number) => Command;
  },
) {
  const { now = Date.now, sleep = delay, line, command = snapshotCommand } = io;
  const { head, artifactUrl, deadline, reviewer, ciPolicy, target } = options;
  const url = new URL(artifactUrl);
  const gitlab = /^\/.+\/-\/merge_requests\/\d+\/?$/u.test(url.pathname);
  requireThat(
    isOid(head) &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (gitlab ||
        (url.hostname === "github.com" &&
          /^\/[^/]+\/[^/]+\/pull\/\d+\/?$/u.test(url.pathname))) &&
      ["required", "not-required", "none"].includes(ciPolicy) &&
      (!reviewer || ["genie", "nitro"].includes(reviewer)) &&
      (!reviewer || options.botLogin) &&
      options.policyEvidence.trim() &&
      Number.isFinite(deadline) &&
      deadline <= now() + maxWait,
    "Wait requires an exact artifact, full head, known CI/reviewer policy, and a deadline no more than 45 minutes away",
  );
  const snapshot =
    io.snapshot ??
    ((budget) =>
      target
        ? targetProbe(options, command(budget))
        : probeHosted(options, command(budget)));
  const light =
    io.lightweight ?? ((budget) => probeLightweight(options, command(budget)));
  let last: Observation | undefined;
  let lastFull = 0;
  let previousLight: string | undefined;
  let consecutive = 0;
  let resumeAt = options.resumeAt ?? 0;
  let recovering = gitlab && resumeAt > 0;
  let nextRead = 0;
  let stale = false;
  let note = "awaiting first observation";
  const status = () =>
    `${head} — ${target ? "target pipeline" : `CI: ${ciPolicy}; review: ${reviewer ?? "none configured"}`} — ${note}`;
  // A rate-limit cooldown outlasts one call, so the caller passes its resume time back.
  const resume = () =>
    recovering || resumeAt > now()
      ? { resumeAt: new Date(resumeAt).toISOString() }
      : {};
  // Every waiting result carries what to pass back and what to do next.
  const again = () => ({
    deadline: new Date(deadline).toISOString(),
    ...resume(),
    next: `Still pending. Answer the user if they asked, then call wait again with the same deadline${"resumeAt" in resume() ? " and --resume-at" : ""}`,
  });
  const sliceEnd = now() + callSlice;
  while (now() < deadline && now() < sliceEnd) {
    if (now() >= Math.max(nextRead, resumeAt)) {
      const remaining = () => Math.max(1, Math.min(20_000, deadline - now()));
      let observation: Observation | undefined;
      let useSnapshot =
        !last || !gitlab || !!target || now() - lastFull >= snapshotInterval;
      if (!useSnapshot || recovering) {
        const quick = light(remaining());
        if ("lightweight" in quick && quick.lightweight) {
          if (!target && quick.lightweight.head !== head) stale = true;
          const key = JSON.stringify(quick.lightweight);
          useSnapshot ||= recovering || key !== previousLight;
          previousLight = key;
          consecutive = 0;
          recovering = false;
          note = `pipeline ${quick.lightweight.pipelineStatus ?? "not observed"}; ${last?.status ?? "not yet observed"}`;
        } else if ("error" in quick) {
          useSnapshot = false;
          observation = {
            head,
            status: "waiting",
            evidence: quick.error,
            findings: [],
            transient: quick.transient,
          };
        }
      }
      if (useSnapshot && !stale && now() < deadline) {
        observation = snapshot(remaining());
        lastFull = now();
        if (observation.lightweight)
          previousLight = JSON.stringify(observation.lightweight);
      }
      if (
        stale ||
        (observation &&
          (observation.head !== head ||
            (observation.lightweight?.head &&
              observation.lightweight.head !== head)))
      ) {
        const result = {
          artifactUrl,
          head,
          status: "not-passed",
          evidence: "Hosted evidence is for a different head",
          findings: [],
        };
        line(`${head} — ${result.evidence}`);
        return result;
      }
      if (observation) {
        if (observation.transient?.kind === "rate-limited") {
          consecutive = observation.artifactRead ? 1 : consecutive + 1;
          recovering = gitlab;
          resumeAt = cooldownUntil(
            now(),
            consecutive,
            observation.transient.retryAt,
          );
          note = `rate limited; no host calls until ${new Date(resumeAt).toISOString()}`;
        } else {
          if (observation.artifactRead) consecutive = 0;
          const changed =
            last &&
            (last.status !== observation.status ||
              JSON.stringify(last.findings) !==
                JSON.stringify(observation.findings) ||
              // Note count and timestamps trigger a snapshot, not a gate result.
              last.lightweight?.pipelineStatus !==
                observation.lightweight?.pipelineStatus ||
              (target && last.evidence !== observation.evidence));
          last = observation;
          note = observation.lightweight
            ? `pipeline ${observation.lightweight.pipelineStatus ?? "not observed"}; ${observation.status}`
            : observation.evidence.length < 240
              ? observation.evidence
              : observation.status;
          if (
            now() < deadline &&
            !observation.transient &&
            (observation.status !== "waiting" || changed)
          ) {
            line(status());
            return {
              artifactUrl,
              ...observation,
              ...(observation.status === "waiting" ? again() : {}),
            };
          }
        }
      }
      nextRead = now() + minute;
    }
    line(status());
    await sleep(Math.min(minute, deadline - now()));
  }
  if (now() < deadline)
    return {
      artifactUrl,
      head,
      status: "waiting",
      evidence: note,
      findings: last?.findings ?? [],
      ...again(),
    };
  const evidence = `Deadline elapsed; no pass inferred. ${note}`;
  line(`${head} — ${evidence}`);
  return {
    artifactUrl,
    head,
    status: "not-passed",
    evidence,
    findings: last?.findings ?? [],
    ...resume(),
  };
}
