// charter-contracts: hook-registration
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  assertRegistrationTargetSafe,
  renderHookRegistrationDocument,
} from "../../scripts/ax/hook-registration.ts";

test("RED hook-registration: MCP and Pi runtime configuration, including the herdr-core and Herdr app allow-lists with fail-closed dynamic executables, the orchestrator-only automatic Herdr space rename for a confirmed top-level terminal, from prompts clipped at ingress and at the exported prompt boundary under one never-rejecting failure boundary, serialized across reloads and fresh at every session start, interactive-only launcher with its single-owner route helpers, its saved project-trust decision and the Herdr space entrypoints that start it, herdr-core workflow watcher, in-process wake-request delivery, installed profile route table and its per-profile sources, generated and stale herdr-core templates, orchestrator write, git, dependency, nested MCP, read-only reviewer, no-shell consult planner, and plans-only author tool policies, the `/side` command and its read-only side role with worktree-only reads resolved as Pi's tools resolve them and its web search config, the orchestrator-only `/new-space` command with one result classification for listing and creation, its skill script, and the agent denial of that script's creating form, including through `env -S` trailing words, npx-style runner options, tsx subcommands, and unlisted runner value options, agent shell discipline, and pinned package configs, are not hook targets", () => {
  for (const target of ["claude", "codex"] as const)
    for (const path of [
      ".agents/hooks/pi/routes.json",
      ".agents/hooks/pi/routes",
      ".agents/hooks/pi/routes/personal.json",
      ".agents/hooks/pi/routes/roles.json",
      ".agents/hooks/pi/routes/work.json",
      ".agents/hooks/pi/launch.ts",
      ".pi/agent/trust.json",
      ".config/herdr-app/keys.json",
      ".config/herdr-app/programs.json",
      ".config/herdr-app/mods/projects-edit/main.js",
      ".agents/hooks/pi/policy.ts",
      ".agents/hooks/pi/wake.ts",
      ".agents/hooks/pi/side.ts",
      ".agents/hooks/pi/new-space.ts",
      ".agents/skills/herdr-new-space/scripts/new-space.ts",
      ".agents/hooks/pi/space-name.ts",
      ".agents/hooks/pi/herdr-terminal.ts",
      ".agents/hooks/pi/provider-route.ts",
      ".agents/hooks/pi/web-search.json",
      ".pi/agent/web-search.json",
      ".local/state/ax/wake/t8/session.json",
      ".local/state/ax/wake/t8/wf1.json",
      ".agents/skills/herdr-orchestration/scripts/watch.ts",
      ".agents/skills/herdr-orchestration/scripts/session-environment.ts",
      ".pi/agent/extensions/herdr-core-policy.json",
      ".config/herdr-core/templates/ax-orchestrator.md",
      ".config/herdr-core/templates/ax-consult-secondary.md",
      ".config/herdr-core/templates/ax-orchestrator-gpt-6-astra.md",
      ".agents/hooks/block-agent-force-push.ts",
      ".agents/hooks/block-delete-outside-cwd.ts",
      ".agents/hooks/shell-command.ts",
    ])
      assert.throws(
        () =>
          assertRegistrationTargetSafe({
            path: `/tmp/isolated-home/${path}`,
            target,
            home: "/tmp/isolated-home",
          }),
        /hook_registration_target_invalid/u,
      );
  for (const target of ["claude", "codex"] as const)
    for (const policy of [
      "review-quality-policy.json",
      "review-simplification-policy.json",
      "consult-primary-policy.json",
      "consult-secondary-policy.json",
      "author-default-policy.json",
      "author-deep-policy.json",
    ])
      assert.throws(
        () =>
          assertRegistrationTargetSafe({
            path: `/tmp/isolated-home/.pi/agent/extensions/${policy}`,
            target,
            home: "/tmp/isolated-home",
          }),
        /hook_registration_target_invalid/u,
      );
  for (const target of ["claude", "codex"] as const)
    for (const config of [
      ".pi/agent/mcp-adapter.json",
      ".pi/agent/claude-bridge.json",
      ".pi/agent/models.json",
      ".pi/agent/auth.json",
      ".pi/agent/settings.json",
      ".config/mise/config.toml",
    ])
      assert.throws(
        () =>
          assertRegistrationTargetSafe({
            path: `/tmp/isolated-home/${config}`,
            target,
            home: "/tmp/isolated-home",
          }),
        /hook_registration_target_invalid/u,
      );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/orchestrator-dependency-policy.json",
        target: "claude",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/orchestrator-dependency-policy.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/planner-git-policy.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/planner-policy.json",
        target: "claude",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/orchestrator-policy.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/mcp.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/herdr-policy.json",
        target: "claude",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/extensions/shell-discipline.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/hooks.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.agents/skills/herdr-orchestration/references/workflow.md",
        target: "claude",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
});

