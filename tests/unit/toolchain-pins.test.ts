import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "smol-toml";
import {
  packagesForRoutes,
  resolvePiRoutes,
} from "../../scripts/ax/pi-routes.ts";

const config = JSON.parse(readFileSync("ax.config.json", "utf8"));
const globalTools = config.runtime.configs.mise.managed.tools;
const repoMise = parse(readFileSync("mise.toml", "utf8"));
const repoTools = repoMise.tools as Record<string, string>;

test("global and repository mise pins agree on Node and pnpm", () => {
  assert.equal(globalTools.node, repoTools.node);
  assert.equal(globalTools.pnpm, repoTools.pnpm);
  assert.equal(
    JSON.parse(readFileSync("package.json", "utf8")).packageManager,
    `pnpm@${globalTools.pnpm}`,
  );
});

test("GH_TOKEN stays empty without a resolvable per-clone gh account", () => {
  const template = (repoMise.env as Record<string, string>).GH_TOKEN;
  const command = template.match(/exec\(command='(.+)'\)/)?.[1];
  assert.ok(command, "GH_TOKEN must come from exec()");
  assert.match(
    command,
    /git config --get credential\.https:\/\/github\.com\.username/,
  );

  // Hooks export GIT_* variables that would point git at this repository, and
  // an inherited GH_TOKEN would make gh ignore --user.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  Object.assign(env, {
    GIT_CONFIG_GLOBAL: "/dev/null",
    GH_TOKEN: "inherited-token",
    GITHUB_TOKEN: "inherited-token",
  });

  const run = (username?: string) => {
    const dir = mkdtempSync(join(tmpdir(), "gh-account-"));
    try {
      execFileSync("git", ["init", "--quiet", dir], { env });
      if (username) {
        execFileSync(
          "git",
          [
            "config",
            "--file",
            join(dir, ".git", "config"),
            "credential.https://github.com.username",
            username,
          ],
          { env },
        );
      }
      return execFileSync("sh", ["-c", command], {
        cwd: dir,
        encoding: "utf8",
        env,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // Compare without echoing output, which could be a real token.
  assert.ok(run() === "", "unset account yields an empty GH_TOKEN");
  assert.ok(
    run("no-such-gh-account-for-test") === "",
    "unknown account yields an empty GH_TOKEN",
  );
});

test("Vite+ and the evals share one exact Vitest 5 identity", () => {
  const devDependencies = JSON.parse(readFileSync("package.json", "utf8"))
    .devDependencies as Record<string, string>;
  assert.equal(devDependencies["vite-plus"], "1.9.0");
  assert.equal(devDependencies.vitest, "5.1.2");
  assert.equal(devDependencies["vitest-evals"], "0.19.0");

  const workspace = readFileSync("pnpm-workspace.yaml", "utf8");
  assert.match(workspace, /^ {2}"vitest@\*": 5\.1\.2$/m);
  assert.match(
    workspace,
    /^ {2}"vite@\*": npm:@voidzero-dev\/vite-plus-core@8\.4\.0$/m,
  );
  assert.match(workspace, /^minimumReleaseAge: 10080$/m);
});

test("Vite+ replaces the Lefthook pin and config", () => {
  for (const tools of [globalTools, repoTools]) {
    assert.deepEqual(
      Object.keys(tools).filter((tool) => /lefthook/i.test(tool)),
      [],
    );
  }
  assert.equal(existsSync("lefthook.yml"), false);
});

test("Oxlint and Oxfmt through Vite+ replace Biome", () => {
  assert.doesNotMatch(readFileSync("package.json", "utf8"), /@biomejs\/biome/);
  assert.equal(existsSync("biome.json"), false);
});

test("Pi provider pre-download covers the exact configured bridge pin", () => {
  const packages = packagesForRoutes(resolvePiRoutes("personal"));
  const settingsPackages =
    config.profiles.personal.configs.pi.managedPaths.find(
      (entry: { path: string[] }) => entry.path.join(".") === "packages",
    ).value;
  assert.deepEqual(packages, ["npm:pi-claude-bridge@0.13.0"]);
  assert.ok(settingsPackages.includes(packages[0]));
});

test("both profiles pin web search and configure its native Pi settings file", () => {
  for (const profile of ["personal", "work"]) {
    const packages = config.profiles[profile].configs.pi.managedPaths.find(
      (entry: { path: string[] }) => entry.path.join(".") === "packages",
    );
    assert.ok(packages.value.includes("npm:pi-web-search@1.7.0"));
    assert.equal(packages.merge, "append-unique");
  }
  assert.deepEqual(config.runtime.configs.piWebSearch, {
    target: "~/.pi/agent/web-search.json",
    createOnly: true,
    managedPaths: [
      { path: ["provider"], value: "openai-codex" },
      { path: ["model"], value: "gpt-6.1-terra" },
    ],
  });
});
