// Eval-only Pi extension: runs the real space-name core against Pi's own model registry, with a fake Herdr.
// Nothing under hooks/ references it, so ax sync never installs it and no managed launch loads it.
import { writeFileSync } from "node:fs";
import {
  createSpaceNamer,
  type NameContext,
} from "../../hooks/pi/space-name.ts";

export const scenarioVariable = "AX_SPACE_NAME_EVAL_SCENARIO";
export const resultVariable = "AX_SPACE_NAME_EVAL_RESULT";

type Model = { provider: string; id: string };
type Options = { maxTokens: number; signal: AbortSignal };
type Reply = {
  content?: { type: string; text?: string }[];
  stopReason?: string;
  errorMessage?: string;
};
type Context = {
  model?: Model;
  modelRegistry: {
    complete(
      model: Model,
      context: NameContext,
      options: Options,
    ): Promise<Reply>;
  };
};
type Pi = {
  on(
    name: "input",
    handler: (event: { text: string }, ctx: Context) => unknown,
  ): void;
};

export type Step = { input: string } | { settle: { aborted?: boolean } };
export type Scenario = { parent?: boolean; steps: Step[] };
export type CompletionRecord = {
  // The index of the settle step that started the call.
  step: number;
  status: "started" | "completed" | "threw";
  context: NameContext;
  maxTokens: number;
  text?: string;
  stopReason?: string;
  errorMessage?: string;
  thrown?: string;
};
export type EvalResult =
  | {
      model: Model;
      completions: CompletionRecord[];
      execs: string[][];
    }
  | { error: string };

async function runScenario(
  scenario: Scenario,
  ctx: Context,
): Promise<EvalResult> {
  const { model } = ctx;
  if (!model) return { error: "Pi started without a session model" };
  const completions: CompletionRecord[] = [];
  const execs: string[][] = [];
  let step = 0;
  const namer = createSpaceNamer<Model>({
    terminal: "t-eval",
    exec: async (command, args) => {
      execs.push([command, ...args]);
      if (command !== "hc") return { code: 0, stdout: "{}", stderr: "" };
      const terminal = {
        labels: { "herdr.space": "space-eval" },
        parent: scenario.parent ? "t-parent" : null,
      };
      return { code: 0, stdout: JSON.stringify(terminal), stderr: "" };
    },
    guard: () => undefined,
    deadline: (ms) => AbortSignal.timeout(ms),
  });
  const complete = async (
    callModel: Model,
    context: NameContext,
    options: Options,
  ) => {
    const record: CompletionRecord = {
      step,
      status: "started",
      context,
      maxTokens: options.maxTokens,
    };
    completions.push(record);
    try {
      const reply = await ctx.modelRegistry.complete(
        callModel,
        context,
        options,
      );
      record.text = (reply.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");
      record.stopReason = reply.stopReason;
      record.errorMessage = reply.errorMessage;
      record.status = "completed";
      return reply;
    } catch (error) {
      record.status = "threw";
      record.thrown = String(error);
      throw error;
    }
  };
  for (const [index, entry] of scenario.steps.entries()) {
    step = index;
    if ("input" in entry) namer.input(entry.input);
    else
      await namer.settled({
        aborted: entry.settle.aborted ?? false,
        model,
        complete,
      });
  }
  namer.shutdown();
  return {
    model: { provider: model.provider, id: model.id },
    completions,
    execs,
  };
}

export default function spaceNameEval(pi: Pi): void {
  const scenario = process.env[scenarioVariable];
  const result = process.env[resultVariable];
  if (!scenario || !result) return;
  // A handled input runs no agent turn, so print mode exits after the scenario.
  pi.on("input", async (_event, ctx) => {
    let output: EvalResult;
    try {
      output = await runScenario(JSON.parse(scenario) as Scenario, ctx);
    } catch (error) {
      output = { error: String(error) };
    }
    writeFileSync(result, JSON.stringify(output));
    return { action: "handled" };
  });
}
