import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function createRuntimeSource(root: string): {
  sourceRoot: string;
  configPath: string;
  runtimeRoot: string;
  installRoot: string;
} {
  const sourceRoot = join(root, "source");
  const runtimeRoot = join(root, "runtime");
  const installRoot = join(root, "installed");
  for (const name of ["explore", "plan", "execute", "review", "finish"]) {
    const skill = join(sourceRoot, "skills", name);
    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${name}\n---\n# ${name}\n`,
      "utf-8",
    );
  }
  mkdirSync(join(sourceRoot, "instructions"), { recursive: true });
  writeFileSync(
    join(sourceRoot, "instructions", "AGENTS.md"),
    "# Agents\n",
    "utf-8",
  );
  mkdirSync(join(sourceRoot, "rules"), { recursive: true });
  writeFileSync(join(sourceRoot, "rules", "base.md"), "# Rule\n", "utf-8");
  mkdirSync(join(sourceRoot, "hooks"), { recursive: true });
  writeFileSync(
    join(sourceRoot, "hooks", "startup.ts"),
    "export {};\n",
    "utf-8",
  );
  const configPath = join(sourceRoot, "ax.config.json");
  writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        version: 1,
        runtime: {
          retiredSkills: [],
          canonicalSkillsDir: join(installRoot, "agents", "skills"),
          skillSymlinkTargets: [
            join(installRoot, "codex", "skills"),
            join(installRoot, "claude", "skills"),
          ],
          instructionSymlinkTargets: {
            agents: join(installRoot, "agents"),
            codex: join(installRoot, "codex"),
            claude: join(installRoot, "claude"),
          },
          hooks: {
            sourceDir: "hooks",
            canonicalDir: join(installRoot, "agents", "hooks"),
            targets: {
              codex: join(installRoot, "codex", "hooks"),
              claude: join(installRoot, "claude", "hooks"),
            },
          },
          openspec: {
            tools: ["pi"],
            canonicalSkillsDir: ".agents/skills",
            canonicalCommandsDir: ".agents/commands",
            skillTargets: { pi: ".pi/skills" },
            commandTargets: { pi: ".pi/prompts" },
          },
        },
        profiles: {
          personal: {
            include: ["modes"],
            paths: [
              { sourcePath: "instructions/AGENTS.md", targetPath: "AGENTS.md" },
              "rules/base.md",
            ],
          },
          work: {
            include: ["modes", "fullscript"],
            paths: [
              { sourcePath: "instructions/AGENTS.md", targetPath: "AGENTS.md" },
              "rules/base.md",
            ],
          },
        },
        blocks: {
          modes: {
            skills: [
              {
                localPath: "skills",
                names: ["explore", "plan", "execute", "review", "finish"],
              },
            ],
          },
          fullscript: {
            skills: [
              {
                url: "https://git.fullscript.invalid/ai/skills.git",
                ref: "main",
                basePath: ".",
                names: ["private-skill"],
              },
            ],
          },
        },
      },
      null,
      2,
    )}\n`,
    "utf-8",
  );
  return { sourceRoot, configPath, runtimeRoot, installRoot };
}

export function gitInit(root: string): void {
  mkdirSync(root, { recursive: true });
  const result = spawnSync("git", ["init"], {
    cwd: root,
    encoding: "utf-8",
    env: withoutGitRepositoryEnv(),
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

export function withoutGitRepositoryEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}
