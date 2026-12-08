import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { launchArguments } from "../../hooks/pi/launch.ts";
import { herdrTemplates } from "../../scripts/ax/herdr-templates.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";

const repository = join(import.meta.dirname, "../..");

function frontmatter(content: string): Record<string, string> {
  const [, header] = content.split("---\n");
  return Object.fromEntries(
    header
      .trim()
      .split("\n")
      .map((line) => [
        line.slice(0, line.indexOf(":")),
        line.slice(line.indexOf(":") + 2),
      ]),
  );
}

test("herdr-core templates are generated from a profile's route table and launch on a listed route", () => {
  const table = resolvePiRoutes(
    "personal",
    join(repository, "hooks/pi/routes"),
  );
  const templates = herdrTemplates(table);
  assert.deepEqual(
    templates.map((template) => template.file),
    [
      "ax-plan.md",
      "ax-plan-claude-fable-5-2.md",
      "ax-consult-primary.md",
      "ax-consult-secondary.md",
    ],
  );
  const selected = templates.map((template) => {
    const header = frontmatter(template.content);
    assert.equal(`${header.name}.md`, template.file);
    // herdr-core would send a nonempty body as an unrequested first prompt.
    assert.ok(template.content.endsWith("\n---\n"));
    const [node, launcher, ...argv] = header.command.split(" ");
    assert.deepEqual(
      [node, launcher],
      ["node", "~/.agents/hooks/pi/launch.ts"],
    );
    const { contract, args } = launchArguments(argv, table);
    assert.ok(!args.includes("--mode"));
    return `${contract.role} ${contract.provider}/${contract.model}:${contract.thinking}`;
  });
  assert.deepEqual(selected, [
    ...table.planner.routes.map((spec) => `planner ${spec}`),
    `consult-primary ${table["consult-primary"].routes[0]}`,
    `consult-secondary ${table["consult-secondary"].routes[0]}`,
  ]);
});
