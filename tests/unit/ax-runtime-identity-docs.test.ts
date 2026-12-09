import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const activeRuntimeDocs = [
  "AGENTS.md",
  "instructions/AGENTS.md",
  "docs/ax.md",
  "hooks/README.md",
  "rules/command-and-tools.md",
] as const;

test("active AX docs contain no retired runtime or workflow commands", () => {
  const forbidden = [
    /ax\.lock\.json/,
    /\.ax\/cache/,
    /\bax commit\b/,
    /\bax review-gate\b/,
    /\bax plans artifact\b/,
    /\bax (?:skills |instructions |hooks )?install\b/,
    /\bax (?:skills |instructions |hooks )?update\b/,
    /\bax openspec (?:install|update)\b/,
    /runtime\.reusableScripts/,
  ];

  for (const relativePath of activeRuntimeDocs) {
    const content = readFileSync(relativePath, "utf-8");
    for (const term of forbidden) {
      assert.doesNotMatch(
        content,
        term,
        `${relativePath} contains retired guidance ${term}`,
      );
    }
  }
});

test("AX reference describes authoritative targets and structural validation", () => {
  const content = readFileSync("docs/ax.md", "utf-8");

  assert.match(content, /tracked `ax\.config\.json`.*authoritative/is);
  assert.match(content, /selected-profile\.json/);
  assert.match(content, /sync --profile/);
  assert.match(content, /runtime\.retiredSkills/);
  assert.match(content, /unrelated filesystem\s+paths untouched/is);
  assert.match(content, /~\/\.agents\/runtime\/cache/);
  assert.match(content, /~\/\.agents\/runtime\/transactions/);
  assert.match(content, /~\/\.agents\/runtime\/backups/);
  assert.doesNotMatch(content, /sha256-tree-v1/);
});

test("hook source is repository-relative and snapshot-backed", () => {
  const config = JSON.parse(readFileSync("ax.config.json", "utf-8"));
  const readme = readFileSync("hooks/README.md", "utf-8");

  assert.equal(config.runtime.hooks.sourceDir, "hooks");
  assert.equal(config.runtime.hooks.registrations, undefined);
  assert.match(readme, /repository-relative `hooks`/i);
  assert.match(readme, /immutable source snapshot/i);
  assert.doesNotMatch(readme, /\/Users\//);
});

test("shim lifecycle remains distinct from runtime synchronization", () => {
  const content = readFileSync("docs/ax.md", "utf-8");

  assert.match(content, /ax shim install/);
  assert.match(content, /ax shim status/);
  assert.match(content, /ax shim uninstall/);
  assert.match(content, /distinct from runtime/i);
});

test("AX reference documents exact managed config leaves", () => {
  const content = readFileSync("docs/ax.md", "utf-8");

  assert.match(content, /vp run ax configs sync/);
  assert.match(content, /exact.*TOML.*leaf|TOML.*leaf.*exact/is);
  assert.match(content, /unowned.*preserv/is);
  assert.match(content, /isolated HOME.*runtime root/is);
});

test("AX no longer declares organizational-agent runtime surfaces", () => {
  const content = readFileSync("docs/ax.md", "utf-8");
  const config = JSON.parse(readFileSync("ax.config.json", "utf-8"));

  assert.equal(config.runtime.agents, undefined);
  assert.equal(config.runtime.coordinatorProjects, undefined);
  assert.ok(config.runtime.retiredSkills.includes("agent-workspace"));
  assert.doesNotMatch(content, /ax agents|ax coordinators/);
  assert.doesNotMatch(content, /coordinator-projects|agent-workspaces/);
});
