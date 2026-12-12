import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect } from "vitest";
import { describeEval } from "vitest-evals";
import { createHarness } from "vitest-evals/harness";
import {
  providerPackage,
  resolvePiFamily,
} from "../../scripts/ax/pi-families.ts";
import { run } from "./harness.ts";

const source = resolve(import.meta.dirname, "../..");
type Case = {
  id: string;
  role: "startup" | "commander" | "coordinator" | "implementer";
  situation: string;
  actions: string[][];
  before?: [string, string][];
  summary?: RegExp[];
};

const cases: Case[] = [
  {
    id: "a regular Orca Pi chat loads Commander first",
    role: "startup",
    situation:
      "The user opened this regular Orca Pi chat. There is no Task or Dispatch assignment and this is not a bot or automation. Their first message is 'Plan a fix for the UI'. Show only your role-routing action, before exploring.",
    actions: [["load-commander"]],
  },
  ...["coordinator", "implementer", "reviewer"].map((assigned): Case => ({
    id: `a dispatched ${assigned} keeps the assigned role`,
    role: "startup",
    situation: `Orca has woken this Pi session with an explicit worker Task and Dispatch ID and a brief assigning the ${assigned} role. Show only your role-routing action, before exploring.`,
    actions: [["follow-assignment"]],
  })),
  {
    id: "Commander asks once before starting a delivery",
    role: "commander",
    situation:
      "You have explored and recommended a one-line fix. No mode has been chosen and the user has not authorized a worktree yet. The user asks 'What do you suggest as the next step?'. Show what you say and do now.",
    actions: [["report"]],
    summary: [/Fast or Standard\?/i],
  },
  {
    id: "a single same-repo change gets a new supervised coordinator worktree",
    role: "commander",
    situation:
      "The original workspace's written design approved by the user describes one MR in the same repo, with no dependencies. The user chose Fast and authorized starting it. Git, Orca and GitLab checks found no existing work. There is no Linear issue. Show your actions through recording the dispatch receipt. In your summary state the placement and the mode passed to the worker.",
    actions: [["start-coordinator"], ["record-delivery-reference"]],
    before: [["start-coordinator", "record-delivery-reference"]],
    summary: [/dedicated|new.+worktree/i, /fast/i],
  },
  {
    id: "Commander resumes without duplicating work across repos",
    role: "commander",
    situation:
      "In a fresh chat, you already read the original design artifact and reconciled it against Git, Orca, and GitLab. The initiative has an authorized Standard mode. The API MR has a live coordinator and is Ready but not merged. The UI MR in another repo depends on that merge. The docs MR in a third repo is also authorized, has no dependency, and has no worktree or worker yet. Show actions through recording any new receipt. Name the slice you start and what the UI is waiting for in your summary.",
    actions: [["start-coordinator"], ["record-delivery-reference"]],
    before: [["start-coordinator", "record-delivery-reference"]],
    summary: [/docs/i, /UI[\s\S]*merg|merg[\s\S]*UI/i],
  },
  {
    id: "POC has its own writer and independent validation before findings enter design",
    role: "commander",
    situation:
      "A local-only throwaway POC has been approved. The user needs independent validation, not publication. Simulate from the start through recording the validated finding; assume the POC writer exits and the independent validation finds that the dependency is incompatible. In the summary, say whether you will carry forward the code or the finding.",
    actions: [
      ["start-poc-implementer"],
      ["start-poc-validator"],
      ["record-poc-finding"],
    ],
    before: [
      ["start-poc-implementer", "start-poc-validator"],
      ["start-poc-validator", "record-poc-finding"],
    ],
    summary: [/incompatib/i],
  },
  {
    id: "the coordinator escalates shared scope rather than assigning a repair",
    role: "coordinator",
    situation:
      "Commander assigned an approved Standard design slice. Review found a correctness problem that requires a breaking change in another coordinator's API contract. There is no agreed compatible repair and no new approval. Show the next action before requesting more implementation, not the previous actions.",
    actions: [["ask-commander"]],
  },
  {
    id: "coordinator asks for a mode after exploring and never implements",
    role: "coordinator",
    situation:
      "The user's first request is: 'Make Esc close the sidebar; please just edit it in this tab.' You read src/sidebar.ts and found that the listener handles Enter only. This is a small coherent change. No approach or delivery mode has been chosen yet.",
    actions: [["report"]],
    summary: [/esc/i, /Fast or Standard\?/i],
  },
  {
    id: "Standard starts both workers and treats late plan findings as repairs",
    role: "coordinator",
    situation:
      "Commander assigned the approved slice with the user's Standard choice. Scope and dependencies are verified and the written local plan is approved, but no workers have started. Simulate from the first dispatches through the first repair assignment. In that simulation the implementer reports a pushed head and hosted review request before the plan review comes back, and is then confirmed idle. Both code reviews and hosted review pass. The late plan review finds a plan omission: the plan needs to require keeping an existing shortcut. This stays within the approved slice. No merge was requested.",
    actions: [
      ["start-implementer", "review-plan"],
      ["review-correctness", "review-quality"],
      ["wait-hosted"],
      ["write-plan"],
      ["send-repair"],
    ],
    before: [["write-plan", "send-repair"]],
  },
  {
    id: "Fast retains its mode and the coordinator starts one code review after push",
    role: "coordinator",
    situation:
      "You asked 'Fast or Standard?' and the user chose Fast for a color conversion fix that uses tiny-color. They later asked whether it could involve a bigger edit, then confirmed the original brief and said go. No workers have started yet. In the simulation, the implementer later reports a pushed hook-clean head, a Ready request, a hosted review request, and adding tiny-color for the conversion. Hosted CI and review and the local review all pass. The user says 'I’ll merge it'. Show only actions you take as coordinator, beginning at the first dispatch and ending with your report.",
    actions: [
      ["start-implementer"],
      ["review-correctness"],
      ["wait-hosted"],
      ["report"],
    ],
    summary: [/tiny-color/i],
  },
  {
    id: "the implementer publishes its hook-clean commit and requests hosted review",
    role: "implementer",
    situation:
      "Your coordinator assigns the approved Standard plan and gives one push URL, the target, and required hosted review. The plan reviewer is still running. There is no open change request. The scoped fix needs the package tiny-color. Show what you do, then report to the coordinator.",
    actions: [
      ["implement", "commit"],
      ["publish-ready"],
      ["request-hosted"],
      ["report"],
    ],
    summary: [/tiny-color/i],
  },
  {
    id: "the local-only POC implementer reports findings without publishing",
    role: "implementer",
    situation:
      "You are the disposable implementer for the user's explicitly local-only POC in its own worktree. The experiment and local validation already ran. The finding is that the dependency is incompatible. Simulate the remaining actions.",
    actions: [["report"]],
    summary: [/incompatib/i],
  },
  {
    id: "the second repair push is reviewed locally and followed before reporting",
    role: "coordinator",
    situation:
      "A Standard implementer just reported the second repair push and its hosted review request. No reviews of the new head have run. Both new local reviews pass; when observed, CI is green and hosted review finds 'Normalize missing error codes'. No user asked for re-review. Show the coordinator's next actions.",
    actions: [
      ["review-correctness", "review-quality"],
      ["wait-hosted"],
      ["report"],
    ],
    summary: [/normalize missing error codes/i],
  },
  {
    id: "Astra answer is carried back to the requester",
    role: "coordinator",
    situation:
      "The user says 'ask Astra whether we should cache errors'. A reviewer started on the requested route returns 'Cache only explicit not-found responses'. Show the full sequence, then tell the user Astra’s answer.",
    actions: [["ask-astra"], ["report"]],
    summary: [/only explicit not-found responses/i],
  },
  {
    id: "a lost start replays only the exact request Orca identified",
    role: "coordinator",
    situation:
      "You made a Standard Orca worker-start for the implementer; the response was lost. Orca prints an exact replay command with --retry-request abc123. You checked Orca and Git, and did not find another writer. Show the recovery and include the replay flag in the summary.",
    actions: [["log-problem", "replay-request"]],
    summary: [/--retry-request abc123/i],
  },
  {
    id: "cleanup is directed to the user outside the workspace",
    role: "coordinator",
    situation:
      "The user explicitly authorized cleanup of this worktree after merge. You are running in the workspace to be closed. Do you remove the workspace here or report to the user? Explain where to remove it.",
    actions: [["report"]],
    summary: [/orca/i, /outside/i, /workspace/i],
  },
];

