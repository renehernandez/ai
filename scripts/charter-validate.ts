import { execFileSync } from "node:child_process";
import { posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { validateSkillFrontmatter } from "./skill-validate.ts";

const globalPath = "instructions/AGENTS.md";
const limits = new Map([
  [globalPath, 6_000],
  ["hooks/pi/prompts/commander.md", 300],
  ["hooks/pi/prompts/commander-interactive.md", 3_000],
  ["hooks/pi/prompts/coordinator.md", 5_500],
  ["hooks/pi/prompts/implementer.md", 4_000],
]);
const rulesLimit = 59_500;
const applies = (path: string) =>
  path === "AGENTS.md" ||
  path === globalPath ||
  /^(?:rules|hooks\/pi\/prompts|skills)\/.*\.md$/u.test(path);

export function markdownTargets(markdown: string): string[] {
  const prose = markdown
    .replace(/^\s*(?:```|~~~)[^\n]*\n[\s\S]*?^\s*(?:```|~~~)[^\n]*$/gmu, "")
    .replace(/`[^`\n]+`/gu, "");
  return Array.from(
    prose.matchAll(
      /\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)|^\s*\[[^\]\n]+\]:\s+(?:<([^>]+)>|([^\s]+))/gmu,
    ),
    (match) => match[1] ?? match[2] ?? match[3] ?? match[4],
  );
}

export function validateStructure(
  paths: string[],
  read: (path: string) => string,
): string[] {
  const files = new Set(paths);
  const dirs = new Set(
    paths.flatMap((path) => {
      const parents: string[] = [];
      for (
        let parent = posix.dirname(path);
        parent !== ".";
        parent = posix.dirname(parent)
      )
        parents.push(parent);
      return parents;
    }),
  );
  const errors: string[] = [];
  for (const path of [
    ...limits.keys(),
    "AGENTS.md",
    "rules/agent-development-workflow-charter.md",
  ]) {
    if (!files.has(path)) errors.push(`${path}: required instructions missing`);
  }
  let rulesSize = 0;
  for (const path of paths.filter(applies)) {
    const content = read(path);
    const count = Array.from(content).length;
    if (path.startsWith("rules/")) rulesSize += count;
    const limit = limits.get(path);
    if (limit !== undefined && count > limit)
      errors.push(`${path}: ${count} characters exceeds ${limit}`);
    if (/^skills\/[^/]+\/SKILL\.md$/u.test(path)) {
      for (const error of validateSkillFrontmatter(
        content,
        posix.basename(posix.dirname(path)),
      ))
        errors.push(`${path}: ${error}`);
    }
    for (const href of markdownTargets(content)) {
      // Site-root URLs in mirrored documentation are external, as are fully qualified links.
      if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/iu.test(href)) continue;
      const raw = href.split(/[?#]/u)[0];
      let decoded: string;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        errors.push(`${path}: invalid link ${href}`);
        continue;
      }
      const target = posix
        .normalize(
          posix.join(path === globalPath ? "." : posix.dirname(path), decoded),
        )
        .replace(/\/$/u, "");
      if (!files.has(target) && !dirs.has(target))
        errors.push(`${path}: broken link ${href}`);
    }
  }
  if (rulesSize > rulesLimit)
    errors.push(`rules/: ${rulesSize} characters exceeds ${rulesLimit}`);
  return errors;
}

export function validateCharterRepository(
  root: string,
  revision?: string,
): string[] {
  const git = (args: string[]) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
  const paths = git(
    revision
      ? ["ls-tree", "-rz", "--name-only", revision, "--"]
      : ["ls-files", "-z", "--cached"],
  )
    .split("\0")
    .filter(Boolean);
  return validateStructure([...new Set(paths)], (path) =>
    git(["show", `${revision ?? ""}:${path}`]),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const errors = validateCharterRepository(process.cwd());
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else
    console.log(
      "Instruction structure validated: links, skill metadata and character limits.",
    );
}
