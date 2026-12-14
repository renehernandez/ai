import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  markdownTargets,
  validateStructure,
} from "../../scripts/charter-validate.ts";
import { gitRepositoryEnv } from "../../scripts/charter-validator-git.ts";
import { pushDestination } from "../../skills/change-request-create/scripts/push-destination.ts";

const baseline = {
  "instructions/AGENTS.md": "# Global\n[details](rules/details.md)\n",
  "AGENTS.md": "# Project\n",
  "rules/agent-development-workflow-charter.md": "# Workflow\n",
  "rules/details.md": "# Details\n",
  "hooks/pi/prompts/commander.md": "Stop.",
  "hooks/pi/prompts/commander-interactive.md": "Coordinate across projects.",
  "hooks/pi/prompts/coordinator.md": "Coordinate.",
  "hooks/pi/prompts/implementer.md": "Implement.",
  "skills/hello/SKILL.md":
    "---\nname: hello\ndescription: Use when greeting.\n---\n[example](references/example.md)\n",
  "skills/hello/references/example.md":
    "## Example\n```md\n[example only](not-on-disk)\n```\n",
};
const validate = (override: Record<string, string> = {}) => {
  const files: Record<string, string> = { ...baseline, ...override };
  return validateStructure(Object.keys(files), (path) => files[path]);
};

test("structural validation accepts installed-relative links and checks metadata and budgets without pinning wording", () => {
  assert.deepEqual(validate(), []);
  assert.match(
    validate({ "instructions/AGENTS.md": "[missing](rules/no.md)" }).join("\n"),
    /broken link rules\/no.md/,
  );
  assert.match(
    validate({
      "skills/hello/SKILL.md":
        "---\nname: another\ndescription: Use when greeting.\n---\n",
    }).join("\n"),
    /match folder name/,
  );
  assert.match(
    validate({ "instructions/AGENTS.md": "🦝".repeat(6001) }).join("\n"),
    /6001 characters exceeds 6000/,
  );
  assert.match(
    validate({ "hooks/pi/prompts/commander.md": "x".repeat(301) }).join("\n"),
    /301 characters exceeds 300/,
  );
  assert.match(
    validate({
      "hooks/pi/prompts/commander-interactive.md": "x".repeat(3001),
    }).join("\n"),
    /3001 characters exceeds 3000/,
  );
  assert.match(
    validate({ "hooks/pi/prompts/implementer.md": "x".repeat(4001) }).join(
      "\n",
    ),
    /4001 characters exceeds 4000/,
  );
  assert.match(
    validate({ "rules/details.md": "x".repeat(59501) }).join("\n"),
    /rules\/: .* exceeds 59500/,
  );
});

test("both AX profiles install the on-demand delivery rule next to the linked global instructions", () => {
  const config = JSON.parse(readFileSync("ax.config.json", "utf8"));
  const rule = "rules/delivery.md";
  assert.ok(
    markdownTargets(readFileSync("instructions/AGENTS.md", "utf8")).includes(
      rule,
    ),
  );
  assert.equal(config.runtime.instructionSymlinkTargets.pi, "~/.pi/agent");
  for (const profile of ["work", "personal"]) {
    const paths = config.profiles[profile].paths;
    assert.ok(paths.includes(rule), profile);
    assert.ok(
      paths.some(
        (path: { sourcePath?: string; targetPath?: string }) =>
          path.sourcePath === "instructions/AGENTS.md" &&
          path.targetPath === "AGENTS.md",
      ),
      profile,
    );
  }
});

test("publication reads an exact push URL even when the checkout has no instructions; multi-URL needs a selection", (t) => {
  const cwd = mkdtempSync(`${tmpdir()}/publication-route-`);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", cwd, ...args], {
      stdio: "ignore",
      env: gitRepositoryEnv(cwd, ""),
    });
  const personal = "git@github.com:owner/project.git";
  const work = "git@git.fullscript.io:owner/project.git";
  git("init", "--quiet");
  git("remote", "add", "origin", personal);
  assert.equal(pushDestination(cwd, "origin"), personal);
  git("remote", "set-url", "--add", "--push", "origin", personal);
  git("remote", "set-url", "--add", "--push", "origin", work);
  assert.throws(() => pushDestination(cwd, "origin"), /2 push URLs/);
  assert.throws(
    () => pushDestination(cwd, "origin", "git@other.example:owner/project.git"),
    /does not match/,
  );
  assert.equal(pushDestination(cwd, "origin", work), work);
});
