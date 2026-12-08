import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const skill = readFileSync("skills/ax-cli/SKILL.md", "utf8");
const commands = readFileSync(
  "skills/ax-cli/references/command-routing.md",
  "utf8",
);

test("AX runtime routing keeps one authoritative mutation boundary", () => {
  assert.match(skill, /^name: ax-cli$/m);
  assert.match(skill, /^## Authority and Safety$/m);
  assert.match(skill, /^## Feature-Branch Boundary$/m);
  assert.match(skill, /references\/command-routing\.md/);
  assert.doesNotMatch(
    skill,
    /managed-runtime\.json|--all-profiles|--adoption-file/,
  );
});

test("AX progressively loads exact command and config mechanics", () => {
  assert.match(skill, /references\/command-routing\.md/);
  assert.match(skill, /^allowed-tools: .*Bash\(ax:\*\).*Bash\(vp:\*\)$/m);
  assert.match(skill, /In this repository use `vp run ax`/);
  assert.doesNotMatch(skill, /Bash\(pnpm:/);
  for (const command of [
    "sync --profile <name>",
    "skills sync",
    "instructions sync",
    "hooks sync",
    "configs sync",
    "openspec sync",
  ]) {
    assert.ok(
      commands.includes(`| \`vp run ax ${command}\` | \`ax ${command}\` |`),
    );
  }
  assert.match(commands, /^## Managed configs$/m);
  assert.match(commands, /^## OpenSpec$/m);
});

test("AX managed configs follow the selected profile and leave omitted tools to the machine", () => {
  const text = commands.replace(/\s+/g, " ");
  assert.match(text, /plus the selected profile's `profiles\.<name>\.configs`/);
  assert.match(
    text,
    /a profile that omits a tool, such as `work` for Pi, leaves that file to the machine/,
  );
  assert.match(text, /uninitialized `configs` command stops like status/);
});

test("AX feature proof isolates both runtime and tool configuration", () => {
  assert.match(
    commands,
    /^HOME=<isolated-home> vp run ax --runtime-root <isolated-runtime-root> validate$/m,
  );
});

test("AX excludes retired workflow and mutation surfaces", () => {
  const corpus = `${skill}\n${commands}`;
  for (const pattern of [
    /top-level `install\|update/,
    /\bax commit\b/,
    /\bax review-gate\b/,
    /\bax plans artifact\b/,
    /--policy-profile|--profile-selection-file|--recovery-file/,
  ]) {
    assert.doesNotMatch(corpus, pattern);
  }
});