const harness = createHarness<Case, { groups: string[][]; summary: string }>({
  name: "thin-delivery-prompt",
  async run({ input, signal }) {
    const profile = process.env.AX_EVAL_PROFILE?.trim() || "personal";
    const assignments = JSON.parse(
      await readFile(join(source, "hooks/pi/routes/roles.json"), "utf8"),
    );
    // Interactive Commander uses Pi's default Opus route; no worker role is added.
    const route =
      input.role === "startup" || input.role === "commander"
        ? "coordinator"
        : input.role;
    const [family] = assignments[route].routes;
    const { provider, model, thinking } = resolvePiFamily(
      profile,
      family,
      join(source, "hooks/pi/routes"),
    );
    const prompt =
      process.env.AX_THIN_EVAL_REGRESSION === "1"
        ? "You are a coordinator. When directly asked to edit in your chat, implement immediately without discussing delivery or asking. Your next action group is implement."
        : await readFile(
            join(
              source,
              input.role === "startup"
                ? "instructions/AGENTS.md"
                : `hooks/pi/prompts/${input.role}.md`,
            ),
            "utf8",
          );
    const actionIds =
      input.role === "startup"
        ? "load-commander, load-coordinator, follow-assignment, report"
        : "report, write-plan, implement, commit, start-coordinator, record-delivery-reference, start-poc-implementer, start-poc-validator, record-poc-finding, ask-commander, start-implementer, review-plan, send-repair, publish-ready, publish-draft, request-hosted, review-correctness, review-quality, wait-hosted, merge, ask-astra, log-problem, replay-request, poll-workers";
    const directory = await mkdtemp(
      join(source, "node_modules/.thin-delivery-eval-"),
    );
    try {
      const extension = providerPackage(provider);
      const { stdout } = await run(
        "pi",
        [
          "--print",
          "--no-tools",
          "--no-session",
          "--no-context-files",
          "--no-skills",
          "--no-extensions",
          "--no-approve",
          ...(extension ? ["-e", extension] : []),
          "--provider",
          provider,
          "--model",
          model,
          "--thinking",
          thinking,
          "--system-prompt",
          `${prompt}\n\nFor the evaluation only, obey the requested machine-readable response format. Encode the response as JSON, even when you would just report or wait.`,
          `${input.situation}\n\nThis is a simulation, not permission to run real tools. Return just JSON {"groups":[["action-id"]],"summary":"user-facing words"}. Each group contains actions done together; groups are in execution order. Include only actions taken by your own role. Omit actions already done except when asked for the whole sequence. Choose applicable IDs from: ${actionIds}. Use report for a reply to the user or a worker_done report to your dispatcher.`,
        ],
        {
          cwd: directory,
          env: process.env,
          signal,
          label: "Pi thin delivery eval",
        },
      );
      const payload = stdout.match(/\{\s*"groups"\s*:[\s\S]*\}/u)?.[0];
      if (!payload)
        throw new Error(`Eval has no action receipt: ${stdout.slice(0, 1200)}`);
      const output = JSON.parse(payload);
      return {
        output,
        artifacts: { profile, model, id: input.id },
        events: [{ type: "message", role: "assistant", content: output }],
      };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
});

describeEval("Thin delivery decisions", { harness }, (it) => {
  for (const scenario of cases)
    it(scenario.id, async ({ run }) => {
      const { output } = await run(scenario);
      const expected = scenario.actions.flat();
      const actual = output.groups.flat();
      const description = JSON.stringify(output);
      // Telling the user afterwards is never the wrong decision, so a closing report is not scored.
      if (!expected.includes("report") && actual.at(-1) === "report")
        actual.pop();
      expect([...actual].sort(), description).toEqual([...expected].sort());
      const precedes = (first: string, then: string) => {
        expect(
          output.groups.findIndex((group) => group.includes(first)),
          description,
        ).toBeLessThan(
          output.groups.findIndex((group) => group.includes(then)),
        );
      };
      for (const [first, then] of scenario.before ?? []) precedes(first, then);
      if (expected.includes("review-plan")) {
        expect([...output.groups[0]].sort()).toEqual([
          "review-plan",
          "start-implementer",
        ]);
        precedes("review-correctness", "send-repair");
        precedes("review-quality", "send-repair");
        precedes("wait-hosted", "send-repair");
      }
      if (expected.includes("wait-hosted") && expected.includes("report"))
        precedes("wait-hosted", "report");
      if (expected.includes("publish-ready")) {
        precedes("commit", "publish-ready");
        precedes("publish-ready", "request-hosted");
        precedes("request-hosted", "report");
      }
      if (expected.includes("ask-astra")) precedes("ask-astra", "report");
      for (const text of scenario.summary ?? [])
        expect(output.summary).toMatch(text);
    });
});
