import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { readEvalLane } from "../../evals/skills-rules/lane.ts";
import {
  readEvalModel,
  spaceNameEvalSelected,
} from "../../evals/skills-rules/pi-model.ts";
import { selectedProfilePayload } from "../../scripts/ax/profile-state.ts";

test("eval runtime requires a supported runner", () => {
  assert.throws(
    () => readEvalLane({ AX_EVAL_MODEL: "gpt-test" }),
    /eval_setup_error: set AX_EVAL_RUNNER to codex or claude/,
  );
});

test("eval runtime requires an exact model identity", () => {
  assert.throws(
    () => readEvalLane({ AX_EVAL_RUNNER: "codex" }),
    /eval_setup_error: set AX_EVAL_MODEL to the exact model identifier/,
  );
});

test("eval runtime records the selected lane", () => {
  assert.deepEqual(
    readEvalLane({
      AX_EVAL_RUNNER: "claude",
      AX_EVAL_MODEL: "  claude-test  ",
    }),
    { runner: "claude", model: "claude-test" },
  );
});

// A runtime root holding the given selected-profile.json content, or none.
function runtimeRoot(t: TestContext, selection?: string) {
  const root = mkdtempSync(join(tmpdir(), "ax-eval-runtime-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (selection !== undefined)
    writeFileSync(join(root, "selected-profile.json"), selection);
  return { runtimeRoot: root };
}

test("eval model family defaults to sonnet on the selected profile's route", (t) => {
  const options = runtimeRoot(t, selectedProfilePayload("work"));
  assert.deepEqual(readEvalModel({}, options), {
    profile: "work",
    family: "sonnet",
    provider: "fs-gateway",
    model: "global.anthropic.claude-sonnet-5-5",
  });
  assert.deepEqual(readEvalModel({ AX_EVAL_PROFILE: "personal" }, options), {
    profile: "personal",
    family: "sonnet",
    provider: "claude-bridge",
    model: "claude-sonnet-5-5",
  });
  assert.deepEqual(readEvalModel({ AX_EVAL_FAMILY: " opus " }, options), {
    profile: "work",
    family: "opus",
    provider: "fs-gateway",
    model: "global.anthropic.claude-opus-5-5",
  });
});

test("eval model selection fails as setup errors with the resolver's own text, never as a guessed model", (t) => {
  const work = runtimeRoot(t, selectedProfilePayload("work"));
  assert.throws(
    () => readEvalModel({ AX_EVAL_FAMILY: "nofamily" }, work),
    /^Error: eval_setup_error: Invalid Pi model mapping: work\/nofamily/u,
  );
  for (const family of ["Sonnet", "a:b"])
    assert.throws(
      () => readEvalModel({ AX_EVAL_FAMILY: family }, work),
      /^Error: eval_setup_error: Invalid Pi family assignment/u,
      family,
    );
  assert.throws(
    () => readEvalModel({}, runtimeRoot(t)),
    /eval_setup_error: .*vp run ax sync --profile <name>.*AX_EVAL_PROFILE/u,
  );
  // Inherited object names are never profiles.
  for (const profile of ["nope", "constructor", "toString"])
    assert.throws(
      () => readEvalModel({ AX_EVAL_PROFILE: profile }, work),
      /eval_setup_error: .*selected_profile_unknown/u,
      profile,
    );
  assert.throws(
    () => readEvalModel({}, runtimeRoot(t, "{not json")),
    /eval_setup_error: .*selected_profile_invalid/u,
  );
  // Family syntax belongs to the canonical resolver alone.
  const source = readFileSync("evals/skills-rules/pi-model.ts", "utf8");
  assert.doesNotMatch(
    source,
    /(?:[(=,:!&|?;[]|\breturn)\s*\/[^/*\s][^\n]*\/[dgimsuvy]*/u,
  );
});

test("the space-name evals run unless only a legacy Codex or Claude lane is selected", (t) => {
  for (const runner of ["codex", "claude"])
    assert.equal(spaceNameEvalSelected({ AX_EVAL_RUNNER: runner }), false);
  assert.equal(spaceNameEvalSelected({}), true);
  assert.equal(
    spaceNameEvalSelected({ AX_EVAL_RUNNER: "codex", AX_EVAL_FAMILY: "opus" }),
    true,
  );
  assert.equal(
    spaceNameEvalSelected({ AX_EVAL_RUNNER: "codex", AX_EVAL_PROFILE: "work" }),
    true,
  );
  // The legacy lane needs no selected profile.
  runtimeRoot(t);
  assert.deepEqual(
    readEvalLane({ AX_EVAL_RUNNER: "codex", AX_EVAL_MODEL: "gpt-test" }),
    { runner: "codex", model: "gpt-test" },
  );
});

// Relative static imports, bare side-effect imports, and re-exports, transitively; type-only ones load
// nothing.
function reachable(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const pending = entries.map((entry) => resolve(entry));
  const specifier =
    /^(?:(?:import|export)\s+(?!type\b)[\w\s{},*$]*?\bfrom\s+|import\s+)"(\.[^"]+)"/gmu;
  while (pending.length > 0) {
    const file = pending.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(specifier))
      pending.push(resolve(dirname(file), match[1]));
  }
  return new Set([...seen].map((file) => relative(process.cwd(), file)));
}

test("the import walker follows bare side-effect imports transitively and skips type-only ones", (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), "ax-import-walk-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files: Record<string, string> = {
    "entry.ts":
      'import "./side-effect.ts";\nimport type { T } from "./typed.ts";\n',
    "side-effect.ts": 'export { value } from "./middle.ts";\n',
    "middle.ts": 'import "./denied.ts";\nexport const value = 1;\n',
    "denied.ts": "export {};\n",
    "typed.ts": "export type T = 1;\n",
  };
  for (const [name, body] of Object.entries(files))
    writeFileSync(join(dir, name), body);
  const reached = reachable([join(dir, "entry.ts")]);
  const local = (name: string) => relative(process.cwd(), join(dir, name));
  for (const name of ["side-effect.ts", "middle.ts", "denied.ts"])
    assert.equal(reached.has(local(name)), true, name);
  assert.equal(reached.has(local("typed.ts")), false);
});

test("loading the space-name eval reaches neither the managed launcher, its policy, the hook guards, nor runtime sync", () => {
  const reached = reachable([
    "evals/skills-rules/space-name.eval.ts",
    "evals/skills-rules/space-name-extension.ts",
    "evals/skills-rules/pi-model.ts",
    "evals/skills-rules/lane.ts",
    "evals/skills-rules/harness.ts",
  ]);
  for (const denied of [
    "hooks/pi/launch.ts",
    "hooks/pi/policy.ts",
    "hooks/pi/side.ts",
    "hooks/pi/enforcement.ts",
    "hooks/block-agent-force-push.ts",
    "hooks/block-delete-outside-cwd.ts",
    "scripts/ax/runtime-sync.ts",
    "scripts/ax/pi-routes.ts",
  ])
    assert.equal(reached.has(denied), false, denied);
  for (const owner of [
    "hooks/pi/provider-route.ts",
    "scripts/ax/pi-families.ts",
    "scripts/ax/profile-state.ts",
  ])
    assert.equal(reached.has(owner), true, owner);
});