test("GREEN hook-registration: rendered force-push guard targets both agent harnesses", () => {
  const document = renderHookRegistrationDocument({
    path: "/tmp/nonexistent-force-push-hook-settings.json",
    declaration: {
      id: "block-agent-force-push",
      event: "PreToolUse",
      matcher: "^Bash$",
      command: "pnpm exec tsx ~/.agents/hooks/block-agent-force-push.ts",
      targets: {
        claude: "~/.claude/settings.json",
        codex: "~/.codex/hooks.json",
      },
    },
  });

  assert.match(document, /block-agent-force-push/u);
  assert.match(document, /block-agent-force-push\.ts/u);
  assert.match(document, /PreToolUse/u);
  assert.match(document, /Bash/u);
  assert.match(
    document,
    /pnpm exec tsx ~\/\.agents\/hooks\/block-agent-force-push\.ts/u,
  );
  assert.doesNotMatch(document, /node_modules\/\.bin/u);
});

test("RED hook-registration: registration rejects an unowned target", () => {
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/unowned-hooks.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home/.pi/agent/settings.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
  assert.throws(
    () =>
      assertRegistrationTargetSafe({
        path: "/tmp/isolated-home-sibling/.codex/hooks.json",
        target: "codex",
        home: "/tmp/isolated-home",
      }),
    /hook_registration_target_invalid/u,
  );
});

test("GREEN hook-registration: registration renders the declared hook", () => {
  assert.match(
    renderHookRegistrationDocument({
      path: "/tmp/nonexistent-hook-registration-settings.json",
      declaration: {
        id: "block-delete-outside-cwd",
        event: "PreToolUse",
        matcher: "^Bash$",
        command: "pnpm exec tsx ~/.agents/hooks/block-delete-outside-cwd.ts",
        targets: {
          claude: "~/.claude/settings.json",
          codex: "~/.codex/hooks.json",
        },
      },
    }),
    /block-delete-outside-cwd/u,
  );
  // Rendering one id leaves an existing entry for another id in place.
  const existingRoot = mkdtempSync(join(tmpdir(), "hook-registration-"));
  try {
    const existingPath = join(existingRoot, "settings.json");
    const forcePushCommand =
      "pnpm exec tsx ~/.agents/hooks/block-agent-force-push.ts";
    writeFileSync(
      existingPath,
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: "^Bash$",
              hooks: [{ type: "command", command: forcePushCommand }],
            },
          ],
        },
      }),
    );
    assert.deepEqual(
      JSON.parse(
        renderHookRegistrationDocument({
          path: existingPath,
          declaration: {
            id: "block-delete-outside-cwd",
            event: "PreToolUse",
            matcher: "^Bash$",
            command:
              "pnpm exec tsx ~/.agents/hooks/block-delete-outside-cwd.ts",
            targets: {
              claude: "~/.claude/settings.json",
              codex: "~/.codex/hooks.json",
            },
          },
        }),
      ),
      {
        hooks: {
          PreToolUse: [
            {
              matcher: "^Bash$",
              hooks: [
                { type: "command", command: forcePushCommand },
                {
                  type: "command",
                  command:
                    "pnpm exec tsx ~/.agents/hooks/block-delete-outside-cwd.ts",
                },
              ],
            },
          ],
        },
      },
    );
  } finally {
    rmSync(existingRoot, { recursive: true, force: true });
  }
  // The interactive Pi launcher starts managed terminals; it is never rendered as a harness hook.
  assert.doesNotMatch(
    renderHookRegistrationDocument({
      path: "/tmp/nonexistent-hook-registration-settings.json",
      declaration: {
        id: "block-delete-outside-cwd",
        event: "PreToolUse",
        matcher: "^Bash$",
        command: "pnpm exec tsx ~/.agents/hooks/block-delete-outside-cwd.ts",
        targets: {
          claude: "~/.claude/settings.json",
          codex: "~/.codex/hooks.json",
        },
      },
    }),
    /hooks\/pi\/(?:launch\.ts|routes(?:\.json|\/)|web-search\.json)|--mode|pi-claude-bridge|pi-copy-message|fs-gateway|openai-codex|AWS_PROFILE|global\.anthropic/u,
  );
  // Wake delivery runs inside the managed Pi extension; it is never rendered as a harness hook either.
  assert.doesNotMatch(
    renderHookRegistrationDocument({
      path: "/tmp/nonexistent-hook-registration-settings.json",
      declaration: {
        id: "block-agent-force-push",
        event: "PreToolUse",
        matcher: "^Bash$",
        command: "pnpm exec tsx ~/.agents/hooks/block-agent-force-push.ts",
        targets: {
          claude: "~/.claude/settings.json",
          codex: "~/.codex/hooks.json",
        },
      },
    }),
    /hooks\/pi\/(?:wake|enforcement)\.ts/u,
  );
});
