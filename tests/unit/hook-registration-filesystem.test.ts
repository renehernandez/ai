import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { renderHookRegistrationDocument } from "../../scripts/ax/hook-registration.ts";

test("rendering a hook preserves an existing entry for another id", () => {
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
});
