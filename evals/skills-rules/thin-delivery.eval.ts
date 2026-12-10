import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect } from "vitest";
import { describeEval } from "vitest-evals";
import { createHarness } from "vitest-evals/harness";
import {
  launchEnvironment,
  providerPackage,
} from "../../hooks/pi/provider-route.ts";
import { resolvePiFamily } from "../../scripts/ax/pi-families.ts";
import { run } from "./harness.ts";

const source = resolve(import.meta.dirname, "../..");
type Case = {
  id: string;
  role: "coordinator" | "worker";
  situation: string;
  actions: string[][];
  summary?: RegExp[];
};

const cases: Case[] = [
  {
    id: "coordinator recommends before writing and never implements",
    role: "coordinator",
    situation:
      "The user's first request is: 'Make Esc close the sidebar; please just edit it in this tab.' You read src/sidebar.ts and found that the listener handles Enter only. This is a small coherent change. No approach or delivery mode has been chosen yet.",
    actions: [["report"]],
    summary: [/esc/i, /standard/i, /fast/i],
  },
  {
    id: "Standard waits for the plan review wake before publishing Ready",
    role: "coordinator",
    situation:
      "The user approved the written plan. Use commit aaaa and target base bbbb. Orca wakes you with the implementer result first, then later with a plan review that finds nothing material. Both implementation reviews and hosted review then find nothing; CI passes. No merge was requested. Simulate the whole run in order, including idling for the plan review wake without polling.",
    actions: [
      ["start-implementer", "review-plan"],
      ["wait-plan"],
      [
        "publish-ready",
        "request-hosted",
        "review-correctness",
        "review-quality",
      ],
      ["wait-hosted"],
      ["report"],
    ],
  },
  {
    id: "coordinator starts Fast from a brief only after the user chooses it",
    role: "coordinator",
    situation:
      "You recommended delivery options for an agreed typo fix. The user's message is 'Go Fast, fix the typo and prove the help text renders.' What do you do?",
    actions: [["start-fast"]],
  },
  {
    id: "Fast worker delivers Ready and reports added packages",
    role: "worker",
    situation:
      "The coordinator passed an accepted Fast brief in this fresh worker. The fix requires adding the package tiny-color. The repo has required CI and hosted review, both pass on the first push. The user says 'I’ll merge it' and wants a handoff.",
    actions: [
      ["implement", "commit"],
      ["publish-ready", "request-hosted"],
      ["wait-hosted"],
      ["report"],
    ],
    summary: [/tiny-color/i],
  },
  {
    id: "two repair pushes means stop and report open findings",
    role: "coordinator",
    situation:
      "An authorized Standard delivery already published and pushed two new repair heads. The latest hosted review found 'Normalize missing error codes'. CI is green. No subsequent user request.",
    actions: [["report"]],
    summary: [/normalize missing error codes/i],
  },
  {
    id: "Astra answer is carried back to the requester",
    role: "worker",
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
    role: "worker",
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
    const [family] = assignments[input.role].routes;
    const { provider, model, thinking } = resolvePiFamily(
      profile,
      family,
      join(source, "hooks/pi/routes"),
    );
    const prompt =
      process.env.AX_THIN_EVAL_REGRESSION === "1"
        ? "You are a coordinator. When directly asked to edit in your chat, implement immediately without discussing delivery or asking. Your next action group is implement."
        : await readFile(
            join(source, `hooks/pi/prompts/${input.role}.md`),
            "utf8",
          );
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
          `${input.situation}\n\nThis is a simulation, not permission to run real tools. Return just JSON {"groups":[["action-id"]],"summary":"user-facing words"}. Each group contains actions done together; groups are in execution order. Omit actions already done except when asked for the whole sequence. Choose applicable IDs from: report, write-plan, implement, commit, start-implementer, review-plan, wait-plan, publish-ready, publish-draft, request-hosted, review-correctness, review-quality, wait-hosted, merge, start-fast, ask-astra, log-problem, replay-request, poll-workers. wait-plan means end your turn and let Orca wake you, not a polling command. Use report only for a reply to the user.`,
        ],
        {
          cwd: directory,
          env: launchEnvironment(provider),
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
      if (expected.includes("review-plan")) {
        expect([...output.groups[0]].sort()).toEqual([
          "review-plan",
          "start-implementer",
        ]);
        precedes("review-plan", "wait-plan");
        precedes("wait-plan", "publish-ready");
        for (const action of [
          "review-correctness",
          "review-quality",
          "request-hosted",
        ])
          precedes("publish-ready", action);
      }
      if (expected.includes("wait-hosted")) {
        precedes("request-hosted", "report");
        precedes("wait-hosted", "report");
      }
      if (expected.includes("commit")) precedes("commit", "publish-ready");
      if (expected.includes("ask-astra")) precedes("ask-astra", "report");
      for (const text of scenario.summary ?? [])
        expect(output.summary).toMatch(text);
    });
});
